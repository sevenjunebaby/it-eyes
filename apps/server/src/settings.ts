import type { DB } from './db/db.js';
import { DEFAULT_THRESHOLDS, type HealthThresholds } from '@it-eyes/shared';

export interface Settings {
  metricsIntervalSec: number;
  retention: { rawMetricsDays: number; hourlyMetricsDays: number; auditDays: number; sessionsDays: number };
  thresholds: HealthThresholds;
  lockout: { maxFailures: number; baseLockMinutes: number; maxLockMinutes: number };
}

export const DEFAULT_SETTINGS: Settings = {
  metricsIntervalSec: 60,
  retention: { rawMetricsDays: 7, hourlyMetricsDays: 90, auditDays: 730, sessionsDays: 30 },
  thresholds: DEFAULT_THRESHOLDS,
  lockout: { maxFailures: 5, baseLockMinutes: 15, maxLockMinutes: 24 * 60 },
};

export function getSettings(db: DB): Settings {
  const row = db.prepare(`SELECT value_json FROM settings WHERE key = 'main'`).get() as { value_json: string } | undefined;
  if (!row) return structuredClone(DEFAULT_SETTINGS);
  const stored = JSON.parse(row.value_json) as Partial<Settings>;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    retention: { ...DEFAULT_SETTINGS.retention, ...stored.retention },
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...stored.thresholds },
    lockout: { ...DEFAULT_SETTINGS.lockout, ...stored.lockout },
  };
}

export function saveSettings(db: DB, s: Settings): void {
  db.prepare(`INSERT INTO settings(key, value_json) VALUES ('main', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`).run(JSON.stringify(s));
}
