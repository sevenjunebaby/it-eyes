import { X509Certificate } from 'node:crypto';
import { EventEmitter } from 'node:events';
import tls from 'node:tls';
import WebSocket from 'ws';

export interface MeshEvent { etype?: string; action?: string; msgid?: number; nodeid?: string; userid?: string; username?: string; msg?: string; [k: string]: unknown }

/**
 * Client for MeshCentral's control.ashx WebSocket (the same JSON protocol meshctrl.js uses).
 * Connects to 127.0.0.1 only and accepts only MeshCentral's own web certificate (pinned by SHA-256).
 */
export class MeshControl extends EventEmitter<{ event: [MeshEvent]; open: []; close: [] }> {
  private ws: WebSocket | null = null;
  private pending = new Map<string, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private seq = 0;
  private stopped = false;
  ready = false;

  constructor(private o: { port: number; certFingerprint256: string; cookie: () => string; key: string }) { super(); }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = `wss://127.0.0.1:${this.o.port}/control.ashx?auth=${encodeURIComponent(this.o.cookie())}&key=${this.o.key}`;
      const opts: WebSocket.ClientOptions = {
        rejectUnauthorized: false, // self-signed; checked by fingerprint below before anything is sent
        handshakeTimeout: 15_000,
      };
      const ws = new WebSocket(url, opts);
      this.ws = ws;
      let settled = false;
      ws.on('upgrade', (res) => {
        const sock = res.socket as tls.TLSSocket;
        const fp = sock.getPeerCertificate().fingerprint256;
        if (fp !== this.o.certFingerprint256) { settled = true; ws.terminate(); reject(new Error('MeshCentral certificate does not match the pinned one')); }
      });
      ws.on('message', (raw) => {
        let m: Record<string, unknown>;
        try { m = JSON.parse(raw.toString()) as Record<string, unknown>; } catch { return; }
        if (m.action === 'close' && m.cause === 'noauth') { if (!settled) { settled = true; reject(new Error('MeshCentral refused the control login')); } return; }
        if (!settled && (m.action === 'serverinfo' || m.action === 'userinfo')) { settled = true; this.ready = true; this.emit('open'); resolve(); }
        const rid = typeof m.responseid === 'string' ? m.responseid : typeof m.tag === 'string' ? m.tag : null;
        if (rid && this.pending.has(rid)) {
          const p = this.pending.get(rid)!; this.pending.delete(rid); clearTimeout(p.timer); p.resolve(m);
          return;
        }
        if (m.action === 'event' && m.event && typeof m.event === 'object') this.emit('event', m.event as MeshEvent);
      });
      ws.on('close', () => {
        this.ready = false;
        for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('MeshCentral connection closed')); }
        this.pending.clear();
        if (!settled) { settled = true; reject(new Error('MeshCentral connection closed')); }
        this.emit('close');
      });
      ws.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
    });
  }

  /** Send an action and wait for the reply carrying our responseid. */
  call(action: string, args: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('MeshCentral not connected'));
    const id = `ie${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MeshCentral ${action} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ action, ...args, responseid: id, tag: id })); // some replies echo `tag`, others `responseid`
    });
  }

  send(action: string, args: Record<string, unknown> = {}) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ action, ...args }));
  }

  close() { this.stopped = true; this.ws?.terminate(); }
  get closed() { return this.stopped; }
}

export function certFingerprint256(pem: string): string {
  return new X509Certificate(pem).fingerprint256;
}
