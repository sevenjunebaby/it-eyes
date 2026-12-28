import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { MAX_PIPE_FRAME, onLines } from './lineSocket.js';
import { PIPE_AUTH_VERSION, SecureChannel, currentAccount, newNonce, proof, proofOk, readUserKey, sessionsDir } from './pipeAuth.js';

export function defaultPipePath(): string {
  if (process.env.ITEYES_PIPE) return process.env.ITEYES_PIPE;
  return process.platform === 'win32' ? '\\\\.\\pipe\\it-eyes-collector' : path.join(os.tmpdir(), 'it-eyes-collector.sock');
}

export interface TrayClientEvents {
  message: [Record<string, unknown>];
  up: [];
  down: [string];
}

/**
 * Tray side of the Collector pipe. Authenticates both ways (see pipeAuth.ts), then exchanges encrypted frames.
 * Reconnects every 5 s. If the other end cannot prove it knows our key, it is not the real Collector and we disconnect.
 */
export class TrayClient extends EventEmitter<TrayClientEvents> {
  private sock: net.Socket | null = null;
  private channel: SecureChannel | null = null;
  private stopped = false;
  private retry: NodeJS.Timeout | null = null;
  constructor(private opts: { pipePath?: string; sessionsDir?: string; account?: string; retryMs?: number } = {}) { super(); }

  get account() { return this.opts.account ?? currentAccount(); }
  get connected() { return !!this.channel && !!this.sock && !this.sock.destroyed; }

  start() {
    if (this.stopped) return;
    const s = net.connect(this.opts.pipePath ?? defaultPipePath());
    this.sock = s;
    this.channel = null;
    const user = this.account;
    const nt = newNonce();
    let phase: 'challenge' | 'open' = 'challenge';
    let lastError = 'disconnected';
    s.on('connect', () => s.write(JSON.stringify({ t: 'hello', v: PIPE_AUTH_VERSION, user, nt }) + '\n'));
    onLines(s, MAX_PIPE_FRAME, (line) => {
      void (async () => {
        try {
          if (phase === 'challenge') {
            const m = JSON.parse(line) as { t?: string; nc?: unknown; proof?: unknown };
            if (m.t !== 'challenge' || typeof m.nc !== 'string' || !/^[a-f0-9]{64}$/.test(m.nc)) throw new Error('bad challenge');
            const key = await readUserKey(user, this.opts.sessionsDir ?? sessionsDir());
            if (!proofOk(proof(key, 'collector', nt, m.nc), m.proof)) throw new Error('the pipe server is not the IT EYES Collector');
            s.write(JSON.stringify({ t: 'auth', proof: proof(key, 'tray', m.nc, nt) }) + '\n');
            this.channel = new SecureChannel(key, nt, m.nc, 'tray');
            phase = 'open';
            this.emit('up');
          } else {
            const msg = this.channel!.open(line);
            if (msg && typeof msg === 'object') this.emit('message', msg as Record<string, unknown>);
          }
        } catch (e) {
          lastError = (e as Error).message;
          s.destroy();
        }
      })();
    });
    s.on('error', (e) => { lastError = e.message; });
    s.on('close', () => {
      this.sock = null; this.channel = null;
      this.emit('down', lastError);
      if (!this.stopped) this.retry = setTimeout(() => this.start(), this.opts.retryMs ?? 5000);
    });
  }

  send(m: object): boolean {
    if (!this.connected) return false;
    this.sock!.write(this.channel!.seal(m) + '\n');
    return true;
  }

  stop() { this.stopped = true; if (this.retry) clearTimeout(this.retry); this.sock?.destroy(); }
}
