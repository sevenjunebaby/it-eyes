import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const api = window.iteyes;
const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
type Backup = { name: string; path: string; createdAt: number; bytes: number };
type Upd = { employee: { version: string } | null; admin: { version: string } | null; devicesByVersion: Array<{ v: string | null; n: number }> };

/** PC enrollment files, backups and updates: no command line needed. */
export function Ops() {
  const { t } = useTranslation();
  const [bk, setBk] = useState<{ dir: string; backups: Backup[] } | null>(null);
  const [up, setUp] = useState<Upd | null>(null);
  const [ver, setVer] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [uses, setUses] = useState(40);
  const [days, setDays] = useState(30);
  const load = useCallback(() => {
    void api.api<{ dir: string; backups: Backup[] }>('GET', '/api/admin/backups').then(setBk).catch(() => {});
    void api.api<Upd>('GET', '/api/admin/updates').then(setUp).catch(() => {});
    void api.version().then(setVer);
  }, []);
  useEffect(load, [load]);
  const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };
  return (
    <>
      <h2>{t('ops.enrollTitle')}</h2>
      <p className="muted small">{t('ops.enrollHelp')}</p>
      <div className="row">
        <label>{t('ops.uses')}<input type="number" dir="ltr" min={1} max={500} value={uses} onChange={(e) => setUses(Number(e.target.value))} /></label>
        <label>{t('ops.days')}<input type="number" dir="ltr" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
        <button onClick={async () => { setMsg(''); try { const r = await api.saveEnrollBundle(uses, days); if (r.saved) setMsg(t('ops.enrollSaved', { path: r.path })); } catch (e) { setMsg(clean(e)); } }}>{t('ops.enrollCreate')}</button>
      </div>

      <h2>{t('ops.backupTitle')}</h2>
      {bk && <p className="small">{t('ops.backupDir')}: <code dir="ltr">{bk.dir}</code></p>}
      <button disabled={busy} onClick={async () => { setBusy(true); setMsg(''); try { await api.api('POST', '/api/admin/backups'); setMsg(t('ops.backupDone')); load(); } catch (e) { setMsg(clean(e)); } finally { setBusy(false); } }}>{busy ? t('common.loading') : t('ops.backupNow')}</button>
      <table className="small"><tbody>
        {bk?.backups.slice(0, 7).map((b) => <tr key={b.name}><td>{new Date(b.createdAt).toLocaleString()}</td><td dir="ltr">{(b.bytes / 1024 / 1024).toFixed(1)} MB</td></tr>)}
        {bk && bk.backups.length === 0 && <tr><td className="muted">{t('ops.noBackups')}</td></tr>}
      </tbody></table>

      <h2>{t('ops.updatesTitle')}</h2>
      <p className="small">{t('ops.adminVersion', { v: ver })}{up?.admin && newer(up.admin.version, ver) && <> · <button className="primary" onClick={async () => { if (window.confirm(t('ops.adminUpdateConfirm', { v: up.admin!.version }))) { try { await api.installAdminUpdate(); } catch (e) { setMsg(clean(e)); } } }}>{t('ops.adminUpdate', { v: up.admin.version })}</button></>}</p>
      {up?.employee ? <p className="small">{t('ops.employeeAvailable', { v: up.employee.version })} {t('ops.employeeAuto')}</p> : <p className="small muted">{t('ops.noEmployeeUpdate')}</p>}
      {up && <p className="small">{up.devicesByVersion.map((d) => `${d.v ?? '?'}: ${d.n}`).join(' · ')}</p>}
      {msg && <p className="small">{msg}</p>}
    </>
  );
}
