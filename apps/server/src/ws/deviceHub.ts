import type { WebSocket } from 'ws';
import { DeviceToServerSchema, PROTOCOL_VERSION, type DeviceToServer, type HealthReport, type ServerToDevice } from '@it-eyes/shared';
import type { Core } from '../bootstrap.js';
import { getSettings } from '../settings.js';
import { RateLimiter } from '../http/netguard.js';
import { detectFromHealth, detectFromMetrics, detectOffline } from '../detect/detectors.js';
import type { AdminHub } from './adminHub.js';

/** Hooks other modules (remote control, updates) attach to device connections. */
export interface DeviceHooks {
  onConnected?: (deviceId: string) => void;
  onMessage?: (deviceId: string, msg: DeviceToServer) => void;
}

export class DeviceHub {
  readonly sockets = new Map<string, WebSocket>();
  private lastOnline = new Map<string, boolean>();
  private sweepTimer: NodeJS.Timeout;
  hooks: DeviceHooks[] = [];

  constructor(private core: Core, private admins: AdminHub) {
    const t = core.tickets;
    t.on('ticket', (ticket) => { admins.push({ type: 'ticketUpdate', ticket }); this.pushDevice(ticket.deviceId); });
    t.on('message', ({ ticketId, message, deviceId, userName }) => {
      admins.push({ type: 'message', ticketId, message });
      if (!userName) return;
      // Deliver to the ticket's PC and to the PC the employee last used.
      const last = core.db.prepare('SELECT last_device_id FROM employees WHERE user_name = ?').get(userName) as { last_device_id: string | null } | undefined;
      const view = t.employeeView(userName, message.id - 1);
      const msg: ServerToDevice = { type: 'chat', userName, tickets: view.tickets, messages: view.messages.filter((m) => m.ticketId === ticketId) };
      for (const d of new Set([deviceId, last?.last_device_id].filter((x): x is string => !!x))) this.send(d, msg);
    });
    t.on('notify', (n) => this.send(n.deviceId, { type: 'notify', userName: n.userName, ticketId: n.ticketId, title: n.title, body: n.body }));
    this.sweepTimer = setInterval(() => this.sweep(), 30_000);
  }

  send(deviceId: string, msg: ServerToDevice): boolean {
    const ws = this.sockets.get(deviceId);
    if (!ws || ws.readyState !== ws.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  broadcast(msg: ServerToDevice): string[] {
    const sent: string[] = [];
    for (const id of this.sockets.keys()) if (this.send(id, msg)) sent.push(id);
    return sent;
  }

  pushDevice(id: string) {
    const dev = this.core.devices.summary(id);
    if (dev) { this.lastOnline.set(id, dev.online); this.admins.push({ type: 'deviceUpdate', device: dev }); }
  }

  disconnect(id: string, code: number, reason: string) { this.sockets.get(id)?.close(code, reason); }

  private sweep() {
    const now = Date.now();
    const s = getSettings(this.core.db).detection;
    for (const dev of this.core.devices.list(now)) {
      if (this.lastOnline.get(dev.id) !== dev.online) { this.lastOnline.set(dev.id, dev.online); this.admins.push({ type: 'deviceUpdate', device: dev }); }
      try { this.core.tickets.applyFindings(dev.id, 'presence', detectOffline(dev.lastSeen, dev.online, now, s), null, now); } catch (e) { console.error('[presence]', e); }
    }
  }

  attach(ws: WebSocket, id: string) {
    const { core } = this;
    this.sockets.get(id)?.close(4000, 'replaced');
    this.sockets.set(id, ws);
    core.devices.connected.add(id);
    const limiter = new RateLimiter(240, 60_000);
    let alive = true;
    ws.on('pong', () => { alive = true; core.devices.touch(id); });
    const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);

    const s = getSettings(core.db);
    this.send(id, {
      type: 'welcome', deviceId: id, metricsIntervalSec: s.metricsIntervalSec, adminName: core.admins.firstDisplayName(),
      healthIntervalSec: s.detection.healthIntervalSec, watchedServices: s.detection.watchedServices,
    });
    for (const a of core.tickets.undeliveredAnnouncements(id)) if (this.send(id, { type: 'announcement', ...a })) core.tickets.markAnnouncementDelivered(a.id, id);

    ws.on('message', (raw) => {
      if (!limiter.take(id)) { ws.close(4029, 'rate limit'); return; }
      let msg: DeviceToServer;
      try { msg = DeviceToServerSchema.parse(JSON.parse(raw.toString())); } catch { this.send(id, { type: 'error', code: 'bad_message', message: 'invalid message' }); return; }
      void this.handle(id, msg).catch((e: unknown) => console.error('[device]', id, msg.type, e));
    });
    ws.on('close', () => {
      clearInterval(hb);
      if (this.sockets.get(id) === ws) {
        this.sockets.delete(id);
        core.devices.connected.delete(id);
        core.audit.log(`device:${id}`, 'device.disconnected', id);
        this.pushDevice(id);
      }
    });
    ws.on('error', () => ws.terminate());
    for (const h of this.hooks) h.onConnected?.(id);
  }

  private currentUser(id: string): string | null {
    return (this.core.db.prepare('SELECT current_user FROM devices WHERE id = ?').get(id) as { current_user: string | null } | undefined)?.current_user ?? null;
  }

  private async handle(id: string, msg: DeviceToServer) {
    const { core } = this;
    const s = getSettings(core.db);
    switch (msg.type) {
      case 'hello':
        if (msg.protocol !== PROTOCOL_VERSION) { this.disconnect(id, 4400, 'protocol version'); return; }
        core.devices.updateSystem(id, msg.system);
        core.audit.log(`device:${id}`, 'device.connected', id, { hostname: msg.system.hostname, agent: msg.system.agentVersion });
        this.pushDevice(id);
        break;
      case 'system': core.devices.updateSystem(id, msg.system); this.pushDevice(id); break;
      case 'metrics': {
        core.devices.recordMetrics(id, msg.metrics);
        const now = Date.now();
        const samples = core.db.prepare('SELECT ts, cpu_pct AS cpuPct, ram_pct AS ramPct FROM metric_samples WHERE device_id = ? AND ts >= ? ORDER BY ts')
          .all(id, now - Math.max(s.detection.cpuMinutes, s.detection.ramMinutes) * 60_000) as Array<{ ts: number; cpuPct: number; ramPct: number }>;
        const dev = core.db.prepare('SELECT last_boot_ts FROM devices WHERE id = ?').get(id) as { last_boot_ts: number | null };
        const open = this.openKeys(id);
        core.tickets.applyFindings(id, 'metrics', detectFromMetrics({ disks: msg.metrics.disks, samples, lastBootTs: dev.last_boot_ts, now, sampleIntervalSec: s.metricsIntervalSec }, s.detection, open), this.currentUser(id), now);
        this.pushDevice(id);
        break;
      }
      case 'health': {
        const now = Date.now();
        const prevRow = core.db.prepare('SELECT report_json FROM health_snapshots WHERE device_id = ?').get(id) as { report_json: string } | undefined;
        const previous = prevRow ? (JSON.parse(prevRow.report_json) as HealthReport) : null;
        core.db.prepare('INSERT INTO health_snapshots(device_id, report_json, updated_at) VALUES (?,?,?) ON CONFLICT(device_id) DO UPDATE SET report_json = excluded.report_json, updated_at = excluded.updated_at')
          .run(id, JSON.stringify(msg.report), now);
        const ins = core.db.prepare('INSERT OR IGNORE INTO event_entries(device_id, ts, log, source, event_id, level, message) VALUES (?,?,?,?,?,?,?)');
        core.db.transaction(() => { for (const e of msg.report.events) ins.run(id, e.ts, e.log, e.source, e.eventId, e.level, e.message); })();
        const recentCritical = core.db.prepare('SELECT ts, source, event_id AS eventId FROM event_entries WHERE device_id = ? AND level = 1 AND ts > ? ORDER BY ts DESC LIMIT 50')
          .all(id, now - s.detection.eventResolveHours * 3600_000) as Array<{ ts: number; source: string; eventId: number }>;
        core.tickets.applyFindings(id, 'health', detectFromHealth({ report: msg.report, previous, recentCritical, now }, s.detection, this.openKeys(id)), this.currentUser(id), now);
        break;
      }
      case 'chatSend': {
        const attachmentId = msg.attachment ? await core.tickets.saveAttachment(msg.attachment, `user:${msg.userName}`) : null;
        core.db.prepare('UPDATE employees SET last_device_id = ? WHERE user_name = ?').run(id, msg.userName);
        if (msg.ticketId === null) {
          core.tickets.employeeId(msg.userName);
          core.db.prepare('UPDATE employees SET last_device_id = ?, lang = ? WHERE user_name = ?').run(id, msg.lang, msg.userName);
          core.tickets.createUserRequest(id, msg.userName, msg.body, attachmentId);
        } else if (!core.tickets.employeeReply(msg.ticketId, msg.userName, msg.body, attachmentId)) {
          this.send(id, { type: 'error', code: 'forbidden', message: 'not your conversation' });
        }
        break;
      }
      case 'chatSync': {
        const v = core.tickets.employeeView(msg.userName, msg.sinceId);
        this.send(id, { type: 'chat', userName: msg.userName, tickets: v.tickets, messages: v.messages });
        break;
      }
      case 'chatRead': core.tickets.employeeMarkRead(msg.userName, msg.ticketId, msg.upToId); break;
      case 'privacyAck':
        core.db.prepare(`INSERT INTO employees(user_name, lang, privacy_ack_version, privacy_ack_at, last_device_id) VALUES (?,?,?,?,?)
          ON CONFLICT(user_name) DO UPDATE SET lang = excluded.lang, privacy_ack_version = excluded.privacy_ack_version, privacy_ack_at = excluded.privacy_ack_at, last_device_id = excluded.last_device_id`)
          .run(msg.userName, msg.lang, msg.noticeVersion, Date.now(), id);
        core.audit.log(`user:${msg.userName}`, 'privacy.acknowledged', id, { version: msg.noticeVersion, lang: msg.lang });
        break;
      default: break;
    }
    for (const h of this.hooks) h.onMessage?.(id, msg);
  }

  private openKeys(id: string): Set<string> {
    return new Set((this.core.db.prepare(`SELECT problem_key FROM tickets WHERE device_id = ? AND state != 'resolved' AND problem_key IS NOT NULL`).all(id) as Array<{ problem_key: string }>).map((r) => r.problem_key));
  }

  close() { clearInterval(this.sweepTimer); for (const ws of this.sockets.values()) ws.terminate(); }
}
