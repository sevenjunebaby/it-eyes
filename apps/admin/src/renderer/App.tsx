import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, type AuditEntry, type DeviceDetail, type DeviceSummary, type PendingEnrollment } from '@it-eyes/shared';
import { applyLang } from './i18n';
import { fmtBytes, fmtDate, fmtPct, reasonText } from './format';
import { LineChart } from './LineChart';
import { Announcements, TicketList, TicketView } from './Tickets';
import { Settings } from './Settings';
import { RemotePanel } from './Remote';
import { AiPanel } from './Ai';
import { Ops } from './Ops';

const api = window.iteyes;
type View = { name: 'dashboard' } | { name: 'device'; id: string } | { name: 'pending' } | { name: 'audit' } | { name: 'tickets' } | { name: 'ticket'; id: number } | { name: 'announce' } | { name: 'settings' };

function LangPicker({ lang, onChange }: { lang: string; onChange: (l: string) => void }) {
  const { t } = useTranslation();
  return (
    <label className="lang">{t('common.language')}{' '}
      <select value={lang} onChange={(e) => onChange(e.target.value)}>
        {LANGUAGES.map((l) => <option key={l} value={l}>{l === 'en' ? 'English' : l === 'fr' ? 'Français' : 'العربية'}</option>)}
      </select>
    </label>
  );
}

export function App() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.status>> | null>(null);
  const [lang, setLang] = useState('en');
  const [me, setMe] = useState<string | null>(null);

  useEffect(() => { void api.status().then((s) => { setStatus(s); setLang(s.lang); applyLang(s.lang); }); }, []);
  useEffect(() => api.onPush((m) => { if (m.type === 'sessionExpired') setMe(null); }), []);

  const changeLang = (l: string) => { setLang(l); applyLang(l); void api.setLang(l); };
  if (!status) return null;
  if (!status.configured) return <Setup lang={lang} onLang={changeLang} onDone={() => void api.status().then(setStatus)} />;
  if (!me) return <Login lang={lang} onLang={changeLang} username={status.username ?? ''} onOk={setMe} />;
  return <Shell me={me} lang={lang} onLang={changeLang} onLogout={() => void api.logout().then(() => setMe(null))} />;
}

function Setup({ lang, onLang, onDone }: { lang: string; onLang: (l: string) => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [msg, setMsg] = useState('');
  return (
    <div className="center"><div className="card narrow">
      <h1>IT EYES</h1>
      <p>{t('login.notConfigured', { path: '' })}</p>
      <button className="primary" onClick={async () => {
        const r = await api.importBundle();
        if (r.ok) { setMsg(''); window.alert('Imported. Now delete the bundle file:\n' + (r.path ?? '')); onDone(); } else if (r.error) setMsg(r.error);
      }}>Import admin bundle…</button>
      {msg && <p className="error">{msg}</p>}
      <LangPicker lang={lang} onChange={onLang} />
    </div></div>
  );
}

function Login({ username, onOk, lang, onLang }: { username: string; onOk: (name: string) => void; lang: string; onLang: (l: string) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await api.login(password, code);
    setBusy(false); setPassword(''); setCode('');
    if (r.ok) return onOk(r.displayName);
    setErr(r.reason === 'locked' ? t('login.locked', { until: fmtDate(r.lockedUntil) }) : r.reason === 'network' ? `${t('common.error')}: ${r.message ?? ''}` : t('login.failed'));
  };
  return (
    <div className="center"><form className="card narrow" onSubmit={submit}>
      <h1>IT EYES</h1><h2>{t('login.title')}</h2>
      <label>{t('login.username')}<input value={username} disabled /></label>
      <label>{t('login.password')}<input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
      <label>{t('login.totp')}<input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" dir="ltr" /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary" disabled={busy || !password || !code}>{t('login.submit')}</button>
      <LangPicker lang={lang} onChange={onLang} />
    </form></div>
  );
}

function Shell({ me, lang, onLang, onLogout }: { me: string; lang: string; onLang: (l: string) => void; onLogout: () => void }) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>({ name: 'dashboard' });
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [live, setLive] = useState(false);
  const [openTickets, setOpenTickets] = useState(0);
  const loadTickets = useCallback(() => void api.api<Array<{ state: string }>>('GET', '/api/admin/tickets?state=new').then((r) => setOpenTickets(r.length)), []);

  const refresh = useCallback(() => { void api.devices().then(setDevices); void api.pending().then((p) => setPendingCount(p.length)); loadTickets(); }, [loadTickets]);
  useEffect(() => {
    refresh();
    return api.onPush((m) => {
      if (m.type === 'deviceUpdate') setDevices((ds) => { const i = ds.findIndex((d) => d.id === m.device.id); if (m.device.status !== 'approved') return ds.filter((d) => d.id !== m.device.id); if (i < 0) return [...ds, m.device]; const c = ds.slice(); c[i] = m.device; return c; });
      else if (m.type === 'pendingChanged') void api.pending().then((p) => setPendingCount(p.length));
      else if (m.type === 'ticketUpdate') loadTickets();
      else if (m.type === 'connection') { setLive(m.connected); if (m.connected) refresh(); }
    });
  }, [refresh, loadTickets]);

  const nav = (v: View, label: string, badge?: number) => (
    <button className={view.name === v.name || (v.name === 'tickets' && view.name === 'ticket') ? 'active' : ''} onClick={() => setView(v)}>{label}{badge ? <span className="badge">{badge}</span> : null}</button>
  );
  return (
    <div className="shell">
      <aside>
        <div className="brand">IT EYES</div>
        {nav({ name: 'dashboard' }, t('nav.dashboard'))}
        {nav({ name: 'tickets' }, t('nav.tickets'), openTickets)}
        {nav({ name: 'announce' }, t('nav.announce'))}
        {nav({ name: 'pending' }, t('nav.pending'), pendingCount)}
        {nav({ name: 'audit' }, t('nav.audit'))}
        {nav({ name: 'settings' }, t('nav.settings'))}
        <div className="spacer" />
        <div className={`live ${live ? 'on' : ''}`}>● {live ? 'live' : 'offline'}</div>
        <div className="me">{me}</div>
        <LangPicker lang={lang} onChange={onLang} />
        <button onClick={onLogout}>{t('nav.logout')}</button>
      </aside>
      <main>
        {view.name === 'dashboard' && <Dashboard devices={devices} open={(id) => setView({ name: 'device', id })} />}
        {view.name === 'device' && <Device id={view.id} back={() => setView({ name: 'dashboard' })} openTicket={(id) => setView({ name: 'ticket', id })} />}
        {view.name === 'tickets' && <TicketList open={(id) => setView({ name: 'ticket', id })} />}
        {view.name === 'ticket' && <TicketView id={view.id} back={() => setView({ name: 'tickets' })} openDevice={(id) => setView({ name: 'device', id })}
          side={(tk, reload) => <><AiPanel ticket={tk} reload={reload} /><RemotePanel deviceId={tk.deviceId} online={devices.find((x) => x.id === tk.deviceId)?.online ?? false} /></>} />}
        {view.name === 'announce' && <Announcements />}
        {view.name === 'settings' && <Settings extra={<Ops />} />}
        {view.name === 'pending' && <Pending />}
        {view.name === 'audit' && <Audit />}
      </main>
    </div>
  );
}

const ORDER = { red: 0, orange: 1, green: 2 } as const;
function minFreeDisk(d: DeviceSummary) {
  const ds = d.disks.filter((x) => x.totalBytes > 0);
  if (!ds.length) return null;
  return ds.reduce((a, b) => (b.freeBytes / b.totalBytes < a.freeBytes / a.totalBytes ? b : a));
}

function Dashboard({ devices, open }: { devices: DeviceSummary[]; open: (id: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'offline' | 'problems'>('all');
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return devices
      .filter((d) => filter === 'all' || (filter === 'online' ? d.online : filter === 'offline' ? !d.online : d.health !== 'green'))
      .filter((d) => !s || [d.hostname, d.currentUser ?? '', ...d.ips, d.osName ?? ''].some((v) => v.toLowerCase().includes(s)))
      .sort((a, b) => ORDER[a.health] - ORDER[b.health] || a.hostname.localeCompare(b.hostname));
  }, [devices, q, filter]);
  const count = (h: string) => devices.filter((d) => d.health === h).length;
  return (
    <section>
      <header className="row">
        <h1>{t('dashboard.title')}</h1>
        <span className="muted">{t('dashboard.summary', { total: devices.length, online: devices.filter((d) => d.online).length, red: count('red'), orange: count('orange') })}</span>
      </header>
      <div className="row toolbar">
        <input type="search" placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {(['all', 'online', 'offline', 'problems'] as const).map((f) => (
          <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{t(`dashboard.filter${f[0]!.toUpperCase()}${f.slice(1)}`)}</button>
        ))}
      </div>
      {rows.length === 0 ? <p className="muted">{t('dashboard.empty')}</p> : (
        <table className="grid-table">
          <thead><tr>
            <th aria-label={t('dashboard.colStatus')} /><th>{t('dashboard.colPc')}</th><th>{t('dashboard.colUser')}</th><th>{t('dashboard.colIp')}</th>
            <th>{t('dashboard.colCpu')}</th><th>{t('dashboard.colRam')}</th><th>{t('dashboard.colDisk')}</th><th>{t('dashboard.colOs')}</th>
            <th>{t('dashboard.colBoot')}</th><th>{t('dashboard.colProblems')}</th>
          </tr></thead>
          <tbody>
            {rows.map((d) => {
              const disk = minFreeDisk(d);
              return (
                <tr key={d.id} className={`h-${d.health}`} onClick={() => open(d.id)} title={d.healthReasons.map((r) => reasonText(t, r)).join('\n')}>
                  <td><span className={`dot ${d.health}`} aria-label={d.online ? t('dashboard.online') : t('dashboard.offline')} /></td>
                  <td className="strong">{d.hostname}</td>
                  <td>{d.currentUser ?? '—'}</td>
                  <td dir="ltr">{d.ips[0] ?? '—'}</td>
                  <td>{d.online ? fmtPct(d.cpuPct) : '—'}</td>
                  <td>{d.online ? fmtPct(d.ramPct) : '—'}</td>
                  <td><bdi dir="ltr">{disk ? `${disk.drive} ${fmtBytes(disk.freeBytes)} (${fmtPct((disk.freeBytes / disk.totalBytes) * 100)})` : '—'}</bdi></td>
                  <td>{d.osName ?? '—'}</td>
                  <td>{fmtDate(d.lastBootTs)}</td>
                  <td>{d.openProblems || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Device({ id, back, openTicket }: { id: string; back: () => void; openTicket: (id: number) => void }) {
  const { t } = useTranslation();
  const [d, setD] = useState<DeviceDetail | null>(null);
  const [sw, setSw] = useState('');
  useEffect(() => { void api.device(id).then(setD); const h = setInterval(() => void api.device(id).then(setD), 60_000); return () => clearInterval(h); }, [id]);
  if (!d) return <p>{t('common.loading')}</p>;
  const times = d.history.map((p) => p.ts);
  const software = d.software.filter((s) => !sw || `${s.name} ${s.publisher ?? ''}`.toLowerCase().includes(sw.toLowerCase()));
  return (
    <section>
      <button onClick={back}>← {t('common.back')}</button>
      <header className="row"><span className={`dot ${d.health} big`} /><h1>{d.hostname}</h1>
        <span className="muted">{d.healthReasons.map((r) => reasonText(t, r)).join(' · ')}</span></header>
      <dl className="facts">
        <dt>{t('dashboard.colUser')}</dt><dd>{d.currentUser ?? '—'}</dd>
        <dt>{t('dashboard.colIp')}</dt><dd dir="ltr">{d.ips.join(', ') || '—'}</dd>
        <dt>{t('dashboard.colOs')}</dt><dd>{d.osName} {d.osVersion}</dd>
        <dt>{t('dashboard.colBoot')}</dt><dd>{fmtDate(d.lastBootTs)}</dd>
        <dt>{t('device.lastSeen')}</dt><dd>{fmtDate(d.lastSeen)}</dd>
        <dt>{t('device.enrolled')}</dt><dd>{fmtDate(d.enrolledAt)}</dd>
        <dt>{t('dashboard.colDisk')}</dt><dd><bdi dir="ltr">{d.disks.map((k) => `${k.drive} ${fmtBytes(k.freeBytes)} / ${fmtBytes(k.totalBytes)}`).join(' · ') || '—'}</bdi></dd>
      </dl>
      <RemotePanel deviceId={d.id} online={d.online} />
      <h2>{t('tickets.title')}</h2>
      <TicketList deviceId={d.id} open={openTicket} />
      <HealthPanel h={(d as DeviceDetail & { healthReport?: HealthSnapshot | null }).healthReport ?? null} />
      <h2>{t('device.history')}</h2>
      {times.length < 2 ? <p className="muted">{t('device.noData')}</p> : (
        <LineChart times={times} series={[
          { label: t('device.cpu'), color: '#2563eb', values: d.history.map((p) => p.cpuPct) },
          { label: t('device.ram'), color: '#9333ea', values: d.history.map((p) => p.ramPct) },
          { label: t('device.disk'), color: '#d97706', values: d.history.map((p) => p.diskMinFreePct) },
        ]} />
      )}
      <h2>{t('device.software')} ({d.software.length})</h2>
      <input type="search" placeholder={t('common.search')} value={sw} onChange={(e) => setSw(e.target.value)} />
      <table className="grid-table compact">
        <thead><tr><th>{t('device.swName')}</th><th>{t('device.swVersion')}</th><th>{t('device.swPublisher')}</th><th>{t('device.swInstalled')}</th></tr></thead>
        <tbody>{software.map((s) => <tr key={`${s.name}|${s.version}`}><td>{s.name}</td><td dir="ltr">{s.version ?? ''}</td><td>{s.publisher ?? ''}</td><td>{s.installedOn ?? ''}</td></tr>)}</tbody>
      </table>
      <p><button className="danger" onClick={async () => { if (window.confirm(t('device.revokeConfirm', { name: d.hostname }))) { await api.revoke(d.id); back(); } }}>{t('device.revoke')}</button></p>
    </section>
  );
}

function Pending() {
  const { t } = useTranslation();
  const [list, setList] = useState<PendingEnrollment[]>([]);
  const load = useCallback(() => void api.pending().then(setList), []);
  useEffect(() => { load(); return api.onPush((m) => { if (m.type === 'pendingChanged') load(); }); }, [load]);
  return (
    <section>
      <h1>{t('pending.title')}</h1>
      <p className="muted">{t('pending.explain')}</p>
      {list.length === 0 ? <p className="muted">{t('pending.empty')}</p> : (
        <table className="grid-table">
          <thead><tr><th>{t('dashboard.colPc')}</th><th>{t('dashboard.colIp')}</th><th>{t('pending.requested')}</th><th>{t('pending.fingerprint')}</th><th /></tr></thead>
          <tbody>{list.map((p) => (
            <tr key={p.requestId}>
              <td className="strong">{p.hostname}</td><td dir="ltr">{p.ip}</td><td>{fmtDate(p.createdAt)}</td>
              <td dir="ltr" className="mono">{p.certFingerprint.slice(0, 23)}…</td>
              <td className="actions">
                <button className="primary" onClick={() => void api.decide(p.requestId, true).then(load)}>{t('pending.approve')}</button>
                <button onClick={() => void api.decide(p.requestId, false).then(load)}>{t('pending.reject')}</button>
              </td>
            </tr>))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Audit() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<AuditEntry[]>([]);
  useEffect(() => { void api.audit().then(setRows); }, []);
  return (
    <section>
      <h1>{t('audit.title')}</h1>
      <table className="grid-table compact">
        <thead><tr><th>{t('audit.time')}</th><th>{t('audit.actor')}</th><th>{t('audit.action')}</th><th>{t('audit.target')}</th><th>{t('audit.details')}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{fmtDate(r.ts)}</td><td>{r.actor}</td><td className="mono">{r.action}</td><td className="mono">{r.target ?? ''}</td><td className="mono small details" dir="ltr" title={JSON.stringify(r.details, null, 2)}>{JSON.stringify(r.details)}</td></tr>)}</tbody>
      </table>
      {rows.length >= 200 && <button onClick={() => void api.audit(rows[rows.length - 1]!.id).then((more) => setRows((r) => [...r, ...more]))}>…</button>}
    </section>
  );
}

type HealthSnapshot = {
  receivedAt: number;
  smart: Array<{ disk: string; status: string }>; services: Array<{ name: string; displayName: string; status: string; startType: string }>;
  av: { products: Array<{ name: string; enabled: boolean }>; defenderRealtime: boolean | null } | null;
  firewall: { domain: boolean | null; private: boolean | null; public: boolean | null } | null;
  updates: { failedCount7d: number; rebootPending: boolean | null } | null;
  network: { gatewayOk: boolean | null; dnsOk: boolean | null; serverLatencyMs: number | null } | null;
  temperatureC: number | null; events: Array<{ ts: number; source: string; eventId: number; level: number; message: string }>;
};

/** Raw health facts from the last report (technical, admin only). */
function HealthPanel({ h }: { h: HealthSnapshot | null }) {
  if (!h) return null;
  const yn = (v: boolean | null | undefined) => (v === null || v === undefined ? '?' : v ? 'on' : 'OFF');
  return (
    <details className="panel" open>
      <summary>Health — {fmtDate(h.receivedAt)}</summary>
      <dl className="facts">
        <dt>SMART</dt><dd>{h.smart.map((s) => `${s.disk}: ${s.status}`).join(' · ') || '—'}</dd>
        <dt>Antivirus</dt><dd>{h.av ? `${h.av.products.map((p) => `${p.name} ${p.enabled ? 'on' : 'OFF'}`).join(', ') || '—'} · Defender real-time ${yn(h.av.defenderRealtime)}` : '—'}</dd>
        <dt>Firewall</dt><dd>{h.firewall ? `domain ${yn(h.firewall.domain)} · private ${yn(h.firewall.private)} · public ${yn(h.firewall.public)}` : '—'}</dd>
        <dt>Windows Update</dt><dd>{h.updates ? `${h.updates.failedCount7d} failures (7 days)${h.updates.rebootPending ? ' · restart pending' : ''}` : '—'}</dd>
        <dt>Network</dt><dd>{h.network ? `gateway ${yn(h.network.gatewayOk)} · DNS ${yn(h.network.dnsOk)} · server ${h.network.serverLatencyMs === null ? '?' : Math.round(h.network.serverLatencyMs) + ' ms'}` : '—'}</dd>
        <dt>Temperature</dt><dd>{h.temperatureC === null ? 'not exposed by this PC' : `${Math.round(h.temperatureC)} °C`}</dd>
        <dt>Services</dt><dd>{h.services.map((s) => <span key={s.name} className={s.status === 'Running' ? '' : 'error'}>{s.name} ({s.status}) </span>)}</dd>
      </dl>
      {h.events.length > 0 && (
        <table className="grid-table compact"><tbody>{h.events.slice(0, 20).map((e, i) => <tr key={i}><td>{fmtDate(e.ts)}</td><td>{e.level === 1 ? 'Critical' : 'Error'}</td><td>{e.source} {e.eventId}</td><td className="small details" title={e.message}>{e.message}</td></tr>)}</tbody></table>
      )}
    </details>
  );
}
