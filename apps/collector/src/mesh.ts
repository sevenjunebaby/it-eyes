import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import https from 'node:https';
import { createWriteStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Identity { deviceId: string; certPem: string; keyPem: string; serverUrl: string; caPem: string }

function getJson<T>(id: Identity, p: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = https.get(id.serverUrl + p, { ca: id.caPem, cert: id.certPem, key: id.keyPem, minVersion: 'TLSv1.3', timeout: 120_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const t = Buffer.concat(chunks).toString('utf8');
        if ((res.statusCode ?? 500) >= 400) return reject(new Error(`HTTP ${res.statusCode}: ${t.slice(0, 200)}`));
        try { resolve(JSON.parse(t) as T); } catch (e) { reject(e as Error); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const run = (file: string, args: string[], timeout = 300_000) => new Promise<{ code: number; out: string }>((resolve) => {
  execFile(file, args, { windowsHide: true, timeout }, (err, stdout, stderr) => resolve({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0, out: `${stdout}${stderr}` }));
});

/** The MeshCentral agent installs a Windows service called "Mesh Agent". */
export async function meshAgentInstalled(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const r = await run('sc.exe', ['query', 'Mesh Agent'], 15_000);
  return r.code === 0 && /SERVICE_NAME/i.test(r.out);
}

/**
 * Download the agent and its settings from the IT EYES server (mutual TLS), check the SHA-384 the server computed,
 * then use the agent's own documented silent install: meshagent.exe -fullinstall --copy-msh=1.
 */
export async function installMeshAgent(id: Identity, workDir: string): Promise<void> {
  if (process.platform !== 'win32') throw new Error('The remote agent can only be installed on Windows');
  if (await meshAgentInstalled()) return;
  const arch = process.arch === 'arm64' ? 'arm64' : os.arch() === 'ia32' ? 'x86' : 'x64';
  const f = await getJson<{ exeB64: string; msh: string; sha384: string }>(id, `/api/device/mesh/agent?arch=${arch}`);
  const exe = Buffer.from(f.exeB64, 'base64');
  if (createHash('sha384').update(exe).digest('hex') !== f.sha384) throw new Error('agent hash mismatch');
  if (exe.subarray(0, 2).toString() !== 'MZ') throw new Error('not a Windows executable');
  if (!/^MeshServer=wss:\/\//m.test(f.msh) || !/^MeshID=/m.test(f.msh)) throw new Error('invalid agent settings');
  const dir = path.join(workDir, 'meshagent');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const exePath = path.join(dir, 'meshagent.exe');
  await fs.writeFile(exePath, exe);
  await fs.writeFile(path.join(dir, 'meshagent.msh'), f.msh);
  const r = await run(exePath, ['-fullinstall', '--copy-msh=1']);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  if (!(await meshAgentInstalled())) throw new Error(`agent install failed (exit ${r.code}): ${r.out.slice(-300)}`);
}

/**
 * Self-update: download the Employee installer from the IT EYES server (mutual TLS), check size and SHA-256 sent by
 * the server, then run it silently as SYSTEM through a one-time scheduled task, so it survives the installer
 * stopping this service.
 */
export async function downloadAndRunUpdate(id: Identity, workDir: string, u: { version: string; sha256: string; size: number }, onStatus: (s: 'downloading' | 'installing') => void): Promise<void> {
  if (process.platform !== 'win32') throw new Error('updates are only installed on Windows');
  if (u.size > 600 * 1024 * 1024) throw new Error('update too large');
  onStatus('downloading');
  const dir = path.join(workDir, 'update');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const exe = path.join(dir, 'IT-EYES-Employee-Setup.exe');
  await new Promise<void>((resolve, reject) => {
    const req = https.get(`${id.serverUrl}/api/device/update`, { ca: id.caPem, cert: id.certPem, key: id.keyPem, minVersion: 'TLSv1.3', timeout: 120_000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const h = createHash('sha256');
      let n = 0;
      const out = createWriteStream(exe);
      res.on('data', (c: Buffer) => { n += c.length; if (n > u.size) { req.destroy(new Error('update larger than announced')); return; } h.update(c); });
      res.pipe(out);
      out.on('finish', () => (n === u.size && h.digest('hex') === u.sha256 ? resolve() : reject(new Error('update hash mismatch'))));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
  onStatus('installing');
  const log = path.join(dir, 'install.log');
  const task = 'IT EYES Update';
  const tr = `"${exe}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="${log}"`;
  const c = await run('schtasks.exe', ['/Create', '/F', '/TN', task, '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/SC', 'ONCE', '/ST', '23:59', '/TR', tr], 30_000);
  if (c.code !== 0) throw new Error(`could not schedule the update: ${c.out.slice(-300)}`);
  const r = await run('schtasks.exe', ['/Run', '/TN', task], 30_000);
  if (r.code !== 0) throw new Error(`could not start the update: ${r.out.slice(-300)}`);
}
