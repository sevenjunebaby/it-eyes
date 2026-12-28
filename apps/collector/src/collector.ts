import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { createCsr, readSecret, writeSecret, lockDownDir } from '@it-eyes/node-common';
import { DeviceToServerSchema, PROTOCOL_VERSION, PRIVACY_NOTICE_VERSION, ServerToDeviceSchema, type DeviceToServer, type EnrollResponse, type ServerToDevice } from '@it-eyes/shared';
import { CpuMeter, metrics, software, systemInfo } from './probes/probes.js';
import { healthReport } from './probes/health.js';
import { TrayHub, type TraySession } from './trayHub.js';
import { downloadAndRunUpdate, installMeshAgent } from './mesh.js';
import { AGENT_VERSION } from './probes/probes.js';

export interface EnrollBundle { kind: 'it-eyes-enroll'; version: 1; serverUrl: string; caPem: string; enrollToken: string }
interface Identity { deviceId: string; certPem: string; keyPem: string; serverUrl: string; caPem: string }
interface Pending { requestId: string; pollSecret: string; keyPem: string; fingerprint: string; serverUrl: string; caPem: string }

export type CollectorState = 'unconfigured' | 'enrolling' | 'pending' | 'rejected' | 'connecting' | 'connected' | 'disconnected';

export interface TrayStatus { type: 'status'; state: CollectorState; hostname: string; fingerprint: string | null; adminName: string | null; noticeVersion: number }

export interface CollectorOptions {
  dataDir: string;
  pipePath: string;
  sessionsDir: string;
  pollMs?: number;
  /** Delay before the first health report after connecting. */
  firstHealthMs?: number;
  softwareEveryMs?: number;
  systemEveryMs?: number;
  log?: (msg: string) => void;
}

function postJson<T>(url: string, caPem: string, body: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request(url, { method: 'POST', ca: caPem, minVersion: 'TLSv1.3', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }, timeout: 30_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 500) >= 400) return reject(Object.assign(new Error(`HTTP ${res.statusCode}: ${text}`), { status: res.statusCode }));
        try { resolve(JSON.parse(text) as T); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(data);
  });
}

export class Collector extends EventEmitter {
  state: CollectorState = 'unconfigured';
  fingerprint: string | null = null;
  adminName: string | null = null;
  deviceId: string | null = null;
  private ws: WebSocket | null = null;
  private timers: NodeJS.Timeout[] = [];
  private trays: TrayHub | null = null;
  private remoteSessions = new Map<string, ServerToDevice & { type: 'session' }>();
  private stopped = false;
  private backoff = 1000;
  private cpu = new CpuMeter();
  private o: Required<CollectorOptions>;

  constructor(opts: CollectorOptions) {
    super();
    this.o = { pollMs: 30_000, firstHealthMs: 30_000, softwareEveryMs: 6 * 3600_000, systemEveryMs: 10 * 60_000, log: (m) => console.log(`[collector] ${m}`), ...opts };
  }

  private file(n: string) { return path.join(this.o.dataDir, n); }

  private setState(s: CollectorState) {
    if (this.state === s) return;
    this.state = s;
    this.o.log(`state: ${s}`);
    this.emit('state', s);
    this.broadcastStatus();
  }

  async start(): Promise<void> {
    await lockDownDir(this.o.dataDir);
    await this.startPipe();
    const id = await this.readJson<Identity>('identity.secret', true);
    if (id) { this.deviceId = id.deviceId; return this.connect(id); }
    await this.enrollFlow();
  }

  private async readJson<T>(name: string, secret: boolean): Promise<T | null> {
    const p = this.file(name);
    const s = secret ? await readSecret(p) : await fs.readFile(p, 'utf8').catch(() => null);
    return s ? (JSON.parse(s) as T) : null;
  }

  private async enrollFlow(): Promise<void> {
    let pending = await this.readJson<Pending>('pending.secret', true);
    if (!pending) {
      const bundle = await this.readJson<EnrollBundle>('enroll.json', false);
      if (!bundle || bundle.kind !== 'it-eyes-enroll') { this.setState('unconfigured'); this.o.log(`no enroll.json in ${this.o.dataDir}`); return this.retryLater(() => this.enrollFlow()); }
      this.setState('enrolling');
      const csr = await createCsr(os.hostname());
      try {
        const r = await postJson<EnrollResponse>(`${bundle.serverUrl}/api/enroll`, bundle.caPem, { enrollToken: bundle.enrollToken, csrPem: csr.csrPem, hostname: os.hostname() });
        if (r.status !== 'pending') throw new Error(`unexpected enroll status ${r.status}`);
        pending = { requestId: r.requestId, pollSecret: r.pollSecret, keyPem: csr.privateKeyPem, fingerprint: csr.fingerprint, serverUrl: bundle.serverUrl, caPem: bundle.caPem };
        await writeSecret(this.file('pending.secret'), JSON.stringify(pending));
        await fs.rm(this.file('enroll.json'), { force: true }); // the token is no longer needed on this PC
      } catch (e) {
        this.o.log(`enroll failed: ${(e as Error).message}`);
        if ((e as { status?: number }).status === 403) { this.setState('rejected'); return; }
        return this.retryLater(() => this.enrollFlow());
      }
    }
    this.fingerprint = pending.fingerprint;
    this.setState('pending');
    this.o.log(`waiting for approval; key fingerprint ${pending.fingerprint}`);
    await this.pollApproval(pending);
  }

  private async pollApproval(p: Pending): Promise<void> {
    if (this.stopped) return;
    try {
      const r = await postJson<EnrollResponse>(`${p.serverUrl}/api/enroll/poll`, p.caPem, { requestId: p.requestId, pollSecret: p.pollSecret });
      if (r.status === 'approved') {
        const id: Identity = { deviceId: r.deviceId, certPem: r.certPem, keyPem: p.keyPem, serverUrl: p.serverUrl, caPem: p.caPem };
        await writeSecret(this.file('identity.secret'), JSON.stringify(id));
        await fs.rm(this.file('pending.secret'), { force: true });
        this.deviceId = id.deviceId;
        this.o.log(`approved as device ${id.deviceId}`);
        return this.connect(id);
      }
      if (r.status === 'rejected') {
        await fs.rm(this.file('pending.secret'), { force: true });
        this.setState('rejected');
        return;
      }
    } catch (e) { this.o.log(`poll failed: ${(e as Error).message}`); }
    this.timers.push(setTimeout(() => void this.pollApproval(p), this.o.pollMs));
  }

  private retryLater(fn: () => Promise<void>) {
    if (!this.stopped) this.timers.push(setTimeout(() => void fn(), this.o.pollMs));
  }

  /** Returns false if the server is not connected (the message is dropped; the tray shows an error). */
  send(m: DeviceToServer): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  private connect(id: Identity): void {
    if (this.stopped) return;
    this.setState('connecting');
    const url = id.serverUrl.replace(/^https:/, 'wss:') + '/ws/device';
    const ws = new WebSocket(url, { ca: id.caPem, cert: id.certPem, key: id.keyPem, minVersion: 'TLSv1.3', handshakeTimeout: 20_000, maxPayload: 1024 * 1024 });
    this.ws = ws;
    const loops: NodeJS.Timeout[] = [];
    let interval = 60;

    ws.on('open', async () => {
      this.backoff = 1000;
      try { this.send({ type: 'hello', protocol: PROTOCOL_VERSION, system: await systemInfo() }); } catch (e) { this.o.log(`system probe failed: ${(e as Error).message}`); }
    });
    ws.on('message', async (raw) => {
      const parsed = ServerToDeviceSchema.safeParse(JSON.parse(raw.toString()));
      if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.type === 'welcome') {
        interval = msg.metricsIntervalSec;
        this.adminName = msg.adminName;
        this.setState('connected');
        const tick = async () => { try { this.send({ type: 'metrics', metrics: await metrics(this.cpu) }); } catch (e) { this.o.log(`metrics failed: ${(e as Error).message}`); } };
        const sys = async () => { try { this.send({ type: 'system', system: await systemInfo() }); } catch (e) { this.o.log(`system failed: ${(e as Error).message}`); } };
        const sw = async () => { try { this.send({ type: 'software', items: await software() }); } catch (e) { this.o.log(`software failed: ${(e as Error).message}`); } };
        let lastHealth = Date.now() - msg.healthIntervalSec * 1000;
        const health = async () => {
          const since = Math.ceil((Date.now() - lastHealth) / 1000) + 60;
          lastHealth = Date.now();
          try { this.send({ type: 'health', report: await healthReport(msg.watchedServices, since, id.serverUrl) }); } catch (e) { this.o.log(`health failed: ${(e as Error).message}`); }
        };
        void tick();
        void sw();
        for (const t of this.trays?.sessions ?? []) this.send({ type: 'chatSync', userName: t.userName, sinceId: 0 });
        loops.push(setInterval(tick, interval * 1000), setInterval(sys, this.o.systemEveryMs), setInterval(sw, this.o.softwareEveryMs), setInterval(health, msg.healthIntervalSec * 1000));
        const first = setTimeout(health, this.o.firstHealthMs);
        loops.push(first);
      } else if (msg.type === 'error') this.o.log(`server error: ${msg.code} ${msg.message}`);
      else if (msg.type === 'meshInstall') void this.meshInstall(id);
      else if (msg.type === 'update') void this.update(id, msg);
      else { this.toTrays(msg); this.emit('server', msg); }
    });
    ws.on('unexpected-response', (_req, res) => {
      this.o.log(`server refused connection: HTTP ${res.statusCode}`);
      if (res.statusCode === 403) this.emit('revoked');
    });
    ws.on('close', (code, reason) => {
      loops.forEach((t) => clearTimeout(t));
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      this.o.log(`disconnected (${code} ${reason.toString()}); retry in ${this.backoff / 1000}s`);
      this.setState('disconnected');
      this.timers.push(setTimeout(() => this.connect(id), this.backoff));
      this.backoff = Math.min(this.backoff * 2, 5 * 60_000);
    });
    ws.on('error', (e) => this.o.log(`ws error: ${e.message}`));
  }

  private meshBusy = false;
  private async meshInstall(id: Identity) {
    if (this.meshBusy) return;
    this.meshBusy = true;
    try {
      await installMeshAgent(id, this.o.dataDir);
      this.o.log('remote agent installed');
      this.send({ type: 'meshStatus', installed: true, error: null });
    } catch (e) {
      this.o.log(`remote agent install failed: ${(e as Error).message}`);
      this.send({ type: 'meshStatus', installed: false, error: (e as Error).message.slice(0, 500) });
    } finally { this.meshBusy = false; }
  }

  private updating = false;
  private async update(id: Identity, u: { version: string; sha256: string; size: number }) {
    if (this.updating || u.version === AGENT_VERSION || !/^[0-9a-f]{64}$/.test(u.sha256)) return;
    this.updating = true;
    try {
      await downloadAndRunUpdate(id, this.o.dataDir, u, (status) => { this.o.log(`update ${u.version}: ${status}`); this.send({ type: 'updateStatus', version: u.version, status, error: null }); });
    } catch (e) {
      this.o.log(`update failed: ${(e as Error).message}`);
      this.send({ type: 'updateStatus', version: u.version, status: 'failed', error: (e as Error).message.slice(0, 500) });
      this.updating = false;
    }
  }

  // --- Tray apps (authenticated pipe, see trayHub.ts) ---
  private status(): TrayStatus {
    return { type: 'status', state: this.state, hostname: os.hostname(), fingerprint: this.fingerprint, adminName: this.adminName, noticeVersion: PRIVACY_NOTICE_VERSION };
  }
  private broadcastStatus() { this.trays?.broadcast(this.status()); }

  private async startPipe(): Promise<void> {
    this.trays = new TrayHub({
      pipePath: this.o.pipePath,
      sessionsDir: this.o.sessionsDir,
      log: this.o.log,
      onAuthenticated: (s) => {
        s.send(this.status());
        for (const r of this.remoteSessions.values()) s.send(r);
        // Fetch this user's conversations (the server only returns their own).
        this.send({ type: 'chatSync', userName: s.userName, sinceId: 0 });
        this.emit('tray', s.userName);
      },
      onMessage: (s, m) => this.onTrayMessage(s, m),
    });
    await this.trays.start();
  }

  private onTrayMessage(s: TraySession, m: Record<string, unknown>) {
    const userName = s.userName; // always the authenticated account, never a name sent by the tray
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    switch (m.type) {
      case 'getStatus': s.send(this.status()); break;
      case 'privacyAck':
        if (typeof m.noticeVersion === 'number') this.send({ type: 'privacyAck', userName, lang: str(m.lang, 8), noticeVersion: m.noticeVersion });
        break;
      case 'chatSend': {
        const att = m.attachment as { name?: unknown; mime?: unknown; dataB64?: unknown } | null | undefined;
        const msg: DeviceToServer = {
          type: 'chatSend', userName, ticketId: typeof m.ticketId === 'number' ? m.ticketId : null, body: str(m.body, 4000), lang: str(m.lang, 8),
          attachment: att && (att.mime === 'image/png' || att.mime === 'image/jpeg') && typeof att.dataB64 === 'string' ? { name: str(att.name, 200), mime: att.mime, dataB64: att.dataB64 } : null,
        };
        const parsed = DeviceToServerSchema.safeParse(msg);
        const ok = parsed.success && this.send(parsed.data);
        s.send({ type: 'sendResult', ref: m.ref ?? null, ok, error: ok ? null : parsed.success ? 'offline' : 'invalid' });
        break;
      }
      case 'chatSync': this.send({ type: 'chatSync', userName, sinceId: typeof m.sinceId === 'number' ? Math.max(0, Math.floor(m.sinceId)) : 0 }); break;
      case 'chatRead':
        if (typeof m.ticketId === 'number' && typeof m.upToId === 'number') this.send({ type: 'chatRead', userName, ticketId: m.ticketId, upToId: m.upToId });
        break;
      default: break;
    }
  }

  /** Server messages for employees: per-user ones go only to that user's authenticated trays. */
  private toTrays(msg: ServerToDevice) {
    if (!this.trays) return;
    switch (msg.type) {
      case 'notify': case 'chat':
        for (const t of this.trays.forUser(msg.userName)) t.send(msg);
        break;
      case 'announcement': this.trays.broadcast(msg); break;
      case 'session': {
        const key = msg.kind;
        if (msg.active) this.remoteSessions.set(key, msg); else this.remoteSessions.delete(key);
        this.trays.broadcast(msg);
        break;
      }
      default: break;
    }
  }

  /** Windows users with a connected tray (for the server: who is at the PC). */
  trayUsers(): string[] { return [...new Set([...(this.trays?.sessions ?? [])].map((s) => s.userName))]; }

  async stop(): Promise<void> {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    this.ws?.terminate();
    await this.trays?.stop();
  }
}
