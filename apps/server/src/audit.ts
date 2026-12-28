import { createHash } from 'node:crypto';
import type { DB } from './db/db.js';
import type { AuditEntry } from '@it-eyes/shared';

const GENESIS = '0'.repeat(64);

function rowHash(prev: string, ts: number, actor: string, action: string, target: string | null, details: string): string {
  return createHash('sha256').update(JSON.stringify([prev, ts, actor, action, target, details])).digest('hex');
}

/**
 * Append-only, hash-chained audit log. Each row's hash covers the previous row's hash,
 * so deleting or editing a row breaks the chain (see verifyAudit).
 * Retention deletes from the start only and keeps the hash of the last deleted row as anchor.
 */
export class Audit {
  constructor(private db: DB) {}

  log(actor: string, action: string, target: string | null = null, details: Record<string, unknown> = {}): void {
    const d = JSON.stringify(details);
    this.db.transaction(() => {
      const last = this.db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get() as { hash: string } | undefined;
      const prev = last?.hash ?? this.anchor();
      const ts = Date.now();
      this.db
        .prepare('INSERT INTO audit_log(ts, actor, action, target, details_json, prev_hash, hash) VALUES (?,?,?,?,?,?,?)')
        .run(ts, actor, action, target, d, prev, rowHash(prev, ts, actor, action, target, d));
    }).immediate();
  }

  private anchor(): string {
    const r = this.db.prepare(`SELECT value_json FROM settings WHERE key = 'audit_anchor'`).get() as { value_json: string } | undefined;
    return r ? (JSON.parse(r.value_json) as string) : GENESIS;
  }

  list(limit: number, beforeId?: number): AuditEntry[] {
    const rows = this.db
      .prepare('SELECT id, ts, actor, action, target, details_json FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?')
      .all(beforeId ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(limit, 1), 500)) as Array<{ id: number; ts: number; actor: string; action: string; target: string | null; details_json: string }>;
    const names = new Map((this.db.prepare('SELECT id, hostname FROM devices').all() as Array<{ id: string; hostname: string }>).map((d) => [d.id, d.hostname]));
    const label = (v: string | null) => {
      if (!v) return v;
      const m = v.match(/^device:(.+)$/);
      if (m) return `device:${names.get(m[1]!) ?? m[1]}`;
      return names.get(v) ?? v;
    };
    return rows.map((r) => ({ id: r.id, ts: r.ts, actor: label(r.actor)!, action: r.action, target: label(r.target), details: JSON.parse(r.details_json) }));
  }

  /** Returns null if the chain is intact, otherwise the id of the first bad row. */
  verify(): number | null {
    let prev = this.anchor();
    const rows = this.db.prepare('SELECT * FROM audit_log ORDER BY id').iterate() as IterableIterator<{ id: number; ts: number; actor: string; action: string; target: string | null; details_json: string; prev_hash: string; hash: string }>;
    for (const r of rows) {
      if (r.prev_hash !== prev || r.hash !== rowHash(prev, r.ts, r.actor, r.action, r.target, r.details_json)) return r.id;
      prev = r.hash;
    }
    return null;
  }

  /** Delete rows older than cutoff, keeping the chain verifiable. */
  prune(cutoffTs: number): number {
    return this.db.transaction(() => {
      const last = this.db.prepare('SELECT id, hash FROM audit_log WHERE ts < ? ORDER BY id DESC LIMIT 1').get(cutoffTs) as { id: number; hash: string } | undefined;
      if (!last) return 0;
      this.db.prepare(`INSERT INTO settings(key, value_json) VALUES ('audit_anchor', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`).run(JSON.stringify(last.hash));
      return this.db.prepare('DELETE FROM audit_log WHERE id <= ?').run(last.id).changes;
    }).immediate();
  }
}
