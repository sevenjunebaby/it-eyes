import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export function pipePath(): string {
  if (process.env.ITEYES_PIPE) return process.env.ITEYES_PIPE;
  return process.platform === 'win32' ? '\\\\.\\pipe\\it-eyes-collector' : path.join(os.tmpdir(), 'it-eyes-collector.sock');
}

export interface CollectorStatus { type: 'status'; state: string; hostname: string; fingerprint: string | null; adminName: string | null; noticeVersion: number }

/** Connects to the local Collector service and keeps reconnecting. Emits 'status' and 'down'. */
export class CollectorLink extends EventEmitter {
  private sock: net.Socket | null = null;
  private stopped = false;
  constructor(private path = pipePath()) { super(); }

  start() {
    if (this.stopped) return;
    const s = net.connect(this.path);
    this.sock = s;
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try { const m = JSON.parse(line) as CollectorStatus; if (m.type === 'status') this.emit('status', m); } catch { /* ignore */ }
      }
    });
    s.on('error', () => { /* close follows */ });
    s.on('close', () => { this.sock = null; this.emit('down'); if (!this.stopped) setTimeout(() => this.start(), 5000); });
  }

  send(m: object): boolean {
    if (!this.sock || this.sock.destroyed) return false;
    this.sock.write(JSON.stringify(m) + '\n');
    return true;
  }

  stop() { this.stopped = true; this.sock?.destroy(); }
}
