import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { lockDownDir } from '@it-eyes/node-common';
import { setupSheetHtml } from './setupSheet.js';
import { parseArgs } from 'node:util';
import readline from 'node:readline';
import { certFingerprint } from '@it-eyes/node-common';
import { configPath, defaultDataDir, loadConfig, serverUrlOf } from './config.js';
import { initServer, issueAdminCert, openCore } from './bootstrap.js';
import { passwordProblems } from './auth/admins.js';

const HELP = `IT EYES server tool

  init --name <host> [--name <host2>] --ip <ip> [--ip <ip2>] [--port 8443]
      Create the data folder, internal CA and server certificate.
  create-admin --username <u> --display-name "<Name>" --out <admin-bundle.json>
      Create the admin account (asks for the password), print the 2FA secret and recovery codes,
      and write the certificate bundle the admin app needs. Copy that file to your PC, then delete it.
  reissue-admin-cert --username <u> --out <file>    New admin certificate (old one stops working).
  enroll-token [--uses 40] [--days 7] [--label "..."] --out <enroll.json>
      Create a one-time enrollment bundle for the PC installer.
  setup --ip <ip> [--name <host>] --username <u> --display-name "<Name>" --password-file <f> --out-dir <dir>
      Used by the Windows installer: init (first time only), create the admin, and write admin-bundle.json,
      enroll.json and a setup sheet (2FA QR code, recovery codes) into <dir>. The password file is deleted.
  unlock --username <u>        Clear a login lockout.
  verify-audit                 Check the audit log hash chain.

Data folder: ${defaultDataDir()} (override with ITEYES_DATA_DIR)`;

function askHidden(q: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let prompted = false;
    out._writeToOutput = (s: string) => { if (!prompted) { process.stdout.write(s); prompted = true; } };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

function serverUrl(dataDir: string): string { return serverUrlOf(loadConfig(dataDir)); }

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values: v } = parseArgs({
    args: rest,
    options: {
      name: { type: 'string', multiple: true }, ip: { type: 'string', multiple: true }, port: { type: 'string' },
      username: { type: 'string' }, 'display-name': { type: 'string' }, out: { type: 'string' },
      uses: { type: 'string' }, days: { type: 'string' }, label: { type: 'string' }, 'password-stdin': { type: 'boolean' },
      'password-file': { type: 'string' }, 'out-dir': { type: 'string' }, owner: { type: 'string' },
    },
  });
  const dataDir = defaultDataDir();

  switch (cmd) {
    case 'init': {
      if (!v.name?.length && !v.ip?.length) throw new Error('give at least one --name or --ip (what PCs will use to reach the server)');
      await initServer(dataDir, v.name ?? [], v.ip ?? [], v.port ? Number(v.port) : 8443);
      console.log(`Initialised ${dataDir}\nNext: create-admin, then open TCP port ${v.port ?? 8443} for the local subnet only (see docs).`);
      return;
    }
    case 'create-admin':
    case 'reissue-admin-cert': {
      if (!v.username || !v.out) throw new Error('--username and --out are required');
      const core = await openCore(dataDir);
      try {
        if (cmd === 'create-admin') {
          if (!v['display-name']) throw new Error('--display-name is required');
          let pw: string;
          if (v['password-stdin']) pw = (await new Promise<string>((r) => { let s = ''; process.stdin.on('data', (c) => (s += c)); process.stdin.on('end', () => r(s)); })).trim();
          else {
            pw = await askHidden('New admin password: ');
            const problems = passwordProblems(pw, v.username);
            if (problems.length) throw new Error(`Weak password: ${problems.join('; ')}`);
            if ((await askHidden('Repeat password: ')) !== pw) throw new Error('passwords do not match');
          }
          const r = await core.admins.create(v.username, v['display-name'], pw);
          console.log('\n=== Two-factor setup ===');
          console.log('Add this to your authenticator app (Aegis, Google/Microsoft Authenticator, ...).');
          console.log(`Secret (type it in manually): ${r.totpSecret.match(/.{1,4}/g)!.join(' ')}`);
          console.log(`Or as a link: ${r.otpauth}`);
          console.log('\n=== Recovery codes (each works once; store them offline) ===');
          for (const c of r.recoveryCodes) console.log(`  ${c}`);
        }
        const cert = await issueAdminCert(dataDir, v.username);
        core.admins.setCertFingerprint(v.username, certFingerprint(cert.certPem));
        const bundle = { kind: 'it-eyes-admin-bundle', version: 1, serverUrl: serverUrl(dataDir), caPem: core.caPem, certPem: cert.certPem, keyPem: cert.privateKeyPem, username: v.username };
        await fs.writeFile(v.out, JSON.stringify(bundle, null, 2), { mode: 0o600 });
        console.log(`\nAdmin bundle written to ${v.out}. It contains a private key: copy it to the admin PC, import it, then delete it.`);
      } finally { core.db.close(); }
      return;
    }
    case 'enroll-token': {
      if (!v.out) throw new Error('--out is required');
      const core = await openCore(dataDir);
      try {
        const uses = Number(v.uses ?? 40), days = Number(v.days ?? 7);
        const token = core.enrollment.createToken(uses, days, v.label ?? null, 'cli');
        const bundle = { kind: 'it-eyes-enroll', version: 1, serverUrl: serverUrl(dataDir), caPem: core.caPem, enrollToken: token };
        await fs.writeFile(v.out, JSON.stringify(bundle, null, 2), { mode: 0o600 });
        console.log(`Enrollment bundle written to ${v.out} (valid ${days} days, ${uses} PCs). Each PC still needs your approval.`);
      } finally { core.db.close(); }
      return;
    }
    case 'setup': {
      const outDir = v['out-dir'];
      if (!outDir) throw new Error('--out-dir is required');
      let pw: string | null = null;
      if (v['password-file']) { pw = (await fs.readFile(v['password-file'], 'utf8')).replace(/^\uFEFF/, '').replace(/\r?\n$/, ''); await fs.rm(v['password-file'], { force: true }); }
      if (!existsSync(configPath(dataDir))) {
        if (!v.ip?.length && !v.name?.length) throw new Error('give --ip (the address PCs use to reach this server)');
        await initServer(dataDir, v.name ?? [], v.ip ?? [], v.port ? Number(v.port) : 8443);
        console.log(`Initialised ${dataDir}`);
      } else console.log('Already initialised: keeping the existing data, keys and certificates.');
      const core = await openCore(dataDir);
      try {
        await fs.mkdir(outDir, { recursive: true });
        await lockDownDir(outDir, v.owner);
        const hasAdmin = (core.db.prepare('SELECT COUNT(*) AS n FROM admins').get() as { n: number }).n > 0;
        if (!hasAdmin) {
          if (!v.username || !v['display-name'] || !pw) throw new Error('--username, --display-name and --password-file are required for the first setup');
          const problems = passwordProblems(pw, v.username);
          if (problems.length) throw new Error(`Weak password: ${problems.join('; ')}`);
          const r = await core.admins.create(v.username, v['display-name'], pw);
          const cert = await issueAdminCert(dataDir, v.username);
          core.admins.setCertFingerprint(v.username, certFingerprint(cert.certPem));
          await fs.writeFile(path.join(outDir, 'admin-bundle.json'), JSON.stringify({ kind: 'it-eyes-admin-bundle', version: 1, serverUrl: serverUrl(dataDir), caPem: core.caPem, certPem: cert.certPem, keyPem: cert.privateKeyPem, username: v.username }, null, 2));
          await fs.writeFile(path.join(outDir, 'IT EYES first setup.html'), await setupSheetHtml({ displayName: v['display-name'], username: v.username, otpauth: r.otpauth, secret: r.totpSecret, recoveryCodes: r.recoveryCodes, serverUrl: serverUrl(dataDir), folder: outDir }));
          console.log('Admin created.');
        } else console.log('An admin already exists: no new admin created.');
        const token = core.enrollment.createToken(Number(v.uses ?? 40), Number(v.days ?? 30), 'installer', 'setup');
        await fs.writeFile(path.join(outDir, 'enroll.json'), JSON.stringify({ kind: 'it-eyes-enroll', version: 1, serverUrl: serverUrl(dataDir), caPem: core.caPem, enrollToken: token }, null, 2));
        console.log(`Setup files written to ${outDir}`);
      } finally { core.db.close(); }
      return;
    }
    case 'unlock': {
      if (!v.username) throw new Error('--username is required');
      const core = await openCore(dataDir);
      core.admins.unlock(v.username); core.db.close();
      console.log('Unlocked.');
      return;
    }
    case 'verify-audit': {
      const core = await openCore(dataDir);
      const bad = core.audit.verify(); core.db.close();
      if (bad === null) console.log('Audit log chain is intact.'); else { console.error(`Audit log chain BROKEN at row ${bad}.`); process.exitCode = 2; }
      return;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e: unknown) => { console.error(`Error: ${(e as Error).message}`); process.exitCode = 1; });
