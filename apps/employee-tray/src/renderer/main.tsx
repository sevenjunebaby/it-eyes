import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { LANGUAGES, resources } from '@it-eyes/shared';
import type { Banner, ChatState, Shot, TrayInfo } from '../main/api-types';
import './styles.css';
import { ErrorBoundary } from './ErrorBoundary';

void i18n.use(initReactI18next).init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } });
const applyLang = (l: string) => { void i18n.changeLanguage(l); document.documentElement.lang = l; document.documentElement.dir = i18n.dir(l); };
const fmt = (ts: number) => new Date(ts).toLocaleString(i18n.language === 'ar' ? 'ar-TN' : i18n.language === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
const params = new URLSearchParams(location.search);

function useInfo() {
  const [info, setInfo] = useState<TrayInfo | null>(null);
  useEffect(() => { void window.tray.info().then((i) => { setInfo(i); applyLang(i.lang); }); return window.tray.onInfo((i) => { setInfo(i); applyLang(i.lang); }); }, []);
  return [info, setInfo] as const;
}

function LangSelect({ info, setInfo }: { info: TrayInfo; setInfo: (i: TrayInfo) => void }) {
  const { t } = useTranslation();
  return (
    <select aria-label={t('common.language')} value={info.lang} onChange={(e) => { applyLang(e.target.value); setInfo({ ...info, lang: e.target.value }); void window.tray.setLang(e.target.value); }}>
      {LANGUAGES.map((l) => <option key={l} value={l}>{l === 'en' ? 'English' : l === 'fr' ? 'Français' : 'العربية'}</option>)}
    </select>
  );
}

function Privacy({ info, setInfo, done }: { info: TrayInfo; setInfo: (i: TrayInfo) => void; done: () => void }) {
  const { t } = useTranslation();
  const statusText = info.state === 'connected' ? t('tray.statusConnected') : info.state === 'pending' ? t('tray.statusPending') : t('tray.statusDisconnected');
  return (
    <main className="privacy">
      <div className="top"><h1>{t('privacy.title')}</h1><LangSelect info={info} setInfo={setInfo} /></div>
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
      <button className="primary big" onClick={async () => { await window.tray.accept(info.lang); done(); }}>{t('privacy.accept')}</button>
    </main>
  );
}

function Chat({ info, setInfo, focus, showPrivacy }: { info: TrayInfo; setInfo: (i: TrayInfo) => void; focus: number | 'new' | null; showPrivacy: () => void }) {
  const { t } = useTranslation();
  const [chat, setChat] = useState<ChatState | null>(null);
  const [sel, setSel] = useState<number | 'new' | null>(focus);
  const [text, setText] = useState('');
  const [shot, setShot] = useState<Shot | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { void window.tray.chatState().then((c) => { setChat(c); if (sel === null) setSel(c.focusTicket ?? c.tickets[0]?.id ?? 'new'); }); return window.tray.onChat(setChat); }, []);
  useEffect(() => window.tray.onView((_v, f) => { if (f !== null) setSel(f); }), []);
  useEffect(() => setSel((s) => s ?? focus), [focus]);
  const msgs = useMemo(() => (chat && typeof sel === 'number' ? chat.messages.filter((m) => m.ticketId === sel) : []), [chat, sel]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); const last = msgs.at(-1); if (last) void window.tray.seen(last.id); }, [msgs.length, sel]);
  if (!chat) return null;
  const ticket = typeof sel === 'number' ? chat.tickets.find((x) => x.id === sel) : undefined;
  const connected = info.linked && info.state === 'connected';

  const send = async () => {
    setBusy(true); setErr('');
    const r = await window.tray.send(sel === 'new' ? null : (sel as number), text.trim(), shot ? { name: shot.name, mime: shot.mime, dataB64: shot.dataB64 } : null);
    setBusy(false);
    if (!r.ok) { setErr(t('chat.offline')); return; }
    setText(''); setShot(null);
    if (sel === 'new') setTimeout(() => void window.tray.chatState().then((c) => { setChat(c); setSel(c.tickets[0]?.id ?? 'new'); }), 800);
  };

  return (
    <div className="chat-app">
      <aside>
        <button className="primary" onClick={() => setSel('new')}>{t('chat.newRequest')}</button>
        <ul className="tickets">
          {chat.tickets.map((tk) => (
            <li key={tk.id} className={sel === tk.id ? 'active' : ''} onClick={() => setSel(tk.id)}>
              <div className="strong">{tk.title}</div>
              <div className="muted small">{tk.state === 'resolved' ? `✓ ${t('chat.closed')}` : fmt(tk.updatedAt)}</div>
            </li>
          ))}
        </ul>
        {chat.announcements.length > 0 && (
          <div className="ann"><div className="muted small">{t('chat.announcement')}</div>{chat.announcements.slice(0, 3).map((a) => <p key={a.id}>{a.body}<br /><span className="muted small">{a.author} · {fmt(a.createdAt)}</span></p>)}</div>
        )}
        <div className="spacer" />
        <a href="#" className="small" onClick={(e) => { e.preventDefault(); showPrivacy(); }}>{t('tray.openPrivacy')}</a>
        <LangSelect info={info} setInfo={setInfo} />
      </aside>
      <section>
        <header><h1>{sel === 'new' ? t('chat.newRequest') : ticket?.title ?? t('chat.title')}</h1>
          <span className={`dot ${connected ? 'connected' : ''}`} title={connected ? t('tray.statusConnected') : t('tray.statusDisconnected')} /></header>
        {!info.linked && <p className="warn">{t('chat.notConnected')}</p>}
        <div className="msgs">
          {sel !== 'new' && msgs.length === 0 && <p className="muted">{chat.tickets.length === 0 ? t('chat.empty') : ''}</p>}
          {msgs.map((m) => (
            <div key={m.id} className={`msg from-${m.sender}`}>
              <div className="meta">{m.sender === 'employee' ? t('chat.you') : m.sender === 'system' ? t('chat.system') : m.author} · {fmt(m.createdAt)}</div>
              {m.body && <div>{m.body}</div>}
              {m.attachmentId && <div className="muted small">📎</div>}
            </div>
          ))}
          <div ref={endRef} />
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void send(); }}>
          <textarea rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('chat.describe')} />
          {shot && <div className="shot"><img src={shot.preview} alt="" /><button type="button" onClick={() => setShot(null)}>{t('chat.removeAttachment')}</button></div>}
          <div className="row">
            <button type="button" onClick={async () => setShot(await window.tray.screenshot())}>{t('chat.attachScreen')}</button>
            <span className="spacer" />
            <button className="primary" disabled={!text.trim() || busy || !connected}>{busy ? t('chat.sending') : t('chat.send')}</button>
          </div>
          {err && <p className="error">{err}</p>}
        </form>
      </section>
    </div>
  );
}

/** Banner shown while IT views or controls the PC. */
function BannerView() {
  const [list, setList] = useState<Banner[]>([]);
  const [info] = useInfo();
  useEffect(() => window.tray.onBanner(setList), []);
  if (!info || list.length === 0) return null;
  const b = list.find((x) => x.kind === 'control') ?? list[0]!;
  const L = info.lang;
  const verb = b.kind === 'view' ? (L === 'fr' ? 'regarde votre écran' : L === 'ar' ? 'يشاهد شاشتك' : 'is viewing your screen')
    : b.kind === 'control' ? (L === 'fr' ? 'contrôle votre PC' : L === 'ar' ? 'يتحكم في جهازك' : 'is controlling your PC')
    : b.kind === 'terminal' ? (L === 'fr' ? 'utilise un terminal sur votre PC' : L === 'ar' ? 'يستخدم الطرفية على جهازك' : 'is using a terminal on your PC')
    : (L === 'fr' ? 'transfère des fichiers sur votre PC' : L === 'ar' ? 'ينقل ملفات على جهازك' : 'is transferring files on your PC');
  return (
    <div className="banner" role="alert">
      <span className="rec">●</span> <strong>{b.adminName}</strong> ({L === 'fr' ? 'informatique' : L === 'ar' ? 'المعلوماتية' : 'IT'}) {verb}
      {b.unattended && b.reason ? <span className="reason"> — {b.reason}</span> : null}
    </div>
  );
}

function App() {
  const [info, setInfo] = useInfo();
  const [view, setView] = useState(params.get('view') ?? 'chat');
  const [focus, setFocus] = useState<number | 'new' | null>(null);
  useEffect(() => window.tray.onView((v, f) => { setView(v); if (f !== null) setFocus(f); }), []);
  if (view === 'banner') return <BannerView />;
  if (!info) return null;
  if (view === 'privacy' || !info.acknowledged) return <Privacy info={info} setInfo={setInfo} done={() => setView('chat')} />;
  return <Chat info={info} setInfo={setInfo} focus={focus} showPrivacy={() => setView('privacy')} />;
}

document.body.classList.toggle('banner-body', params.get('view') === 'banner');
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
