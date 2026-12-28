import * as z from 'zod';
import type { Core } from '../bootstrap.js';
import type { RemoteService } from '../remote/remote.js';
import { HttpError, type Ctx, type Router } from './router.js';
import type { AdminAuth, DeviceAuth } from './server.js';
import type { DeviceHub } from '../ws/deviceHub.js';

const ID = '([\\w-]{1,64})';

export function registerRemoteRoutes(router: Router, core: Core, remote: RemoteService, deviceHub: DeviceHub) {
  const admin = (method: string, p: string, h: (c: Ctx<AdminAuth>) => unknown) => router.add<AdminAuth>(method, new RegExp(`^/api/admin/${p}$`), 'admin', h);
  const device = (method: string, p: string, h: (c: Ctx<DeviceAuth>) => unknown) => router.add<DeviceAuth>(method, new RegExp(`^/api/device/${p}$`), 'device', h);
  const mustExist = (id: string) => { if (!core.devices.summary(id)) throw new HttpError(404, 'no such device'); };

  admin('GET', 'remote/status', () => remote.status());
  admin('GET', `devices/${ID}/remote`, async (c) => {
    mustExist(c.params[0]!);
    if (!remote.nodeFor(c.params[0]!)) await remote.refreshNodes().catch(() => {});
    return remote.deviceRemoteInfo(c.params[0]!);
  });

  // One click: view / control / terminal / files. Returns a one-time MeshCentral link for the admin app to open.
  admin('POST', `devices/${ID}/remote/session`, async (c) => {
    const id = c.params[0]!;
    mustExist(id);
    const b = await c.body(z.object({ kind: z.enum(['view', 'control', 'terminal', 'files']), unattended: z.boolean().default(false), reason: z.string().max(500).nullable().default(null) }));
    try { return await remote.createSession(id, b.kind, { username: c.auth.username, displayName: c.auth.displayName }, b.unattended, b.reason); } catch (e) { throw new HttpError(409, (e as Error).message); }
  });

  admin('POST', `devices/${ID}/remote/restart`, async (c) => {
    mustExist(c.params[0]!);
    try { await remote.restart(c.params[0]!, c.auth.username); return { ok: true }; } catch (e) { throw new HttpError(409, (e as Error).message); }
  });

  admin('POST', `devices/${ID}/remote/install`, (c) => {
    const id = c.params[0]!;
    mustExist(id);
    if (remote.status().state !== 'ready') throw new HttpError(409, 'Remote control is not ready');
    core.audit.log(c.auth.username, 'remote.agent_install_requested', id);
    if (!deviceHub.send(id, { type: 'meshInstall' })) throw new HttpError(409, 'The PC is offline');
    return { ok: true };
  });

  // Collector downloads the agent through the IT EYES server (mTLS), never from the internet.
  device('GET', 'mesh/agent', async (c) => {
    const arch = c.url.searchParams.get('arch') === 'arm64' ? 'arm64' : c.url.searchParams.get('arch') === 'x86' ? 'x86' : 'x64';
    const f = await remote.agentFiles(arch).catch((e: Error) => { throw new HttpError(503, e.message); });
    core.audit.log(`device:${c.auth.deviceId}`, 'remote.agent_downloaded', c.auth.deviceId, { arch, sha384: f.sha384 });
    c.res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    c.res.end(JSON.stringify({ exeB64: f.exe.toString('base64'), msh: f.msh.toString('utf8'), sha384: f.sha384 }));
    return undefined;
  });
}
