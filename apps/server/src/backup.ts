import { promises as fs } from 'node:fs';
import path from 'node:path';
import { lockDownDir } from '@it-eyes/node-common';
import type { Core } from './bootstrap.js';
import { getSettings } from './settings.js';

const PREFIX = 'it-eyes-backup-';
// Not copied: the live database (copied with SQLite's online backup instead), logs, and MeshCentral's own backups.
const SKIP = new Set(['it-eyes.db', 'it-eyes.db-wal', 'it-eyes.db-shm', 'logs', 'meshcentral-backups', 'meshagent', 'update']);

export function backupDir(core: Core): string {
  const d = getSettings(core.db).backup.dir;
  return d || path.join(path.dirname(core.dataDir), 'backups');
}

async function copyTree(src: string, dst: string): Promise<number> {
  let bytes = 0;
  await fs.mkdir(dst, { recursive: true });
  for (const e of await fs.readdir(src, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) bytes += await copyTree(s, d);
    else if (e.isFile()) { await fs.copyFile(s, d); bytes += (await fs.stat(d)).size; }
  }
  return bytes;
}

export interface BackupInfo { name: string; path: string; createdAt: number; bytes: number }

export async function listBackups(core: Core): Promise<BackupInfo[]> {
  const dir = backupDir(core);
  let names: string[] = [];
  try { names = (await fs.readdir(dir)).filter((n) => n.startsWith(PREFIX)).sort().reverse(); } catch { return []; }
  const out: BackupInfo[] = [];
  for (const n of names) {
    try {
      const m = JSON.parse(await fs.readFile(path.join(dir, n, 'backup.json'), 'utf8')) as { createdAt: number; bytes: number };
      out.push({ name: n, path: path.join(dir, n), createdAt: m.createdAt, bytes: m.bytes });
    } catch { /* incomplete backup: ignored */ }
  }
  return out;
}

/**
 * Consistent copy of the database (SQLite online backup) plus keys, config, attachments and MeshCentral data.
 * The keys are DPAPI-protected for this PC: restore on the same PC, or see the guide for moving to a new one.
 */
export async function runBackup(core: Core, actor: string): Promise<BackupInfo> {
  const dir = backupDir(core);
  await fs.mkdir(dir, { recursive: true });
  await lockDownDir(dir);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const name = `${PREFIX}${stamp}`;
  const tmp = path.join(dir, `.${name}.partial`);
  await fs.rm(tmp, { recursive: true, force: true });
  try {
    await fs.mkdir(tmp, { recursive: true });
    await core.db.backup(path.join(tmp, 'it-eyes.db'));
    let bytes = (await fs.stat(path.join(tmp, 'it-eyes.db'))).size;
    bytes += await copyTree(core.dataDir, path.join(tmp, 'server'));
    const createdAt = Date.now();
    await fs.writeFile(path.join(tmp, 'backup.json'), JSON.stringify({ kind: 'it-eyes-backup', version: 1, createdAt, bytes, host: process.env.COMPUTERNAME ?? null }, null, 2));
    await fs.rename(tmp, path.join(dir, name));
    core.audit.log(actor, 'backup.created', name, { bytes, dir });
    // keep the newest N
    const keep = getSettings(core.db).backup.keep;
    const all = (await fs.readdir(dir)).filter((n) => n.startsWith(PREFIX)).sort().reverse();
    for (const old of all.slice(keep)) { await fs.rm(path.join(dir, old), { recursive: true, force: true }); core.audit.log('system', 'backup.deleted', old); }
    return { name, path: path.join(dir, name), createdAt, bytes };
  } catch (e) {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    core.audit.log(actor, 'backup.failed', null, { error: (e as Error).message });
    throw e;
  }
}

/** Once a day after the configured hour; at most one backup per 20 hours. */
export function scheduleBackups(core: Core, log: (s: string) => void): () => void {
  let running = false;
  const tick = async () => {
    const b = getSettings(core.db).backup;
    if (!b.enabled || running || new Date().getHours() < b.hour) return;
    const last = (await listBackups(core))[0];
    if (last && Date.now() - last.createdAt < 20 * 3600_000) return;
    running = true;
    try { const r = await runBackup(core, 'system'); log(`backup written: ${r.path}`); } catch (e) { log(`backup failed: ${(e as Error).message}`); } finally { running = false; }
  };
  const t = setInterval(() => void tick(), 15 * 60_000);
  setTimeout(() => void tick(), 5 * 60_000);
  return () => clearInterval(t);
}
