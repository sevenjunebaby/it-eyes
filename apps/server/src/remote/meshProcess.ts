import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { MeshLayout } from './meshConfig.js';

/** Where the MeshCentral package is: next to the bundled server, or in node_modules during development. */
export function findMeshDir(): string | null {
  const candidates = [
    process.env.ITEYES_MESHCENTRAL_DIR,
    path.join(path.dirname(process.execPath), 'node_modules', 'meshcentral'), // installed: <app>\node_modules\meshcentral
    path.join(path.dirname(process.execPath), 'meshcentral'),
    path.resolve(process.cwd(), 'node_modules', 'meshcentral'),
    path.resolve(import.meta.dirname, '..', '..', '..', '..', 'node_modules', 'meshcentral'),
  ].filter((x): x is string => !!x);
  return candidates.find((d) => existsSync(path.join(d, 'meshcentral.js'))) ?? null;
}

function runOnce(l: MeshLayout, args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(l.meshDir, 'meshcentral.js'), '--datapath', l.dataPath, ...args], { cwd: l.meshDir, windowsHide: true, env: meshEnv() });
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const t = setTimeout(() => { p.kill(); reject(new Error(`meshcentral ${args[0]} timed out: ${out.slice(-500)}`)); }, timeoutMs);
    p.on('exit', () => { clearTimeout(t); resolve(out); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}

// MeshCentral must never try to reach npm or the internet from the server.
const meshEnv = () => ({ ...process.env, NODE_OPTIONS: '', npm_config_offline: 'true' });

/**
 * Creates the IT EYES site-admin account through MeshCentral's own command line (documented --createaccount /
 * --adminaccount). Runs only while MeshCentral is stopped, once.
 */
export async function ensureAdminAccount(l: MeshLayout, username: string, pass: string): Promise<void> {
  const marker = path.join(l.dataPath, 'iteyes-admin-created');
  if (existsSync(marker)) return;
  const a = await runOnce(l, ['--createaccount', username, '--pass', pass, '--name', 'IT EYES server']);
  if (!/^Done\.|User already exists/m.test(a)) throw new Error(`could not create MeshCentral account: ${a.slice(-300)}`);
  const b = await runOnce(l, ['--adminaccount', username]);
  if (!/^Done\./m.test(b)) throw new Error(`could not promote MeshCentral account: ${b.slice(-300)}`);
  await fs.writeFile(marker, new Date().toISOString());
}

/** Runs MeshCentral as a child process and restarts it with backoff if it stops. */
export class MeshProcess extends EventEmitter<{ ready: []; exit: [number | null]; log: [string] }> {
  private child: ChildProcess | null = null;
  private stopped = false;
  private backoff = 2000;
  private tail: string[] = [];
  constructor(private l: MeshLayout) { super(); }

  lastLog() { return this.tail.join(''); }

  start() {
    if (this.stopped) return;
    const p = spawn(process.execPath, [path.join(this.l.meshDir, 'meshcentral.js'), '--datapath', this.l.dataPath], { cwd: this.l.meshDir, windowsHide: true, env: meshEnv() });
    this.child = p;
    const onData = (d: Buffer) => {
      const s = d.toString();
      this.tail.push(s); if (this.tail.length > 50) this.tail.shift();
      this.emit('log', s);
      if (/MeshCentral HTTPS server running/i.test(s)) { this.backoff = 2000; this.emit('ready'); }
    };
    p.stdout?.on('data', onData);
    p.stderr?.on('data', onData);
    p.on('exit', (code) => {
      this.child = null;
      this.emit('exit', code);
      if (!this.stopped) { setTimeout(() => this.start(), this.backoff); this.backoff = Math.min(this.backoff * 2, 60_000); }
    });
    p.on('error', (e) => this.emit('log', `spawn error: ${e.message}\n`));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const c = this.child;
    if (!c) return;
    await new Promise<void>((r) => {
      c.once('exit', () => r());
      // Windows: end MeshCentral and anything it started, so its files are released.
      if (process.platform === 'win32' && c.pid) spawn('taskkill.exe', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }).on('error', () => c.kill());
      else c.kill();
      setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } r(); }, 8000);
    });
  }
}
