import type { AuditEntry, DeviceDetail, DeviceSummary, PendingEnrollment, AdminPush } from '@it-eyes/shared';
export type { AdminPush };

export type LoginOutcome = { ok: true; displayName: string } | { ok: false; reason: 'invalid' | 'locked' | 'network' | 'not_configured'; lockedUntil?: number; message?: string };

/** What the preload exposes as window.iteyes. Every call goes to the main process, which holds the keys. */
export interface AdminApi {
  status(): Promise<{ configured: boolean; username: string | null; serverUrl: string | null; lang: string; loggedIn: boolean }>;
  importBundle(): Promise<{ ok: boolean; error?: string; path?: string }>;
  setLang(lang: string): Promise<void>;
  login(password: string, totp: string): Promise<LoginOutcome>;
  logout(): Promise<void>;
  devices(): Promise<DeviceSummary[]>;
  device(id: string): Promise<DeviceDetail>;
  pending(): Promise<PendingEnrollment[]>;
  decide(requestId: string, approve: boolean): Promise<void>;
  revoke(deviceId: string): Promise<void>;
  audit(beforeId?: number): Promise<AuditEntry[]>;
  api<T = unknown>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T>;
  openRemote(deviceId: string, kind: 'view' | 'control' | 'terminal' | 'files', unattended: boolean, reason: string | null): Promise<{ ok: boolean }>;
  saveEnrollBundle(uses: number, days: number): Promise<{ saved: boolean; path?: string }>;
  installAdminUpdate(): Promise<{ ok: boolean }>;
  version(): Promise<string>;
  onPush(cb: (msg: AdminPush | { type: 'sessionExpired' } | { type: 'connection'; connected: boolean }) => void): () => void;
}
