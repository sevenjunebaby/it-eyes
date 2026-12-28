import { loadConfig, serverUrlOf } from './config.js';
import { scheduleBackups } from './backup.js';
import { loadManifest, updatesDir, type UpdateManifest } from './updates.js';
import { loadServerTls, openCore } from './bootstrap.js';
import { createApp } from './http/server.js';
import { runRetention } from './retention.js';
import { RemoteService } from './remote/remote.js';

async function main() {
  const cfg = loadConfig();
  const core = await openCore(cfg.dataDir);
  const remote = new RemoteService(core, { port: cfg.meshPort, serverNames: cfg.serverNames, serverIps: cfg.serverIps, enabled: cfg.remoteEnabled, allowedNetworks: cfg.allowedNetworks });
  let manifest: UpdateManifest = {};
  try { manifest = await loadManifest(); } catch (e) { console.error('[updates]', (e as Error).message); }
  if (manifest.employee) console.log(`[updates] Employee ${manifest.employee.version} available in ${updatesDir()}`);
  const app = createApp({ ...core, tls: await loadServerTls(cfg.dataDir), allowedNetworks: cfg.allowedNetworks, remote, ollamaUrl: cfg.ollamaUrl, manifest: () => manifest, serverUrl: serverUrlOf(cfg) });

  app.server.listen(cfg.port, cfg.bindHost, () => {
    console.log(`IT EYES server listening on https://${cfg.bindHost}:${cfg.port} (data: ${cfg.dataDir})`);
    core.audit.log('system', 'server.started', null, { port: cfg.port });
  });
  remote.on('status', (s) => console.log(`[remote] ${s.state}${s.error ? `: ${s.error}` : ''}`));
  void remote.start();

  const retention = () => { try { runRetention(core.db, core.audit, Date.now(), core.dataDir); } catch (e) { console.error('[retention]', e); } };
  setTimeout(retention, 60_000);
  const retentionTimer = setInterval(retention, 3600_000);
  const stopBackups = scheduleBackups(core, (m) => console.log(`[backup] ${m}`));

  const stop = async () => {
    clearInterval(retentionTimer);
    stopBackups();
    core.audit.log('system', 'server.stopped');
    await remote.stop();
    await app.close();
    core.db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
