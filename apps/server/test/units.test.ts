import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, verifyTotp } from '../src/auth/totp.js';
import { passwordProblems } from '../src/auth/admins.js';
import { NetGuard } from '../src/http/netguard.js';
import { openDb } from '../src/db/db.js';
import { Audit } from '../src/audit.js';
import { Sealer } from '../src/keystore.js';
import { randomBytes } from 'node:crypto';

describe('TOTP (RFC 6238 test vectors, SHA-1)', () => {
  const secret = Buffer.from('12345678901234567890');
  const vectors: Array<[number, string]> = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']];
  it.each(vectors)('t=%i', (t, code) => expect(hotp(secret, Math.floor(t / 30), 8)).toBe(code));
  it('verifies within window and rejects outside', () => {
    const now = 1_700_000_000_000;
    const code = hotp(secret, Math.floor(now / 30000));
    expect(verifyTotp(secret, code, now)).toBe(Math.floor(now / 30000));
    expect(verifyTotp(secret, code, now + 30_000)).not.toBeNull();
    expect(verifyTotp(secret, code, now + 90_000)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
  });
  it('base32 round trip', () => { const b = randomBytes(20); expect(base32Decode(base32Encode(b)).equals(b)).toBe(true); });
});

describe('password policy', () => {
  it('rejects weak', () => {
    expect(passwordProblems('short1A!', 'saif').length).toBeGreaterThan(0);
    expect(passwordProblems('alllowercaseletters', 'saif').length).toBeGreaterThan(0);
    expect(passwordProblems('Saif-is-the-admin-2026', 'saif')).toContain('must not contain the username');
  });
  it('accepts strong', () => expect(passwordProblems('Correct-Horse-Battery-9', 'saif')).toEqual([]));
});

describe('NetGuard', () => {
  const g = new NetGuard(['192.168.1.0/24', '127.0.0.0/8', '::1/128']);
  it('allows LAN', () => { expect(g.allowed('192.168.1.40')).toBe(true); expect(g.allowed('::ffff:192.168.1.40')).toBe(true); expect(g.allowed('::1')).toBe(true); });
  it('blocks others', () => { expect(g.allowed('8.8.8.8')).toBe(false); expect(g.allowed('192.168.2.1')).toBe(false); expect(g.allowed(undefined)).toBe(false); });
});

describe('Sealer', () => {
  it('round trips and detects tampering', () => {
    const s = new Sealer(randomBytes(32));
    const v = s.seal(Buffer.from('secret'));
    expect(s.open(v).toString()).toBe('secret');
    const parts = v.split('.'); parts[3] = Buffer.from('xxxxxx').toString('base64');
    expect(() => s.open(parts.join('.'))).toThrow();
  });
});

describe('audit chain', () => {
  it('detects edits and survives pruning', () => {
    const db = openDb(':memory:');
    const a = new Audit(db);
    for (let i = 0; i < 5; i++) a.log('tester', 'x', String(i));
    expect(a.verify()).toBeNull();
    db.prepare(`UPDATE audit_log SET ts = ts - 1000 WHERE id <= 2`).run();
    expect(a.verify()).toBe(1); // tampered
    db.prepare(`UPDATE audit_log SET ts = ts + 1000 WHERE id <= 2`).run();
    expect(a.verify()).toBeNull();
    // prune the first two rows: chain must stay verifiable
    const cutoff = (db.prepare('SELECT ts FROM audit_log WHERE id = 3').get() as { ts: number }).ts;
    db.prepare('UPDATE audit_log SET ts = 0 WHERE id <= 2').run(); // make them old (breaks hashes of 1-2 only)
    db.prepare(`UPDATE audit_log SET hash = hash WHERE 0`).run();
    expect(a.prune(cutoff)).toBe(2);
    expect(a.verify()).toBeNull();
    a.log('tester', 'after');
    expect(a.verify()).toBeNull();
  });
});

import { runRetention } from '../src/retention.js';
describe('retention', () => {
  it('rolls up hours and deletes old raw metrics', () => {
    const db = openDb(':memory:');
    const audit = new Audit(db);
    db.prepare(`INSERT INTO devices(id, hostname, status, cert_fingerprint, enrolled_at) VALUES ('d1','pc1','approved','fp',0)`).run();
    const now = Date.UTC(2026, 11, 28, 12, 30);
    const ins = db.prepare(`INSERT INTO metric_samples VALUES ('d1', ?, ?, 50, 20, '[]')`);
    ins.run(now - 10 * 86_400_000, 10);          // older than 7 days -> deleted
    ins.run(now - 3600_000 - 60_000, 20);         // previous hour -> rolled up, kept
    ins.run(now - 3600_000 - 120_000, 40);
    const r = runRetention(db, audit, now);
    expect(r.raw).toBe(1);
    const h = db.prepare('SELECT cpu_avg, cpu_max, samples FROM metric_hourly').all();
    expect(h).toEqual([{ cpu_avg: 30, cpu_max: 40, samples: 2 }]);
    expect((db.prepare('SELECT COUNT(*) n FROM metric_samples').get() as { n: number }).n).toBe(2);
  });
});
