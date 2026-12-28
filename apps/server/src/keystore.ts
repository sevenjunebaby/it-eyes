import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import path from 'node:path';
import { readSecret, writeSecret, type CaBundle } from '@it-eyes/node-common';

/** Paths of secret files inside the server data dir. */
export function secretPaths(dataDir: string) {
  const s = path.join(dataDir, 'secrets');
  return {
    dir: s,
    masterKey: path.join(s, 'master.key'),
    caKey: path.join(s, 'ca.key'),
    serverKey: path.join(s, 'server.key'),
    caCert: path.join(dataDir, 'ca.crt'),
    serverCert: path.join(dataDir, 'server.crt'),
  };
}

/** AES-256-GCM with the server master key, for secrets stored in the DB (TOTP seeds). */
export class Sealer {
  constructor(private key: Buffer) {
    if (key.length !== 32) throw new Error('master key must be 32 bytes');
  }
  seal(plain: Buffer): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
  }
  open(sealed: string): Buffer {
    const [v, iv, tag, ct] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad sealed value');
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]);
  }
}

export async function loadMasterKey(dataDir: string): Promise<Buffer> {
  const p = secretPaths(dataDir).masterKey;
  const v = await readSecret(p);
  if (!v) throw new Error(`Master key missing (${p}). Run "init" first.`);
  return Buffer.from(v, 'base64');
}

export async function createMasterKey(dataDir: string): Promise<void> {
  await writeSecret(secretPaths(dataDir).masterKey, randomBytes(32).toString('base64'));
}

export async function loadCa(dataDir: string, readCert: (p: string) => Promise<string>): Promise<CaBundle> {
  const p = secretPaths(dataDir);
  const key = await readSecret(p.caKey);
  if (!key) throw new Error('CA key missing. Run "init" first.');
  return { certPem: await readCert(p.caCert), privateKeyPem: key };
}
