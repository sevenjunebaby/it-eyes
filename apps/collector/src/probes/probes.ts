import os from 'node:os';
import { promises as fs } from 'node:fs';
import type { Disk, Metrics, SoftwareItem, SystemInfo } from '@it-eyes/shared';
import { psJson } from './powershell.js';

import { VERSION } from '@it-eyes/shared';
export const AGENT_VERSION = VERSION;
const isWin = process.platform === 'win32';

/** CPU % since the previous call, from os.cpus() tick counters (no external process). */
export class CpuMeter {
  private prev = this.snapshot();
  private snapshot() {
    let idle = 0, total = 0;
    for (const c of os.cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
    return { idle, total };
  }
  read(): number {
    const cur = this.snapshot();
    const dt = cur.total - this.prev.total, di = cur.idle - this.prev.idle;
    this.prev = cur;
    return dt > 0 ? Math.min(100, Math.max(0, ((dt - di) / dt) * 100)) : 0;
  }
}

interface WinSystem { caption: string; version: string; build: string; bootMs: number; user: string | null; drives: string[] }

const WIN_SYSTEM_PS = `
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$drives = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { $_.DeviceID })
[pscustomobject]@{
  caption = [string]$os.Caption
  version = [string]$os.Version
  build   = [string]$os.BuildNumber
  bootMs  = ([DateTimeOffset]$os.LastBootUpTime).ToUnixTimeMilliseconds()
  user    = [string]$cs.UserName
  drives  = $drives
} | ConvertTo-Json -Compress`;

// Installed programs from the standard Uninstall registry keys (64-bit, 32-bit, and per-machine only).
const WIN_SOFTWARE_PS = `
$keys = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$items = Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } |
  ForEach-Object { [pscustomobject]@{ name=[string]$_.DisplayName; version=[string]$_.DisplayVersion; publisher=[string]$_.Publisher; installedOn=[string]$_.InstallDate } }
@($items) | ConvertTo-Json -Compress -Depth 2`;

let cachedWin: { at: number; v: WinSystem } | null = null;

async function winSystem(maxAgeMs: number): Promise<WinSystem> {
  if (cachedWin && Date.now() - cachedWin.at < maxAgeMs) return cachedWin.v;
  const v = await psJson<WinSystem>(WIN_SYSTEM_PS);
  v.drives = Array.isArray(v.drives) ? v.drives : v.drives ? [v.drives as unknown as string] : [];
  cachedWin = { at: Date.now(), v };
  return v;
}

function ipv4s(): string[] {
  return Object.values(os.networkInterfaces()).flat().filter((i): i is os.NetworkInterfaceInfo => !!i && !i.internal && i.family === 'IPv4').map((i) => i.address).slice(0, 32);
}

export async function systemInfo(): Promise<SystemInfo> {
  if (isWin) {
    const w = await winSystem(10 * 60_000);
    return { hostname: os.hostname(), osName: w.caption, osVersion: `${w.version} (build ${w.build})`, lastBootTs: w.bootMs, ips: ipv4s(), currentUser: w.user || null, agentVersion: AGENT_VERSION };
  }
  return {
    hostname: os.hostname(), osName: `${os.type()} ${os.release()}`, osVersion: os.version(),
    lastBootTs: Math.round(Date.now() - os.uptime() * 1000), ips: ipv4s(), currentUser: os.userInfo().username, agentVersion: AGENT_VERSION,
  };
}

async function diskOf(drive: string, mount: string): Promise<Disk | null> {
  try {
    const s = await fs.statfs(mount);
    return { drive, totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  } catch { return null; }
}

export async function disks(): Promise<Disk[]> {
  if (isWin) {
    const w = await winSystem(10 * 60_000);
    const r = await Promise.all(w.drives.map((d) => diskOf(d, `${d}\\`)));
    return r.filter((x): x is Disk => !!x);
  }
  const d = await diskOf('/', '/');
  return d ? [d] : [];
}

export async function metrics(cpu: CpuMeter): Promise<Metrics> {
  const total = os.totalmem();
  return { ts: Date.now(), cpuPct: Math.round(cpu.read() * 10) / 10, ramUsedBytes: total - os.freemem(), ramTotalBytes: total, disks: await disks() };
}

export async function software(): Promise<SoftwareItem[]> {
  if (!isWin) return [];
  const raw = await psJson<Array<Record<string, string>> | Record<string, string> | null>(WIN_SOFTWARE_PS, 120_000);
  const list = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
  const seen = new Set<string>();
  const out: SoftwareItem[] = [];
  for (const r of list) {
    const name = (r.name ?? '').trim().slice(0, 300);
    if (!name) continue;
    const version = (r.version ?? '').trim().slice(0, 100) || null;
    const key = `${name}\u0000${version ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const d = (r.installedOn ?? '').trim();
    out.push({ name, version, publisher: (r.publisher ?? '').trim().slice(0, 300) || null, installedOn: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null });
  }
  return out.slice(0, 5000);
}
