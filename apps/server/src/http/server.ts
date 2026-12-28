import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import { WebSocketServer, type WebSocket } from 'ws';
import * as z from 'zod';
import {
  AdminLoginSchema, DeviceToServerSchema, EnrollPollSchema, EnrollRequestSchema, PROTOCOL_VERSION,
  type AdminPush, type ServerToDevice,
} from '@it-eyes/shared';
import type { DB } from '../db/db.js';
import type { Audit } from '../audit.js';
import type { Admins } from '../auth/admins.js';
import type { Devices } from '../devices/devices.js';
import { EnrollError, type Enrollment } from '../devices/enrollment.js';
import { getSettings } from '../settings.js';
import { NetGuard, RateLimiter } from './netguard.js';

export interface AppDeps {
  db: DB; audit: Audit; admins: Admins; devices: Devices; enrollment: Enrollment;
  tls: { certPem: string; keyPem: string; caPem: string };
  allowedNetworks: string[];
}

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

const MAX_BODY = 1024 * 1024;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, z.prettifyError(r.error));
  return r.data;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(s);
}

/** Client certificate fingerprint, only if the chain is valid against our CA. */
function peerFingerprint(sock: TLSSocket): string | null {
  if (!sock.authorized) return null;
  const c = sock.getPeerCertificate();
  return c && c.fingerprint256 ? c.fingerprint256 : null;
}

export function createApp(d: AppDeps) {
  const guard = new NetGuard(d.allowedNetworks);
  const enrollLimit = new RateLimiter(20, 60_000);
  const loginLimit = new RateLimiter(10, 60_000);
  const deviceSockets = new Map<string, WebSocket>();
  const adminSockets = new Set<WebSocket>();
  const lastOnline = new Map<string, boolean>();

  const pushAdmins = (msg: AdminPush) => {
    const s = JSON.stringify(msg);
    for (const ws of adminSockets) if (ws.readyState === ws.OPEN) ws.send(s);
  };
  const pushDevice = (id: string) => {
    const dev = d.devices.summary(id);
    if (dev) { lastOnline.set(id, dev.online); pushAdmins({ type: 'deviceUpdate', device: dev }); }
  };

  const server = https.createServer({
    cert: d.tls.certPem, key: d.tls.keyPem, ca: [d.tls.caPem],
    requestCert: true, rejectUnauthorized: false, // enrollment works without a client cert; everything else checks it below
    minVersion: 'TLSv1.3',
  });

  // Drop non-LAN connections before any TLS handshake.
  server.on('connection', (sock: import('node:net').Socket) => { if (!guard.allowed(sock.remoteAddress)) sock.destroy(); });

  const adminFromRequest = (req: IncomingMessage) => {
    const fp = peerFingerprint(req.socket as TLSSocket);
    if (!fp) throw new HttpError(401, 'client certificate required');
    const admin = d.admins.byCertFingerprint(fp);
    if (!admin) throw new HttpError(403, 'unknown certificate');
    return { fp, admin };
  };
  const sessionFromRequest = (req: IncomingMessage) => {
    const { fp } = adminFromRequest(req);
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const s = token ? d.admins.session(token, fp) : null;
    if (!s) throw new HttpError(401, 'session expired');
    return { ...s, token };
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = NetGuard.normalize(req.socket.remoteAddress);
    const url = new URL(req.url ?? '/', 'https://x');
    const p = url.pathname;
    const m = req.method ?? 'GET';

    // --- Enrollment (no client certificate yet) ---
    if (m === 'POST' && p === '/api/enroll') {
      if (!enrollLimit.take(ip)) throw new HttpError(429, 'slow down');
      const b = parse(EnrollRequestSchema, await readJson(req));
      const r = await d.enrollment.request(b.enrollToken, b.csrPem, b.hostname, ip);
      pushAdmins({ type: 'pendingChanged' });
      return send(res, 200, r);
    }
    if (m === 'POST' && p === '/api/enroll/poll') {
      if (!enrollLimit.take(ip)) throw new HttpError(429, 'slow down');
      const b = parse(EnrollPollSchema, await readJson(req));
      return send(res, 200, d.enrollment.poll(b.requestId, b.pollSecret));
    }

    if (!p.startsWith('/api/admin/')) throw new HttpError(404, 'not found');

    // --- Admin: certificate first, then password + TOTP ---
    if (m === 'POST' && p === '/api/admin/login') {
      if (!loginLimit.take(ip)) throw new HttpError(429, 'slow down');
      const { fp, admin } = adminFromRequest(req);
      const b = parse(AdminLoginSchema, await readJson(req));
      if (b.username.toLowerCase() !== admin.username.toLowerCase()) {
        d.audit.log(`ip:${ip}`, 'admin.login_failed', b.username, { reason: 'certificate_user_mismatch' });
        return send(res, 401, { ok: false, reason: 'invalid' });
      }
      const r = await d.admins.login(b.username, b.password, b.totp, fp, ip);
      return send(res, r.ok ? 200 : 401, r);
    }

    const s = sessionFromRequest(req);
    const actor = s.username;
    let mm: RegExpMatchArray | null;

    if (m === 'POST' && p === '/api/admin/logout') { d.admins.logout(s.token); d.audit.log(actor, 'admin.logout'); return send(res, 200, { ok: true }); }
    if (m === 'GET' && p === '/api/admin/me') return send(res, 200, { username: s.username, displayName: s.displayName });
    if (m === 'GET' && p === '/api/admin/devices') return send(res, 200, d.devices.list());
    if (m === 'GET' && (mm = p.match(/^\/api\/admin\/devices\/([\w-]{1,64})$/))) {
      const det = d.devices.detail(mm[1]!);
      if (!det) throw new HttpError(404, 'no such device');
      return send(res, 200, det);
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/devices\/([\w-]{1,64})\/revoke$/))) {
      const id = mm[1]!;
      if (!d.devices.revoke(id)) throw new HttpError(404, 'no such device');
      deviceSockets.get(id)?.close(4003, 'revoked');
      d.audit.log(actor, 'device.revoked', id);
      pushDevice(id);
      return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/admin/pending') return send(res, 200, d.enrollment.listPending());
    if (m === 'POST' && (mm = p.match(/^\/api\/admin\/pending\/([\w-]{1,64})\/(approve|reject)$/))) {
      if (mm[2] === 'approve') await d.enrollment.approve(mm[1]!, actor); else d.enrollment.reject(mm[1]!, actor);
      pushAdmins({ type: 'pendingChanged' });
      return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/admin/audit') {
      const limit = Number(url.searchParams.get('limit') ?? 100);
      const before = url.searchParams.get('before');
      return send(res, 200, d.audit.list(limit, before ? Number(before) : undefined));
    }
    throw new HttpError(404, 'not found');
  }

  server.on('request', (req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError || e instanceof EnrollError ? e.status : 500;
      if (status === 500) console.error('[http]', e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : (e as Error).message });
    });
  });

  // --- WebSockets ---
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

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
      wss.handleUpgrade(req, socket, head, (ws) => onDevice(ws, dev.id));
      return;
    }
    if (path === '/ws/admin') {
      try {
        const s = sessionFromRequest(req);
        wss.handleUpgrade(req, socket, head, (ws) => onAdmin(ws, s.username));
      } catch { reject(401, 'Unauthorized'); }
      return;
    }
    reject(404, 'Not Found');
  });

  function onDevice(ws: WebSocket, id: string) {
    deviceSockets.get(id)?.close(4000, 'replaced');
    deviceSockets.set(id, ws);
    d.devices.connected.add(id);
    const limiter = new RateLimiter(120, 60_000);
    let alive = true;
    ws.on('pong', () => { alive = true; d.devices.touch(id); });
    const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);

    const welcome: ServerToDevice = { type: 'welcome', deviceId: id, metricsIntervalSec: getSettings(d.db).metricsIntervalSec, adminName: d.admins.firstDisplayName() };
    ws.send(JSON.stringify(welcome));

    ws.on('message', (raw) => {
      if (!limiter.take(id)) { ws.close(4029, 'rate limit'); return; }
      let msg;
      try { msg = DeviceToServerSchema.parse(JSON.parse(raw.toString())); } catch { ws.send(JSON.stringify({ type: 'error', code: 'bad_message', message: 'invalid message' } satisfies ServerToDevice)); return; }
      try {
        switch (msg.type) {
          case 'hello':
            if (msg.protocol !== PROTOCOL_VERSION) { ws.close(4400, 'protocol version'); return; }
            d.devices.updateSystem(id, msg.system);
            d.audit.log(`device:${id}`, 'device.connected', id, { hostname: msg.system.hostname, agent: msg.system.agentVersion });
            break;
          case 'system': d.devices.updateSystem(id, msg.system); break;
          case 'metrics': d.devices.recordMetrics(id, msg.metrics); break;
          case 'software': d.devices.replaceSoftware(id, msg.items); break;
          case 'privacyAck':
            d.db.prepare(`INSERT INTO employees(user_name, lang, privacy_ack_version, privacy_ack_at, last_device_id) VALUES (?,?,?,?,?)
              ON CONFLICT(user_name) DO UPDATE SET lang = excluded.lang, privacy_ack_version = excluded.privacy_ack_version, privacy_ack_at = excluded.privacy_ack_at, last_device_id = excluded.last_device_id`)
              .run(msg.userName, msg.lang, msg.noticeVersion, Date.now(), id);
            d.audit.log(`user:${msg.userName}`, 'privacy.acknowledged', id, { version: msg.noticeVersion, lang: msg.lang });
            break;
        }
        if (msg.type !== 'privacyAck') pushDevice(id);
      } catch (e) { console.error('[device]', id, e); }
    });
    ws.on('close', () => {
      clearInterval(hb);
      if (deviceSockets.get(id) === ws) {
        deviceSockets.delete(id);
        d.devices.connected.delete(id);
        d.audit.log(`device:${id}`, 'device.disconnected', id);
        pushDevice(id);
      }
    });
    ws.on('error', () => ws.terminate());
  }

  function onAdmin(ws: WebSocket, username: string) {
    adminSockets.add(ws);
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
    ws.on('message', () => { /* admin uses HTTP for commands in Phase 1 */ });
    ws.on('close', () => { clearInterval(hb); adminSockets.delete(ws); });
    ws.on('error', () => ws.terminate());
    void username;
  }

  // Detect devices that went silent without closing the socket.
  const sweep = setInterval(() => {
    for (const dev of d.devices.list()) if (lastOnline.get(dev.id) !== dev.online) { lastOnline.set(dev.id, dev.online); pushAdmins({ type: 'deviceUpdate', device: dev }); }
  }, 30_000);

  return {
    server,
    close: async () => {
      clearInterval(sweep);
      for (const ws of [...deviceSockets.values(), ...adminSockets]) ws.terminate();
      wss.close();
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await closed;
    },
  };
}
