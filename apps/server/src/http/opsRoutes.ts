import { createReadStream } from 'node:fs';
import * as z from 'zod';
import type { Core } from '../bootstrap.js';
import { backupDir, listBackups, runBackup } from '../backup.js';
import { compareVersions, updateFilePath, type UpdateManifest } from '../updates.js';
import { getSettings } from '../settings.js';
import type { DeviceHub } from '../ws/deviceHub.js';
import { HttpError, type Ctx, type Router } from './router.js';
import type { AdminAuth, DeviceAuth } from './server.js';

export interface OpsOptions { manifest: () => UpdateManifest; serverUrl: string | null }

/** Backups, PC enrollment files and updates: everything the CLI did, available from the admin app. */
export function registerOpsRoutes(router: Router, core: Core, deviceHub: DeviceHub, o: OpsOptions) {
  const admin = (method: string, p: string, h: (c: Ctx<AdminAuth>) => unknown) => router.add<AdminAuth>(method, new RegExp(`^/api/admin/${p}$`), 'admin', h);
  const device = (method: string, p: string, h: (c: Ctx<DeviceAuth>) => unknown) => router.add<DeviceAuth>(method, new RegExp(`^/api/device/${p}$`), 'device', h);

  admin('GET', 'backups', async () => ({ dir: backupDir(core), backups: await listBackups(core) }));
  admin('POST', 'backups', async (c) => { try { return await runBackup(core, c.auth.username); } catch (e) { throw new HttpError(500, `Backup failed: ${(e as Error).message}`); } });

  // Enrollment file for the Employee installer (used by many PCs; each PC still needs approval).
  admin('POST', 'enroll-bundle', async (c) => {
    const b = await c.body(z.object({ uses: z.number().int().min(1).max(500).default(40), days: z.number().int().min(1).max(90).default(30), label: z.string().max(100).nullable().default(null) }));
    if (!o.serverUrl) throw new HttpError(500, 'Server address unknown');
    const token = core.enrollment.createToken(b.uses, b.days, b.label, c.auth.username);
    return { kind: 'it-eyes-enroll', version: 1, serverUrl: o.serverUrl, caPem: core.caPem, enrollToken: token };
  });

  admin('GET', 'updates', () => {
    const m = o.manifest();
    const devices = core.db.prepare(`SELECT agent_version AS v, COUNT(*) AS n FROM devices WHERE status = 'approved' GROUP BY agent_version`).all() as Array<{ v: string | null; n: number }>;
    return { employee: m.employee ?? null, admin: m.admin ?? null, devicesByVersion: devices, autoEmployee: getSettings(core.db).updates.autoEmployee };
  });
  admin('GET', 'updates/admin-installer', (c) => {
    const f = o.manifest().admin;
    if (!f) throw new HttpError(404, 'No admin installer on the server');
    core.audit.log(c.auth.username, 'update.admin_downloaded', f.version);
    c.res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.size, 'x-sha256': f.sha256, 'x-version': f.version, 'cache-control': 'no-store' });
    createReadStream(updateFilePath(f)).on('error', () => c.res.destroy()).pipe(c.res);
    return undefined;
  });

  device('GET', 'update', (c) => {
    const f = o.manifest().employee;
    if (!f) throw new HttpError(404, 'no update');
    core.audit.log(`device:${c.auth.deviceId}`, 'update.downloaded', c.auth.deviceId, { version: f.version });
    c.res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.size, 'x-sha256': f.sha256, 'cache-control': 'no-store' });
    createReadStream(updateFilePath(f)).on('error', () => c.res.destroy()).pipe(c.res);
    return undefined;
  });

  // Offer the update to PCs with an older Collector (at most every 6 hours per PC, at most 5 at a time).
  const offered = new Map<string, number>();
  let inFlight = 0;
  const offer = (id: string, version: string | undefined) => {
    const f = o.manifest().employee;
    if (!f || !version || !getSettings(core.db).updates.autoEmployee || compareVersions(f.version, version) <= 0) return;
    if (Date.now() - (offered.get(id) ?? 0) < 6 * 3600_000 || inFlight >= 5) return;
    offered.set(id, Date.now());
    inFlight++;
    setTimeout(() => { inFlight = Math.max(0, inFlight - 1); }, 10 * 60_000);
    if (deviceHub.send(id, { type: 'update', version: f.version, sha256: f.sha256, size: f.size })) core.audit.log('system', 'update.offered', id, { from: version, to: f.version });
  };
  deviceHub.hooks.push({
    onMessage: (id, m) => {
      if (m.type === 'hello') offer(id, m.system.agentVersion);
      if (m.type === 'updateStatus') {
        core.audit.log(`device:${id}`, `update.${m.status}`, id, { version: m.version, error: m.error });
        if (m.status !== 'downloading') inFlight = Math.max(0, inFlight - 1);
      }
    },
  });
}
