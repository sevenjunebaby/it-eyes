import { createCipheriv, randomBytes } from 'node:crypto';

/**
 * MeshCentral 1.3.3 cookie format (meshcentral.js encodeCookie): AES-256-GCM with the first 32 bytes of the
 * 80-byte LoginCookieEncryptionKey; base64(iv12 | tag16 | ciphertext) with '+' -> '@' and '/' -> '$'; adds `time` (seconds).
 */
export function encodeMeshCookie(o: Record<string, unknown>, key: Buffer): string {
  if (key.length !== 80) throw new Error('MeshCentral cookie key must be 80 bytes');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key.subarray(0, 32), iv);
  const ct = Buffer.concat([c.update(JSON.stringify({ ...o, time: Math.floor(Date.now() / 1000) }), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64').replace(/\+/g, '@').replace(/\//g, '$');
}

/** Control-channel cookie (webserver.js: { userid, domainid }), valid 60 minutes for the WebSocket handshake. */
export const controlCookie = (key: Buffer, username: string) => encodeMeshCookie({ userid: `user//${username.toLowerCase()}`, domainid: '' }, key);

/**
 * One-time web login token (webserver.js ?login=: { u, a: 3 }). `once` makes MeshCentral refuse it a second time;
 * `expire` (absolute ms) limits it to two minutes.
 */
export const loginToken = (key: Buffer, username: string) =>
  encodeMeshCookie({ u: `user//${username.toLowerCase()}`, a: 3, once: randomBytes(12).toString('hex'), expire: Date.now() + 120_000 }, key);
