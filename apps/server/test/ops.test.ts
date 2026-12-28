import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { initServer, openCore, type Core } from '../src/bootstrap.js';
import { listBackups, runBackup } from '../src/backup.js';
import { compareVersions, loadManifest } from '../src/updates.js';
import { getSettings, saveSettings } from '../src/settings.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'iteyes-ops-'));
let core: Core;
beforeAll(async () => {
  await initServer(path.join(tmp, 'server'), ['localhost'], ['127.0.0.1']);
  core = await openCore(path.join(tmp, 'server'));
  mkdirSync(path.join(tmp, 'server', 'meshcentral-data'), { recursive: true });
  writeFileSync(path.join(tmp, 'server', 'meshcentral-data', 'meshcentral.db'), 'x');
});
afterAll(() => { core.db.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); });

describe('backup', () => {
  it('writes a consistent database copy plus keys and MeshCentral data, and keeps the newest N', async () => {
    core.db.prepare(`INSERT INTO devices(id, hostname, status, cert_fingerprint, enrolled_at) VALUES ('d1','PC-01','approved','fp',0)`).run();
    const st = getSettings(core.db);
    saveSettings(core.db, { ...st, backup: { ...st.backup, dir: path.join(tmp, 'bk'), keep: 2 } });
    const a = await runBackup(core, 'test');
    const copy = new Database(path.join(a.path, 'it-eyes.db'), { readonly: true });
    expect(copy.prepare('SELECT hostname FROM devices').all()).toEqual([{ hostname: 'PC-01' }]);
    copy.close();
    expect(existsSync(path.join(a.path, 'server', 'config.json'))).toBe(true);
    expect(existsSync(path.join(a.path, 'server', 'meshcentral-data', 'meshcentral.db'))).toBe(true);
    expect(existsSync(path.join(a.path, 'server', 'it-eyes.db'))).toBe(false);
    for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 1100)); await runBackup(core, 'test'); }
    expect((await listBackups(core)).length).toBe(2);
    expect(readdirSync(path.join(tmp, 'bk')).filter((n) => n.startsWith('it-eyes-backup-'))).toHaveLength(2);
    expect(core.db.prepare(`SELECT COUNT(*) n FROM audit_log WHERE action = 'backup.created'`).get()).toEqual({ n: 4 });
  }, 20_000);
});

describe('updates', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '1.0.0')).toBe(-1);
  });
  it('offers only installers whose hash matches the manifest', async () => {
    const dir = path.join(tmp, 'updates');
    mkdirSync(dir);
    const good = Buffer.from('MZ fake installer');
    writeFileSync(path.join(dir, 'IT-EYES-Employee-Setup-1.0.1.exe'), good);
    writeFileSync(path.join(dir, 'IT-EYES-Admin-Setup-1.0.1.exe'), 'tampered');
    const sha = createHash('sha256').update(good).digest('hex');
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
      employee: { version: '1.0.1', file: 'IT-EYES-Employee-Setup-1.0.1.exe', sha256: sha, size: 1 },
      admin: { version: '1.0.1', file: 'IT-EYES-Admin-Setup-1.0.1.exe', sha256: sha, size: 1 },
    }));
    const m = await loadManifest(dir);
    expect(m.employee).toMatchObject({ version: '1.0.1', sha256: sha, size: good.length });
    expect(m.admin).toBeUndefined();
  });
});
