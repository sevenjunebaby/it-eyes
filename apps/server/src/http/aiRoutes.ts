import * as z from 'zod';
import type { Core } from '../bootstrap.js';
import type { Assistant } from '../ai/assistant.js';
import { scriptWarnings } from '../ai/assistant.js';
import type { RemoteService } from '../remote/remote.js';
import type { AdminHub } from '../ws/adminHub.js';
import { HttpError, type Ctx, type Router } from './router.js';
import type { AdminAuth } from './server.js';

export function registerAiRoutes(router: Router, core: Core, ai: Assistant, remote: RemoteService | undefined, adminHub: AdminHub) {
  const admin = (method: string, p: string, h: (c: Ctx<AdminAuth>) => unknown) => router.add<AdminAuth>(method, new RegExp(`^/api/admin/${p}$`), 'admin', h);
  const ticket = (id: string) => { const t = core.tickets.summary(Number(id)); if (!t) throw new HttpError(404, 'no such ticket'); return t; };

  admin('GET', 'ai/status', () => ai.status());
  admin('GET', 'tickets/(\\d+)/ai', (c) => { ticket(c.params[0]!); return ai.list(Number(c.params[0])); });
  // Shows exactly what would be sent to the model (after redaction).
  admin('GET', 'tickets/(\\d+)/ai/input', (c) => { ticket(c.params[0]!); return ai.buildInput(Number(c.params[0])); });
  admin('POST', 'tickets/(\\d+)/ai', async (c) => {
    ticket(c.params[0]!);
    try { return await ai.suggest(Number(c.params[0]), c.auth.username); } catch (e) { throw new HttpError(503, (e as Error).message); }
  });
  admin('POST', 'ai/(\\d+)/dismiss', (c) => { ai.mark(Number(c.params[0]), 'dismissed'); core.audit.log(c.auth.username, 'ai.dismissed', c.params[0]!); return { ok: true }; });

  // The admin sends the (possibly edited) draft reply. Only this click sends it.
  admin('POST', 'ai/(\\d+)/reply', async (c) => {
    const b = await c.body(z.object({ ticketId: z.number().int(), body: z.string().min(1).max(4000) }));
    const t = ticket(String(b.ticketId));
    if (!t.employee) throw new HttpError(409, 'No user on this ticket');
    const msg = core.tickets.addMessage(b.ticketId, 'admin', c.auth.displayName, b.body, null);
    if (t.state === 'new') core.tickets.setState(b.ticketId, 'in_progress', c.auth.username, 'admin replied');
    ai.mark(Number(c.params[0]), 'reply_sent');
    core.audit.log(c.auth.username, 'ai.reply_approved', String(b.ticketId), { suggestionId: Number(c.params[0]), messageId: msg.id });
    return msg;
  });

  // Run PowerShell on a PC: only after the admin reviewed it and confirmed (the UI asks twice for high risk).
  admin('POST', 'devices/([\\w-]{1,64})/command', async (c) => {
    const deviceId = c.params[0]!;
    if (!core.devices.summary(deviceId)) throw new HttpError(404, 'no such device');
    if (!remote) throw new HttpError(409, 'Remote control is not available');
    const b = await c.body(z.object({ script: z.string().min(1).max(8000), ticketId: z.number().int().nullable().default(null), suggestionId: z.number().int().nullable().default(null), confirmed: z.literal(true), acknowledgeWarnings: z.boolean().default(false) }));
    const warnings = scriptWarnings(b.script);
    if (warnings.length && !b.acknowledgeWarnings) throw new HttpError(409, `This script looks risky (${warnings.join(', ')}). Confirm again to run it.`);
    const now = Date.now();
    const runId = Number(core.db.prepare(`INSERT INTO command_runs(device_id, ticket_id, suggestion_id, admin, script, started_at, status) VALUES (?,?,?,?,?,?, 'running')`)
      .run(deviceId, b.ticketId, b.suggestionId, c.auth.username, b.script, now).lastInsertRowid);
    if (b.suggestionId) ai.mark(b.suggestionId, 'fix_run');
    try {
      const out = await remote.runPowerShell(deviceId, b.script, c.auth.username, b.ticketId);
      core.db.prepare(`UPDATE command_runs SET finished_at = ?, status = 'done', output = ? WHERE id = ?`).run(Date.now(), out.slice(0, 100_000), runId);
      adminHub.push({ type: 'commandResult', runId, status: 'done', output: out.slice(0, 20_000) });
      return { runId, status: 'done', output: out };
    } catch (e) {
      core.db.prepare(`UPDATE command_runs SET finished_at = ?, status = 'failed', output = ? WHERE id = ?`).run(Date.now(), (e as Error).message, runId);
      throw new HttpError(409, (e as Error).message);
    }
  });
  admin('GET', 'devices/([\\w-]{1,64})/commands', (c) => core.db.prepare('SELECT id, ticket_id AS ticketId, admin, script, started_at AS startedAt, finished_at AS finishedAt, status, output FROM command_runs WHERE device_id = ? ORDER BY id DESC LIMIT 50').all(c.params[0]!));
}
