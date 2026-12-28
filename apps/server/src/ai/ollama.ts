import http from 'node:http';
import https from 'node:https';

/**
 * Minimal client for the local Ollama REST API (docs: github.com/ollama/ollama/blob/main/docs/api.md):
 * GET /api/version, GET /api/tags, POST /api/chat { model, messages, stream:false, format:<JSON schema>, options, keep_alive }.
 */
export class Ollama {
  constructor(private baseUrl: string) {}

  private req<T>(method: 'GET' | 'POST', p: string, body: unknown, timeoutMs: number): Promise<T> {
    const u = new URL(p, this.baseUrl);
    const lib = u.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const r = lib.request(u, { method, timeout: timeoutMs, headers: { 'content-type': 'application/json' } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const t = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 500) >= 400) return reject(new Error(`Ollama HTTP ${res.statusCode}: ${t.slice(0, 300)}`));
          try { resolve(JSON.parse(t) as T); } catch { reject(new Error('Ollama returned invalid JSON')); }
        });
      });
      r.on('timeout', () => r.destroy(new Error('Ollama did not answer in time')));
      r.on('error', (e) => reject(new Error(`Ollama is not reachable (${(e as NodeJS.ErrnoException).code ?? e.message})`)));
      r.end(data);
    });
  }

  async status(): Promise<{ available: boolean; version: string | null; models: string[]; error: string | null }> {
    try {
      const [v, tags] = await Promise.all([
        this.req<{ version: string }>('GET', '/api/version', undefined, 3000),
        this.req<{ models: Array<{ name: string }> }>('GET', '/api/tags', undefined, 3000),
      ]);
      return { available: true, version: v.version, models: tags.models.map((m) => m.name), error: null };
    } catch (e) {
      return { available: false, version: null, models: [], error: (e as Error).message };
    }
  }

  async chatJson(model: string, messages: Array<{ role: 'system' | 'user'; content: string }>, schema: object, opts: { timeoutMs: number; numCtx: number }): Promise<{ content: string; durationMs: number }> {
    const r = await this.req<{ message?: { content?: string }; total_duration?: number }>('POST', '/api/chat', {
      model, messages, stream: false, format: schema, keep_alive: '10m', options: { temperature: 0, num_ctx: opts.numCtx },
    }, opts.timeoutMs);
    return { content: r.message?.content ?? '', durationMs: Math.round((r.total_duration ?? 0) / 1e6) };
  }
}
