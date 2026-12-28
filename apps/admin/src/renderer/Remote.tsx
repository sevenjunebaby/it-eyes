import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const api = window.iteyes;
type Info = { meshState: string; agentInstalled: boolean; agentOnline: boolean; sessions: Array<{ kind: string; since: number }> };

/** Remote actions for one PC. Every click is checked and logged by the server. */
export function RemotePanel({ deviceId, online }: { deviceId: string; online: boolean }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<Info | null>(null);
  const [unattended, setUnattended] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => void api.api<Info>('GET', `/api/admin/devices/${deviceId}/remote`).then(setInfo).catch(() => setInfo(null)), [deviceId]);
  useEffect(() => { load(); return api.onPush((m) => { if (m.type === 'remoteSession' && m.deviceId === deviceId) load(); }); }, [load, deviceId]);
  if (!info) return null;
  const open = async (kind: 'view' | 'control' | 'terminal' | 'files') => {
    setMsg('');
    try { await api.openRemote(deviceId, kind, kind !== 'view' && unattended, unattended ? reason : null); setMsg(kind === 'view' ? t('remote.openedView') : unattended ? t('remote.openedUnattended') : t('remote.openedConsent')); }
    catch (e) { setMsg((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  const ready = info.meshState === 'ready' && info.agentOnline;
  return (
    <div className="panel remote">
      <div className="row"><strong>{t('remote.title')}</strong>
        <span className="muted small">{info.meshState !== 'ready' ? t('remote.serverNotReady', { state: info.meshState }) : !info.agentInstalled ? t('remote.noAgent') : info.agentOnline ? t('remote.agentOnline') : t('remote.agentOffline')}</span>
        {info.sessions.length > 0 && <span className="state st-new">● {info.sessions.map((s) => t(`remote.kind_${s.kind}`)).join(', ')}</span>}
      </div>
      <div className="row">
        <button disabled={!ready} onClick={() => void open('view')}>{t('remote.view')}</button>
        <button disabled={!ready} className="primary" onClick={() => void open('control')}>{t('remote.control')}</button>
        <button disabled={!ready} onClick={() => void open('terminal')}>{t('remote.terminal')}</button>
        <button disabled={!ready} onClick={() => void open('files')}>{t('remote.files')}</button>
        <button disabled={!ready} onClick={async () => { if (window.confirm(t('remote.restartConfirm'))) { try { await api.api('POST', `/api/admin/devices/${deviceId}/remote/restart`); setMsg(t('remote.restartSent')); } catch (e) { setMsg((e as Error).message); } } }}>{t('remote.restart')}</button>
        {info.meshState === 'ready' && !info.agentInstalled && <button disabled={!online} onClick={async () => { try { await api.api('POST', `/api/admin/devices/${deviceId}/remote/install`); setMsg(t('remote.installSent')); } catch (e) { setMsg((e as Error).message); } }}>{t('remote.install')}</button>}
      </div>
      <label className="inline"><input type="checkbox" checked={unattended} onChange={(e) => setUnattended(e.target.checked)} /> {t('remote.unattended')}</label>
      {unattended && <input className="wide" placeholder={t('remote.reason')} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
      <p className="muted small">{t('remote.policy')}</p>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
