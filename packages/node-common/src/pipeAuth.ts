import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Mutual authentication between the Collector (SYSTEM service) and the tray app (employee session) over the local pipe.
 *
 * The Collector keeps one random key per Windows user in a file that only that user (plus SYSTEM and Administrators)
 * can read. Both sides prove knowledge of the key with HMAC challenge-response:
 *  - another non-admin user cannot read the key, so cannot pretend to be the employee;
 *  - a fake pipe server (started while the service is down) cannot answer the tray's challenge, so the tray refuses it.
 * The key itself never travels over the pipe.
 */
export const PIPE_AUTH_VERSION = 1;

export function sessionsDir(): string {
  if (process.env.ITEYES_SESSIONS_DIR) return process.env.ITEYES_SESSIONS_DIR;
  return process.platform === 'win32' ? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'IT EYES', 'sessions') : path.join(os.tmpdir(), 'it-eyes-sessions');
}

/** DOMAIN\user or user; letters, digits and a few safe symbols only. */
export function validUserName(u: string): boolean {
  return /^([A-Za-z0-9._ -]{1,64}\\)?[A-Za-z0-9._ $-]{1,64}$/.test(u);
}

export function keyFileName(userName: string): string {
  const safe = userName.toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 60);
  const h = createHash('sha256').update(userName.toLowerCase()).digest('hex').slice(0, 12);
  return `${safe}-${h}.key`;
}

export const newNonce = () => randomBytes(32).toString('hex');

export function proof(keyHex: string, role: 'tray' | 'collector', a: string, b: string): string {
  return createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`iteyes-pipe-v${PIPE_AUTH_VERSION}|${role}|${a}|${b}`).digest('hex');
}

export function proofOk(expected: string, got: unknown): boolean {
  if (typeof got !== 'string' || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}

function icacls(args: string[]): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile('icacls.exe', args, { windowsHide: true }, (err, _o, stderr) => (err ? reject(new Error(`icacls ${args[0]}: ${stderr || err.message}`)) : resolve())),
  );
}

/** Collector side: the sessions folder. Users may only traverse/read it; files carry their own ACL. */
export async function prepareSessionsDir(dir = sessionsDir()): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  if (process.platform === 'win32') await icacls([dir, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-32-545:(RX)']);
  else await fs.chmod(dir, 0o755);
}

/** Collector side: return the user's key, creating the file (readable by that user only) if needed. */
export async function ensureUserKey(userName: string, dir = sessionsDir()): Promise<string> {
  if (!validUserName(userName)) throw new Error('invalid user name');
  const file = path.join(dir, keyFileName(userName));
  try {
    const k = (await fs.readFile(file, 'utf8')).trim();
    if (/^[a-f0-9]{64}$/.test(k)) return k;
  } catch { /* create below */ }
  const key = randomBytes(32).toString('hex');
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, key, { mode: 0o600 });
  if (process.platform === 'win32') {
    // Grant read to exactly this account (icacls resolves the name; it fails for unknown accounts).
    await icacls([tmp, '/inheritance:r', '/grant:r', '*S-1-5-18:F', '*S-1-5-32-544:F', `${userName}:R`]);
  }
  await fs.rename(tmp, file);
  return key;
}

/** Tray side: read our own key. Fails if the file is missing or not readable by us. */
export async function readUserKey(userName: string, dir = sessionsDir()): Promise<string> {
  const k = (await fs.readFile(path.join(dir, keyFileName(userName)), 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(k)) throw new Error('bad key file');
  return k;
}

/**
 * After the handshake, every frame is encrypted and authenticated with keys derived from the user key and both nonces.
 * This also stops a relay: a process that sits between the tray and the Collector (e.g. a second pipe instance)
 * can pass the handshake along but cannot read or change anything afterwards.
 */
import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto';

export class SecureChannel {
  private sendKey: Buffer;
  private recvKey: Buffer;
  private sendSeq = 0n;
  private recvSeq = 0n;
  constructor(keyHex: string, nt: string, nc: string, role: 'tray' | 'collector') {
    const ikm = Buffer.from(keyHex, 'hex');
    const salt = Buffer.from(`${nt}|${nc}`);
    const t2c = Buffer.from(hkdfSync('sha256', ikm, salt, 'iteyes-pipe tray->collector', 32));
    const c2t = Buffer.from(hkdfSync('sha256', ikm, salt, 'iteyes-pipe collector->tray', 32));
    this.sendKey = role === 'tray' ? t2c : c2t;
    this.recvKey = role === 'tray' ? c2t : t2c;
  }
  private iv(seq: bigint) { const b = Buffer.alloc(12); b.writeBigUInt64BE(seq, 4); return b; }
  seal(obj: unknown): string {
    const iv = this.iv(this.sendSeq++);
    const c = createCipheriv('aes-256-gcm', this.sendKey, iv);
    const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return Buffer.concat([c.getAuthTag(), ct]).toString('base64');
  }
  /** Throws on any tampering, replay or reordering (the sequence number is part of the IV). */
  open(line: string): unknown {
    const raw = Buffer.from(line, 'base64');
    if (raw.length < 17) throw new Error('short frame');
    const d = createDecipheriv('aes-256-gcm', this.recvKey, this.iv(this.recvSeq++));
    d.setAuthTag(raw.subarray(0, 16));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(16)), d.final()]).toString('utf8'));
  }
}

/** Windows account of the current process as DOMAIN\user (what icacls and the Collector use). */
export function currentAccount(): string {
  const u = os.userInfo().username;
  const dom = process.platform === 'win32' ? process.env.USERDOMAIN : undefined;
  return dom ? `${dom}\\${u}` : u;
}
