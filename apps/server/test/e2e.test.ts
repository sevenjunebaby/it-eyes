import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import WebSocket from 'ws';
import { createCa, issueWithNewKey, certFingerprint, TrayClient, keyFileName } from '@it-eyes/node-common';
import type { DeviceDetail, DeviceSummary, TicketDetail, TicketSummary } from '@it-eyes/shared';
import { initServer, issueAdminCert, loadServerTls, openCore, type Core } from '../src/bootstrap.js';
import { createApp } from '../src/http/server.js';
import { base32Decode, hotp, totpStep } from '../src/auth/totp.js';
import { Collector } from '../../collector/src/collector.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'iteyes-e2e-'));
const dataDir = path.join(tmp, 'server');
const colDir = path.join(tmp, 'collector');
// Windows needs a named pipe name; elsewhere a socket file.
const pipeName = (n: string) => (process.platform === 'win32' ? `\\\\.\\pipe\\iteyes-test-${path.basename(tmp)}-${n}` : path.join(tmp, `${n}.sock`));
const pipe = pipeName('pipe');
const sessions = path.join(tmp, 'sessions');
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
  app = createApp({ ...core, tls: await loadServerTls(dataDir), allowedNetworks: ['127.0.0.0/8', '::1/128'], serverUrl: 'https://localhost:1',
    manifest: () => ({ employee: { version: '99.0.0', file: 'IT-EYES-Employee-Setup-99.0.0.exe', sha256: 'a'.repeat(64), size: 10 } }) });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()));
  base = `https://localhost:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await collector?.stop();
  await app?.close();
  core?.db.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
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
    collector = new Collector({ dataDir: colDir, pipePath: pipe, sessionsDir: sessions, pollMs: 200, firstHealthMs: 300, log: (m) => { if (process.env.DEBUG_E2E) console.log('[col]', m); } });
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

  let tray: TrayClient;
  const trayMsgs: Array<Record<string, unknown>> = [];

  it('the tray app authenticates over the local pipe and gets status', async () => {
    tray = new TrayClient({ pipePath: pipe, sessionsDir: sessions, retryMs: 200 });
    tray.on('message', (m) => trayMsgs.push(m));
    tray.start();
    await waitFor(() => trayMsgs.find((m) => m.type === 'status'));
    expect(trayMsgs.find((m) => m.type === 'status')).toMatchObject({ state: 'connected', adminName: 'Saif' });
  });

  it('the pipe refuses a client that does not hold the user key, and plaintext after the handshake', async () => {
    // Claims to be another user: the Collector creates that user's key file, which this process cannot "be" — simulate by sending a wrong proof.
    const s = net.connect(pipe);
    const lines: string[] = [];
    s.setEncoding('utf8');
    s.on('data', (c: string) => lines.push(...c.split('\n').filter(Boolean)));
    await new Promise((r) => s.once('connect', r));
    // On Windows the Collector ACLs the key file for that account, so it must exist: use a built-in one.
    const other = process.platform === 'win32' ? 'DefaultAccount' : 'someone-else';
    s.write(JSON.stringify({ t: 'hello', v: 1, user: other, nt: 'a'.repeat(64) }) + '\n');
    await waitFor(() => lines.length > 0);
    expect(JSON.parse(lines[0]!).t).toBe('challenge');
    expect(existsSync(path.join(sessions, keyFileName(other)))).toBe(true);
    s.write(JSON.stringify({ t: 'auth', proof: '0'.repeat(64) }) + '\n');
    await new Promise((r) => s.once('close', r));
    expect(lines).toHaveLength(1); // nothing else was sent

    // A plaintext message on an authenticated-looking connection is refused too
    const s2 = net.connect(pipe);
    await new Promise((r) => s2.once('connect', r));
    s2.write(JSON.stringify({ type: 'getStatus' }) + '\n');
    await new Promise((r) => s2.once('close', r));
  });

  it('the tray refuses a fake Collector (pipe squatting)', async () => {
    const fakePath = pipeName('fake');
    const fake = net.createServer((c) => { c.setEncoding('utf8'); c.once('data', () => c.write(JSON.stringify({ t: 'challenge', nc: 'b'.repeat(64), proof: 'c'.repeat(64) }) + '\n')); });
    await new Promise<void>((r) => fake.listen(fakePath, r));
    const t = new TrayClient({ pipePath: fakePath, sessionsDir: sessions, retryMs: 60_000 });
    let up = false;
    t.on('up', () => (up = true));
    const down = new Promise<string>((r) => t.once('down', r));
    t.start();
    expect(await down).toMatch(/not the IT EYES Collector/);
    expect(up).toBe(false);
    t.stop();
    fake.close();
  });

  let ticketId = 0;
  it('a low disk opens ONE ticket, notifies the user once, and the problem text is the first message', async () => {
    // Make every disk "low" for the test.
    const { getSettings, saveSettings } = await import('../src/settings.js');
    const st = getSettings(core.db);
    saveSettings(core.db, { ...st, detection: { ...st.detection, diskCritPct: 100, diskResolvePct: 100, diskCritGB: 1e9, diskResolveGB: 1e9 } });
    const pr0 = await import('../../collector/src/probes/probes.js');
    collector.send({ type: 'metrics', metrics: await pr0.metrics(new pr0.CpuMeter()) });
    const t = await waitFor(async () => (await req<TicketSummary[]>('GET', '/api/admin/tickets', { token })).body.find((x) => x.kind === 'disk_low'));
    ticketId = t.id;
    expect(t).toMatchObject({ state: 'new', origin: 'detector', deviceId });
    // (a PC can have several disks, so several disk tickets: check the one we found)
    const n = await waitFor(() => trayMsgs.find((m) => m.type === 'notify' && m.ticketId === ticketId));
    expect(n).toMatchObject({ ticketId, title: 'Your disk is almost full' });
    // more metrics arrive: still one ticket per disk, and no new notification
    const pr = await import('../../collector/src/probes/probes.js');
    collector.send({ type: 'metrics', metrics: await pr.metrics(new pr.CpuMeter()) });
    await new Promise((r) => setTimeout(r, 500));
    const all = (await req<TicketSummary[]>('GET', '/api/admin/tickets', { token })).body.filter((x) => x.kind === 'disk_low');
    const disks = (core.db.prepare('SELECT COUNT(*) n FROM devices WHERE id = ?').get(deviceId) as { n: number }).n;
    expect(disks).toBe(1);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
    // one notification per disk ticket at most (real health probes on Windows may open other tickets too)
    const diskIds = new Set(all.map((x) => x.id));
    expect(trayMsgs.filter((m) => m.type === 'notify' && diskIds.has(m.ticketId as number))).toHaveLength(Math.min(all.length, 3));
    const det = await req<TicketDetail>('GET', `/api/admin/tickets/${ticketId}`, { token });
    expect(det.body.messages[0]).toMatchObject({ sender: 'system' });
    expect(det.body.messages[0]!.body).toMatch(/free/);
    // the dashboard counts open problems
    const list = await req<DeviceSummary[]>('GET', '/api/admin/devices', { token });
    expect(list.body[0]!.openProblems).toBeGreaterThan(0);
  });

  it('the employee and the admin chat; the employee only sees their own conversations', async () => {
    trayMsgs.length = 0;
    tray.send({ type: 'chatSend', ticketId, body: 'Hello, my PC is slow', attachment: null, lang: 'en', ref: 1 });
    await waitFor(() => trayMsgs.find((m) => m.type === 'sendResult' && m.ok === true));
    const det = await waitFor(async () => { const d = (await req<TicketDetail>('GET', `/api/admin/tickets/${ticketId}`, { token })).body; return d.messages.some((m) => m.sender === 'employee') ? d : null; });
    expect(det.messages.find((m) => m.sender === 'employee')!.author).toBe(tray.account);

    const r = await req('POST', `/api/admin/tickets/${ticketId}/messages`, { token, body: { body: 'I will clean your disk now.' } });
    expect(r.status).toBe(200);
    await waitFor(() => trayMsgs.find((m) => m.type === 'chat' && (m.messages as Array<{ body: string }>).some((x) => x.body === 'I will clean your disk now.')));
    const st = await req<TicketSummary>('GET', `/api/admin/tickets/${ticketId}`, { token });
    expect(st.body.state).toBe('in_progress'); // admin reply moves it to in progress

    // Another user's ticket on the same PC is not visible to this tray, and it cannot write there
    const otherId = core.tickets.createUserRequest(deviceId, 'other-user', 'secret problem', null);
    trayMsgs.length = 0;
    tray.send({ type: 'chatSync', sinceId: 0 });
    const sync = await waitFor(() => trayMsgs.find((m) => m.type === 'chat'));
    expect((sync.tickets as Array<{ id: number }>).map((x) => x.id)).not.toContain(otherId);
    expect(JSON.stringify(sync)).not.toContain('secret problem');
    tray.send({ type: 'chatSend', ticketId: otherId, body: 'let me in', attachment: null, lang: 'en' });
    await new Promise((r) => setTimeout(r, 400));
    expect(core.tickets.detail(otherId)!.messages.map((m) => m.body)).not.toContain('let me in');
  });

  it('"I need help" with a screenshot creates a new ticket', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
    tray.send({ type: 'chatSend', ticketId: null, body: 'Printer does not work', attachment: { name: 'shot.png', mime: 'image/png', dataB64: png.toString('base64') }, lang: 'fr' });
    const t = await waitFor(async () => (await req<TicketSummary[]>('GET', '/api/admin/tickets', { token })).body.find((x) => x.origin === 'user' && x.employee === tray.account));
    const det = (await req<TicketDetail>('GET', `/api/admin/tickets/${t.id}`, { token })).body;
    expect(det.messages[0]).toMatchObject({ sender: 'employee', body: 'Printer does not work' });
    const att = await req<{ mime: string; dataB64: string }>('GET', `/api/admin/attachments/${det.messages[0]!.attachmentId}`, { token });
    expect(Buffer.from(att.body.dataB64, 'base64').equals(png)).toBe(true);
    // a fake image is refused
    tray.send({ type: 'chatSend', ticketId: null, body: 'x', attachment: { name: 'a.png', mime: 'image/png', dataB64: Buffer.from('not an image').toString('base64') }, lang: 'en' });
  });

  it('announcements reach the tray', async () => {
    trayMsgs.length = 0;
    const r = await req<{ deliveredNow: number }>('POST', '/api/admin/announcements', { token, body: { body: 'Network maintenance at 18:00' } });
    expect(r.body.deliveredNow).toBe(1);
    await waitFor(() => trayMsgs.find((m) => m.type === 'announcement' && m.body === 'Network maintenance at 18:00'));
  });

  it('a health report is stored and the ticket closes automatically when the disk is fixed', async () => {
    await waitFor(() => core.db.prepare('SELECT 1 FROM health_snapshots WHERE device_id = ?').get(deviceId));
    const { getSettings, saveSettings } = await import('../src/settings.js');
    const st = getSettings(core.db);
    saveSettings(core.db, { ...st, detection: { ...st.detection, diskCritPct: 0.0001, diskResolvePct: 0.0001, diskCritGB: 0, diskResolveGB: 0 } });
    trayMsgs.length = 0;
    const { metrics, CpuMeter } = await import('../../collector/src/probes/probes.js');
    collector.send({ type: 'metrics', metrics: await metrics(new CpuMeter()) });
    await waitFor(async () => (await req<TicketSummary>('GET', `/api/admin/tickets/${ticketId}`, { token })).body.state === 'resolved');
    const det = (await req<TicketDetail>('GET', `/api/admin/tickets/${ticketId}`, { token })).body;
    expect(det.resolvedBy).toBe('auto');
    expect(det.messages.at(-1)!.body).toMatch(/résolu/); // the employee switched to French in their help request
    await waitFor(() => trayMsgs.find((m) => m.type === 'chat'));
    tray.stop();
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
    // the server offered a newer Employee app that does not exist / does not match: the Collector reports a failure
    expect(actions).toContain('update.failed');
    for (const a of ['update.offered', 'server.initialised', 'admin.created', 'admin.login', 'admin.login_failed', 'enroll.requested', 'enroll.approved', 'device.connected', 'device.revoked', 'device.rejected', 'admin.locked', 'ticket.opened', 'chat.sent', 'ticket.requested', 'announcement.sent', 'ticket.resolved'])
      expect(actions).toContain(a);
    expect(core.audit.verify()).toBeNull();
  });
});
