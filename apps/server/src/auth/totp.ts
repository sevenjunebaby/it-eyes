import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('invalid base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const TOTP_STEP_SEC = 30;

/** RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s) — what Google/Microsoft Authenticator, Aegis, etc. use by default. */
export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const off = h[h.length - 1]! & 0x0f;
  const code = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return (code % 10 ** digits).toString().padStart(digits, '0');
}

export function totpStep(nowMs: number): number { return Math.floor(nowMs / 1000 / TOTP_STEP_SEC); }

/**
 * Verify a 6-digit code within ±window steps. Returns the matched step, or null.
 * The caller must reject steps <= the last accepted one (replay protection).
 */
export function verifyTotp(secret: Buffer, code: string, nowMs: number, window = 1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(nowMs);
  let matched: number | null = null;
  for (let s = now - window; s <= now + window; s++) {
    const a = Buffer.from(hotp(secret, s));
    if (timingSafeEqual(a, Buffer.from(code)) && matched === null) matched = s;
  }
  return matched;
}

export function newTotpSecret(): Buffer { return randomBytes(20); }

export function otpauthUri(secretB32: string, account: string, issuer = 'IT EYES'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
