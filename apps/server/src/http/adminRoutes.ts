import * as z from 'zod';
import { AttachmentUploadSchema } from '@it-eyes/shared';
import type { Core } from '../bootstrap.js';
import { getSettings, saveSettings, type Settings } from '../settings.js';
import { HttpError, MAX_BODY_LARGE, type Ctx, type Router } from './router.js';
import type { AdminHub } from '../ws/adminHub.js';
import type { DeviceHub } from '../ws/deviceHub.js';
import type { AdminAuth } from './server.js';

type C = Ctx<AdminAuth>;
const ID = '([\\w-]{1,64})';
const re = (s: string) => new RegExp(`^/api/admin/${s}$`);

export function registerAdminRoutes(router: Router, d: Core, hubs: { adminHub: AdminHub; deviceHub: DeviceHub }) {
  const { adminHub, deviceHub } = hubs;
  const add = (method: string, path: string, h: (c: C) => unknown) => router.add<AdminAuth>(method, re(path), 'admin', h);

  add('POST', 'logout', (c) => { d.admins.logout(c.auth.token); d.audit.log(c.auth.username, 'admin.logout'); return { ok: true }; });
  add('GET', 'me', (c) => ({ username: c.auth.username, displayName: c.auth.displayName }));

  // Devices
  add('GET', 'devices', () => d.devices.list());
  add('GET', `devices/${ID}`, (c) => {
    const det = d.devices.detail(c.params[0]!);
    if (!det) throw new HttpError(404, 'no such device');
    const h = d.db.prepare('SELECT report_json, updated_at FROM health_snapshots WHERE device_id = ?').get(c.params[0]!) as { report_json: string; updated_at: number } | undefined;
    return { ...det, healthReport: h ? { ...JSON.parse(h.report_json), receivedAt: h.updated_at } : null };
  });
  add('POST', `devices/${ID}/revoke`, (c) => {
    const id = c.params[0]!;
    if (!d.devices.revoke(id)) throw new HttpError(404, 'no such device');
    deviceHub.disconnect(id, 4003, 'revoked');
    d.audit.log(c.auth.username, 'device.revoked', id);
    deviceHub.pushDevice(id);
    return { ok: true };
  });

  // Enrollment
  add('GET', 'pending', () => d.enrollment.listPending());
  add('POST', `pending/${ID}/(approve|reject)`, async (c) => {
    if (c.params[1] === 'approve') await d.enrollment.approve(c.params[0]!, c.auth.username); else d.enrollment.reject(c.params[0]!, c.auth.username);
    adminHub.push({ type: 'pendingChanged' });
    return { ok: true };
  });

  // Tickets & chat
  add('GET', 'tickets', (c) => {
    const state = c.url.searchParams.get('state') ?? 'open';
    if (!['open', 'all', 'new', 'in_progress', 'resolved'].includes(state)) throw new HttpError(400, 'bad state');
    return d.tickets.list({ state: state as 'open', deviceId: c.url.searchParams.get('device') ?? undefined });
  });
  add('GET', 'tickets/(\\d+)', (c) => {
    const id = Number(c.params[0]);
    const t = d.tickets.detail(id);
    if (!t) throw new HttpError(404, 'no such ticket');
    d.tickets.adminMarkRead(id);
    return t;
  });
  add('POST', 'tickets/(\\d+)/state', async (c) => {
    const b = await c.body(z.object({ state: z.enum(['new', 'in_progress', 'resolved']), note: z.string().max(500).nullable().optional() }));
    if (b.state === 'resolved') d.tickets.resolve(Number(c.params[0]), c.auth.username, b.note ?? 'resolved by admin');
    else d.tickets.setState(Number(c.params[0]), b.state, c.auth.username, b.note ?? null);
    return { ok: true };
  });
  add('POST', 'tickets/(\\d+)/messages', async (c) => {
    const b = await c.body(z.object({ body: z.string().min(1).max(4000), attachment: AttachmentUploadSchema.nullable().optional() }), MAX_BODY_LARGE);
    const id = Number(c.params[0]);
    const t = d.tickets.summary(id);
    if (!t) throw new HttpError(404, 'no such ticket');
    const att = b.attachment ? await d.tickets.saveAttachment(b.attachment, c.auth.username) : null;
    const msg = d.tickets.addMessage(id, 'admin', c.auth.displayName, b.body, att);
    if (t.state === 'new') d.tickets.setState(id, 'in_progress', c.auth.username, 'admin replied');
    return msg;
  });
  add('GET', 'attachments/([a-f0-9]{64})', async (c) => {
    const a = await d.tickets.readAttachment(c.params[0]!);
    if (!a) throw new HttpError(404, 'no such attachment');
    return { mime: a.mime, dataB64: a.data.toString('base64') };
  });

  // Announcements
  add('GET', 'announcements', () => d.tickets.listAnnouncements());
  add('POST', 'announcements', async (c) => {
    const b = await c.body(z.object({ body: z.string().min(1).max(2000) }));
    const a = d.tickets.createAnnouncement(c.auth.displayName, b.body);
    const sent = deviceHub.broadcast({ type: 'announcement', ...a });
    for (const dev of sent) d.tickets.markAnnouncementDelivered(a.id, dev);
    return { ...a, deliveredNow: sent.length };
  });

  // Audit
  add('GET', 'audit', (c) => {
    const limit = Number(c.url.searchParams.get('limit') ?? 100);
    const before = c.url.searchParams.get('before');
    return d.audit.list(limit, before ? Number(before) : undefined);
  });

  // Settings
  add('GET', 'settings', () => getSettings(d.db));
  add('PUT', 'settings', async (c) => {
    const cur = getSettings(d.db);
    const b = await c.body(z.record(z.string(), z.unknown()));
    const next = mergeSettings(cur, b);
    saveSettings(d.db, next);
    d.audit.log(c.auth.username, 'settings.changed', null, { keys: Object.keys(b) });
    return next;
  });
}

const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback);

/** Accept only known, range-checked values. Unknown keys are ignored. */
export function mergeSettings(cur: Settings, b: Record<string, unknown>): Settings {
  const next = structuredClone(cur);
  const det = (b.detection ?? {}) as Record<string, unknown>;
  const D = next.detection;
  D.diskCritPct = num(det.diskCritPct, 1, 50, D.diskCritPct);
  D.diskCritGB = num(det.diskCritGB, 0, 500, D.diskCritGB);
  D.diskResolvePct = Math.max(D.diskCritPct, num(det.diskResolvePct, 1, 60, D.diskResolvePct));
  D.diskResolveGB = Math.max(D.diskCritGB, num(det.diskResolveGB, 0, 600, D.diskResolveGB));
  D.cpuPct = num(det.cpuPct, 50, 100, D.cpuPct); D.cpuMinutes = num(det.cpuMinutes, 2, 240, D.cpuMinutes); D.cpuResolvePct = Math.min(D.cpuPct, num(det.cpuResolvePct, 10, 100, D.cpuResolvePct));
  D.ramPct = num(det.ramPct, 50, 100, D.ramPct); D.ramMinutes = num(det.ramMinutes, 2, 240, D.ramMinutes); D.ramResolvePct = Math.min(D.ramPct, num(det.ramResolvePct, 10, 100, D.ramResolvePct));
  D.uptimeDays = num(det.uptimeDays, 1, 365, D.uptimeDays);
  D.offlineHours = num(det.offlineHours, 1, 24 * 60, D.offlineHours);
  D.tempC = num(det.tempC, 50, 110, D.tempC); D.tempResolveC = Math.min(D.tempC, num(det.tempResolveC, 40, 110, D.tempResolveC));
  D.notifyMaxPerHour = num(det.notifyMaxPerHour, 1, 20, D.notifyMaxPerHour);
  D.healthIntervalSec = num(det.healthIntervalSec, 60, 3600, D.healthIntervalSec);
  if (Array.isArray(det.watchedServices)) D.watchedServices = det.watchedServices.filter((x): x is string => typeof x === 'string' && /^[\w.-]{1,128}$/.test(x)).slice(0, 50);
  const ret = (b.retention ?? {}) as Record<string, unknown>;
  next.retention.rawMetricsDays = num(ret.rawMetricsDays, 1, 90, next.retention.rawMetricsDays);
  next.retention.hourlyMetricsDays = num(ret.hourlyMetricsDays, 7, 3650, next.retention.hourlyMetricsDays);
  next.retention.auditDays = num(ret.auditDays, 30, 3650, next.retention.auditDays);
  const rx = (b.retentionExtra ?? {}) as Record<string, unknown>;
  next.retentionExtra.eventsDays = num(rx.eventsDays, 1, 365, next.retentionExtra.eventsDays);
  next.retentionExtra.chatDays = num(rx.chatDays, 30, 3650, next.retentionExtra.chatDays);
  if (b.defaultLang === 'en' || b.defaultLang === 'fr' || b.defaultLang === 'ar') next.defaultLang = b.defaultLang;
  const ai = (b.ai ?? {}) as Record<string, unknown>;
  if (typeof ai.enabled === 'boolean') next.ai.enabled = ai.enabled;
  if (typeof ai.model === 'string' && /^[\w.:/-]{1,100}$/.test(ai.model)) next.ai.model = ai.model;
  next.ai.timeoutSec = num(ai.timeoutSec, 10, 900, next.ai.timeoutSec);
  next.ai.numCtx = num(ai.numCtx, 2048, 131072, next.ai.numCtx);
  const bk = (b.backup ?? {}) as Record<string, unknown>;
  if (typeof bk.enabled === 'boolean') next.backup.enabled = bk.enabled;
  if (typeof bk.dir === 'string' && bk.dir.length <= 260 && !/[<>"|?*\u0000-\u001f]/.test(bk.dir)) next.backup.dir = bk.dir.trim();
  next.backup.keep = num(bk.keep, 1, 365, next.backup.keep);
  next.backup.hour = num(bk.hour, 0, 23, next.backup.hour);
  const up = (b.updates ?? {}) as Record<string, unknown>;
  if (typeof up.autoEmployee === 'boolean') next.updates.autoEmployee = up.autoEmployee;
  return next;
}
