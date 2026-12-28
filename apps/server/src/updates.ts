import { createHash } from 'node:crypto';
import { createReadStream, existsSync, promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Installers shipped inside the server installer (folder "updates" next to node.exe), described by manifest.json
 * written at build time. PCs download the Employee installer from the server over mutual TLS: no internet needed.
 */
export interface UpdateFile { version: string; file: string; sha256: string; size: number }
export interface UpdateManifest { employee?: UpdateFile; admin?: UpdateFile }

export function updatesDir(): string {
  return process.env.ITEYES_UPDATES_DIR ?? path.join(path.dirname(process.execPath), 'updates');
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0), pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] ?? 0) - (pb[i] ?? 0); if (d) return Math.sign(d); }
  return 0;
}

export async function loadManifest(dir = updatesDir()): Promise<UpdateManifest> {
  const p = path.join(dir, 'manifest.json');
  if (!existsSync(p)) return {};
  const m = JSON.parse(await fs.readFile(p, 'utf8')) as UpdateManifest;
  const out: UpdateManifest = {};
  for (const k of ['employee', 'admin'] as const) {
    const f = m[k];
    if (!f || !/^[\w.-]+\.exe$/.test(f.file)) continue;
    const fp = path.join(dir, f.file);
    if (!existsSync(fp)) continue;
    // verify once at start: a corrupted file is never offered
    const h = createHash('sha256');
    await new Promise<void>((res, rej) => createReadStream(fp).on('data', (c) => h.update(c)).on('end', () => res()).on('error', rej));
    if (h.digest('hex') !== f.sha256) continue;
    out[k] = { ...f, size: (await fs.stat(fp)).size };
  }
  return out;
}

export function updateFilePath(f: UpdateFile, dir = updatesDir()) { return path.join(dir, f.file); }
