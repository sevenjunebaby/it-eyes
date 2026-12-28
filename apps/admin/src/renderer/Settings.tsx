import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const api = window.iteyes;
type S = { backup: { enabled: boolean; dir: string; keep: number; hour: number }; updates: { autoEmployee: boolean }; detection: Record<string, number | string[]>; retention: Record<string, number>; retentionExtra: Record<string, number>; defaultLang: string; ai: { enabled: boolean; model: string; timeoutSec: number; numCtx: number }; [k: string]: unknown };

const DET = ['diskCritPct', 'diskCritGB', 'cpuPct', 'cpuMinutes', 'ramPct', 'ramMinutes', 'uptimeDays', 'offlineHours', 'tempC', 'notifyMaxPerHour', 'healthIntervalSec'] as const;
const RET = ['rawMetricsDays', 'hourlyMetricsDays', 'auditDays'] as const;
const RETX = ['eventsDays', 'chatDays'] as const;

export function Settings({ extra }: { extra?: React.ReactNode }) {
  const { t } = useTranslation();
  const [s, setS] = useState<S | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { void api.api<S>('GET', '/api/admin/settings').then(setS); }, []);
  if (!s) return <p>{t('common.loading')}</p>;
  const num = (group: 'detection' | 'retention' | 'retentionExtra', k: string) => (
    <label key={k}>{t(`settings.${k}`)}
      <input type="number" dir="ltr" value={Number(s[group][k])} onChange={(e) => setS({ ...s, [group]: { ...s[group], [k]: Number(e.target.value) } })} />
    </label>
  );
  return (
    <section className="settings">
      <h1>{t('settings.title')}</h1>
      <form onSubmit={async (e) => {
        e.preventDefault(); setMsg('');
        try { setS(await api.api<S>('PUT', '/api/admin/settings', s)); setMsg(t('settings.saved')); } catch (err) { setMsg((err as Error).message); }
      }}>
        <h2>{t('settings.detection')}</h2>
        <div className="form-grid">{DET.map((k) => num('detection', k))}</div>
        <label>{t('settings.watchedServices')}
          <textarea rows={6} dir="ltr" value={(s.detection.watchedServices as string[]).join('\n')} onChange={(e) => setS({ ...s, detection: { ...s.detection, watchedServices: e.target.value.split(/\s+/).filter(Boolean) } })} />
        </label>
        <h2>{t('settings.retention')}</h2>
        <div className="form-grid">{RET.map((k) => num('retention', k))}{RETX.map((k) => num('retentionExtra', k))}</div>
        <label>{t('settings.defaultLang')}
          <select value={s.defaultLang} onChange={(e) => setS({ ...s, defaultLang: e.target.value })}><option value="en">English</option><option value="fr">Français</option><option value="ar">العربية</option></select>
        </label>
        <h2>{t('ai.title')}</h2>
        <label className="inline"><input type="checkbox" checked={s.ai.enabled} onChange={(e) => setS({ ...s, ai: { ...s.ai, enabled: e.target.checked } })} /> {t('ai.enabled')}</label>
        <div className="form-grid">
          <label>{t('ai.model')}<input dir="ltr" value={s.ai.model} onChange={(e) => setS({ ...s, ai: { ...s.ai, model: e.target.value } })} /></label>
          <label>{t('ai.timeoutSec')}<input type="number" dir="ltr" value={s.ai.timeoutSec} onChange={(e) => setS({ ...s, ai: { ...s.ai, timeoutSec: Number(e.target.value) } })} /></label>
          <label>{t('ai.numCtx')}<input type="number" dir="ltr" value={s.ai.numCtx} onChange={(e) => setS({ ...s, ai: { ...s.ai, numCtx: Number(e.target.value) } })} /></label>
        </div>
        <h2>{t('ops.backupTitle')}</h2>
        <label className="inline"><input type="checkbox" checked={s.backup.enabled} onChange={(e) => setS({ ...s, backup: { ...s.backup, enabled: e.target.checked } })} /> {t('ops.backupDaily')}</label>
        <div className="form-grid">
          <label>{t('ops.backupDirSetting')}<input dir="ltr" placeholder="D:\IT EYES backups" value={s.backup.dir} onChange={(e) => setS({ ...s, backup: { ...s.backup, dir: e.target.value } })} /></label>
          <label>{t('ops.keep')}<input type="number" dir="ltr" value={s.backup.keep} onChange={(e) => setS({ ...s, backup: { ...s.backup, keep: Number(e.target.value) } })} /></label>
          <label>{t('ops.hour')}<input type="number" dir="ltr" value={s.backup.hour} onChange={(e) => setS({ ...s, backup: { ...s.backup, hour: Number(e.target.value) } })} /></label>
        </div>
        <label className="inline"><input type="checkbox" checked={s.updates.autoEmployee} onChange={(e) => setS({ ...s, updates: { autoEmployee: e.target.checked } })} /> {t('ops.autoEmployee')}</label>
        <button className="primary">{t('common.save')}</button> {msg && <span className="muted">{msg}</span>}
      </form>
      {extra}
    </section>
  );
}
