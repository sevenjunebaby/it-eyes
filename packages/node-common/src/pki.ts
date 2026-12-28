import 'reflect-metadata'; // required by @peculiar/x509 v3 (must load first)
import * as x509 from '@peculiar/x509';
import { createHash, randomBytes, X509Certificate, type webcrypto } from 'node:crypto';

type CryptoKey = webcrypto.CryptoKey;
type CryptoKeyPair = webcrypto.CryptoKeyPair;

const crypto = globalThis.crypto as unknown as webcrypto.Crypto;
x509.cryptoProvider.set(crypto as never);

export const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const DAY = 86_400_000;

export interface KeyPairPem { privateKeyPem: string; publicKeyPem: string }

async function exportPem(keys: CryptoKeyPair): Promise<KeyPairPem> {
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  const spki = await crypto.subtle.exportKey('spki', keys.publicKey);
  return {
    privateKeyPem: x509.PemConverter.encode(pkcs8, 'PRIVATE KEY'),
    publicKeyPem: x509.PemConverter.encode(spki, 'PUBLIC KEY'),
  };
}

async function generateKeys(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
}

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const der = x509.PemConverter.decodeFirst(pem);
  return crypto.subtle.importKey('pkcs8', der, ALG, true, ['sign']);
}

function serial(): string {
  const b = randomBytes(16);
  b[0] = b[0]! & 0x7f; // positive
  return b.toString('hex');
}

/** SHA-256 of a SubjectPublicKeyInfo, as AA:BB:… (shown to the admin to compare with the PC). */
export function spkiFingerprint(spkiDer: ArrayBuffer | Uint8Array): string {
  const h = createHash('sha256').update(new Uint8Array(spkiDer)).digest('hex').toUpperCase();
  return h.match(/.{2}/g)!.join(':');
}

/** Same format Node's tls getPeerCertificate().fingerprint256 uses (SHA-256 of the cert DER). */
export function certFingerprint(certPem: string): string {
  return new X509Certificate(certPem).fingerprint256;
}

export interface CaBundle { certPem: string; privateKeyPem: string }

export async function createCa(commonName = 'IT EYES Internal CA', years = 20): Promise<CaBundle> {
  const keys = await generateKeys();
  const now = Date.now();
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serial(),
    name: `CN=${commonName}, O=IT EYES`,
    notBefore: new Date(now - DAY),
    notAfter: new Date(now + years * 365 * DAY),
    signingAlgorithm: ALG,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  });
  const pem = await exportPem(keys);
  return { certPem: cert.toString('pem'), privateKeyPem: pem.privateKeyPem };
}

export type CertKind = 'server' | 'device' | 'admin';

interface IssueOptions {
  ca: CaBundle;
  kind: CertKind;
  commonName: string;
  publicKey: CryptoKey;
  dnsNames?: string[];
  ips?: string[];
  days: number;
}

async function issue(o: IssueOptions): Promise<string> {
  const caCert = new x509.X509Certificate(o.ca.certPem);
  const caKey = await importPrivateKey(o.ca.privateKeyPem);
  const now = Date.now();
  const ext: x509.Extension[] = [
    new x509.BasicConstraintsExtension(false, undefined, true),
    new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
    new x509.ExtendedKeyUsageExtension([o.kind === 'server' ? x509.ExtendedKeyUsage.serverAuth : x509.ExtendedKeyUsage.clientAuth], true),
    await x509.SubjectKeyIdentifierExtension.create(o.publicKey),
    await x509.AuthorityKeyIdentifierExtension.create(caCert),
  ];
  const names = [...(o.dnsNames ?? []).map((v) => ({ type: 'dns' as const, value: v })), ...(o.ips ?? []).map((v) => ({ type: 'ip' as const, value: v }))];
  if (names.length) ext.push(new x509.SubjectAlternativeNameExtension(names));
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: serial(),
    subject: `CN=${o.commonName.replace(/[,=+<>#;"\\]/g, '_')}, OU=${o.kind}, O=IT EYES`,
    issuer: caCert.subject,
    notBefore: new Date(now - DAY),
    notAfter: new Date(now + o.days * DAY),
    publicKey: o.publicKey,
    signingKey: caKey,
    signingAlgorithm: ALG,
    extensions: ext,
  });
  return cert.toString('pem');
}

/** Issue a cert + fresh key (server cert, admin cert). */
export async function issueWithNewKey(ca: CaBundle, kind: CertKind, commonName: string, opts: { dnsNames?: string[]; ips?: string[]; days: number }) {
  const keys = await generateKeys();
  const certPem = await issue({ ca, kind, commonName, publicKey: keys.publicKey, ...opts });
  const pem = await exportPem(keys);
  return { certPem, privateKeyPem: pem.privateKeyPem };
}

/** Device side: make a key pair and a CSR. The private key never leaves the PC. */
export async function createCsr(hostname: string): Promise<{ csrPem: string; privateKeyPem: string; fingerprint: string }> {
  const keys = await generateKeys();
  const csr = await x509.Pkcs10CertificateRequestGenerator.create({
    name: `CN=${hostname.replace(/[,=+<>#;"\\]/g, '_')}`,
    keys,
    signingAlgorithm: ALG,
  });
  const spki = await crypto.subtle.exportKey('spki', keys.publicKey);
  const pem = await exportPem(keys);
  return { csrPem: csr.toString('pem'), privateKeyPem: pem.privateKeyPem, fingerprint: spkiFingerprint(spki) };
}

/** Server side: check CSR signature (proof the PC holds the key) and return its key fingerprint. */
export async function verifyCsr(csrPem: string): Promise<{ fingerprint: string }> {
  const csr = new x509.Pkcs10CertificateRequest(csrPem);
  if (!(await csr.verify())) throw new Error('CSR signature invalid');
  const alg = csr.publicKey.algorithm as webcrypto.EcKeyAlgorithm;
  if (alg.name !== 'ECDSA' || alg.namedCurve !== 'P-256') throw new Error('CSR key must be ECDSA P-256');
  return { fingerprint: spkiFingerprint(csr.publicKey.rawData) };
}

/** Server side: issue the device certificate from an approved CSR. */
export async function issueFromCsr(ca: CaBundle, csrPem: string, deviceId: string, days: number): Promise<string> {
  const csr = new x509.Pkcs10CertificateRequest(csrPem);
  if (!(await csr.verify())) throw new Error('CSR signature invalid');
  const publicKey = await csr.publicKey.export(ALG, ['verify'], crypto);
  return issue({ ca, kind: 'device', commonName: `device:${deviceId}`, publicKey, days });
}
