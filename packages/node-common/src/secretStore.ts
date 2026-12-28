import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Stores small secrets (private keys, master key) on disk.
 * Windows: encrypted with DPAPI (LocalMachine scope) and the folder is locked to SYSTEM + Administrators.
 * Other OS (development only): plain file with mode 0600.
 */
const MAGIC_DPAPI = 'ITEYES1:dpapi:';
const MAGIC_PLAIN = 'ITEYES1:plain:';

function runPowerShell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 },
      (err, stdout, stderr) => (err ? reject(new Error(`${err.message} ${stderr}`)) : resolve(stdout.trim())),
    );
    child.stdin?.end(input);
  });
}

const DPAPI_PS = (op: 'Protect' | 'Unprotect') =>
  `Add-Type -AssemblyName System.Security; $in=[Console]::In.ReadToEnd().Trim(); $b=[Convert]::FromBase64String($in); ` +
  `$o=[Security.Cryptography.ProtectedData]::${op}($b,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine); ` +
  `[Console]::Out.Write([Convert]::ToBase64String($o))`;

export async function writeSecret(file: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const b64 = Buffer.from(data, 'utf8').toString('base64');
  const body = process.platform === 'win32' ? MAGIC_DPAPI + (await runPowerShell(DPAPI_PS('Protect'), b64)) : MAGIC_PLAIN + b64;
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, body, { mode: 0o600 });
  await fs.rename(tmp, file);
}

export async function readSecret(file: string): Promise<string | null> {
  let body: string;
  try { body = (await fs.readFile(file, 'utf8')).trim(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (body.startsWith(MAGIC_DPAPI)) {
    const out = await runPowerShell(DPAPI_PS('Unprotect'), body.slice(MAGIC_DPAPI.length));
    return Buffer.from(out, 'base64').toString('utf8');
  }
  if (body.startsWith(MAGIC_PLAIN)) return Buffer.from(body.slice(MAGIC_PLAIN.length), 'base64').toString('utf8');
  throw new Error(`Unknown secret format in ${file}`);
}

/**
 * Windows: remove inherited permissions; only SYSTEM and Administrators (by SID, so it works on any Windows language),
 * plus optionally one named account (e.g. the admin who ran the installer, so Explorer can open it without elevation).
 */
export async function lockDownDir(dir: string, alsoAccount?: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  if (process.platform !== 'win32') { await fs.chmod(dir, 0o700); return; }
  const extra = alsoAccount && /^[\w .$-]{1,64}(\\[\w .$-]{1,64})?$/.test(alsoAccount) ? [`${alsoAccount}:(OI)(CI)F`] : [];
  await new Promise<void>((resolve, reject) =>
    execFile('icacls.exe', [dir, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', ...extra], { windowsHide: true }, (err, _o, stderr) =>
      err ? reject(new Error(`icacls failed: ${stderr}`)) : resolve(),
    ),
  );
}
