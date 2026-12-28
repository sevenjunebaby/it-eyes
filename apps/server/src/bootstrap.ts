import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createCa, issueWithNewKey, lockDownDir, readSecret, writeSecret } from '@it-eyes/node-common';
import { openDb, type DB } from './db/db.js';
import { Audit } from './audit.js';
import { Admins } from './auth/admins.js';
import { Devices } from './devices/devices.js';
import { Enrollment } from './devices/enrollment.js';
import { Tickets } from './tickets/tickets.js';
import { Sealer, createMasterKey, loadCa, loadMasterKey, secretPaths } from './keystore.js';
import { configPath, DEFAULT_NETWORKS, type ServerConfig } from './config.js';

export interface Core { db: DB; audit: Audit; admins: Admins; devices: Devices; enrollment: Enrollment; tickets: Tickets; caPem: string; dataDir: string }

const readText = (p: string) => fs.readFile(p, 'utf8');

/** First-time setup: data dir, master key, CA, server certificate, config. Refuses to overwrite. */
export async function initServer(dataDir: string, names: string[], ips: string[], port = 8443): Promise<void> {
  const sp = secretPaths(dataDir);
  if (await fs.stat(configPath(dataDir)).then(() => true, () => false)) throw new Error(`Already initialised: ${dataDir}`);
  await fs.mkdir(dataDir, { recursive: true });
  await lockDownDir(dataDir);
  await createMasterKey(dataDir);
  const ca = await createCa();
  await writeSecret(sp.caKey, ca.privateKeyPem);
  await fs.writeFile(sp.caCert, ca.certPem);
  const srv = await issueWithNewKey(ca, 'server', names[0] ?? ips[0] ?? 'it-eyes-server', { dnsNames: names, ips, days: 5 * 365 });
  await writeSecret(sp.serverKey, srv.privateKeyPem);
  await fs.writeFile(sp.serverCert, srv.certPem);
  const cfg: Omit<ServerConfig, 'dataDir'> = { port, bindHost: '0.0.0.0', allowedNetworks: DEFAULT_NETWORKS, serverNames: names, serverIps: ips, meshPort: 4430, remoteEnabled: true, ollamaUrl: 'http://127.0.0.1:11434' };
  await fs.writeFile(configPath(dataDir), JSON.stringify(cfg, null, 2));
  const core = await openCore(dataDir);
  core.audit.log('system', 'server.initialised', null, { names, ips });
  core.db.close();
}

export async function openCore(dataDir: string): Promise<Core> {
  const db = openDb(path.join(dataDir, 'it-eyes.db'));
  const audit = new Audit(db);
  const sealer = new Sealer(await loadMasterKey(dataDir));
  const ca = await loadCa(dataDir, readText);
  const tickets = new Tickets(db, audit, dataDir);
  const devices = new Devices(db);
  devices.openProblems = () => tickets.openCountByDevice();
  return { db, audit, admins: new Admins(db, sealer, audit), devices, enrollment: new Enrollment(db, ca, audit), tickets, caPem: ca.certPem, dataDir };
}

export async function loadServerTls(dataDir: string) {
  const sp = secretPaths(dataDir);
  const keyPem = await readSecret(sp.serverKey);
  if (!keyPem) throw new Error('server key missing');
  return { certPem: await readText(sp.serverCert), keyPem, caPem: await readText(sp.caCert) };
}

export async function issueAdminCert(dataDir: string, username: string) {
  return issueWithNewKey(await loadCa(dataDir, readText), 'admin', `admin:${username}`, { days: 2 * 365 });
}
