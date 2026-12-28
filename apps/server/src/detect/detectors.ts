import type { Disk, HealthReport, ProblemKind } from '@it-eyes/shared';

export interface DetectionSettings {
  diskCritPct: number; diskCritGB: number; diskResolvePct: number; diskResolveGB: number;
  cpuPct: number; cpuMinutes: number; cpuResolvePct: number;
  ramPct: number; ramMinutes: number; ramResolvePct: number;
  uptimeDays: number; offlineHours: number;
  tempC: number; tempResolveC: number;
  watchedServices: string[];
  healthIntervalSec: number;
  notifyMaxPerHour: number;
  reopenWindowHours: number;
  eventResolveHours: number;
  networkLatencyMs: number;
}

export const DEFAULT_DETECTION: DetectionSettings = {
  diskCritPct: 10, diskCritGB: 10, diskResolvePct: 13, diskResolveGB: 12,
  cpuPct: 90, cpuMinutes: 10, cpuResolvePct: 75,
  ramPct: 90, ramMinutes: 10, ramResolvePct: 80,
  uptimeDays: 14, offlineHours: 96,
  tempC: 85, tempResolveC: 75,
  watchedServices: ['Dhcp', 'Dnscache', 'EventLog', 'Winmgmt', 'LanmanWorkstation', 'Spooler', 'mpssvc', 'BFE'],
  healthIntervalSec: 300,
  notifyMaxPerHour: 3,
  reopenWindowHours: 24,
  eventResolveHours: 24,
  networkLatencyMs: 500,
};

export interface Finding {
  key: string;            // stable per device, e.g. "disk_low:C:"
  kind: ProblemKind;
  severity: 'low' | 'medium' | 'high';
  params: Record<string, string | number>;
  notify: boolean;        // send the employee a notification when the ticket opens
}

/** Which keys a source owns: only those can be auto-resolved when that source reports. */
export type Source = 'metrics' | 'health' | 'presence';
export const SOURCE_KINDS: Record<Source, ProblemKind[]> = {
  metrics: ['disk_low', 'cpu_high', 'ram_high', 'uptime'],
  health: ['smart', 'event_critical', 'service_stopped', 'update_failed', 'av_off', 'firewall_off', 'network', 'temperature'],
  presence: ['offline'],
};

const GB = 1024 ** 3;
export const fmtGB = (b: number) => (b >= 10 * GB ? `${Math.round(b / GB)} GB` : `${(b / GB).toFixed(1)} GB`);

export interface MetricsInput {
  disks: Disk[];
  /** CPU/RAM samples of the last window (oldest first), with server timestamps. */
  samples: Array<{ ts: number; cpuPct: number; ramPct: number }>;
  lastBootTs: number | null;
  now: number;
  sampleIntervalSec: number;
}

/**
 * Metric problems. `open` = keys already open for this device, used for hysteresis:
 * an open problem stays active until the value is clearly back to normal.
 */
export function detectFromMetrics(m: MetricsInput, s: DetectionSettings, open: Set<string>): Finding[] {
  const out: Finding[] = [];
  for (const d of m.disks) {
    if (d.totalBytes <= 0) continue;
    const pct = (d.freeBytes / d.totalBytes) * 100;
    const key = `disk_low:${d.drive}`;
    const bad = pct < s.diskCritPct || d.freeBytes < s.diskCritGB * GB;
    const stillBad = open.has(key) && (pct < s.diskResolvePct || d.freeBytes < s.diskResolveGB * GB);
    if (bad || stillBad) out.push({ key, kind: 'disk_low', severity: pct < s.diskCritPct / 2 ? 'high' : 'medium', params: { drive: d.drive, free: fmtGB(d.freeBytes), pct: Math.round(pct) }, notify: true });
  }
  const sustained = (field: 'cpuPct' | 'ramPct', threshold: number, resolve: number, minutes: number, kind: 'cpu_high' | 'ram_high') => {
    const windowStart = m.now - minutes * 60_000;
    const win = m.samples.filter((x) => x.ts >= windowStart);
    // need most of the window covered (allow 30% missing samples)
    const needed = Math.max(2, Math.floor(((minutes * 60) / m.sampleIntervalSec) * 0.7));
    if (win.length === 0) return;
    const avg = win.reduce((a, x) => a + x[field], 0) / win.length;
    const allHigh = win.length >= needed && win.every((x) => x[field] >= threshold);
    const stillHigh = open.has(kind) && avg >= resolve;
    if (allHigh || stillHigh) out.push({ key: kind, kind, severity: 'medium', params: { minutes, value: Math.round(avg) }, notify: true });
  };
  sustained('cpuPct', s.cpuPct, s.cpuResolvePct, s.cpuMinutes, 'cpu_high');
  sustained('ramPct', s.ramPct, s.ramResolvePct, s.ramMinutes, 'ram_high');
  if (m.lastBootTs) {
    const days = Math.floor((m.now - m.lastBootTs) / 86_400_000);
    if (days >= s.uptimeDays) out.push({ key: 'uptime', kind: 'uptime', severity: 'low', params: { days }, notify: true });
  }
  return out;
}

export interface HealthInput {
  report: HealthReport;
  previous: HealthReport | null;
  /** Critical events seen in the last eventResolveHours (from the event store), newest first. */
  recentCritical: Array<{ ts: number; source: string; eventId: number }>;
  now: number;
}

export function detectFromHealth(h: HealthInput, s: DetectionSettings, open: Set<string>): Finding[] {
  const out: Finding[] = [];
  const r = h.report;
  for (const d of r.smart) {
    const key = `smart:${d.disk}`;
    // SMART rarely recovers: stay open until two healthy reports in a row
    const prevOk = h.previous?.smart.find((x) => x.disk === d.disk)?.status === 'ok';
    if (d.status === 'warning' || d.status === 'failed' || (open.has(key) && !(d.status === 'ok' && prevOk)))
      out.push({ key, kind: 'smart', severity: d.status === 'failed' ? 'high' : 'high', params: { disk: d.disk, status: d.status }, notify: true });
  }
  if (h.recentCritical.length > 0) {
    const last = h.recentCritical[0]!;
    out.push({ key: 'event_critical', kind: 'event_critical', severity: 'medium', params: { source: last.source, eventId: last.eventId, count: h.recentCritical.length }, notify: false });
  }
  const watched = new Set(s.watchedServices.map((x) => x.toLowerCase()));
  for (const svc of r.services) {
    if (!watched.has(svc.name.toLowerCase())) continue;
    const key = `service_stopped:${svc.name.toLowerCase()}`;
    const stopped = svc.startType.toLowerCase().startsWith('auto') && svc.status.toLowerCase() !== 'running';
    const prev = h.previous?.services.find((x) => x.name.toLowerCase() === svc.name.toLowerCase());
    const prevStopped = !!prev && prev.status.toLowerCase() !== 'running';
    // two reports in a row, so a service restarting during a report does not open a ticket
    if (stopped && (prevStopped || open.has(key))) out.push({ key, kind: 'service_stopped', severity: 'medium', params: { service: svc.displayName || svc.name }, notify: true });
  }
  if (r.updates && r.updates.failedCount7d > 0 && !(r.updates.lastSuccessTs && r.updates.lastFailureTs && r.updates.lastSuccessTs > r.updates.lastFailureTs))
    out.push({ key: 'update_failed', kind: 'update_failed', severity: 'medium', params: { count: r.updates.failedCount7d, title: r.updates.lastFailureTitle ?? '' }, notify: false });
  if (r.av) {
    const anyOn = r.av.products.some((p) => p.enabled) || r.av.defenderRealtime === true;
    const known = r.av.products.length > 0 || r.av.defenderRealtime !== null;
    if (known && !anyOn) out.push({ key: 'av_off', kind: 'av_off', severity: 'high', params: {}, notify: true });
  }
  if (r.firewall) {
    const off = (['domain', 'private', 'public'] as const).filter((p) => r.firewall![p] === false);
    if (off.length) out.push({ key: 'firewall_off', kind: 'firewall_off', severity: 'high', params: { profiles: off.join(', ') }, notify: true });
  }
  if (r.network) {
    const problems: string[] = [];
    if (r.network.gatewayOk === false) problems.push('gateway unreachable');
    if (r.network.dnsOk === false) problems.push('DNS not working');
    if (r.network.serverLatencyMs !== null && r.network.serverLatencyMs > s.networkLatencyMs) problems.push(`slow (${Math.round(r.network.serverLatencyMs)} ms)`);
    const prevBad = !!h.previous?.network && (h.previous.network.gatewayOk === false || h.previous.network.dnsOk === false || (h.previous.network.serverLatencyMs ?? 0) > s.networkLatencyMs);
    if (problems.length && (prevBad || open.has('network'))) out.push({ key: 'network', kind: 'network', severity: 'medium', params: { detail: problems.join(', ') }, notify: true });
  }
  if (r.temperatureC !== null) {
    const prevHot = (h.previous?.temperatureC ?? 0) >= s.tempC;
    if ((r.temperatureC >= s.tempC && prevHot) || (open.has('temperature') && r.temperatureC >= s.tempResolveC))
      out.push({ key: 'temperature', kind: 'temperature', severity: 'high', params: { value: Math.round(r.temperatureC) }, notify: true });
  }
  return out;
}

export function detectOffline(lastSeen: number | null, online: boolean, now: number, s: DetectionSettings): Finding[] {
  if (online || !lastSeen) return [];
  const hours = Math.floor((now - lastSeen) / 3600_000);
  return hours >= s.offlineHours ? [{ key: 'offline', kind: 'offline', severity: 'low', params: { hours: s.offlineHours }, notify: false }] : [];
}
