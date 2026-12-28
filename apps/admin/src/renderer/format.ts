import i18n, { type TFunction } from 'i18next';

const locale = () => (i18n.language === 'ar' ? 'ar-TN' : i18n.language === 'fr' ? 'fr-FR' : 'en-GB');
export const fmtDate = (ts: number | null | undefined) => (ts ? new Date(ts).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
export const fmtBytes = (b: number) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let v = b;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
};
/** Translate "key|param" reason codes produced by computeHealth. */
export const reasonText = (t: TFunction, r: string) => { const [k, p] = r.split('|'); return t(k!, { p: p ?? '' }); };
