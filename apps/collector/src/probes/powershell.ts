import { execFile } from 'node:child_process';

/** Run a fixed PowerShell script and parse its JSON output. Scripts are constants in this codebase, never built from input. */
export function psJson<T>(script: string, timeoutMs = 60_000): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`powershell failed: ${err.message} ${stderr}`));
        try { resolve(JSON.parse(stdout.trim() || 'null') as T); } catch (e) { reject(new Error(`bad JSON from powershell: ${(e as Error).message}`)); }
      },
    );
  });
}
