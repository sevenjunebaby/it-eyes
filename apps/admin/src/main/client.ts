import https from 'node:https';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import WebSocket from 'ws';

export interface Creds { serverUrl: string; caPem: string; certPem: string; keyPem: string }

export class ApiError extends Error { constructor(public status: number, message: string, public body?: unknown) { super(message); } }

/** mTLS HTTPS client for the IT EYES server. Runs only in the Electron main process. */
export class ServerClient {
  token: string | null = null;
  private ws: WebSocket | null = null;
  private wsStop = false;
  constructor(private c: Creds) {}

  private tls() { return { ca: this.c.caPem, cert: this.c.certPem, key: this.c.keyPem, minVersion: 'TLSv1.3' as const }; }

  request<T>(method: string, p: string, body?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const r = https.request(this.c.serverUrl + p, {
        method, ...this.tls(), timeout: 20_000,
        headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = null;
          try { parsed = text ? JSON.parse(text) : null; } catch { /* keep null */ }
          if ((res.statusCode ?? 500) >= 400) return reject(new ApiError(res.statusCode ?? 500, (parsed as { error?: string })?.error ?? text, parsed));
          resolve(parsed as T);
        });
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', reject);
      r.end(data);
    });
  }

  /** Download a file to disk, checking the SHA-256 the server announces in x-sha256. */
  download(p: string, dest: string): Promise<{ sha256: string; version: string | null }> {
    return new Promise((resolve, reject) => {
      const r = https.get(this.c.serverUrl + p, { ...this.tls(), timeout: 60_000, headers: this.token ? { authorization: `Bearer ${this.token}` } : {} }, (res) => {
        if (res.statusCode !== 200) { res.resume(); reject(new ApiError(res.statusCode ?? 500, `HTTP ${res.statusCode}`)); return; }
        const want = String(res.headers['x-sha256'] ?? '');
        const h = createHash('sha256');
        const out = createWriteStream(dest);
        res.on('data', (c: Buffer) => h.update(c));
        res.pipe(out);
        out.on('finish', () => { const got = h.digest('hex'); if (got !== want) reject(new Error('download hash mismatch')); else resolve({ sha256: got, version: (res.headers['x-version'] as string | undefined) ?? null }); });
        res.on('error', reject);
      });
      r.on('timeout', () => r.destroy(new Error('timeout')));
      r.on('error', reject);
    });
  }

  /** Keep a live WebSocket for push updates; reconnect with backoff while logged in. */
  openPush(onMsg: (m: unknown) => void, onState: (connected: boolean) => void, onAuthLost: () => void): void {
    this.wsStop = false;
    let backoff = 1000;
    const connect = () => {
      if (this.wsStop || !this.token) return;
      const ws = new WebSocket(this.c.serverUrl.replace(/^https:/, 'wss:') + '/ws/admin', { ...this.tls(), headers: { authorization: `Bearer ${this.token}` } });
      this.ws = ws;
      ws.on('open', () => { backoff = 1000; onState(true); });
      ws.on('message', (raw) => { try { onMsg(JSON.parse(raw.toString())); } catch { /* ignore */ } });
      ws.on('unexpected-response', (_q, res) => { if (res.statusCode === 401) { this.wsStop = true; onAuthLost(); } });
      ws.on('close', () => { onState(false); if (!this.wsStop) setTimeout(connect, (backoff = Math.min(backoff * 2, 30_000))); });
      ws.on('error', () => { /* close follows */ });
    };
    connect();
  }

  closePush(): void { this.wsStop = true; this.ws?.terminate(); this.ws = null; }
}
