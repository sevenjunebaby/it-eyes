import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { certFingerprint, issueFromCsr, verifyCsr, type CaBundle } from '@it-eyes/node-common';
import type { EnrollResponse, PendingEnrollment } from '@it-eyes/shared';
import type { DB } from '../db/db.js';
import type { Audit } from '../audit.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const DEVICE_CERT_DAYS = 3 * 365;
const MAX_PENDING = 200;

export class Enrollment {
  constructor(private db: DB, private ca: CaBundle, private audit: Audit) {}

  createToken(maxUses: number, days: number, label: string | null, actor: string): string {
    const token = randomBytes(24).toString('base64url');
    this.db
      .prepare('INSERT INTO enrollment_tokens(token_hash, label, max_uses, expires_at, created_at) VALUES (?,?,?,?,?)')
      .run(sha256(token), label, maxUses, Date.now() + days * 86_400_000, Date.now());
    this.audit.log(actor, 'enroll.token_created', label, { maxUses, days });
    return token;
  }

  /** A PC asks to join. Nothing is trusted until the admin approves it. */
  async request(enrollToken: string, csrPem: string, hostname: string, ip: string): Promise<EnrollResponse> {
    const tok = this.db.prepare('SELECT * FROM enrollment_tokens WHERE token_hash = ?').get(sha256(enrollToken)) as
      | { id: number; max_uses: number; used_count: number; expires_at: number } | undefined;
    if (!tok || tok.expires_at < Date.now() || tok.used_count >= tok.max_uses) {
      this.audit.log(`ip:${ip}`, 'enroll.rejected_token', hostname);
      throw new EnrollError(403, 'invalid or expired enrollment token');
    }
    const pending = (this.db.prepare(`SELECT COUNT(*) n FROM enrollment_requests WHERE status = 'pending'`).get() as { n: number }).n;
    if (pending >= MAX_PENDING) throw new EnrollError(429, 'too many pending requests');
    let fingerprint: string;
    try { ({ fingerprint } = await verifyCsr(csrPem)); } catch (e) { throw new EnrollError(400, (e as Error).message); }
    const id = randomUUID();
    const pollSecret = randomBytes(24).toString('base64url');
    this.db.transaction(() => {
      this.db.prepare('UPDATE enrollment_tokens SET used_count = used_count + 1 WHERE id = ?').run(tok.id);
      this.db
        .prepare(`INSERT INTO enrollment_requests(id, token_id, poll_secret_hash, hostname, ip, csr_pem, key_fingerprint, status, created_at) VALUES (?,?,?,?,?,?,?, 'pending', ?)`)
        .run(id, tok.id, sha256(pollSecret), hostname, ip, csrPem, fingerprint, Date.now());
    })();
    this.audit.log(`ip:${ip}`, 'enroll.requested', hostname, { requestId: id, fingerprint });
    return { status: 'pending', requestId: id, pollSecret };
  }

  poll(requestId: string, pollSecret: string): EnrollResponse {
    const r = this.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(requestId) as
      | { id: string; poll_secret_hash: string; status: string; cert_pem: string | null; device_id: string | null } | undefined;
    if (!r || !timingSafeEqual(Buffer.from(r.poll_secret_hash), Buffer.from(sha256(pollSecret)))) throw new EnrollError(404, 'unknown request');
    if (r.status === 'pending') return { status: 'pending', requestId, pollSecret };
    if (r.status === 'rejected') return { status: 'rejected' };
    if ((r.status === 'approved' || r.status === 'collected') && r.cert_pem && r.device_id) {
      this.db.prepare(`UPDATE enrollment_requests SET status = 'collected' WHERE id = ?`).run(requestId);
      return { status: 'approved', certPem: r.cert_pem, deviceId: r.device_id };
    }
    throw new EnrollError(500, 'inconsistent request');
  }

  listPending(): PendingEnrollment[] {
    return (this.db.prepare(`SELECT id, hostname, ip, created_at, key_fingerprint FROM enrollment_requests WHERE status = 'pending' ORDER BY created_at`).all() as Array<{
      id: string; hostname: string; ip: string; created_at: number; key_fingerprint: string;
    }>).map((r) => ({ requestId: r.id, hostname: r.hostname, ip: r.ip, createdAt: r.created_at, certFingerprint: r.key_fingerprint }));
  }

  async approve(requestId: string, actor: string): Promise<string> {
    const r = this.db.prepare(`SELECT * FROM enrollment_requests WHERE id = ? AND status = 'pending'`).get(requestId) as
      | { id: string; hostname: string; csr_pem: string; key_fingerprint: string } | undefined;
    if (!r) throw new EnrollError(404, 'no such pending request');
    const deviceId = randomUUID();
    const certPem = await issueFromCsr(this.ca, r.csr_pem, deviceId, DEVICE_CERT_DAYS);
    const fp = certFingerprint(certPem);
    this.db.transaction(() => {
      // Re-enrolling a PC with the same hostname: the old record is revoked, history is kept.
      this.db.prepare(`UPDATE devices SET status = 'revoked', revoked_at = ? WHERE hostname = ? COLLATE NOCASE AND status = 'approved'`).run(Date.now(), r.hostname);
      this.db.prepare(`INSERT INTO devices(id, hostname, status, cert_fingerprint, enrolled_at) VALUES (?,?, 'approved', ?, ?)`).run(deviceId, r.hostname, fp, Date.now());
      this.db.prepare(`UPDATE enrollment_requests SET status = 'approved', device_id = ?, cert_pem = ?, decided_at = ? WHERE id = ?`).run(deviceId, certPem, Date.now(), requestId);
    })();
    this.audit.log(actor, 'enroll.approved', r.hostname, { requestId, deviceId, keyFingerprint: r.key_fingerprint, certFingerprint: fp });
    return deviceId;
  }

  reject(requestId: string, actor: string): void {
    const r = this.db.prepare(`UPDATE enrollment_requests SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending'`).run(Date.now(), requestId);
    if (!r.changes) throw new EnrollError(404, 'no such pending request');
    this.audit.log(actor, 'enroll.rejected', requestId);
  }
}

export class EnrollError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
