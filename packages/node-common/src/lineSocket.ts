import type net from 'node:net';

/** Newline-delimited frames over a socket, with a size cap. */
export function onLines(sock: net.Socket, maxLine: number, cb: (line: string) => void): void {
  sock.setEncoding('utf8');
  let buf = '';
  sock.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line) cb(line);
      if (sock.destroyed) return;
    }
    if (buf.length > maxLine) sock.destroy(new Error('frame too large'));
  });
}

export const MAX_PIPE_FRAME = 8 * 1024 * 1024;
