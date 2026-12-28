import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import * as z from 'zod';

export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

export const MAX_BODY = 1024 * 1024;
export const MAX_BODY_LARGE = 6 * 1024 * 1024; // chat messages with a screenshot

export function readJson(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { reject(new HttpError(413, 'body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, z.prettifyError(r.error));
  return r.data;
}

export function send(res: ServerResponse, status: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(s);
}

/** Client certificate fingerprint, only if the chain is valid against our CA. */
export function peerFingerprint(sock: TLSSocket): string | null {
  if (!sock.authorized) return null;
  const c = sock.getPeerCertificate();
  return c && c.fingerprint256 ? c.fingerprint256 : null;
}

export interface Ctx<A = unknown> {
  req: IncomingMessage;
  res: ServerResponse;
  ip: string;
  url: URL;
  params: string[];
  auth: A;
  body: <T>(schema: z.ZodType<T>, max?: number) => Promise<T>;
}

export type Handler<A> = (c: Ctx<A>) => Promise<unknown> | unknown;

export interface Route { method: string; path: RegExp; kind: string; handler: Handler<never> }

export class Router {
  readonly routes: Route[] = [];
  add<A>(method: string, path: RegExp, kind: string, handler: Handler<A>) { this.routes.push({ method, path, kind, handler: handler as Handler<never> }); }
  match(method: string, pathname: string): { route: Route; params: string[] } | null {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = pathname.match(r.path);
      if (m) return { route: r, params: m.slice(1) };
    }
    return null;
  }
}
