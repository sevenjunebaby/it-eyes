import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface ServerConfig {
  dataDir: string;
  port: number;
  bindHost: string;
  /** Only these networks may connect at all (checked before TLS data is read). */
  allowedNetworks: string[];
  /** Host names / IPs written into the server certificate. Clients must use one of these in the URL. */
  serverNames: string[];
  serverIps: string[];
  /** MeshCentral (remote control) HTTPS port, and whether IT EYES starts it. */
  meshPort: number;
  remoteEnabled: boolean;
  /** Ollama (local AI). */
  ollamaUrl: string;
}

export function defaultDataDir(): string {
  if (process.env.ITEYES_DATA_DIR) return process.env.ITEYES_DATA_DIR;
  return process.platform === 'win32' ? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'IT EYES', 'server') : path.resolve('data', 'server');
}

export const DEFAULT_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '::1/128', 'fe80::/10'];

export function configPath(dataDir: string): string { return path.join(dataDir, 'config.json'); }

export function loadConfig(dataDir = defaultDataDir()): ServerConfig {
  const p = configPath(dataDir);
  if (!existsSync(p)) throw new Error(`No config at ${p}. Run: it-eyes-server init`);
  const c = JSON.parse(readFileSync(p, 'utf8')) as Partial<ServerConfig>;
  return {
    dataDir,
    port: c.port ?? 8443,
    bindHost: c.bindHost ?? '0.0.0.0',
    allowedNetworks: c.allowedNetworks ?? DEFAULT_NETWORKS,
    serverNames: c.serverNames ?? [],
    serverIps: c.serverIps ?? [],
    meshPort: c.meshPort ?? 4430,
    remoteEnabled: c.remoteEnabled ?? true,
    ollamaUrl: c.ollamaUrl ?? 'http://127.0.0.1:11434',
  };
}

/**
 * The URL PCs and the admin app use. The IP comes first: small offices often have no internal DNS, and the IP is
 * what the admin typed in the installer. Both are in the server certificate.
 */
export function serverUrlOf(c: ServerConfig): string {
  const host = c.serverIps.find((ip) => ip !== '127.0.0.1' && ip !== '::1') ?? c.serverNames[0] ?? c.serverIps[0];
  if (!host) throw new Error('config has no serverNames/serverIps');
  return `https://${host.includes(':') ? `[${host}]` : host}:${c.port}`;
}
