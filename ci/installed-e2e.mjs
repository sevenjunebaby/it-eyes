#!/usr/bin/env node
// End-to-end check of the INSTALLED product on a Windows machine (used by CI after the silent installs).
// Usage: node ci/installed-e2e.mjs <setup-dir> <admin-password-file>
// Uses only what an admin has after installing: admin-bundle.json and the 2FA key from the setup sheet.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const [setupDir, pwFile] = process.argv.slice(2);
const bundle = JSON.parse(readFileSync(path.join(setupDir, 'admin-bundle.json'), 'utf8'));
const sheet = readFileSync(path.join(setupDir, 'IT EYES first setup.html'), 'utf8');
const secret = /Or type this key[\s\S]*?<code[^>]*>([A-Z2-7 ]+)<\/code>/.exec(sheet)?.[1]?.replace(/\s+/g, '');
if (!secret) throw new Error('2FA key not found in the setup sheet');
const password = readFileSync(pwFile, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n$/, '');
const step = (s) => console.log(`\n=== ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function base32(s) {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s) bits += a.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}
function totp(key, t = Date.now()) {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', base32(key)).update(c).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

let token = null;
function api(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = https.request(bundle.serverUrl + p, {
      method, ca: bundle.caPem, cert: bundle.certPem, key: bundle.keyPem, minVersion: 'TLSv1.3', timeout: 30000,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } if (res.statusCode >= 400) reject(new Error(`${method} ${p}: ${res.statusCode} ${t.slice(0, 300)}`)); else resolve(j); });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.end(data);
  });
}
async function waitFor(what, fn, ms) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
}

if (!/^https:\/\/\d+\.\d+\.\d+\.\d+:8443$/.test(bundle.serverUrl)) throw new Error(`PCs should reach the server by its IP, got ${bundle.serverUrl}`);
step(`server ${bundle.serverUrl}: unknown client certificates are refused`);
await new Promise((resolve, reject) => {
  const r = https.request(bundle.serverUrl + '/api/admin/me', { ca: bundle.caPem, minVersion: 'TLSv1.3', timeout: 10000 }, (res) => { res.resume(); res.statusCode >= 400 ? resolve() : reject(new Error(`no-cert request got ${res.statusCode}`)); });
  r.on('error', () => resolve());
  r.end();
});

step('admin login with password + 2FA (mTLS admin certificate)');
const login = await api('POST', '/api/admin/login', { username: bundle.username, password, totp: totp(secret) });
if (!login.ok) throw new Error(`login failed: ${JSON.stringify(login)}`);
token = login.token;
console.log('logged in');

step('the Collector service on this PC asked to enroll; approve it');
const host = os.hostname().toLowerCase();
const pending = await waitFor('enrollment request', async () => (await api('GET', '/api/admin/pending')).find((p) => p.hostname.toLowerCase() === host), 180000);
console.log(`pending: ${pending.hostname} ${pending.ip} ${pending.certFingerprint}`);
await api('POST', `/api/admin/pending/${pending.requestId}/approve`);

step('the PC comes online and reports metrics');
const dev = await waitFor('device online with metrics', async () => {
  const d = (await api('GET', '/api/admin/devices')).find((x) => x.hostname.toLowerCase() === host);
  return d && d.online && d.cpuPct !== null && d.ramPct !== null ? d : null;
}, 240000);
console.log(`device ${dev.id}: online, cpu ${Math.round(dev.cpuPct)}%, ram ${Math.round(dev.ramPct)}%`);
const detail = await api('GET', `/api/admin/devices/${dev.id}`);
console.log(`Windows: ${detail.osName} ${detail.osVersion}; disks: ${detail.disks.map((x) => x.drive).join(', ')}; software: ${detail.software?.length ?? 0}`);

step('remote support server (MeshCentral) is ready, and the agent installs itself on the PC');
const rs = await waitFor('MeshCentral ready', async () => { const s = await api('GET', '/api/admin/remote/status'); return s.state === 'ready' ? s : null; }, 240000);
console.log(`MeshCentral ready at ${rs.serverName}:${rs.port}, agent binary bundled: ${rs.agentBinary}`);
const remote = await waitFor('Mesh agent installed and online', async () => { const r = await api('GET', `/api/admin/devices/${dev.id}/remote`); return r.agentInstalled && r.agentOnline ? r : null; }, 420000);
console.log(`remote agent: installed=${remote.agentInstalled} online=${remote.agentOnline}`);

step('one-click remote session link (view only) is issued and logged');
const link = await api('POST', `/api/admin/devices/${dev.id}/remote/session`, { kind: 'view', unattended: false, reason: null });
if (!/^https:\/\/.+\?login=.+&key=.+&node=.+&viewmode=11/.test(link.url)) throw new Error(`unexpected link ${link.url}`);
console.log('view link ok (not opened: no desktop session in CI)');

step('AI assistant status (Ollama is not installed in CI: the app must keep working)');
const ai = await api('GET', '/api/admin/ai/status');
console.log(`AI status: ${JSON.stringify(ai)}`);

step('backup now');
const b = await api('POST', '/api/admin/backups');
console.log(`backup ${b.name}: ${(b.bytes / 1048576).toFixed(1)} MB in ${b.path}`);

step('updates: the server holds the Employee and Admin installers');
const up = await api('GET', '/api/admin/updates');
console.log(JSON.stringify({ employee: up.employee?.version, admin: up.admin?.version, devices: up.devicesByVersion }));
if (!up.employee || !up.admin) throw new Error('installers missing from the server updates folder');

step('enrollment file can be made from the admin API');
const eb = await api('POST', '/api/admin/enroll-bundle', { uses: 1, days: 1, label: 'ci' });
if (eb.kind !== 'it-eyes-enroll') throw new Error('bad enroll bundle');

step('audit log');
const audit = await api('GET', '/api/admin/audit?limit=500');
const actions = new Set(audit.map((a) => a.action));
for (const a of ['server.initialised', 'admin.created', 'admin.login', 'enroll.requested', 'enroll.approved', 'device.connected', 'remote.agent_downloaded', 'remote.agent_installed', 'remote.requested', 'backup.created']) {
  if (!actions.has(a)) throw new Error(`audit log has no ${a}`);
  console.log(`  ✓ ${a}`);
}
console.log('\nALL INSTALLED-PRODUCT CHECKS PASSED');
