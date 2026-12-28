import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { TLSSocket } from 'node:tls';
import type { Socket } from 'node:net';
import { WebSocketServer } from 'ws';
import { EnrollPollSchema, EnrollRequestSchema } from '@it-eyes/shared';
import type { Core } from '../bootstrap.js';
import { EnrollError } from '../devices/enrollment.js';
import { NetGuard, RateLimiter } from './netguard.js';
import { HttpError, Router, parse, peerFingerprint, readJson, send, type Ctx } from './router.js';
import { AdminHub } from '../ws/adminHub.js';
import { DeviceHub } from '../ws/deviceHub.js';
import { registerAdminRoutes } from './adminRoutes.js';
import { registerRemoteRoutes } from './remoteRoutes.js';
import type { RemoteService } from '../remote/remote.js';
import { Assistant } from '../ai/assistant.js';
import { registerAiRoutes } from './aiRoutes.js';
import { registerOpsRoutes } from './opsRoutes.js';
import type { UpdateManifest } from '../updates.js';

export interface AppDeps extends Core {
  tls: { certPem: string; keyPem: string; caPem: string };
  allowedNetworks: string[];
  remote?: RemoteService;
  ollamaUrl?: string;
  manifest?: () => UpdateManifest;
  serverUrl?: string | null;
}

export interface AdminAuth { adminId: number; username: string; displayName: string; token: string; fp: string }
export interface DeviceAuth { deviceId: string }

export interface App {
  server: https.Server;
  router: Router;
  adminHub: AdminHub;
  deviceHub: DeviceHub;
  close(): Promise<void>;
}

export function createApp(d: AppDeps): App {
  const guard = new NetGuard(d.allowedNetworks);
  const enrollLimit = new RateLimiter(20, 60_000);
  const loginLimit = new RateLimiter(10, 60_000);
  const adminHub = new AdminHub();
  const deviceHub = new DeviceHub(d, adminHub);
  const router = new Router();

  const server = https.createServer({
    cert: d.tls.certPem, key: d.tls.keyPem, ca: [d.tls.caPem],
    requestCert: true, rejectUnauthorized: false, // enrollment/setup work without a client cert; everything else checks it
    minVersion: 'TLSv1.3',
  });
  // Drop non-LAN connections before any TLS handshake.
  server.on('connection', (sock: Socket) => { if (!guard.allowed(sock.remoteAddress)) sock.destroy(); });

  const adminCert = (req: IncomingMessage) => {
    const fp = peerFingerprint(req.socket as TLSSocket);
    if (!fp) throw new HttpError(401, 'client certificate required');
    const admin = d.admins.byCertFingerprint(fp);
    if (!admin) throw new HttpError(403, 'unknown certificate');
    return { fp, admin };
  };
  const adminSession = (req: IncomingMessage): AdminAuth => {
    const { fp } = adminCert(req);
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const s = token ? d.admins.session(token, fp) : null;
    if (!s) throw new HttpError(401, 'session expired');
    return { ...s, token, fp };
  };
  const deviceCert = (req: IncomingMessage): DeviceAuth => {
    const fp = peerFingerprint(req.socket as TLSSocket);
    const dev = fp ? d.devices.byCertFingerprint(fp) : undefined;
    if (!dev || dev.status !== 'approved') throw new HttpError(403, 'unknown device');
    return { deviceId: dev.id };
  };

  // --- Enrollment (no client certificate yet) ---
  router.add('POST', /^\/api\/enroll$/, 'public', async (c: Ctx) => {
    if (!enrollLimit.take(c.ip)) throw new HttpError(429, 'slow down');
    const b = parse(EnrollRequestSchema, await readJson(c.req));
    const r = await d.enrollment.request(b.enrollToken, b.csrPem, b.hostname, c.ip);
    adminHub.push({ type: 'pendingChanged' });
    return r;
  });
  router.add('POST', /^\/api\/enroll\/poll$/, 'public', async (c: Ctx) => {
    if (!enrollLimit.take(c.ip)) throw new HttpError(429, 'slow down');
    const b = parse(EnrollPollSchema, await readJson(c.req));
    return d.enrollment.poll(b.requestId, b.pollSecret);
  });
  // The CA certificate is public; clients check its fingerprint against the one in their enrollment/setup code.
  router.add('GET', /^\/api\/ca$/, 'public', () => ({ caPem: d.caPem }));

  router.add('POST', /^\/api\/admin\/login$/, 'admin-cert', async (c: Ctx) => {
    if (!loginLimit.take(c.ip)) throw new HttpError(429, 'slow down');
    const { fp, admin } = adminCert(c.req);
    const b = await c.body((await import('@it-eyes/shared')).AdminLoginSchema);
    if (b.username.toLowerCase() !== admin.username.toLowerCase()) {
      d.audit.log(`ip:${c.ip}`, 'admin.login_failed', b.username, { reason: 'certificate_user_mismatch' });
      c.res.statusCode = 401;
      return { ok: false, reason: 'invalid' };
    }
    const r = await d.admins.login(b.username, b.password, b.totp, fp, c.ip);
    if (!r.ok) c.res.statusCode = 401;
    return r;
  });

  registerAdminRoutes(router, d, { adminHub, deviceHub });
  registerOpsRoutes(router, d, deviceHub, { manifest: d.manifest ?? (() => ({})), serverUrl: d.serverUrl ?? null });
  registerAiRoutes(router, d, new Assistant(d, d.ollamaUrl ?? 'http://127.0.0.1:11434'), d.remote, adminHub);
  if (d.remote) {
    const remote = d.remote;
    registerRemoteRoutes(router, d, remote, deviceHub);
    // Session start/end from MeshCentral: banner on the PC, live update for the admin.
    remote.on('session', (s) => {
      deviceHub.send(s.deviceId, { type: 'session', active: s.active, kind: s.kind, adminName: s.adminName, unattended: s.unattended, reason: s.reason });
      adminHub.push({ type: 'remoteSession', deviceId: s.deviceId, active: s.active, kind: s.kind });
    });
    // Install the agent automatically on approved PCs that do not have it (at most once an hour per PC).
    const lastAsk = new Map<string, number>();
    const maybeInstall = (id: string) => {
      if (remote.status().state !== 'ready' || remote.nodeFor(id)) return;
      if (Date.now() - (lastAsk.get(id) ?? 0) < 3600_000) return;
      lastAsk.set(id, Date.now());
      deviceHub.send(id, { type: 'meshInstall' });
    };
    deviceHub.hooks.push({
      onConnected: (id) => setTimeout(() => void remote.refreshNodes().then(() => maybeInstall(id)).catch(() => {}), 15_000),
      onMessage: (id, m) => {
        if (m.type === 'meshStatus') {
          d.audit.log(`device:${id}`, m.installed ? 'remote.agent_installed' : 'remote.agent_install_failed', id, { error: m.error });
          void remote.refreshNodes().catch(() => {});
        }
      },
    });
    remote.on('status', (st) => { if (st.state === 'ready') for (const id of deviceHub.sockets.keys()) maybeInstall(id); });
  }

  server.on('request', (req, res) => {
    const ip = NetGuard.normalize(req.socket.remoteAddress);
    const url = new URL(req.url ?? '/', 'https://x');
    const run = async () => {
      const m = router.match(req.method ?? 'GET', url.pathname);
      if (!m) throw new HttpError(404, 'not found');
      const auth = m.route.kind === 'admin' ? adminSession(req) : m.route.kind === 'device' ? deviceCert(req) : null;
      const ctx: Ctx<unknown> = { req, res, ip, url, params: m.params, auth, body: async (schema, max) => parse(schema, await readJson(req, max)) };
      const out = await (m.route.handler as (c: Ctx<unknown>) => unknown)(ctx);
      if (out === undefined) return; // handler streamed the response itself
      if (!res.headersSent) send(res, res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out);
    };
    run().catch((e: unknown) => {
      const status = e instanceof HttpError || e instanceof EnrollError ? e.status : 500;
      if (status === 500) console.error('[http]', req.method, url.pathname, e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : (e as Error).message });
      else res.destroy();
    });
  });

  // --- WebSockets ---
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const reject = (code: number, msg: string) => { socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    const path = new URL(req.url ?? '/', 'https://x').pathname;
    const fp = peerFingerprint(req.socket as TLSSocket);
    if (!fp) return reject(401, 'Unauthorized');
    if (path === '/ws/device') {
      const dev = d.devices.byCertFingerprint(fp);
      if (!dev || dev.status !== 'approved') {
        d.audit.log(`ip:${NetGuard.normalize(req.socket.remoteAddress)}`, 'device.rejected', dev?.id ?? null, { fingerprint: fp, reason: dev ? 'revoked' : 'unknown' });
        return reject(403, 'Forbidden');
      }
      wss.handleUpgrade(req, socket, head, (ws) => deviceHub.attach(ws, dev.id));
      return;
    }
    if (path === '/ws/admin') {
      try { adminSession(req); } catch { return reject(401, 'Unauthorized'); }
      wss.handleUpgrade(req, socket, head, (ws) => adminHub.add(ws));
      return;
    }
    reject(404, 'Not Found');
  });

  return {
    server, router, adminHub, deviceHub,
    close: async () => {
      deviceHub.close();
      adminHub.closeAll();
      wss.close();
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await closed;
    },
  };
}
