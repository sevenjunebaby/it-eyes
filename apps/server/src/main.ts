import { loadConfig } from './config.js';
import { loadServerTls, openCore } from './bootstrap.js';
import { createApp } from './http/server.js';
import { runRetention } from './retention.js';

const cfg = loadConfig();
const core = await openCore(cfg.dataDir);
const app = createApp({ ...core, tls: await loadServerTls(cfg.dataDir), allowedNetworks: cfg.allowedNetworks });

app.server.listen(cfg.port, cfg.bindHost, () => {
  console.log(`IT EYES server listening on https://${cfg.bindHost}:${cfg.port} (data: ${cfg.dataDir})`);
  core.audit.log('system', 'server.started', null, { port: cfg.port });
});

const retention = () => { try { runRetention(core.db, core.audit, Date.now(), core.dataDir); } catch (e) { console.error('[retention]', e); } };
setTimeout(retention, 60_000);
const retentionTimer = setInterval(retention, 3600_000);

const stop = async () => {
  clearInterval(retentionTimer);
  core.audit.log('system', 'server.stopped');
  await app.close();
  core.db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
