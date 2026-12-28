import type { DB } from './db/db.js';
import { DEFAULT_THRESHOLDS, type HealthThresholds } from '@it-eyes/shared';
import { DEFAULT_DETECTION, type DetectionSettings } from './detect/detectors.js';

export interface Settings {
  metricsIntervalSec: number;
  retention: { rawMetricsDays: number; hourlyMetricsDays: number; auditDays: number; sessionsDays: number };
  thresholds: HealthThresholds;
  lockout: { maxFailures: number; baseLockMinutes: number; maxLockMinutes: number };
  detection: DetectionSettings;
  /** Language for problem texts when the employee's language is not known yet. */
  defaultLang: 'en' | 'fr' | 'ar';
  retentionExtra: { eventsDays: number; chatDays: number };
  ai: { enabled: boolean; model: string; timeoutSec: number; numCtx: number };
  /** Daily backup. dir '' = <ProgramData>\IT EYES\backups (better: another disk or a NAS share). */
  backup: { enabled: boolean; dir: string; keep: number; hour: number };
  updates: { autoEmployee: boolean };
}

export const DEFAULT_SETTINGS: Settings = {
  metricsIntervalSec: 60,
  retention: { rawMetricsDays: 7, hourlyMetricsDays: 90, auditDays: 730, sessionsDays: 30 },
  thresholds: DEFAULT_THRESHOLDS,
  lockout: { maxFailures: 5, baseLockMinutes: 15, maxLockMinutes: 24 * 60 },
  detection: DEFAULT_DETECTION,
  defaultLang: 'en',
  retentionExtra: { eventsDays: 30, chatDays: 365 },
  ai: { enabled: true, model: 'qwen2.5:7b-instruct', timeoutSec: 180, numCtx: 8192 },
  backup: { enabled: true, dir: '', keep: 14, hour: 2 },
  updates: { autoEmployee: true },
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
    detection: { ...DEFAULT_SETTINGS.detection, ...stored.detection },
    retentionExtra: { ...DEFAULT_SETTINGS.retentionExtra, ...stored.retentionExtra },
    ai: { ...DEFAULT_SETTINGS.ai, ...stored.ai },
    backup: { ...DEFAULT_SETTINGS.backup, ...stored.backup },
    updates: { ...DEFAULT_SETTINGS.updates, ...stored.updates },
  };
}

export function saveSettings(db: DB, s: Settings): void {
  db.prepare(`INSERT INTO settings(key, value_json) VALUES ('main', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`).run(JSON.stringify(s));
}
