import path from 'node:path';
import os from 'node:os';

export function collectorDataDir(): string {
  if (process.env.ITEYES_COLLECTOR_DIR) return process.env.ITEYES_COLLECTOR_DIR;
  return process.platform === 'win32' ? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'IT EYES', 'collector') : path.resolve('data', 'collector');
}

/** Local IPC endpoint between the Collector (service) and the tray app (user session). */
export function pipePath(): string {
  if (process.env.ITEYES_PIPE) return process.env.ITEYES_PIPE;
  return process.platform === 'win32' ? '\\\\.\\pipe\\it-eyes-collector' : path.join(os.tmpdir(), 'it-eyes-collector.sock');
}
