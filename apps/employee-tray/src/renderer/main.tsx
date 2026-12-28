import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { LANGUAGES, resources } from '@it-eyes/shared';
import type { TrayInfo } from '../main/api-types';
import './styles.css';

void i18n.use(initReactI18next).init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } });
const applyLang = (l: string) => { void i18n.changeLanguage(l); document.documentElement.lang = l; document.documentElement.dir = i18n.dir(l); };

function Privacy() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<TrayInfo | null>(null);
  useEffect(() => { void window.tray.info().then((i) => { setInfo(i); applyLang(i.lang); }); return window.tray.onInfo(setInfo); }, []);
  if (!info) return null;
  const setLang = (l: string) => { applyLang(l); setInfo({ ...info, lang: l }); void window.tray.setLang(l); };
  const statusText = info.state === 'connected' ? t('tray.statusConnected') : info.state === 'pending' ? t('tray.statusPending') : t('tray.statusDisconnected');
  return (
    <main>
      <div className="top">
        <h1>{t('privacy.title')}</h1>
        <select aria-label={t('common.language')} value={info.lang} onChange={(e) => setLang(e.target.value)}>
          {LANGUAGES.map((l) => <option key={l} value={l}>{l === 'en' ? 'English' : l === 'fr' ? 'Français' : 'العربية'}</option>)}
        </select>
      </div>
      <p className="status"><span className={`dot ${info.state}`} /> {statusText} · {info.hostname}</p>
      {info.state === 'pending' && info.fingerprint && <p className="fp" dir="ltr">{info.fingerprint.slice(0, 23)}…</p>}
      <p>{t('privacy.intro')}</p>
      <h2>{t('privacy.collectTitle')}</h2>
      <ul><li>{t('privacy.collect1')}</li><li>{t('privacy.collect2')}</li><li>{t('privacy.collect3')}</li><li>{t('privacy.collect4')}</li></ul>
      <h2>{t('privacy.notTitle')}</h2>
      <ul><li>{t('privacy.not1')}</li></ul>
      <h2>{t('privacy.screenTitle')}</h2>
      <ul><li>{t('privacy.screen1', { admin: info.adminName })}</li><li>{t('privacy.screen2')}</li><li>{t('privacy.screen3')}</li></ul>
      <h2>{t('privacy.logTitle')}</h2>
      <ul><li>{t('privacy.log1')}</li></ul>
      <button onClick={async () => { await window.tray.accept(info.lang); await window.tray.close(); }}>{t('privacy.accept')}</button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Privacy /></StrictMode>);
