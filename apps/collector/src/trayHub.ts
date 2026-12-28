import net from 'node:net';
import { promises as fs } from 'node:fs';
import {
  MAX_PIPE_FRAME, PIPE_AUTH_VERSION, SecureChannel, ensureUserKey, newNonce, onLines, prepareSessionsDir, proof, proofOk, validUserName,
} from '@it-eyes/node-common';
import { RateLimit } from './rateLimit.js';

export interface TraySession { userName: string; send: (msg: unknown) => void; close: () => void }

export interface TrayHubOptions {
  pipePath: string;
  sessionsDir: string;
  onMessage: (s: TraySession, msg: Record<string, unknown>) => void;
  onAuthenticated: (s: TraySession) => void;
  log: (m: string) => void;
}

/**
 * Local pipe server for tray apps. Each connection must complete the mutual HMAC handshake (see node-common/pipeAuth)
 * before anything is exchanged; afterwards all frames are encrypted. A session is bound to exactly one Windows account.
 */
export class TrayHub {
  private server: net.Server | null = null;
  private sockets = new Set<net.Socket>();
  readonly sessions = new Set<TraySession>();
  private helloLimit = new RateLimit(30, 60_000);

  constructor(private o: TrayHubOptions) {}

  async start(): Promise<void> {
    await prepareSessionsDir(this.o.sessionsDir);
    if (process.platform !== 'win32') await fs.rm(this.o.pipePath, { force: true });
    this.server = net.createServer((sock) => this.accept(sock));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      // Open to all local users so a normal (non-admin) tray can connect; access is controlled by the handshake.
      this.server!.listen({ path: this.o.pipePath, readableAll: true, writableAll: true }, () => resolve());
    });
  }

  forUser(userName: string): TraySession[] {
    const u = userName.toLowerCase();
    return [...this.sessions].filter((s) => s.userName.toLowerCase() === u);
  }

  broadcast(msg: unknown) { for (const s of this.sessions) s.send(msg); }

  private accept(sock: net.Socket) {
    if (this.sockets.size >= 32) { sock.destroy(); return; }
    this.sockets.add(sock);
    sock.on('close', () => this.sockets.delete(sock));
    sock.on('error', () => sock.destroy());
    const handshakeTimer = setTimeout(() => sock.destroy(), 10_000);

    let phase: 'hello' | 'auth' | 'open' = 'hello';
    let userName = '';
    let nt = '';
    let nc = '';
    let key = '';
    let channel: SecureChannel | null = null;
    let session: TraySession | null = null;

    onLines(sock, MAX_PIPE_FRAME, (line) => {
      void (async () => {
        try {
          if (phase === 'hello') {
            phase = 'auth';
            const m = JSON.parse(line) as { t?: string; v?: number; user?: unknown; nt?: unknown };
            if (m.t !== 'hello' || m.v !== PIPE_AUTH_VERSION || typeof m.user !== 'string' || !validUserName(m.user) || typeof m.nt !== 'string' || !/^[a-f0-9]{64}$/.test(m.nt)) throw new Error('bad hello');
            if (!this.helloLimit.take(m.user.toLowerCase())) throw new Error('too many attempts');
            userName = m.user; nt = m.nt; nc = newNonce();
            key = await ensureUserKey(userName, this.o.sessionsDir);
            sock.write(JSON.stringify({ t: 'challenge', nc, proof: proof(key, 'collector', nt, nc) }) + '\n');
          } else if (phase === 'auth') {
            const m = JSON.parse(line) as { t?: string; proof?: unknown };
            if (m.t !== 'auth' || !proofOk(proof(key, 'tray', nc, nt), m.proof)) throw new Error('authentication failed');
            phase = 'open';
            clearTimeout(handshakeTimer);
            channel = new SecureChannel(key, nt, nc, 'collector');
            const ch = channel;
            session = {
              userName,
              send: (msg) => { if (!sock.destroyed) sock.write(ch.seal(msg) + '\n'); },
              close: () => sock.destroy(),
            };
            this.sessions.add(session);
            sock.on('close', () => this.sessions.delete(session!));
            this.o.log(`tray connected for ${userName}`);
            this.o.onAuthenticated(session);
          } else {
            const msg = channel!.open(line);
            if (msg && typeof msg === 'object') this.o.onMessage(session!, msg as Record<string, unknown>);
          }
        } catch (e) {
          this.o.log(`tray connection refused: ${(e as Error).message}`);
          sock.destroy();
        }
      })();
    });
  }

  async stop() {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
