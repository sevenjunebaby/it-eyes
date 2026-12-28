import type { WebSocket } from 'ws';
import type { AdminPush } from '@it-eyes/shared';

export class AdminHub {
  private sockets = new Set<WebSocket>();
  add(ws: WebSocket) {
    this.sockets.add(ws);
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
    ws.on('close', () => { clearInterval(hb); this.sockets.delete(ws); });
    ws.on('error', () => ws.terminate());
  }
  push(msg: AdminPush) {
    const s = JSON.stringify(msg);
    for (const ws of this.sockets) if (ws.readyState === ws.OPEN) ws.send(s);
  }
  closeAll() { for (const ws of this.sockets) ws.terminate(); }
}
