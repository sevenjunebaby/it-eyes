import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import WebSocket from 'ws';
import { createCa, issueWithNewKey, certFingerprint } from '@it-eyes/node-common';
import type { DeviceDetail, DeviceSummary } from '@it-eyes/shared';
import { initServer, issueAdminCert, loadServerTls, openCore, type Core } from '../src/bootstrap.js';
import { createApp } from '../src/http/server.js';
import { base32Decode, hotp, totpStep } from '../src/auth/totp.js';
import { Collector } from '../../collector/src/collector.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'iteyes-e2e-'));
const dataDir = path.join(tmp, 'server');
const colDir = path.join(tmp, 'collector');
const pipe = path.join(tmp, 'pipe.sock');
const PW = 'Correct-Horse-Battery-9';

let core: Core;
let app: ReturnType<typeof createApp>;
let base: string;
let admin: { certPem: string; privateKeyPem: string };
let totpSecret: Buffer;
let collector: Collector;

function req<T>(method: string, p: string, opts: { body?: unknown; token?: string; cert?: { certPem: string; privateKeyPem: string } | null } = {}): Promise<{ status: number; body: T }> {
  return new Promise((resolve, reject) => {
    const data = opts.body ? JSON.stringify(opts.body) : undefined;
    const cert = opts.cert === undefined ? admin : opts.cert;
    const r = https.request(base + p, {
      method, ca: core.caPem, ...(cert ? { cert: cert.certPem, key: cert.privateKeyPem } : {}),
      headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    }, (res) => {
      let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => resolve({ status: res.statusCode!, body: s ? JSON.parse(s) : null }));
    });
    r.on('error', reject); r.end(data);
  });
}

async function waitFor<T>(fn: () => T | Promise<T>, ms = 15000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 100));
  }
}

beforeAll(async () => {
  await initServer(dataDir, ['localhost'], ['127.0.0.1']);
  core = await openCore(dataDir);
  const created = await core.admins.create('saif', 'Saif', PW);
  totpSecret = base32Decode(created.totpSecret);
  admin = await issueAdminCert(dataDir, 'saif');
  core.admins.setCertFingerprint('saif', certFingerprint(admin.certPem));
  app = createApp({ ...core, tls: await loadServerTls(dataDir), allowedNetworks: ['127.0.0.0/8', '::1/128'] });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()));
  base = `https://localhost:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await collector?.stop();
  await app?.close();
  core?.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('Phase 1 end to end', () => {
  let token = '';
  let deviceId = '';

  it('admin API refuses connections without a client certificate', async () => {
    const r = await req('GET', '/api/admin/devices', { cert: null });
    expect(r.status).toBe(401);
  });

  it('admin API refuses a certificate from another CA', async () => {
    const otherCa = await createCa('Evil CA');
    const evil = await issueWithNewKey(otherCa, 'admin', 'admin:saif', { days: 30 });
    const r = await req('GET', '/api/admin/devices', { cert: evil });
    expect(r.status).toBe(401);
  });

  it('admin logs in with password + TOTP', async () => {
    const bad = await req<{ ok: boolean }>('POST', '/api/admin/login', { body: { username: 'saif', password: 'wrong-password-123', totp: '000000' } });
    expect(bad.status).toBe(401);
    const code = hotp(totpSecret, totpStep(Date.now()));
    const r = await req<{ ok: boolean; token: string }>('POST', '/api/admin/login', { body: { username: 'saif', password: PW, totp: code } });
    expect(r.status).toBe(200);
    token = r.body.token;
    // the same code cannot be used twice
    const replay = await req('POST', '/api/admin/login', { body: { username: 'saif', password: PW, totp: code } });
    expect(replay.status).toBe(401);
  });

  it('a PC enrolls, waits for approval, then reports metrics', async () => {
    const enrollToken = core.enrollment.createToken(3, 1, 'test', 'test');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(colDir, { recursive: true });
    writeFileSync(path.join(colDir, 'enroll.json'), JSON.stringify({ kind: 'it-eyes-enroll', version: 1, serverUrl: base, caPem: core.caPem, enrollToken }));
    collector = new Collector({ dataDir: colDir, pipePath: pipe, pollMs: 200, log: () => {} });
    await collector.start();
    await waitFor(() => collector.state === 'pending');
    expect(existsSync(path.join(colDir, 'enroll.json'))).toBe(false); // token removed from the PC

    const pending = await req<Array<{ requestId: string; certFingerprint: string }>>('GET', '/api/admin/pending', { token });
    expect(pending.body).toHaveLength(1);
    expect(pending.body[0]!.certFingerprint).toBe(collector.fingerprint); // same fingerprint on both screens

    // Live push to the admin WebSocket
    const pushes: Array<{ type: string; device?: DeviceSummary }> = [];
    const aws = new WebSocket(base.replace('https', 'wss') + '/ws/admin', { ca: core.caPem, cert: admin.certPem, key: admin.privateKeyPem, headers: { authorization: `Bearer ${token}` } });
    aws.on('message', (m) => pushes.push(JSON.parse(m.toString())));
    await new Promise((r) => aws.once('open', r));

    const ok = await req('POST', `/api/admin/pending/${pending.body[0]!.requestId}/approve`, { token });
    expect(ok.status).toBe(200);
    await waitFor(() => collector.state === 'connected');
    deviceId = collector.deviceId!;
    await waitFor(() => (core.db.prepare('SELECT COUNT(*) n FROM metric_samples WHERE device_id = ?').get(deviceId) as { n: number }).n > 0);

    const list = await req<DeviceSummary[]>('GET', '/api/admin/devices', { token });
    expect(list.body).toHaveLength(1);
    const d = list.body[0]!;
    expect(d).toMatchObject({ id: deviceId, hostname: os.hostname(), online: true, status: 'approved' });
    expect(d.ramPct).toBeGreaterThan(0);
    expect(d.disks.length).toBeGreaterThan(0);
    expect(['green', 'orange', 'red']).toContain(d.health);

    const det = await req<DeviceDetail>('GET', `/api/admin/devices/${deviceId}`, { token });
    expect(det.body.history.length).toBeGreaterThan(0);

    await waitFor(() => pushes.some((p) => p.type === 'deviceUpdate' && p.device?.id === deviceId && p.device.online));
    aws.close();
  });

  it('the tray app gets status over the local pipe', async () => {
    const s = net.connect(pipe);
    const line = await new Promise<string>((r) => { let b = ''; s.on('data', (c) => { b += c; if (b.includes('\n')) r(b.split('\n')[0]!); }); });
    s.destroy();
    expect(JSON.parse(line)).toMatchObject({ type: 'status', state: 'connected', adminName: 'Saif' });
  });

  it('a revoked PC is disconnected and cannot reconnect', async () => {
    const r = await req('POST', `/api/admin/devices/${deviceId}/revoke`, { token });
    expect(r.status).toBe(200);
    await waitFor(() => collector.state !== 'connected');
    let revoked = false;
    collector.once('revoked', () => (revoked = true));
    await waitFor(() => revoked, 10000);
    await collector.stop();
  });

  it('locks the account after 5 failures', async () => {
    for (let i = 0; i < 5; i++) await req('POST', '/api/admin/login', { body: { username: 'saif', password: 'Wrong-Password-1234', totp: '123456' } });
    const code = hotp(totpSecret, totpStep(Date.now()) + 1);
    const r = await req<{ ok: boolean; reason: string }>('POST', '/api/admin/login', { body: { username: 'saif', password: PW, totp: code } });
    expect(r.body).toMatchObject({ ok: false, reason: 'locked' });
  });

  it('every step is in an intact audit log', () => {
    const actions = (core.db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>).map((r) => r.action);
    for (const a of ['server.initialised', 'admin.created', 'admin.login', 'admin.login_failed', 'enroll.requested', 'enroll.approved', 'device.connected', 'device.revoked', 'device.rejected', 'admin.locked'])
      expect(actions).toContain(a);
    expect(core.audit.verify()).toBeNull();
  });
});
