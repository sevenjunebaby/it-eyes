import { en } from './en.js';
import { fr } from './fr.js';
import { ar } from './ar.js';
export type { Resources } from './en.js';
export * from './problems.js';
export const LANGUAGES = ['en', 'fr', 'ar'] as const;
export type Lang = (typeof LANGUAGES)[number];
export const resources = { en: { translation: en }, fr: { translation: fr }, ar: { translation: ar } };
export function isRtl(lang: string): boolean { return lang.startsWith('ar'); }
/** Pick a supported language from an OS locale such as "fr-FR". */
export function pickLang(locale: string | undefined | null): Lang {
  const l = (locale ?? '').toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('fr')) return 'fr';
  return 'en';
}
