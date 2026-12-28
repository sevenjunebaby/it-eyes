#!/usr/bin/env node
// Builds the three Windows packages into build/stage, ready for Inno Setup (installer/*.iss).
// Run on Windows x64 with Node 24 (its node.exe is shipped, and native modules must match it):
//   npm ci && npm run build && node scripts/package.mjs
// On Linux it only bundles (no node.exe, no Windows-only downloads), which is useful as a quick check.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const STAGE = path.join(ROOT, 'build', 'stage');
const CACHE = path.join(ROOT, 'build', 'cache');
const WIN = process.platform === 'win32';
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const want = (n) => only.length === 0 || only.includes(n);

// Pinned third-party downloads (checked by hash; the build fails if anything differs).
const WINSW = { url: 'https://github.com/winsw/winsw/releases/download/v2.15.0/WinSW-x64.exe', sha256: '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a' };
const MESH_AGENT_RELEASE = 'https://github.com/Ylianst/MeshAgent/releases/download/legacy-1.2.6/';
const MESH_AGENTS = ['MeshService64.exe', 'MeshService.exe', 'MeshServiceARM64.exe'];
// MeshCentral loads these at start on Windows and would otherwise try "npm install" (needs internet).
const MESH_RUNTIME = { 'node-windows': '0.1.14', 'loadavg-windows': '1.1.1', otplib: '13.4.1' };

const log = (s) => console.log(`[package] ${s}`);
const sha = (algo, buf) => createHash(algo).update(buf).digest('hex');
const installed = (name) => JSON.parse(readFileSync(require.resolve(`${name}/package.json`, { paths: [path.join(ROOT, 'apps', 'server')] }), 'utf8')).version;

async function download(url, file, check) {
  mkdirSync(CACHE, { recursive: true });
  const cached = path.join(CACHE, path.basename(file) + '.' + sha('sha256', url).slice(0, 8));
  if (!existsSync(cached)) {
    log(`download ${url}`);
    const r = await fetch(url, { redirect: 'follow' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    writeFileSync(cached, Buffer.from(await r.arrayBuffer()));
  }
  const buf = readFileSync(cached);
  check(buf);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, buf);
}

const BANNER = "import { createRequire as __itEyesCreateRequire } from 'node:module'; const require = __itEyesCreateRequire(import.meta.url);";

async function bundle(entryPoints, outdir, external = []) {
  await esbuild.build({
    entryPoints, outdir, bundle: true, platform: 'node', format: 'esm', target: 'node22', outExtension: { '.js': '.mjs' },
    external: ['bufferutil', 'utf-8-validate', ...external], banner: { js: BANNER }, legalComments: 'external', logLevel: 'warning',
    define: { 'process.env.ITEYES_BUNDLED': '"1"' },
  });
}

function winswXml(id, name, description, exe, args, logDir, extra = '') {
  return `<service>
  <id>${id}</id>
  <name>${name}</name>
  <description>${description}</description>
  <executable>%BASE%\\${exe}</executable>
  <arguments>${args}</arguments>
  <workingdirectory>%BASE%</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <stoptimeout>20 sec</stoptimeout>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <resetfailure>1 hour</resetfailure>
  <logpath>${logDir}</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>5</keepFiles></log>
  <env name="NODE_ENV" value="production"/>${extra}
</service>
`;
}

async function winsw(dest) {
  await download(WINSW.url, dest, (b) => {
    if (b.subarray(0, 2).toString() !== 'MZ') throw new Error('WinSW download is not an executable');
    const got = sha('sha256', b);
    if (WINSW.sha256 && got !== WINSW.sha256) throw new Error(`WinSW hash mismatch: ${got}`);
    log(`WinSW sha256 ${got}`);
  });
}

function copyNodeExe(dir) {
  if (!WIN) { log('not on Windows: node.exe not copied'); return; }
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 22) throw new Error('Node 22 or newer is required to package');
  cpSync(process.execPath, path.join(dir, 'node.exe'));
  log(`node.exe ${process.version}`);
}

// ---------------------------------------------------------------- Server
async function server() {
  const S = path.join(STAGE, 'server');
  rmSync(S, { recursive: true, force: true });
  mkdirSync(path.join(S, 'app'), { recursive: true });
  await bundle({ server: path.join(ROOT, 'apps/server/dist/main.js'), cli: path.join(ROOT, 'apps/server/dist/cli.js') }, path.join(S, 'app'), ['better-sqlite3', '@node-rs/argon2']);
  const deps = { 'better-sqlite3': installed('better-sqlite3'), '@node-rs/argon2': installed('@node-rs/argon2'), meshcentral: installed('meshcentral'), ...(WIN ? MESH_RUNTIME : { otplib: MESH_RUNTIME.otplib }) };
  writeFileSync(path.join(S, 'package.json'), JSON.stringify({ name: 'it-eyes-server-runtime', private: true, version: VERSION, dependencies: deps }, null, 2));
  log(`npm install ${Object.entries(deps).map(([k, v]) => `${k}@${v}`).join(' ')}`);
  execFileSync(WIN ? 'npm.cmd' : 'npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], { cwd: S, stdio: 'inherit', shell: WIN });
  // MeshCentral agents for Windows, verified against the hashes MeshCentral itself pins (agents/agent-defaults.json).
  const agentsDir = path.join(S, 'node_modules', 'meshcentral', 'agents');
  const pins = JSON.parse(readFileSync(path.join(agentsDir, 'agent-defaults.json'), 'utf8')).releases.find((r) => r.repository === 'Ylianst/MeshAgent');
  for (const name of MESH_AGENTS) {
    const pin = pins.files.find((f) => f.filename === name);
    if (!pin) throw new Error(`no pin for ${name}`);
    await download(MESH_AGENT_RELEASE + pin.asset, path.join(agentsDir, name), (b) => {
      if (b.length !== pin.size || sha('sha384', b) !== pin.sha384) throw new Error(`${name}: size/hash does not match MeshCentral's pin`);
    });
    log(`agent ${name} verified (sha384 ${pin.sha384.slice(0, 16)}…)`);
  }
  copyNodeExe(S);
  await winsw(path.join(S, 'IT-EYES-Server-Service.exe'));
  writeFileSync(path.join(S, 'IT-EYES-Server-Service.xml'), winswXml('ITEYESServer', 'IT EYES Server', 'IT EYES support server (tickets, chat, remote support). LAN only.', 'node.exe', '"%BASE%\\app\\server.mjs"', '%ProgramData%\\IT EYES\\logs\\server'));
  mkdirSync(path.join(S, 'updates'), { recursive: true });
  cpSync(path.join(ROOT, 'deploy', 'firewall', 'server-firewall.ps1'), path.join(S, 'server-firewall.ps1'));
  writeFileSync(path.join(S, 'VERSION'), VERSION);
}

// ---------------------------------------------------------------- Electron apps
async function electronApp(appDir, stageName, productName, exeName, description) {
  const A = path.join(STAGE, `${stageName}-src`);
  rmSync(A, { recursive: true, force: true });
  mkdirSync(path.join(A, 'main'), { recursive: true });
  await esbuild.build({
    entryPoints: { main: path.join(appDir, 'dist/main/main.js') }, outdir: path.join(A, 'main'), bundle: true, platform: 'node', format: 'esm', target: 'node22',
    outExtension: { '.js': '.mjs' }, external: ['electron', 'bufferutil', 'utf-8-validate'], banner: { js: BANNER }, legalComments: 'external', logLevel: 'warning',
  });
  cpSync(path.join(appDir, 'dist/main/preload.cjs'), path.join(A, 'main', 'preload.cjs'));
  cpSync(path.join(appDir, 'dist/renderer'), path.join(A, 'renderer'), { recursive: true });
  writeFileSync(path.join(A, 'package.json'), JSON.stringify({ name: exeName.toLowerCase().replace(/\s+/g, '-'), productName, version: VERSION, description, main: 'main/main.mjs', type: 'module', author: 'IT EYES' }, null, 2));
  const { packager } = await import('@electron/packager');
  const electronVersion = JSON.parse(readFileSync(require.resolve('electron/package.json', { paths: [appDir] }), 'utf8')).version;
  const out = path.join(STAGE, `${stageName}-out`);
  rmSync(out, { recursive: true, force: true });
  const platform = WIN ? 'win32' : process.platform;
  const [dir] = await packager({
    dir: A, out, platform, arch: 'x64', electronVersion, asar: true, overwrite: true, prune: false, executableName: exeName, appVersion: VERSION, buildVersion: VERSION,
    name: productName, quiet: true, download: { cacheRoot: path.join(CACHE, 'electron') },
    win32metadata: { CompanyName: 'IT EYES', FileDescription: description, ProductName: productName, InternalName: exeName },
  });
  // Security fuses: no ELECTRON_RUN_AS_NODE, no NODE_OPTIONS / --inspect, app code only from the signed-off asar.
  const { flipFuses, FuseVersion, FuseV1Options } = await import('@electron/fuses');
  const exe = path.join(dir, WIN ? `${exeName}.exe` : exeName);
  await flipFuses(exe, {
    version: FuseVersion.V1, resetAdHocDarwinSignature: false,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: WIN,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  const final = path.join(STAGE, stageName);
  rmSync(final, { recursive: true, force: true });
  cpSync(dir, final, { recursive: true });
  rmSync(out, { recursive: true, force: true });
  rmSync(A, { recursive: true, force: true });
  log(`${productName} packaged (Electron ${electronVersion})`);
  return final;
}

async function admin() {
  await electronApp(path.join(ROOT, 'apps/admin'), 'admin', 'IT EYES Admin', 'IT EYES Admin', 'IT EYES admin console');
}

async function employee() {
  const E = path.join(STAGE, 'employee');
  rmSync(E, { recursive: true, force: true });
  const C = path.join(E, 'collector');
  mkdirSync(C, { recursive: true });
  await bundle({ collector: path.join(ROOT, 'apps/collector/dist/main.js') }, C);
  copyNodeExe(C);
  await winsw(path.join(C, 'IT-EYES-Collector-Service.exe'));
  writeFileSync(path.join(C, 'IT-EYES-Collector-Service.xml'), winswXml('ITEYESCollector', 'IT EYES Collector', 'Reports this PC\'s health to the IT EYES server. No keylogging, no webcam, no microphone, no screen recording.', 'node.exe', '"%BASE%\\collector.mjs"', '%ProgramData%\\IT EYES\\logs\\collector'));
  const tray = await electronApp(path.join(ROOT, 'apps/employee-tray'), 'employee-tray', 'IT EYES', 'IT EYES', 'IT EYES help and notifications');
  cpSync(tray, path.join(E, 'tray'), { recursive: true });
  rmSync(tray, { recursive: true, force: true });
  writeFileSync(path.join(E, 'VERSION'), VERSION);
}

/** Put the built Employee and Admin installers into the server's "updates" folder (served to PCs over mTLS). */
function updatesManifest() {
  const dist = path.join(ROOT, 'build', 'installers');
  const U = path.join(STAGE, 'server', 'updates');
  mkdirSync(U, { recursive: true });
  const m = {};
  for (const [k, file] of [['employee', `IT-EYES-Employee-Setup-${VERSION}.exe`], ['admin', `IT-EYES-Admin-Setup-${VERSION}.exe`]]) {
    const p = path.join(dist, file);
    if (!existsSync(p)) { log(`updates: ${file} not built yet, skipped`); continue; }
    cpSync(p, path.join(U, file));
    const b = readFileSync(p);
    m[k] = { version: VERSION, file, sha256: sha('sha256', b), size: statSync(p).size };
  }
  writeFileSync(path.join(U, 'manifest.json'), JSON.stringify(m, null, 2));
  log(`updates manifest: ${Object.keys(m).join(', ') || 'empty'}`);
}

if (process.argv.includes('--updates')) updatesManifest();
else {
  if (want('server')) await server();
  if (want('admin')) await admin();
  if (want('employee')) await employee();
}
log('done');
