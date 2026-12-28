import { createHash, randomBytes } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { Core } from '../bootstrap.js';
import { getSettings } from '../settings.js';
import { CONSENT, MESH_ACCOUNTS, RIGHTS, buildMeshConfig, loadOrCreateSecrets, meshLayout, writeMeshConfig, type MeshLayout, type MeshSecrets, type SessionKind } from './meshConfig.js';
import { MeshControl, certFingerprint256, type MeshEvent } from './meshControl.js';
import { controlCookie, loginToken } from './meshCookie.js';
import { MeshProcess, ensureAdminAccount, findMeshDir } from './meshProcess.js';

export type RemoteState = 'disabled' | 'unavailable' | 'starting' | 'ready' | 'error';
export interface RemoteStatus { state: RemoteState; error: string | null; port: number; serverName: string | null; certFingerprint256: string | null; agentBinary: boolean }

interface MeshNode { _id: string; name: string; conn?: number; ip?: string; host?: string; agent?: { id: number } }
interface PendingSession { account: string; deviceId: string; nodeId: string; kind: SessionKind; adminName: string; unattended: boolean; reason: string | null; at: number }
interface LiveSession { relayId: string; deviceId: string; kind: SessionKind; adminName: string; unattended: boolean; reason: string | null; startedAt: number }

export interface RemoteEvents {
  session: [{ deviceId: string; active: boolean; kind: SessionKind; adminName: string; unattended: boolean; reason: string | null }];
  status: [RemoteStatus];
}

const VIEWMODE: Record<SessionKind, number> = { view: 11, control: 11, terminal: 12, files: 13 };
// MeshCentral agent download id per architecture (agents/meshinstall-windows.ps1): 4 = x64, 43 = ARM64, 3 = x86
export const AGENT_ARCH_ID = { x64: 4, arm64: 43, x86: 3 } as const;

/**
 * Remote control through a self-hosted MeshCentral. IT EYES never implements a remote desktop protocol itself:
 * it starts MeshCentral, sets consent policy, issues one-time login links, runs approved commands and turns
 * MeshCentral's session events into audit entries and the employee's banner.
 */
export class RemoteService extends EventEmitter<RemoteEvents> {
  private l: MeshLayout | null = null;
  private secrets: MeshSecrets | null = null;
  private proc: MeshProcess | null = null;
  private ctl: MeshControl | null = null;
  private meshId: string | null = null;
  private nodes = new Map<string, MeshNode>();
  private pending: PendingSession[] = [];
  private live = new Map<string, LiveSession>();
  private st: RemoteStatus;
  private stopped = false;

  constructor(private core: Core, private o: { port: number; serverNames: string[]; serverIps: string[]; enabled: boolean; allowedNetworks?: string[] }) {
    super();
    this.st = { state: o.enabled ? 'starting' : 'disabled', error: null, port: o.port, serverName: null, certFingerprint256: null, agentBinary: false };
  }

  status(): RemoteStatus { return { ...this.st }; }
  private set(p: Partial<RemoteStatus>) { this.st = { ...this.st, ...p }; this.emit('status', this.status()); }

  /** A name with a dot (an IP address or a DNS name). Without one MeshCentral 1.3.3 forces LAN-only (multicast) mode. */
  serverName(): string | null {
    return this.o.serverIps.find((ip) => ip !== '127.0.0.1') ?? this.o.serverNames.find((n) => n.includes('.')) ?? this.o.serverIps[0] ?? null;
  }

  async start(): Promise<void> {
    if (!this.o.enabled) return;
    const meshDir = findMeshDir();
    if (!meshDir) { this.set({ state: 'unavailable', error: 'MeshCentral is not installed next to the server.' }); return; }
    const name = this.serverName();
    if (!name) { this.set({ state: 'error', error: 'No server IP address configured.' }); return; }
    try {
      this.l = meshLayout(this.core.dataDir, meshDir, this.o.port);
      this.secrets = await loadOrCreateSecrets(this.l);
      await writeMeshConfig(this.l, buildMeshConfig(this.l, this.secrets, name, getSettings(this.core.db).defaultLang, this.o.allowedNetworks ?? []));
      await ensureAdminAccount(this.l, MESH_ACCOUNTS.admin, this.secrets.adminPass);
      this.set({ serverName: name, agentBinary: this.agentBinaryPresent(meshDir) });
      this.proc = new MeshProcess(this.l);
      this.proc.on('log', (s) => { if (process.env.ITEYES_MESH_LOG) process.stdout.write(`[meshcentral] ${s}`); });
      this.proc.on('ready', () => void this.connect());
      this.proc.on('exit', (code) => { if (!this.stopped) this.set({ state: 'starting', error: `MeshCentral stopped (code ${code}); restarting` }); });
      this.proc.start();
    } catch (e) {
      this.set({ state: 'error', error: (e as Error).message });
    }
  }

  private agentBinaryPresent(meshDir: string) {
    return existsSync(path.join(meshDir, 'agents', 'MeshService64.exe')) || existsSync(path.join(this.l!.dataPath, 'agentbuilds', 'legacy-1.2.6', 'MeshService64.exe'));
  }

  private async connect(attempt = 0): Promise<void> {
    if (this.stopped || !this.l || !this.secrets) return;
    try {
      const fp = certFingerprint256(await fs.readFile(path.join(this.l.dataPath, 'webserver-cert-public.crt'), 'utf8'));
      const key = Buffer.from(this.secrets.cookieKeyHex, 'hex');
      const ctl = new MeshControl({ port: this.l.port, certFingerprint256: fp, cookie: () => controlCookie(key, MESH_ACCOUNTS.admin), key: this.secrets.loginKey });
      await ctl.connect();
      this.ctl = ctl;
      ctl.on('event', (e) => this.onEvent(e));
      ctl.on('close', () => { if (!this.stopped) { this.set({ state: 'starting', error: 'MeshCentral control connection lost' }); setTimeout(() => void this.connect(), 3000); } });
      await this.setup();
      await this.refreshNodes();
      this.set({ state: 'ready', error: null, certFingerprint256: fp });
    } catch (e) {
      this.set({ state: attempt > 5 ? 'error' : 'starting', error: (e as Error).message });
      if (!this.stopped) setTimeout(() => void this.connect(attempt + 1), Math.min(30_000, 2000 * (attempt + 1)));
    }
  }

  private async ok(action: string, args: Record<string, unknown>) {
    const r = await this.ctl!.call(action, args);
    if (r.result !== undefined && r.result !== 'ok' && r.result !== 'OK') throw new Error(`MeshCentral ${action}: ${String(r.result)}`);
    return r;
  }

  /** Device group, the three session accounts with their consent flags and rights. Idempotent. */
  private async setup() {
    const ctl = this.ctl!;
    const meshes = (await ctl.call('meshes')).meshes as Array<{ _id: string; name: string }>;
    let mesh = meshes.find((m) => m.name === 'IT EYES');
    if (!mesh) {
      const r = await this.ok('createmesh', { meshname: 'IT EYES', meshtype: 2, desc: 'Managed by IT EYES. Do not edit here.', consent: 0 });
      mesh = { _id: String(r.meshid), name: 'IT EYES' };
    }
    this.meshId = mesh._id;
    const admin = this.core.admins.firstDisplayName();
    const users = ((await ctl.call('users')).users as Array<{ _id: string }> | undefined) ?? [];
    const accounts: Array<[string, number, number]> = [
      [MESH_ACCOUNTS.view, CONSENT.view, RIGHTS.view],
      [MESH_ACCOUNTS.control, CONSENT.control, RIGHTS.control],
      [MESH_ACCOUNTS.unattended, CONSENT.unattended, RIGHTS.control],
    ];
    for (const [name, consent, rights] of accounts) {
      const id = `user//${name}`;
      // Banner/notification text uses the account's real name ({0}), so it is the admin's display name.
      // MeshCentral 1.3.3's adduser throws when given `consent` (ReferenceError in its handler), so consent and the
      // real name are always set afterwards with edituser, which handles them correctly.
      if (!users.some((u) => u._id === id)) await this.ok('adduser', { username: name, pass: randomBytes(24).toString('base64url'), randomPassword: true, realname: admin, siteadmin: 0 });
      await this.ok('edituser', { id, userid: id, realname: admin, consent });
      await ctl.call('addmeshuser', { meshid: this.meshId, usernames: [name], meshadmin: rights });
    }
  }

  async refreshNodes() {
    if (!this.ctl?.ready || !this.meshId) return;
    const r = await this.ctl.call('nodes');
    const byMesh = (r.nodes ?? {}) as Record<string, MeshNode[]>;
    this.nodes.clear();
    for (const n of byMesh[this.meshId] ?? []) this.nodes.set(n._id, n);
  }

  /** MeshCentral node for an IT EYES device: same host name (unique on the LAN); prefer a connected agent. */
  nodeFor(deviceId: string): MeshNode | null {
    const d = this.core.db.prepare('SELECT hostname FROM devices WHERE id = ?').get(deviceId) as { hostname: string } | undefined;
    if (!d) return null;
    const matches = [...this.nodes.values()].filter((n) => n.name.toLowerCase() === d.hostname.toLowerCase());
    return matches.sort((a, b) => (b.conn ?? 0) - (a.conn ?? 0))[0] ?? null;
  }

  deviceRemoteInfo(deviceId: string) {
    const n = this.nodeFor(deviceId);
    return { meshState: this.st.state, agentInstalled: !!n, agentOnline: !!n && ((n.conn ?? 0) & 1) === 1, sessions: [...this.live.values()].filter((s) => s.deviceId === deviceId).map((s) => ({ kind: s.kind, since: s.startedAt })) };
  }

  /**
   * One-time MeshCentral login link for one device and one kind of session. Unattended control (no prompt) needs a
   * reason; it is written to the audit log and shown to the employee in the banner.
   */
  async createSession(deviceId: string, kind: SessionKind, admin: { username: string; displayName: string }, unattended: boolean, reason: string | null) {
    if (this.st.state !== 'ready' || !this.secrets || !this.l) throw new Error('Remote control is not ready');
    await this.refreshNodes();
    const node = this.nodeFor(deviceId);
    if (!node) throw new Error('The remote agent is not installed on this PC yet');
    if (((node.conn ?? 0) & 1) !== 1) throw new Error('The remote agent on this PC is offline');
    if (unattended && kind === 'view') unattended = false;
    if (unattended && (!reason || reason.trim().length < 10)) throw new Error('Give a reason (at least 10 characters) for unattended access');
    const account = kind === 'view' ? MESH_ACCOUNTS.view : unattended ? MESH_ACCOUNTS.unattended : MESH_ACCOUNTS.control;
    const token = loginToken(Buffer.from(this.secrets.cookieKeyHex, 'hex'), account);
    this.pending = this.pending.filter((p) => Date.now() - p.at < 5 * 60_000);
    this.pending.push({ account, deviceId, nodeId: node._id, kind, adminName: admin.displayName, unattended, reason, at: Date.now() });
    this.core.audit.log(admin.username, unattended ? 'remote.unattended_requested' : 'remote.requested', deviceId, { kind, reason, node: node._id });
    const nodePart = node._id.split('/')[2]!;
    const url = `https://${this.st.serverName}:${this.l.port}/?login=${encodeURIComponent(token)}&key=${this.secrets.loginKey}&node=${encodeURIComponent(nodePart)}&viewmode=${VIEWMODE[kind]}&hide=31`;
    return { url, certFingerprint256: this.st.certFingerprint256!, origin: `https://${this.st.serverName}:${this.l.port}` };
  }

  /** Runs PowerShell on the PC through the agent (only after the admin approved it in IT EYES). */
  async runPowerShell(deviceId: string, script: string, admin: string, ticketId: number | null): Promise<string> {
    if (this.st.state !== 'ready') throw new Error('Remote control is not ready');
    await this.refreshNodes();
    const node = this.nodeFor(deviceId);
    if (!node || ((node.conn ?? 0) & 1) !== 1) throw new Error('The remote agent on this PC is offline');
    const sha = createHash('sha256').update(script).digest('hex');
    this.core.audit.log(admin, 'remote.command', deviceId, { ticketId, sha256: sha, script: script.slice(0, 4000) });
    const r = await this.ctl!.call('runcommands', { nodeids: [node._id], type: 2, cmds: script, runAsUser: 0, reply: true }, 180_000);
    const out = typeof r.result === 'string' ? r.result : JSON.stringify(r.result ?? null);
    this.core.audit.log('system', 'remote.command_result', deviceId, { ticketId, sha256: sha, output: out.slice(0, 4000) });
    return out;
  }

  async restart(deviceId: string, admin: string) {
    if (this.st.state !== 'ready') throw new Error('Remote control is not ready');
    await this.refreshNodes();
    const node = this.nodeFor(deviceId);
    if (!node || ((node.conn ?? 0) & 1) !== 1) throw new Error('The remote agent on this PC is offline');
    this.core.audit.log(admin, 'remote.restart', deviceId, { node: node._id });
    await this.ok('poweraction', { nodeids: [node._id], actiontype: 3 });
  }

  private sessionKindFor(msgid: number, account: string): SessionKind | null {
    if (account === MESH_ACCOUNTS.view) return msgid === 15 || msgid === 11 ? 'view' : null;
    if (msgid === 15 || msgid === 11) return 'control';
    if (msgid === 14 || msgid === 10) return 'terminal';
    if (msgid === 16 || msgid === 12) return 'files';
    return null;
  }

  /** relaylog events (meshrelay.js): 15/14/16 = desktop/terminal/files started, 11/10/12 = ended. */
  private onEvent(e: MeshEvent) {
    if (e.etype === 'node' || e.action === 'nodeconnect' || e.action === 'changenode' || e.action === 'addnode') { void this.refreshNodes().catch(() => {}); }
    if (e.etype !== 'relay' || e.action !== 'relaylog' || typeof e.msgid !== 'number' || typeof e.userid !== 'string') return;
    const account = e.userid.split('/')[2] ?? '';
    if (!(Object.values(MESH_ACCOUNTS) as string[]).includes(account) || account === MESH_ACCOUNTS.admin) return;
    const kind = this.sessionKindFor(e.msgid, account);
    if (!kind) return;
    const args = Array.isArray(e.msgArgs) ? (e.msgArgs as unknown[]) : [];
    const relayId = String(args[0] ?? '');
    const started = [14, 15, 16].includes(e.msgid);
    if (started) {
      const agentIp = String(args[1] ?? '').replace(/^::ffff:/, '');
      const cands = this.pending.filter((p) => p.account === account && Date.now() - p.at < 5 * 60_000);
      const p = cands.find((c) => { const n = this.nodes.get(c.nodeId); return !!n && (n.ip === agentIp || n.host === agentIp); }) ?? (cands.length === 1 ? cands[0] : undefined);
      if (!p) { this.core.audit.log('system', 'remote.session_started', null, { kind, account, relayId, agentIp, note: 'device not identified' }); return; }
      const s: LiveSession = { relayId, deviceId: p.deviceId, kind, adminName: p.adminName, unattended: p.unattended, reason: p.reason, startedAt: Date.now() };
      this.live.set(relayId, s);
      this.core.audit.log(`mesh:${account}`, 'remote.session_started', p.deviceId, { kind, unattended: p.unattended, reason: p.reason, relayId });
      this.emit('session', { deviceId: p.deviceId, active: true, kind, adminName: p.adminName, unattended: p.unattended, reason: p.reason });
    } else {
      const s = this.live.get(relayId);
      const seconds = Number(args[3] ?? 0);
      this.core.audit.log(`mesh:${account}`, 'remote.session_ended', s?.deviceId ?? null, { kind, relayId, seconds });
      if (!s) return;
      this.live.delete(relayId);
      if (![...this.live.values()].some((x) => x.deviceId === s.deviceId && x.kind === s.kind)) this.emit('session', { deviceId: s.deviceId, active: false, kind: s.kind, adminName: s.adminName, unattended: s.unattended, reason: s.reason });
    }
  }

  /** Agent binary and settings for the Collector, fetched from the local MeshCentral (pinned certificate). */
  async agentFiles(arch: keyof typeof AGENT_ARCH_ID): Promise<{ exe: Buffer; msh: Buffer; sha384: string }> {
    if (this.st.state !== 'ready' || !this.meshId || !this.secrets || !this.l) throw new Error('Remote control is not ready');
    const meshPart = this.meshId.split('/')[2]!;
    const exe = await this.localGet(`/meshagents?id=${AGENT_ARCH_ID[arch]}&raw=1&key=${this.secrets.loginKey}`);
    const msh = await this.localGet(`/meshsettings?id=${encodeURIComponent(meshPart)}&key=${this.secrets.loginKey}`);
    if (exe.length < 100_000 || exe.subarray(0, 2).toString() !== 'MZ') throw new Error('MeshCentral did not return a Windows agent (agent files missing on the server?)');
    return { exe, msh, sha384: createHash('sha384').update(exe).digest('hex') };
  }

  private localGet(p: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const req = https.get({ host: '127.0.0.1', port: this.l!.port, path: p, rejectUnauthorized: false, timeout: 60_000 }, (res) => {
        const fp = (res.socket as import('node:tls').TLSSocket).getPeerCertificate().fingerprint256;
        if (fp !== this.st.certFingerprint256) { res.destroy(); reject(new Error('MeshCentral certificate mismatch')); return; }
        if (res.statusCode !== 200) { res.resume(); reject(new Error(`MeshCentral ${p.split('?')[0]}: HTTP ${res.statusCode}`)); return; }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
    });
  }

  async stop() {
    this.stopped = true;
    this.ctl?.close();
    await this.proc?.stop();
  }
}
