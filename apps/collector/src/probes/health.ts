import net from 'node:net';
import dns from 'node:dns/promises';
import type { HealthReport } from '@it-eyes/shared';
import { psJson } from './powershell.js';

/**
 * One PowerShell run collects everything Windows-specific. Each part is wrapped in try/catch so a missing
 * feature (e.g. no SecurityCenter2 on Windows Server, no thermal sensor) gives null instead of failing the report.
 * Inputs are validated before being placed in the script (service names, integer seconds).
 */
function healthScript(services: string[], sinceSec: number): string {
  const svc = services.filter((s) => /^[\w.-]{1,128}$/.test(s)).map((s) => `'${s}'`).join(',') || "'EventLog'";
  const since = Math.max(60, Math.min(86_400, Math.floor(sinceSec)));
  return `
$ErrorActionPreference = 'SilentlyContinue'
function ms($d) { if ($d) { ([DateTimeOffset]$d).ToUnixTimeMilliseconds() } else { $null } }
$r = [ordered]@{}

$smart = @()
try {
  $pred = @{}
  Get-CimInstance -Namespace root\\wmi -ClassName MSStorageDriver_FailurePredictStatus | ForEach-Object { $pred[[string]$_.InstanceName] = [bool]$_.PredictFailure }
  Get-PhysicalDisk | ForEach-Object {
    $st = 'unknown'
    if ($_.HealthStatus -eq 'Healthy' -or $_.HealthStatus -eq 0) { $st = 'ok' }
    elseif ($_.HealthStatus -eq 'Warning' -or $_.HealthStatus -eq 1) { $st = 'warning' }
    elseif ($_.HealthStatus -eq 'Unhealthy' -or $_.HealthStatus -eq 2) { $st = 'failed' }
    $smart += [pscustomobject]@{ disk = [string]$_.FriendlyName; status = $st; detail = [string]($_.OperationalStatus -join ',') }
  }
  if ($pred.Values -contains $true) { foreach ($k in $pred.Keys) { if ($pred[$k]) { $smart += [pscustomobject]@{ disk = $k; status = 'warning'; detail = 'SMART predicts failure' } } } }
} catch {}
$r.smart = @($smart)

$ev = @()
try {
  Get-WinEvent -FilterHashtable @{ LogName = 'System','Application'; Level = 1,2; StartTime = (Get-Date).AddSeconds(-${since}) } -MaxEvents 60 | ForEach-Object {
    $m = [string]$_.Message; if ($m.Length -gt 1500) { $m = $m.Substring(0,1500) }
    $ev += [pscustomobject]@{ ts = (ms $_.TimeCreated); log = [string]$_.LogName; source = [string]$_.ProviderName; eventId = [int]$_.Id; level = [int]$_.Level; message = $m }
  }
} catch {}
$r.events = @($ev)

$sv = @()
try { Get-Service -Name ${svc} | ForEach-Object { $sv += [pscustomobject]@{ name = [string]$_.Name; displayName = [string]$_.DisplayName; status = [string]$_.Status; startType = [string]$_.StartType } } } catch {}
$r.services = @($sv)

try {
  $start = (Get-Date).AddDays(-7)
  $fail = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WindowsUpdateClient'; Id = 20; StartTime = $start })
  $ok = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WindowsUpdateClient'; Id = 19; StartTime = $start } -MaxEvents 1)
  $title = $null
  if ($fail.Count -gt 0) { $title = [string]$fail[0].Message; if ($title.Length -gt 400) { $title = $title.Substring(0,400) } }
  $lf = $null; if ($fail.Count -gt 0) { $lf = (ms $fail[0].TimeCreated) }
  $ls = $null; if ($ok.Count -gt 0) { $ls = (ms $ok[0].TimeCreated) }
  $r.updates = [pscustomobject]@{ failedCount7d = $fail.Count; lastFailureTs = $lf; lastFailureTitle = $title; lastSuccessTs = $ls;
    rebootPending = [bool](Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') }
} catch { $r.updates = $null }

try {
  $prods = @()
  Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object {
    $hex = '{0:X6}' -f [int]$_.productState
    $prods += [pscustomobject]@{ name = [string]$_.displayName; enabled = ($hex.Substring(2,2) -eq '10' -or $hex.Substring(2,2) -eq '11'); upToDate = ($hex.Substring(4,2) -eq '00') }
  }
  $rt = $null
  try { $rt = [bool](Get-MpComputerStatus).RealTimeProtectionEnabled } catch {}
  $r.av = [pscustomobject]@{ products = @($prods); defenderRealtime = $rt }
} catch { $r.av = $null }

try {
  $fw = [ordered]@{ domain = $null; private = $null; public = $null }
  Get-NetFirewallProfile | ForEach-Object { $fw[([string]$_.Name).ToLower()] = [bool]$_.Enabled }
  $r.firewall = [pscustomobject]$fw
} catch { $r.firewall = $null }

try {
  $gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop
  $gok = $null
  if ($gw) { $gok = [bool](Test-Connection -ComputerName $gw -Count 1 -Quiet) }
  $r.gatewayOk = $gok
} catch { $r.gatewayOk = $null }

try {
  $t = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | ForEach-Object { ($_.CurrentTemperature / 10) - 273.15 } | Where-Object { $_ -gt 1 -and $_ -lt 150 })
  if ($t.Count -gt 0) { $r.temperatureC = ($t | Measure-Object -Maximum).Maximum } else { $r.temperatureC = $null }
} catch { $r.temperatureC = $null }

[pscustomobject]$r | ConvertTo-Json -Depth 5 -Compress`;
}

const arr = <T>(v: T[] | T | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);

/** TCP connect time to the server; DNS check only when the server is addressed by name. */
async function networkFromNode(serverUrl: string): Promise<{ dnsOk: boolean | null; serverLatencyMs: number | null }> {
  const u = new URL(serverUrl);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let dnsOk: boolean | null = null;
  if (!net.isIP(host) && host !== 'localhost') { try { await dns.lookup(host); dnsOk = true; } catch { dnsOk = false; } }
  const start = process.hrtime.bigint();
  const latency = await new Promise<number | null>((resolve) => {
    const s = net.connect({ host, port: Number(u.port || 443), timeout: 3000 }, () => { s.destroy(); resolve(Number(process.hrtime.bigint() - start) / 1e6); });
    s.on('error', () => resolve(null));
    s.on('timeout', () => { s.destroy(); resolve(null); });
  });
  return { dnsOk, serverLatencyMs: latency };
}

export async function healthReport(services: string[], sinceSec: number, serverUrl: string): Promise<HealthReport> {
  const netInfo = await networkFromNode(serverUrl);
  if (process.platform !== 'win32') {
    return { ts: Date.now(), smart: [], events: [], services: [], updates: null, av: null, firewall: null, network: { gatewayOk: null, ...netInfo }, temperatureC: null };
  }
  type Raw = Omit<HealthReport, 'ts' | 'network'> & { gatewayOk: boolean | null };
  const r = await psJson<Raw>(healthScript(services, sinceSec), 120_000);
  return {
    ts: Date.now(),
    smart: arr(r.smart).slice(0, 32).map((x) => ({ disk: String(x.disk).slice(0, 200), status: x.status, detail: x.detail ? String(x.detail).slice(0, 300) : null })),
    events: arr(r.events).filter((e) => e.ts).slice(0, 100).map((e) => ({ ...e, source: String(e.source).slice(0, 200), log: String(e.log).slice(0, 64), message: String(e.message ?? '').slice(0, 2000) })),
    services: arr(r.services).slice(0, 100),
    updates: r.updates ?? null,
    av: r.av ? { products: arr(r.av.products).slice(0, 10), defenderRealtime: r.av.defenderRealtime ?? null } : null,
    firewall: r.firewall ?? null,
    network: { gatewayOk: r.gatewayOk ?? null, ...netInfo },
    temperatureC: typeof r.temperatureC === 'number' ? r.temperatureC : null,
  };
}
