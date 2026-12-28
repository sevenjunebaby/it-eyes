import type { DeviceHealth, Disk } from './protocol.js';

export interface HealthThresholds {
  offlineAfterSec: number;
  diskWarnPct: number;
  diskCritPct: number;
  diskCritBytes: number;
  cpuWarnPct: number;
  ramWarnPct: number;
}

export const DEFAULT_THRESHOLDS: HealthThresholds = {
  offlineAfterSec: 180,
  diskWarnPct: 15,
  diskCritPct: 10,
  diskCritBytes: 10 * 1024 ** 3,
  cpuWarnPct: 90,
  ramWarnPct: 90,
};

export interface HealthInput {
  online: boolean;
  cpuPct: number | null;
  ramPct: number | null;
  disks: Disk[];
  openProblems: number;
}

/**
 * Dashboard colour. Red = offline or critical, orange = needs attention, green = fine.
 * Reasons are i18n keys with params encoded as "key|param".
 */
export function computeHealth(h: HealthInput, t: HealthThresholds = DEFAULT_THRESHOLDS): { health: DeviceHealth; reasons: string[] } {
  const red: string[] = [];
  const orange: string[] = [];
  if (!h.online) red.push('health.offline');
  for (const d of h.disks) {
    if (d.totalBytes <= 0) continue;
    const pct = (d.freeBytes / d.totalBytes) * 100;
    if (pct < t.diskCritPct || d.freeBytes < t.diskCritBytes) red.push(`health.diskLow|${d.drive}`);
    else if (pct < t.diskWarnPct) orange.push(`health.diskLow|${d.drive}`);
  }
  if (h.online && h.cpuPct !== null && h.cpuPct >= t.cpuWarnPct) orange.push('health.cpuHigh');
  if (h.online && h.ramPct !== null && h.ramPct >= t.ramWarnPct) orange.push('health.ramHigh');
  if (h.openProblems > 0) orange.push('health.openProblems');
  if (red.length) return { health: 'red', reasons: [...red, ...orange] };
  if (orange.length) return { health: 'orange', reasons: orange };
  return { health: 'green', reasons: [] };
}
