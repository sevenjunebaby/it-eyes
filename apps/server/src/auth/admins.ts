import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import type { DB } from '../db/db.js';
import type { Audit } from '../audit.js';
import type { Sealer } from '../keystore.js';
import { getSettings } from '../settings.js';
import { base32Encode, newTotpSecret, otpauthUri, verifyTotp } from './totp.js';

// OWASP-recommended Argon2id parameters (m=19 MiB, t=2, p=1) — the library defaults; set explicitly.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 /* Argon2id */ } as const;
let dummyHash: Promise<string> | null = null;

export const MIN_PASSWORD_LENGTH = 14;
const SESSION_IDLE_MS = 30 * 60_000;
const SESSION_MAX_MS = 12 * 3600_000;

export function passwordProblems(pw: string, username: string): string[] {
  const p: string[] = [];
  if (pw.length < MIN_PASSWORD_LENGTH) p.push(`at least ${MIN_PASSWORD_LENGTH} characters`);
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes < 3) p.push('at least 3 of: lowercase, uppercase, digit, symbol');
  if (pw.toLowerCase().includes(username.toLowerCase())) p.push('must not contain the username');
  if (/^(.)\1+$/.test(pw)) p.push('must not be one repeated character');
  return p;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    const s = base32Encode(randomBytes(8)).slice(0, 12).toLowerCase();
    return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
  });
}

interface AdminRow {
  id: number; username: string; display_name: string; pw_hash: string; totp_secret_enc: string; totp_last_step: number;
  recovery_hashes: string; cert_fingerprint: string | null; failed_count: number; lock_count: number; locked_until: number; lang: string;
}

export type LoginResult =
  | { ok: true; token: string; admin: { id: number; username: string; displayName: string; lang: string }; expiresAt: number }
  | { ok: false; reason: 'invalid' | 'locked'; lockedUntil?: number };

export class Admins {
  constructor(private db: DB, private sealer: Sealer, private audit: Audit) {}

  async create(username: string, displayName: string, password: string) {
    const problems = passwordProblems(password, username);
    if (problems.length) throw new Error(`Weak password: ${problems.join('; ')}`);
    const secret = newTotpSecret();
    const codes = newRecoveryCodes();
    const pwHash = await argonHash(password, ARGON);
    this.db
      .prepare('INSERT INTO admins(username, display_name, pw_hash, totp_secret_enc, recovery_hashes, created_at) VALUES (?,?,?,?,?,?)')
      .run(username, displayName, pwHash, this.sealer.seal(secret), JSON.stringify(codes.map(sha256)), Date.now());
    this.audit.log('system', 'admin.created', username, { displayName });
    const b32 = base32Encode(secret);
    return { totpSecret: b32, otpauth: otpauthUri(b32, username), recoveryCodes: codes };
  }

  setCertFingerprint(username: string, fp: string): void {
    const r = this.db.prepare('UPDATE admins SET cert_fingerprint = ? WHERE username = ?').run(fp, username);
    if (!r.changes) throw new Error('no such admin');
    this.audit.log('system', 'admin.cert_issued', username, { fingerprint: fp });
  }

  byCertFingerprint(fp: string): AdminRow | undefined {
    return this.db.prepare('SELECT * FROM admins WHERE cert_fingerprint = ?').get(fp) as AdminRow | undefined;
  }

  get(username: string): AdminRow | undefined {
    return this.db.prepare('SELECT * FROM admins WHERE username = ?').get(username) as AdminRow | undefined;
  }

  firstDisplayName(): string {
    const r = this.db.prepare('SELECT display_name FROM admins ORDER BY id LIMIT 1').get() as { display_name: string } | undefined;
    return r?.display_name ?? 'IT';
  }

  unlock(username: string): void {
    this.db.prepare('UPDATE admins SET failed_count = 0, locked_until = 0 WHERE username = ?').run(username);
    this.audit.log('system', 'admin.unlocked', username);
  }

  /**
   * Password + TOTP (or one recovery code). The admin cert used for this connection must belong to the same admin.
   * Locks after N failures; each further lock doubles in length.
   */
  async login(username: string, password: string, code: string, certFp: string, ip: string, now = Date.now()): Promise<LoginResult> {
    const s = getSettings(this.db).lockout;
    const a = this.get(username);
    if (!a) {
      dummyHash ??= argonHash('dummy-password-for-timing', ARGON);
      await argonVerify(await dummyHash, password).catch(() => false);
      this.audit.log(`ip:${ip}`, 'admin.login_failed', username, { reason: 'unknown_user' });
      return { ok: false, reason: 'invalid' };
    }
    if (a.locked_until > now) {
      this.audit.log(`ip:${ip}`, 'admin.login_blocked', username, { lockedUntil: a.locked_until });
      return { ok: false, reason: 'locked', lockedUntil: a.locked_until };
    }
    const pwOk = await argonVerify(a.pw_hash, password).catch(() => false);
    let codeOk = false;
    let totpStepUsed: number | null = null;
    let recoveryLeft: string[] | null = null;
    if (pwOk) {
      if (/^\d{6}$/.test(code)) {
        const step = verifyTotp(this.sealer.open(a.totp_secret_enc), code, now);
        if (step !== null && step > a.totp_last_step) { codeOk = true; totpStepUsed = step; }
      } else {
        const hashes = JSON.parse(a.recovery_hashes) as string[];
        const h = sha256(code.trim().toLowerCase());
        const idx = hashes.findIndex((x) => timingSafeEqual(Buffer.from(x), Buffer.from(h)));
        if (idx >= 0) { codeOk = true; recoveryLeft = hashes.filter((_, i) => i !== idx); }
      }
    }
    const certOk = a.cert_fingerprint !== null && a.cert_fingerprint === certFp;
    if (!pwOk || !codeOk || !certOk) {
      const failed = a.failed_count + 1;
      if (failed >= s.maxFailures) {
        const mins = Math.min(s.baseLockMinutes * 2 ** a.lock_count, s.maxLockMinutes);
        const until = now + mins * 60_000;
        this.db.prepare('UPDATE admins SET failed_count = 0, lock_count = lock_count + 1, locked_until = ? WHERE id = ?').run(until, a.id);
        this.audit.log(`ip:${ip}`, 'admin.locked', username, { minutes: mins });
      } else {
        this.db.prepare('UPDATE admins SET failed_count = ? WHERE id = ?').run(failed, a.id);
      }
      this.audit.log(`ip:${ip}`, 'admin.login_failed', username, { reason: !pwOk ? 'password' : !codeOk ? 'second_factor' : 'certificate' });
      return { ok: false, reason: 'invalid' };
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + SESSION_MAX_MS;
    this.db.transaction(() => {
      this.db.prepare('UPDATE admins SET failed_count = 0, lock_count = 0, locked_until = 0 WHERE id = ?').run(a.id);
      if (totpStepUsed !== null) this.db.prepare('UPDATE admins SET totp_last_step = ? WHERE id = ?').run(totpStepUsed, a.id);
      if (recoveryLeft) this.db.prepare('UPDATE admins SET recovery_hashes = ? WHERE id = ?').run(JSON.stringify(recoveryLeft), a.id);
      this.db
        .prepare('INSERT INTO admin_sessions(admin_id, token_hash, cert_fingerprint, ip, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?,?,?)')
        .run(a.id, sha256(token), certFp, ip, now, now, expiresAt);
    })();
    this.audit.log(a.username, 'admin.login', null, { ip, method: recoveryLeft ? 'recovery_code' : 'totp', recoveryCodesLeft: recoveryLeft?.length });
    return { ok: true, token, expiresAt, admin: { id: a.id, username: a.username, displayName: a.display_name, lang: a.lang } };
  }

  /** Validate a bearer token; it must be presented over the same admin certificate it was issued on. */
  session(token: string, certFp: string, now = Date.now()): { adminId: number; username: string; displayName: string } | null {
    const r = this.db
      .prepare(`SELECT s.id, s.admin_id, s.cert_fingerprint, s.last_used_at, s.expires_at, s.revoked_at, a.username, a.display_name
                FROM admin_sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ?`)
      .get(sha256(token)) as { id: number; admin_id: number; cert_fingerprint: string; last_used_at: number; expires_at: number; revoked_at: number | null; username: string; display_name: string } | undefined;
    if (!r || r.revoked_at || r.expires_at < now || now - r.last_used_at > SESSION_IDLE_MS || r.cert_fingerprint !== certFp) return null;
    this.db.prepare('UPDATE admin_sessions SET last_used_at = ? WHERE id = ?').run(now, r.id);
    return { adminId: r.admin_id, username: r.username, displayName: r.display_name };
  }

  logout(token: string): void {
    this.db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE token_hash = ?').run(Date.now(), sha256(token));
  }
}
