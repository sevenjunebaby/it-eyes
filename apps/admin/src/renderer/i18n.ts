import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resources } from '@it-eyes/shared';

void i18n.use(initReactI18next).init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } });

export function applyLang(lang: string) {
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = i18n.dir(lang);
}
export default i18n;
