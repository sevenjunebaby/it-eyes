import type { DB } from './db/db.js';
import type { Audit } from './audit.js';
import { getSettings } from './settings.js';

const HOUR = 3600_000;
const DAY = 86_400_000;

/** Roll raw samples into hourly rows, then delete data older than the configured retention. */
export function runRetention(db: DB, audit: Audit, now = Date.now()): Record<string, number> {
  const s = getSettings(db).retention;
  const currentHour = Math.floor(now / HOUR) * HOUR;
  const rolled = db
    .prepare(`INSERT OR REPLACE INTO metric_hourly(device_id, hour_ts, cpu_avg, cpu_max, ram_avg, ram_max, disk_min_free_pct, samples)
              SELECT device_id, (ts / ${HOUR}) * ${HOUR}, AVG(cpu_pct), MAX(cpu_pct), AVG(ram_pct), MAX(ram_pct), MIN(disk_min_free_pct), COUNT(*)
              FROM metric_samples WHERE ts < ? AND ts >= ? GROUP BY device_id, ts / ${HOUR}`)
    .run(currentHour, currentHour - 2 * DAY).changes;
  const raw = db.prepare('DELETE FROM metric_samples WHERE ts < ?').run(now - s.rawMetricsDays * DAY).changes;
  const hourly = db.prepare('DELETE FROM metric_hourly WHERE hour_ts < ?').run(now - s.hourlyMetricsDays * DAY).changes;
  const sessions = db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now - s.sessionsDays * DAY).changes;
  const auditRows = audit.prune(now - s.auditDays * DAY);
  const result = { rolled, raw, hourly, sessions, audit: auditRows };
  if (raw || hourly || auditRows) audit.log('system', 'retention.run', null, result);
  return result;
}
