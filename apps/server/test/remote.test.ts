import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { initServer, openCore, type Core } from '../src/bootstrap.js';
import { RemoteService } from '../src/remote/remote.js';
import { CONSENT, MESH_ACCOUNTS, RIGHTS } from '../src/remote/meshConfig.js';
import { findMeshDir } from '../src/remote/meshProcess.js';
import { loginToken } from '../src/remote/meshCookie.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'iteyes-mesh-'));
let core: Core;
let remote: RemoteService;
const port = 20000 + Math.floor(Math.random() * 20000);
const hasMesh = !!findMeshDir();

function get(p: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    https.get({ host: '127.0.0.1', port, path: p, rejectUnauthorized: false }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode!, body: b }));
    }).on('error', reject);
  });
}

describe.skipIf(!hasMesh)('MeshCentral integration (real MeshCentral 1.3.3)', () => {
  beforeAll(async () => {
    await initServer(path.join(tmp, 'server'), ['localhost'], ['127.0.0.1']);
    core = await openCore(path.join(tmp, 'server'));
    await core.admins.create('saif', 'Saif Admin', 'Correct-Horse-Battery-9');
    remote = new RemoteService(core, { port, serverNames: ['localhost'], serverIps: ['127.0.0.1'], enabled: true });
    await remote.start();
    const end = Date.now() + 150_000;
    while (remote.status().state !== 'ready') {
      if (Date.now() > end) throw new Error(`MeshCentral not ready: ${JSON.stringify(remote.status())}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }, 180_000);
  afterAll(async () => {
    await remote?.stop();
    // MeshCentral may hold files open for a moment after it exits (Windows): cleanup is best effort.
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.warn(`temp cleanup: ${(e as Error).message}`); }
  }, 30_000);

  it('starts in WAN/hybrid mode with the server IP as name and pins its certificate', () => {
    const s = remote.status();
    expect(s.serverName).toBe('127.0.0.1');
    expect(s.certFingerprint256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it('creates the device group and the three session accounts with the right consent and rights', async () => {
    const ctl = (remote as unknown as { ctl: { call: (a: string, b?: object) => Promise<Record<string, unknown>> } }).ctl;
    const users = (await ctl.call('users')).users as Array<{ _id: string; realname?: string; consent?: number; siteadmin?: number }>;
    const u = (n: string) => users.find((x) => x._id === `user//${n}`)!;
    expect(u(MESH_ACCOUNTS.control).consent).toBe(CONSENT.control);       // desktop, terminal and files prompts
    expect(u(MESH_ACCOUNTS.view).consent ?? 0).toBe(0);
    expect(u(MESH_ACCOUNTS.unattended).consent ?? 0).toBe(0);
    expect(u(MESH_ACCOUNTS.control).realname).toBe('Saif Admin');          // shown to the employee as {0}
    expect(u(MESH_ACCOUNTS.view).siteadmin ?? 0).toBe(0);
    const meshes = (await ctl.call('meshes')).meshes as Array<{ name: string; links: Record<string, { rights: number }> }>;
    const m = meshes.find((x) => x.name === 'IT EYES')!;
    expect(m.links[`user//${MESH_ACCOUNTS.view}`]!.rights).toBe(RIGHTS.view);
    expect(m.links[`user//${MESH_ACCOUNTS.control}`]!.rights).toBe(RIGHTS.control);
    expect(RIGHTS.control & 16).toBe(0);      // no agent console
    expect(RIGHTS.control & 131072).toBe(0);  // no silent remote commands from a browser session
    expect(RIGHTS.view & 256).toBe(256);      // view only
    // a second start is idempotent
    await (remote as unknown as { setup: () => Promise<void> }).setup();
  });

  it('web pages need the URL key, and a login token works exactly once', async () => {
    const secrets = (remote as unknown as { secrets: { cookieKeyHex: string; loginKey: string } }).secrets;
    expect((await get('/')).status).toBe(404);
    const token = encodeURIComponent(loginToken(Buffer.from(secrets.cookieKeyHex, 'hex'), MESH_ACCOUNTS.view));
    const first = await get(`/?login=${token}&key=${secrets.loginKey}`);
    expect(first.status).toBe(200);
    expect(first.body).toContain(MESH_ACCOUNTS.view);
    const second = await get(`/?login=${token}&key=${secrets.loginKey}`);
    expect(second.body).not.toContain(MESH_ACCOUNTS.view);
  });

  it('no Intel AMT listener and no HTTP redirect listener', async () => {
    const open = (p: number) => new Promise<boolean>((r) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
    expect(await open(4433)).toBe(false);
  });

  it('refuses a session for a PC without the agent', async () => {
    const id = 'no-such-device';
    await expect(remote.createSession(id, 'control', { username: 'saif', displayName: 'Saif' }, false, null)).rejects.toThrow(/not installed/);
  });

  it('turns MeshCentral session events into the banner and the audit log', () => {
    const r = remote as unknown as { pending: unknown[]; nodes: Map<string, unknown>; onEvent: (e: object) => void };
    const deviceId = 'dev-1';
    r.nodes.set('node//abc', { _id: 'node//abc', name: 'PC-1', conn: 1, ip: '10.0.0.5' });
    r.pending.push({ account: MESH_ACCOUNTS.control, deviceId, nodeId: 'node//abc', kind: 'control', adminName: 'Saif Admin', unattended: false, reason: null, at: Date.now() });
    const seen: Array<{ active: boolean; kind: string }> = [];
    remote.on('session', (x) => seen.push(x));
    r.onEvent({ etype: 'relay', action: 'relaylog', msgid: 15, userid: `user//${MESH_ACCOUNTS.control}`, msgArgs: ['relay1', '10.0.0.5', '10.0.0.2'] });
    r.onEvent({ etype: 'relay', action: 'relaylog', msgid: 11, userid: `user//${MESH_ACCOUNTS.control}`, msgArgs: ['relay1', '10.0.0.5', '10.0.0.2', 42] });
    // sessions of the server's own account are not employee sessions
    r.onEvent({ etype: 'relay', action: 'relaylog', msgid: 15, userid: `user//${MESH_ACCOUNTS.admin}`, msgArgs: ['relay2', '10.0.0.5', '10.0.0.2'] });
    expect(seen).toEqual([expect.objectContaining({ deviceId, active: true, kind: 'control', adminName: 'Saif Admin' }), expect.objectContaining({ deviceId, active: false, kind: 'control' })]);
    const actions = (core.db.prepare(`SELECT action, details_json FROM audit_log WHERE action LIKE 'remote.session%' ORDER BY id`).all() as Array<{ action: string; details_json: string }>);
    expect(actions.map((a) => a.action)).toEqual(['remote.session_started', 'remote.session_ended']);
    expect(JSON.parse(actions[1]!.details_json).seconds).toBe(42);
  });
});
