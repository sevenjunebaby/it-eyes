import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TicketDetail, TicketState, TicketSummary } from '@it-eyes/shared';
import { fmtDate } from './format';

const api = window.iteyes;
type Filter = 'open' | 'new' | 'in_progress' | 'resolved' | 'all';
const STATE_KEY: Record<TicketState, string> = { new: 'tickets.stateNew', in_progress: 'tickets.stateInProgress', resolved: 'tickets.stateResolved' };

export function StateBadge({ s }: { s: TicketState }) {
  const { t } = useTranslation();
  return <span className={`state st-${s}`}>{t(STATE_KEY[s])}</span>;
}

/** Image attachment loaded through the main process (never a URL the page could fetch itself). */
function Attachment({ id }: { id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { void api.api<{ mime: string; dataB64: string }>('GET', `/api/admin/attachments/${id}`).then((a) => setSrc(`data:${a.mime};base64,${a.dataB64}`)); }, [id]);
  return src ? <a href="#" onClick={(e) => { e.preventDefault(); const w = document.createElement('dialog'); w.className = 'imgview'; w.innerHTML = ''; const img = document.createElement('img'); img.src = src; w.appendChild(img); w.onclick = () => { w.close(); w.remove(); }; document.body.appendChild(w); w.showModal(); }}><img className="thumb" src={src} alt="" /></a> : null;
}

export function readImageFile(f: File): Promise<{ name: string; mime: 'image/png' | 'image/jpeg'; dataB64: string } | null> {
  if (f.type !== 'image/png' && f.type !== 'image/jpeg') return Promise.resolve(null);
  if (f.size > 3 * 1024 * 1024) return Promise.resolve(null);
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve({ name: f.name, mime: f.type as 'image/png' | 'image/jpeg', dataB64: String(r.result).split(',')[1] ?? '' });
    r.onerror = () => resolve(null);
    r.readAsDataURL(f);
  });
}

export function TicketList({ open, deviceId }: { open: (id: number) => void; deviceId?: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('open');
  const [rows, setRows] = useState<TicketSummary[]>([]);
  const load = useCallback(() => void api.api<TicketSummary[]>('GET', `/api/admin/tickets?state=${filter}${deviceId ? `&device=${deviceId}` : ''}`).then(setRows), [filter, deviceId]);
  useEffect(() => { load(); return api.onPush((m) => { if (m.type === 'ticketUpdate' || m.type === 'message') load(); }); }, [load]);
  const filters: Array<[Filter, string]> = [['open', 'tickets.filterOpen'], ['new', 'tickets.filterNew'], ['in_progress', 'tickets.filterProgress'], ['resolved', 'tickets.filterResolved'], ['all', 'tickets.filterAll']];
  return (
    <section>
      {!deviceId && <h1>{t('tickets.title')}</h1>}
      <div className="row toolbar">{filters.map(([f, k]) => <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{t(k)}</button>)}</div>
      {rows.length === 0 ? <p className="muted">{t('tickets.empty')}</p> : (
        <table className="grid-table">
          <thead><tr><th>{t('tickets.colState')}</th><th>{t('tickets.colProblem')}</th><th>{t('tickets.colPc')}</th><th>{t('tickets.colUser')}</th><th>{t('tickets.colCount')}</th><th>{t('tickets.colUpdated')}</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} onClick={() => open(r.id)} className={`sev-${r.severity}`}>
              <td><StateBadge s={r.state} /></td>
              <td className="strong">{r.title}{r.unread ? <span className="badge" title={t('tickets.unread')}>{r.unread}</span> : null}<div className="muted small">{t(`tickets.origin_${r.origin}`)} · {t(`tickets.severity_${r.severity}`)}</div></td>
              <td>{r.hostname}</td><td>{r.employee ?? '—'}</td><td>{r.occurrences}</td><td>{fmtDate(r.updatedAt)}</td>
            </tr>))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function TicketView({ id, back, openDevice, side }: { id: number; back: () => void; openDevice: (id: string) => void; side?: (t: TicketDetail, reload: () => void) => React.ReactNode }) {
  const { t } = useTranslation();
  const [d, setD] = useState<TicketDetail | null>(null);
  const [text, setText] = useState('');
  const [att, setAtt] = useState<Awaited<ReturnType<typeof readImageFile>>>(null);
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const load = useCallback(() => void api.api<TicketDetail>('GET', `/api/admin/tickets/${id}`).then(setD), [id]);
  useEffect(() => { load(); return api.onPush((m) => { if ((m.type === 'ticketUpdate' && m.ticket.id === id) || (m.type === 'message' && m.ticketId === id)) load(); }); }, [load, id]);
  useEffect(() => endRef.current?.scrollIntoView({ block: 'end' }), [d?.messages.length]);
  if (!d) return <p>{t('common.loading')}</p>;
  const setState = (s: TicketState) => void api.api('POST', `/api/admin/tickets/${id}/state`, { state: s }).then(load);
  const send = async () => {
    setErr('');
    try { await api.api('POST', `/api/admin/tickets/${id}/messages`, { body: text.trim(), attachment: att }); setText(''); setAtt(null); load(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <section className="ticket">
      <button onClick={back}>← {t('common.back')}</button>
      <header className="row"><StateBadge s={d.state} /><h1>{d.title}</h1></header>
      <p className="muted">
        <a href="#" onClick={(e) => { e.preventDefault(); openDevice(d.deviceId); }}>{d.hostname}</a> · {d.employee ?? '—'} · {t(`tickets.origin_${d.origin}`)} · {fmtDate(d.openedAt)}
        {d.resolvedBy ? ` · ${t('tickets.resolvedBy', { who: d.resolvedBy })}` : ''}
      </p>
      <div className="row">
        {d.state === 'new' && <button onClick={() => setState('in_progress')}>{t('tickets.markProgress')}</button>}
        {d.state !== 'resolved' ? <button className="primary" onClick={() => setState('resolved')}>{t('tickets.markResolved')}</button> : <button onClick={() => setState('new')}>{t('tickets.reopen')}</button>}
      </div>
      <div className="ticket-cols">
        <div className="chat">
          <div className="msgs">
            {d.messages.map((m) => (
              <div key={m.id} className={`msg from-${m.sender}`}>
                <div className="meta">{m.sender === 'system' ? 'IT EYES' : m.author} · {fmtDate(m.createdAt)}{m.sender === 'admin' && m.readAt ? ' ✓✓' : ''}</div>
                {m.body && <div className="body">{m.body}</div>}
                {m.attachmentId && <Attachment id={m.attachmentId} />}
              </div>
            ))}
            <div ref={endRef} />
          </div>
          {d.employee ? (
            <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
              <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t('tickets.reply')} rows={3} maxLength={4000}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) void send(); }} />
              <div className="row">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setAtt(await readImageFile(f)); e.target.value = ''; }} />
                <button type="button" onClick={() => fileRef.current?.click()}>{t('tickets.attach')}</button>
                {att && <span className="muted small">{att.name} <button type="button" onClick={() => setAtt(null)}>×</button></span>}
                <span className="spacer" />
                <button className="primary" disabled={!text.trim()}>{t('tickets.send')}</button>
              </div>
              {err && <p className="error">{err}</p>}
            </form>
          ) : <p className="muted">{t('tickets.noUser')}</p>}
        </div>
        {side && <div className="side">{side(d, load)}</div>}
      </div>
      <details><summary>{t('tickets.history')}</summary>
        <ul className="small">{d.history.map((h, i) => <li key={i}>{fmtDate(h.ts)} — {h.actor}: {h.fromState ?? '∅'} → {h.toState}{h.note ? ` (${h.note})` : ''}</li>)}</ul>
      </details>
    </section>
  );
}

export function Announcements() {
  const { t } = useTranslation();
  const [list, setList] = useState<Array<{ id: number; author: string; body: string; createdAt: number }>>([]);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => void api.api<typeof list>('GET', '/api/admin/announcements').then(setList), []);
  useEffect(load, [load]);
  return (
    <section>
      <h1>{t('announce.title')}</h1>
      <form className="composer" onSubmit={async (e) => {
        e.preventDefault();
        const r = await api.api<{ deliveredNow: number }>('POST', '/api/admin/announcements', { body: text.trim() });
        setMsg(t('announce.sent', { n: r.deliveredNow })); setText(''); load();
      }}>
        <textarea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('announce.placeholder')} />
        <div className="row"><span className="spacer" /><button className="primary" disabled={!text.trim()}>{t('announce.send')}</button></div>
      </form>
      {msg && <p className="muted">{msg}</p>}
      <h2>{t('announce.history')}</h2>
      <ul className="plain">{list.map((a) => <li key={a.id}><span className="muted small">{fmtDate(a.createdAt)} · {a.author}</span><div>{a.body}</div></li>)}</ul>
    </section>
  );
}
