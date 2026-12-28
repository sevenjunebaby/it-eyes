import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { createCsr, readSecret, writeSecret, lockDownDir } from '@it-eyes/node-common';
import { PROTOCOL_VERSION, PRIVACY_NOTICE_VERSION, ServerToDeviceSchema, type DeviceToServer, type EnrollResponse } from '@it-eyes/shared';
import { CpuMeter, metrics, software, systemInfo } from './probes/probes.js';

export interface EnrollBundle { kind: 'it-eyes-enroll'; version: 1; serverUrl: string; caPem: string; enrollToken: string }
interface Identity { deviceId: string; certPem: string; keyPem: string; serverUrl: string; caPem: string }
interface Pending { requestId: string; pollSecret: string; keyPem: string; fingerprint: string; serverUrl: string; caPem: string }

export type CollectorState = 'unconfigured' | 'enrolling' | 'pending' | 'rejected' | 'connecting' | 'connected' | 'disconnected';

export interface TrayStatus { type: 'status'; state: CollectorState; hostname: string; fingerprint: string | null; adminName: string | null; noticeVersion: number }

export interface CollectorOptions {
  dataDir: string;
  pipePath: string;
  pollMs?: number;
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
  private pipe: net.Server | null = null;
  private pipeClients = new Set<net.Socket>();
  private stopped = false;
  private backoff = 1000;
  private cpu = new CpuMeter();
  private o: Required<CollectorOptions>;

  constructor(opts: CollectorOptions) {
    super();
    this.o = { pollMs: 30_000, softwareEveryMs: 6 * 3600_000, systemEveryMs: 10 * 60_000, log: (m) => console.log(`[collector] ${m}`), ...opts };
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

  private send(m: DeviceToServer) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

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
        void tick();
        void sw();
        loops.push(setInterval(tick, interval * 1000), setInterval(sys, this.o.systemEveryMs), setInterval(sw, this.o.softwareEveryMs));
      } else if (msg.type === 'error') this.o.log(`server error: ${msg.code} ${msg.message}`);
    });
    ws.on('unexpected-response', (_req, res) => {
      this.o.log(`server refused connection: HTTP ${res.statusCode}`);
      if (res.statusCode === 403) this.emit('revoked');
    });
    ws.on('close', (code, reason) => {
      loops.forEach(clearInterval);
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      this.o.log(`disconnected (${code} ${reason.toString()}); retry in ${this.backoff / 1000}s`);
      this.setState('disconnected');
      this.timers.push(setTimeout(() => this.connect(id), this.backoff));
      this.backoff = Math.min(this.backoff * 2, 5 * 60_000);
    });
    ws.on('error', (e) => this.o.log(`ws error: ${e.message}`));
  }

  // --- Local pipe for the tray app (newline-delimited JSON) ---
  private status(): TrayStatus {
    return { type: 'status', state: this.state, hostname: os.hostname(), fingerprint: this.fingerprint, adminName: this.adminName, noticeVersion: PRIVACY_NOTICE_VERSION };
  }
  private broadcastStatus() { const s = JSON.stringify(this.status()) + '\n'; for (const c of this.pipeClients) c.write(s); }

  private async startPipe(): Promise<void> {
    if (process.platform !== 'win32') await fs.rm(this.o.pipePath, { force: true });
    this.pipe = net.createServer((sock) => {
      if (this.pipeClients.size > 20) { sock.destroy(); return; }
      this.pipeClients.add(sock);
      sock.setEncoding('utf8');
      let buf = '';
      sock.on('data', (chunk: string) => {
        buf += chunk;
        if (buf.length > 64 * 1024) { sock.destroy(); return; }
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          this.onTrayMessage(sock, line);
        }
      });
      sock.on('close', () => this.pipeClients.delete(sock));
      sock.on('error', () => sock.destroy());
      sock.write(JSON.stringify(this.status()) + '\n');
    });
    await new Promise<void>((resolve, reject) => { this.pipe!.once('error', reject); // readableAll/writableAll: the tray runs as a normal user, the Collector as SYSTEM/admin.
      // Without them Windows gives non-admin users read-only access and the tray cannot connect.
      // Any local process can therefore talk to this pipe: it only carries status and the privacy acknowledgement.
      // Phase 2 adds per-session authentication before chat goes through it.
      this.pipe!.listen({ path: this.o.pipePath, readableAll: true, writableAll: true }, () => resolve()); });
  }

  private onTrayMessage(sock: net.Socket, line: string) {
    let m: { type?: string; userName?: unknown; lang?: unknown; noticeVersion?: unknown };
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'getStatus') sock.write(JSON.stringify(this.status()) + '\n');
    else if (m.type === 'privacyAck' && typeof m.userName === 'string' && typeof m.lang === 'string' && typeof m.noticeVersion === 'number') {
      this.send({ type: 'privacyAck', userName: m.userName.slice(0, 256), lang: m.lang.slice(0, 8), noticeVersion: m.noticeVersion });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    this.ws?.terminate();
    for (const c of this.pipeClients) c.destroy();
    await new Promise<void>((r) => (this.pipe ? this.pipe.close(() => r()) : r()));
  }
}
