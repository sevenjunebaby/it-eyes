import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, promises as fs } from 'node:fs';
import path from 'node:path';
import {
  problemText, type AttachmentUpload, type EmployeeMessage, type EmployeeTicket, type ProblemKind,
  type TicketDetail, type TicketMessage, type TicketState, type TicketSummary,
} from '@it-eyes/shared';
import type { DB } from '../db/db.js';
import type { Audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { SOURCE_KINDS, type Finding, type Source } from '../detect/detectors.js';

interface TicketRow {
  id: number; device_id: string; employee_id: number | null; origin: 'detector' | 'user'; problem_key: string | null; kind: string;
  severity: 'low' | 'medium' | 'high'; state: TicketState; title: string; params_json: string; occurrences: number; opened_at: number;
  last_seen_at: number; updated_at: number; resolved_at: number | null; resolved_by: string | null; notified_at: number | null;
}

export interface TicketEvents {
  ticket: [TicketSummary];
  message: [{ ticketId: number; message: TicketMessage; deviceId: string; userName: string | null }];
  notify: [{ deviceId: string; userName: string; ticketId: number; title: string; body: string }];
}

const MAX_ATTACHMENT = 3 * 1024 * 1024;

export class Tickets extends EventEmitter<TicketEvents> {
  private attachmentsDir: string;
  constructor(private db: DB, private audit: Audit, dataDir: string) {
    super();
    this.attachmentsDir = path.join(dataDir, 'attachments');
    mkdirSync(this.attachmentsDir, { recursive: true });
  }

  // ---------- employees ----------
  employeeId(userName: string): number {
    const r = this.db.prepare('SELECT id FROM employees WHERE user_name = ?').get(userName) as { id: number } | undefined;
    if (r) return r.id;
    return Number(this.db.prepare(`INSERT INTO employees(user_name, lang) VALUES (?, ?)`).run(userName, getSettings(this.db).defaultLang).lastInsertRowid);
  }
  private employee(id: number | null): { user_name: string; lang: string } | null {
    if (id === null) return null;
    return (this.db.prepare('SELECT user_name, lang FROM employees WHERE id = ?').get(id) as { user_name: string; lang: string } | undefined) ?? null;
  }
  setEmployeeLang(userName: string, lang: string) {
    const id = this.employeeId(userName);
    this.db.prepare('UPDATE employees SET lang = ? WHERE id = ?').run(lang, id);
  }

  // ---------- detector findings ----------
  /**
   * Open/refresh tickets for active findings; auto-resolve tickets of this source's kinds that are no longer active.
   * Repeats are grouped: one open ticket per (device, problem key). A problem that comes back within the reopen window
   * reopens the same ticket without a new notification.
   */
  applyFindings(deviceId: string, source: Source, findings: Finding[], currentUser: string | null, now = Date.now()): void {
    const s = getSettings(this.db).detection;
    const kinds = new Set<string>(SOURCE_KINDS[source]);
    const open = this.db.prepare(`SELECT * FROM tickets WHERE device_id = ? AND state != 'resolved' AND origin = 'detector'`).all(deviceId) as TicketRow[];
    const active = new Set(findings.map((f) => f.key));

    for (const f of findings) {
      const existing = open.find((t) => t.problem_key === f.key);
      const adminTitle = problemText(f.kind, f.params, 'en').admin;
      if (existing) {
        this.db.prepare('UPDATE tickets SET last_seen_at = ?, params_json = ?, title = ?, severity = ? WHERE id = ?').run(now, JSON.stringify(f.params), adminTitle, f.severity, existing.id);
        continue;
      }
      const recent = this.db
        .prepare(`SELECT * FROM tickets WHERE device_id = ? AND problem_key = ? AND state = 'resolved' AND resolved_by = 'auto' AND resolved_at > ? ORDER BY resolved_at DESC LIMIT 1`)
        .get(deviceId, f.key, now - s.reopenWindowHours * 3600_000) as TicketRow | undefined;
      if (recent) {
        this.db.prepare(`UPDATE tickets SET state = 'new', resolved_at = NULL, resolved_by = NULL, occurrences = occurrences + 1, last_seen_at = ?, updated_at = ?, params_json = ?, title = ? WHERE id = ?`)
          .run(now, now, JSON.stringify(f.params), adminTitle, recent.id);
        this.history(recent.id, 'system', 'resolved', 'new', 'problem came back');
        this.emit('ticket', this.summary(recent.id)!);
        continue;
      }
      this.openDetectorTicket(deviceId, f, currentUser, now);
    }

    for (const t of open) {
      if (!kinds.has(t.kind) || (t.problem_key && active.has(t.problem_key))) continue;
      if (t.kind === 'event_critical' && now - t.last_seen_at < s.eventResolveHours * 3600_000) continue;
      this.resolve(t.id, 'auto', 'problem no longer detected', now);
    }
  }

  private openDetectorTicket(deviceId: string, f: Finding, currentUser: string | null, now: number) {
    const s = getSettings(this.db);
    const empId = currentUser ? this.employeeId(currentUser) : null;
    const emp = this.employee(empId);
    const texts = problemText(f.kind, f.params, emp?.lang ?? s.defaultLang);
    const id = Number(this.db
      .prepare(`INSERT INTO tickets(device_id, employee_id, origin, problem_key, kind, severity, state, title, params_json, opened_at, last_seen_at, updated_at)
                VALUES (?,?, 'detector', ?,?,?, 'new', ?,?,?,?,?)`)
      .run(deviceId, empId, f.key, f.kind, f.severity, texts.admin, JSON.stringify(f.params), now, now, now).lastInsertRowid);
    this.history(id, 'system', null, 'new', `detected: ${f.key}`);
    this.audit.log('system', 'ticket.opened', String(id), { deviceId, key: f.key, employee: currentUser });
    if (texts.body) this.addMessage(id, 'system', 'IT EYES', texts.body, null, now);
    this.emit('ticket', this.summary(id)!);

    // One notification per ticket, rate limited per PC.
    if (f.notify && emp && this.canNotify(deviceId, now)) {
      this.db.prepare('UPDATE tickets SET notified_at = ? WHERE id = ?').run(now, id);
      this.emit('notify', { deviceId, userName: emp.user_name, ticketId: id, title: texts.title, body: texts.body });
    }
  }

  private canNotify(deviceId: string, now: number): boolean {
    const n = (this.db.prepare('SELECT COUNT(*) n FROM tickets WHERE device_id = ? AND notified_at > ?').get(deviceId, now - 3600_000) as { n: number }).n;
    return n < getSettings(this.db).detection.notifyMaxPerHour;
  }

  // ---------- employee requests & chat ----------
  async saveAttachment(a: AttachmentUpload, uploadedBy: string): Promise<string> {
    const data = Buffer.from(a.dataB64, 'base64');
    if (data.length === 0 || data.length > MAX_ATTACHMENT) throw new Error('attachment too large');
    const isPng = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpg = data[0] === 0xff && data[1] === 0xd8;
    if ((a.mime === 'image/png' && !isPng) || (a.mime === 'image/jpeg' && !isJpg)) throw new Error('attachment is not a valid image');
    const id = createHash('sha256').update(data).digest('hex');
    const file = `${id}.${a.mime === 'image/png' ? 'png' : 'jpg'}`;
    await fs.writeFile(path.join(this.attachmentsDir, file), data);
    this.db.prepare('INSERT OR IGNORE INTO attachments(id, mime, size, file, uploaded_by, created_at) VALUES (?,?,?,?,?,?)').run(id, a.mime, data.length, file, uploadedBy, Date.now());
    return id;
  }

  async readAttachment(id: string): Promise<{ mime: string; data: Buffer } | null> {
    if (!/^[a-f0-9]{64}$/.test(id)) return null;
    const r = this.db.prepare('SELECT mime, file FROM attachments WHERE id = ?').get(id) as { mime: string; file: string } | undefined;
    if (!r) return null;
    return { mime: r.mime, data: await fs.readFile(path.join(this.attachmentsDir, r.file)) };
  }

  /** "I need help" from the employee: a new ticket whose first message is their own text. */
  createUserRequest(deviceId: string, userName: string, body: string, attachmentId: string | null, now = Date.now()): number {
    const empId = this.employeeId(userName);
    const title = problemText('user_request', { user: userName }, 'en').admin + (body ? `: ${body.slice(0, 80)}` : '');
    const id = Number(this.db
      .prepare(`INSERT INTO tickets(device_id, employee_id, origin, kind, severity, state, title, opened_at, last_seen_at, updated_at) VALUES (?,?, 'user', 'user_request', 'medium', 'new', ?,?,?,?)`)
      .run(deviceId, empId, title, now, now, now).lastInsertRowid);
    this.history(id, `user:${userName}`, null, 'new', 'help request');
    this.audit.log(`user:${userName}`, 'ticket.requested', String(id), { deviceId });
    this.addMessage(id, 'employee', userName, body, attachmentId, now);
    this.emit('ticket', this.summary(id)!);
    return id;
  }

  /** The employee may only write in their own tickets. Returns false if not allowed. */
  employeeReply(ticketId: number, userName: string, body: string, attachmentId: string | null): boolean {
    const t = this.row(ticketId);
    const emp = this.employee(t?.employee_id ?? null);
    if (!t || !emp || emp.user_name.toLowerCase() !== userName.toLowerCase()) return false;
    this.addMessage(ticketId, 'employee', userName, body, attachmentId);
    if (t.state === 'resolved') this.setState(ticketId, 'new', `user:${userName}`, 'employee replied');
    return true;
  }

  addMessage(ticketId: number, sender: 'admin' | 'employee' | 'system', author: string, body: string, attachmentId: string | null, now = Date.now()): TicketMessage {
    const id = Number(this.db.prepare('INSERT INTO messages(ticket_id, sender, author, body, attachment_id, created_at, read_by_admin_at) VALUES (?,?,?,?,?,?,?)')
      .run(ticketId, sender, author, body, attachmentId, now, sender === 'admin' ? now : null).lastInsertRowid);
    this.db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(now, ticketId);
    if (sender === 'admin') this.audit.log(author, 'chat.sent', String(ticketId), { messageId: id, attachment: attachmentId });
    const t = this.row(ticketId)!;
    const message: TicketMessage = { id, sender, author, body, attachmentId, createdAt: now, readAt: null };
    this.emit('message', { ticketId, message, deviceId: t.device_id, userName: this.employee(t.employee_id)?.user_name ?? null });
    return message;
  }

  /** What the employee may see: only their own tickets and messages. */
  employeeView(userName: string, sinceId: number): { tickets: EmployeeTicket[]; messages: EmployeeMessage[] } {
    const emp = this.db.prepare('SELECT id, lang FROM employees WHERE user_name = ?').get(userName) as { id: number; lang: string } | undefined;
    if (!emp) return { tickets: [], messages: [] };
    const rows = this.db.prepare(`SELECT id, kind, params_json, title, state, updated_at, origin FROM tickets WHERE employee_id = ? ORDER BY updated_at DESC LIMIT 100`).all(emp.id) as Array<{ id: number; kind: string; params_json: string; title: string; state: TicketState; updated_at: number; origin: string }>;
    const tickets = rows.map((r) => ({
      id: r.id, state: r.state, updatedAt: r.updated_at,
      title: r.origin === 'user' ? problemText('user_request', {}, emp.lang).title : problemText(r.kind as ProblemKind, JSON.parse(r.params_json), emp.lang).title,
    }));
    const messages = (this.db.prepare(`SELECT m.id, m.ticket_id, m.sender, m.author, m.body, m.attachment_id, m.created_at FROM messages m JOIN tickets t ON t.id = m.ticket_id
       WHERE t.employee_id = ? AND m.id > ? ORDER BY m.id LIMIT 500`).all(emp.id, sinceId) as Array<{ id: number; ticket_id: number; sender: 'admin' | 'employee' | 'system'; author: string; body: string; attachment_id: string | null; created_at: number }>)
      .map((m) => ({ id: m.id, ticketId: m.ticket_id, sender: m.sender, author: m.author, body: m.body, attachmentId: m.attachment_id, createdAt: m.created_at }));
    return { tickets, messages };
  }

  employeeMarkRead(userName: string, ticketId: number, upToId: number) {
    this.db.prepare(`UPDATE messages SET read_by_employee_at = ? WHERE ticket_id = ? AND id <= ? AND read_by_employee_at IS NULL
       AND ticket_id IN (SELECT t.id FROM tickets t JOIN employees e ON e.id = t.employee_id WHERE e.user_name = ?)`).run(Date.now(), ticketId, upToId, userName);
  }

  adminMarkRead(ticketId: number) { this.db.prepare('UPDATE messages SET read_by_admin_at = ? WHERE ticket_id = ? AND read_by_admin_at IS NULL').run(Date.now(), ticketId); }

  // ---------- state ----------
  setState(ticketId: number, state: TicketState, actor: string, note: string | null = null) {
    const t = this.row(ticketId);
    if (!t) throw new Error('no such ticket');
    if (t.state === state) return;
    const now = Date.now();
    this.db.prepare('UPDATE tickets SET state = ?, updated_at = ?, resolved_at = ?, resolved_by = ? WHERE id = ?')
      .run(state, now, state === 'resolved' ? now : null, state === 'resolved' ? actor : null, ticketId);
    this.history(ticketId, actor, t.state, state, note);
    this.audit.log(actor, 'ticket.state', String(ticketId), { from: t.state, to: state, note });
    this.emit('ticket', this.summary(ticketId)!);
  }

  resolve(ticketId: number, actor: string, note: string, now = Date.now()) {
    const t = this.row(ticketId);
    if (!t || t.state === 'resolved') return;
    this.db.prepare(`UPDATE tickets SET state = 'resolved', resolved_at = ?, resolved_by = ?, updated_at = ? WHERE id = ?`).run(now, actor, now, ticketId);
    this.history(ticketId, actor, t.state, 'resolved', note);
    this.audit.log(actor === 'auto' ? 'system' : actor, 'ticket.resolved', String(ticketId), { note });
    const emp = this.employee(t.employee_id);
    if (actor === 'auto' && emp) {
      const l = emp.lang;
      this.addMessage(ticketId, 'system', 'IT EYES', l === 'fr' ? 'Le problème est résolu. ✓' : l === 'ar' ? 'تم حل المشكلة. ✓' : 'The problem is fixed. ✓', null, now);
    }
    this.emit('ticket', this.summary(ticketId)!);
  }

  private history(ticketId: number, actor: string, from: string | null, to: string, note: string | null) {
    this.db.prepare('INSERT INTO ticket_history(ticket_id, ts, actor, from_state, to_state, note) VALUES (?,?,?,?,?,?)').run(ticketId, Date.now(), actor, from, to, note);
  }

  // ---------- queries ----------
  private row(id: number) { return this.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as TicketRow | undefined; }

  private toSummary(r: TicketRow & { hostname: string; user_name: string | null; unread: number }): TicketSummary {
    return {
      id: r.id, deviceId: r.device_id, hostname: r.hostname, employee: r.user_name, origin: r.origin, kind: r.kind, severity: r.severity,
      state: r.state, title: r.title, occurrences: r.occurrences, openedAt: r.opened_at, updatedAt: r.updated_at, resolvedAt: r.resolved_at,
      resolvedBy: r.resolved_by, unread: r.unread,
    };
  }

  private static SELECT = `SELECT t.*, d.hostname, e.user_name,
      (SELECT COUNT(*) FROM messages m WHERE m.ticket_id = t.id AND m.sender = 'employee' AND m.read_by_admin_at IS NULL) AS unread
      FROM tickets t JOIN devices d ON d.id = t.device_id LEFT JOIN employees e ON e.id = t.employee_id`;

  summary(id: number): TicketSummary | null {
    const r = this.db.prepare(`${Tickets.SELECT} WHERE t.id = ?`).get(id) as (TicketRow & { hostname: string; user_name: string | null; unread: number }) | undefined;
    return r ? this.toSummary(r) : null;
  }

  list(opts: { state?: TicketState | 'open' | 'all'; deviceId?: string; limit?: number } = {}): TicketSummary[] {
    const where: string[] = []; const args: unknown[] = [];
    if (opts.state === 'open' || opts.state === undefined) where.push(`t.state != 'resolved'`);
    else if (opts.state !== 'all') { where.push('t.state = ?'); args.push(opts.state); }
    if (opts.deviceId) { where.push('t.device_id = ?'); args.push(opts.deviceId); }
    const sql = `${Tickets.SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE t.state WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, t.updated_at DESC LIMIT ?`;
    args.push(Math.min(opts.limit ?? 300, 1000));
    return (this.db.prepare(sql).all(...args) as Array<TicketRow & { hostname: string; user_name: string | null; unread: number }>).map((r) => this.toSummary(r));
  }

  openCountByDevice(): Map<string, number> {
    return new Map((this.db.prepare(`SELECT device_id, COUNT(*) n FROM tickets WHERE state != 'resolved' GROUP BY device_id`).all() as Array<{ device_id: string; n: number }>).map((r) => [r.device_id, r.n]));
  }

  detail(id: number): TicketDetail | null {
    const s = this.summary(id);
    if (!s) return null;
    const t = this.row(id)!;
    const messages = (this.db.prepare('SELECT id, sender, author, body, attachment_id, created_at, read_by_employee_at FROM messages WHERE ticket_id = ? ORDER BY id').all(id) as Array<{
      id: number; sender: 'admin' | 'employee' | 'system'; author: string; body: string; attachment_id: string | null; created_at: number; read_by_employee_at: number | null;
    }>).map((m) => ({ id: m.id, sender: m.sender, author: m.author, body: m.body, attachmentId: m.attachment_id, createdAt: m.created_at, readAt: m.read_by_employee_at }));
    const history = (this.db.prepare('SELECT ts, actor, from_state, to_state, note FROM ticket_history WHERE ticket_id = ? ORDER BY id').all(id) as Array<{ ts: number; actor: string; from_state: string | null; to_state: string; note: string | null }>)
      .map((h) => ({ ts: h.ts, actor: h.actor, fromState: h.from_state, toState: h.to_state, note: h.note }));
    return { ...s, params: JSON.parse(t.params_json), messages, history };
  }

  // ---------- announcements ----------
  createAnnouncement(author: string, body: string): { id: number; body: string; author: string; createdAt: number } {
    const now = Date.now();
    const id = Number(this.db.prepare('INSERT INTO announcements(author, body, created_at) VALUES (?,?,?)').run(author, body, now).lastInsertRowid);
    this.audit.log(author, 'announcement.sent', String(id), { length: body.length });
    return { id, body, author, createdAt: now };
  }
  undeliveredAnnouncements(deviceId: string, maxAgeDays = 7) {
    return this.db.prepare(`SELECT a.id, a.body, a.author, a.created_at AS createdAt FROM announcements a WHERE a.created_at > ?
       AND NOT EXISTS (SELECT 1 FROM announcement_deliveries d WHERE d.announcement_id = a.id AND d.device_id = ?) ORDER BY a.id`)
      .all(Date.now() - maxAgeDays * 86_400_000, deviceId) as Array<{ id: number; body: string; author: string; createdAt: number }>;
  }
  markAnnouncementDelivered(id: number, deviceId: string) {
    this.db.prepare('INSERT OR IGNORE INTO announcement_deliveries VALUES (?,?,?)').run(id, deviceId, Date.now());
  }
  listAnnouncements(limit = 50) {
    return this.db.prepare('SELECT id, author, body, created_at AS createdAt FROM announcements ORDER BY id DESC LIMIT ?').all(limit) as Array<{ id: number; author: string; body: string; createdAt: number }>;
  }
}
