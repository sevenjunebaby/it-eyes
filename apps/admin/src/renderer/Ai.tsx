import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TicketDetail } from '@it-eyes/shared';

const api = window.iteyes;
type Out = { summary: string; causes: Array<{ cause: string; confidence: number }>; confidence: string; checks: string[]; fix: { powershell: string; explanation: string } | null; risk: 'low' | 'medium' | 'high'; reply: string };
type Sug = { id: number; createdAt: number; model: string; durationMs: number; output: Out; warnings: string[]; injectionSuspected: boolean; status: string };
type Status = { enabled: boolean; available: boolean; model: string; modelInstalled: boolean; error: string | null };

const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/**
 * AI suggestions beside a ticket. The model never acts: the admin edits and clicks to send the reply,
 * and runs a fix only after reading it and confirming (twice when risky).
 */
export function AiPanel({ ticket, reload }: { ticket: TicketDetail; reload: () => void }) {
  const { t } = useTranslation();
  const [st, setSt] = useState<Status | null>(null);
  const [list, setList] = useState<Sug[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    void api.api<Status>('GET', '/api/admin/ai/status').then(setSt).catch(() => setSt(null));
    void api.api<Sug[]>('GET', `/api/admin/tickets/${ticket.id}/ai`).then(setList).catch(() => {});
  }, [ticket.id]);
  useEffect(load, [load]);
  const ask = async () => {
    setBusy(true); setErr('');
    try { await api.api('POST', `/api/admin/tickets/${ticket.id}/ai`); load(); } catch (e) { setErr(clean(e)); } finally { setBusy(false); }
  };
  const s = list[0];
  return (
    <div className="panel ai">
      <div className="row"><strong>{t('ai.title')}</strong>
        <span className="muted small">{!st ? '' : !st.enabled ? t('ai.off') : !st.available ? t('ai.unavailable') : !st.modelInstalled ? t('ai.noModel', { model: st.model }) : st.model}</span>
      </div>
      <button disabled={busy || !st?.enabled || !st.available} onClick={() => void ask()}>{busy ? t('ai.thinking') : s ? t('ai.again') : t('ai.ask')}</button>
      {err && <p className="error small">{err}</p>}
      {s && <Suggestion key={s.id} s={s} ticket={ticket} done={() => { load(); reload(); }} />}
      <p className="muted small">{t('ai.note')}</p>
    </div>
  );
}

function Suggestion({ s, ticket, done }: { s: Sug; ticket: TicketDetail; done: () => void }) {
  const { t } = useTranslation();
  const o = s.output;
  const [reply, setReply] = useState(o.reply);
  const [script, setScript] = useState(o.fix?.powershell ?? '');
  const [out, setOut] = useState('');
  const [err, setErr] = useState('');
  const [running, setRunning] = useState(false);
  const run = async () => {
    if (!window.confirm(t('ai.confirmRun', { pc: ticket.hostname }))) return;
    const risky = o.risk === 'high' || s.warnings.length > 0;
    if (risky && !window.confirm(t('ai.confirmRisky', { warnings: s.warnings.join(', ') || o.risk }))) return;
    setRunning(true); setErr('');
    try {
      const r = await api.api<{ output: string }>('POST', `/api/admin/devices/${ticket.deviceId}/command`, { script, ticketId: ticket.id, suggestionId: s.id, confirmed: true, acknowledgeWarnings: risky });
      setOut(r.output); done();
    } catch (e) { setErr(clean(e)); } finally { setRunning(false); }
  };
  return (
    <div className="suggestion">
      {s.warnings.length > 0 && <p className="warn">⚠ {s.warnings.join(' · ')}</p>}
      <p>{o.summary}</p>
      <h4>{t('ai.causes')} <span className="muted small">({t(`ai.conf_${o.confidence}`)})</span></h4>
      <ul>{o.causes.map((c, i) => <li key={i}>{c.cause} <span className="muted small">{Math.round(c.confidence * 100)}%</span></li>)}</ul>
      {o.checks.length > 0 && <><h4>{t('ai.checks')}</h4><ol>{o.checks.map((c, i) => <li key={i} dir="auto">{c}</li>)}</ol></>}
      {o.fix && <>
        <h4>{t('ai.fix')} <span className={`risk risk-${o.risk}`}>{t(`ai.risk_${o.risk}`)}</span></h4>
        <p className="small">{o.fix.explanation}</p>
        <textarea className="code" dir="ltr" rows={Math.min(14, script.split('\n').length + 1)} value={script} onChange={(e) => setScript(e.target.value)} />
        <button disabled={running || !script.trim()} onClick={() => void run()}>{running ? t('ai.running') : t('ai.run')}</button>
        {out && <pre className="code small" dir="ltr">{out}</pre>}
      </>}
      {ticket.employee && <>
        <h4>{t('ai.reply')}</h4>
        <textarea rows={4} dir="auto" value={reply} onChange={(e) => setReply(e.target.value)} />
        <button className="primary" disabled={!reply.trim() || s.status === 'reply_sent'} onClick={async () => {
          try { await api.api('POST', `/api/admin/ai/${s.id}/reply`, { ticketId: ticket.id, body: reply.trim() }); done(); } catch (e) { setErr(clean(e)); }
        }}>{s.status === 'reply_sent' ? t('ai.sent') : t('ai.sendReply')}</button>
      </>}
      {err && <p className="error small">{err}</p>}
      <p className="muted small">{s.model} · {(s.durationMs / 1000).toFixed(1)} s · {new Date(s.createdAt).toLocaleString()}</p>
    </div>
  );
}
