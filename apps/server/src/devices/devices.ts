import { computeHealth, type DeviceDetail, type DeviceSummary, type Disk, type Metrics, type MetricPoint, type SoftwareItem, type SystemInfo } from '@it-eyes/shared';
import type { DB } from '../db/db.js';
import { getSettings } from '../settings.js';

interface DeviceRow {
  id: string; hostname: string; status: 'approved' | 'revoked'; cert_fingerprint: string; os_name: string | null; os_version: string | null;
  last_boot_ts: number | null; ips_json: string; current_user: string | null; last_seen: number | null; last_cpu_pct: number | null;
  last_ram_pct: number | null; last_disks_json: string; enrolled_at: number;
}

export function minFreePct(disks: Disk[]): number | null {
  const v = disks.filter((d) => d.totalBytes > 0).map((d) => (d.freeBytes / d.totalBytes) * 100);
  return v.length ? Math.min(...v) : null;
}

export class Devices {
  /** Devices with an open WebSocket right now. */
  readonly connected = new Set<string>();
  /** Set by bootstrap: open ticket count per device. */
  openProblems: () => Map<string, number> = () => new Map();

  constructor(private db: DB) {}

  byCertFingerprint(fp: string): DeviceRow | undefined {
    return this.db.prepare('SELECT * FROM devices WHERE cert_fingerprint = ?').get(fp) as DeviceRow | undefined;
  }

  updateSystem(id: string, s: SystemInfo): void {
    this.db
      .prepare('UPDATE devices SET hostname = ?, os_name = ?, os_version = ?, last_boot_ts = ?, ips_json = ?, current_user = ?, agent_version = ?, last_seen = ? WHERE id = ?')
      .run(s.hostname, s.osName, s.osVersion, s.lastBootTs, JSON.stringify(s.ips), s.currentUser, s.agentVersion, Date.now(), id);
  }

  recordMetrics(id: string, m: Metrics): void {
    const now = Date.now();
    // Trust the server clock for the row key (PC clocks drift); clamp duplicates within the same second.
    const ts = Math.floor(now / 1000) * 1000;
    const ramPct = m.ramTotalBytes > 0 ? (m.ramUsedBytes / m.ramTotalBytes) * 100 : 0;
    const disks = JSON.stringify(m.disks);
    this.db.transaction(() => {
      this.db
        .prepare('INSERT OR REPLACE INTO metric_samples(device_id, ts, cpu_pct, ram_pct, disk_min_free_pct, disks_json) VALUES (?,?,?,?,?,?)')
        .run(id, ts, m.cpuPct, ramPct, minFreePct(m.disks), disks);
      this.db.prepare('UPDATE devices SET last_cpu_pct = ?, last_ram_pct = ?, last_disks_json = ?, last_seen = ? WHERE id = ?').run(m.cpuPct, ramPct, disks, now, id);
    })();
  }

  replaceSoftware(id: string, items: SoftwareItem[]): void {
    const now = Date.now();
    this.db.transaction(() => {
      const up = this.db.prepare(`INSERT INTO software(device_id, name, version, publisher, installed_on, first_seen, last_seen) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(device_id, name, version) DO UPDATE SET publisher = excluded.publisher, installed_on = excluded.installed_on, last_seen = excluded.last_seen`);
      for (const it of items) up.run(id, it.name, it.version ?? '', it.publisher, it.installedOn, now, now);
      this.db.prepare('DELETE FROM software WHERE device_id = ? AND last_seen < ?').run(id, now);
    })();
  }

  touch(id: string): void { this.db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), id); }

  revoke(id: string): boolean {
    return this.db.prepare(`UPDATE devices SET status = 'revoked', revoked_at = ? WHERE id = ? AND status = 'approved'`).run(Date.now(), id).changes > 0;
  }

  private toSummary(r: DeviceRow, now: number, open?: Map<string, number>): DeviceSummary {
    const th = getSettings(this.db).thresholds;
    const disks = JSON.parse(r.last_disks_json) as Disk[];
    const online = this.connected.has(r.id) && r.last_seen !== null && now - r.last_seen < th.offlineAfterSec * 1000;
    const openProblems = (open ?? this.openProblems()).get(r.id) ?? 0;
    const { health, reasons } = r.status === 'revoked' ? { health: 'red' as const, reasons: ['health.offline'] } : computeHealth({ online, cpuPct: r.last_cpu_pct, ramPct: r.last_ram_pct, disks, openProblems }, th);
    return {
      id: r.id, hostname: r.hostname, status: r.status, online, lastSeen: r.last_seen, currentUser: r.current_user,
      ips: JSON.parse(r.ips_json) as string[], osName: r.os_name, osVersion: r.os_version, lastBootTs: r.last_boot_ts,
      cpuPct: r.last_cpu_pct, ramPct: r.last_ram_pct, disks, openProblems, health, healthReasons: reasons,
    };
  }

  list(now = Date.now()): DeviceSummary[] {
    const open = this.openProblems();
    return (this.db.prepare(`SELECT * FROM devices WHERE status = 'approved' ORDER BY hostname COLLATE NOCASE`).all() as DeviceRow[]).map((r) => this.toSummary(r, now, open));
  }

  summary(id: string, now = Date.now()): DeviceSummary | null {
    const r = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
    return r ? this.toSummary(r, now) : null;
  }

  /** Detail with 7-day history in 15-minute buckets (raw data) and the software list. */
  detail(id: string, now = Date.now()): DeviceDetail | null {
    const r = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
    if (!r) return null;
    const bucket = 15 * 60_000;
    const history = this.db
      .prepare(`SELECT (ts / ?) * ? AS ts, AVG(cpu_pct) AS cpuPct, AVG(ram_pct) AS ramPct, MIN(disk_min_free_pct) AS diskMinFreePct
                FROM metric_samples WHERE device_id = ? AND ts >= ? GROUP BY ts / ? ORDER BY 1`)
      .all(bucket, bucket, id, now - 7 * 86_400_000, bucket) as MetricPoint[];
    const software = (this.db.prepare('SELECT name, version, publisher, installed_on FROM software WHERE device_id = ? ORDER BY name COLLATE NOCASE').all(id) as Array<{
      name: string; version: string; publisher: string | null; installed_on: string | null;
    }>).map((s) => ({ name: s.name, version: s.version || null, publisher: s.publisher, installedOn: s.installed_on }));
    return { ...this.toSummary(r, now), history, software, enrolledAt: r.enrolled_at };
  }
}
