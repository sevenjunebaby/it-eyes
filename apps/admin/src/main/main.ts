import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickLang } from '@it-eyes/shared';
import { ApiError, ServerClient } from './client.js';
import type { LoginOutcome } from './api-types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(here, '..', 'renderer', 'index.html');
const CONFIG = () => path.join(app.getPath('userData'), 'admin-config.json');

interface StoredConfig { serverUrl: string; caPem: string; certPem: string; keyEnc: string; username: string; lang: string }

let win: BrowserWindow | null = null;
let cfg: StoredConfig | null = null;
let client: ServerClient | null = null;

async function loadConfig(): Promise<StoredConfig | null> {
  try { return JSON.parse(await fs.readFile(CONFIG(), 'utf8')) as StoredConfig; } catch { return null; }
}
async function saveConfig(c: StoredConfig) { await fs.writeFile(CONFIG(), JSON.stringify(c, null, 2), { mode: 0o600 }); }

async function makeClient(c: StoredConfig): Promise<ServerClient> {
  const { result: keyPem } = await safeStorage.decryptStringAsync(Buffer.from(c.keyEnc, 'base64'));
  return new ServerClient({ serverUrl: c.serverUrl, caPem: c.caPem, certPem: c.certPem, keyPem });
}

const push = (msg: unknown) => win?.webContents.send('iteyes:push', msg);

/** Only our own bundled page may call the API. */
function assertSender(e: IpcMainInvokeEvent) {
  const url = e.senderFrame?.url ?? '';
  if (!url.startsWith('file://') || win === null || e.sender !== win.webContents) throw new Error('forbidden sender');
}

function handle(channel: string, fn: (...args: never[]) => unknown) {
  ipcMain.handle(`iteyes:${channel}`, async (e, ...args) => {
    assertSender(e);
    try { return await (fn as (...a: unknown[]) => unknown)(...args); } catch (err) {
      if (err instanceof ApiError && err.status === 401 && channel !== 'login') { client?.closePush(); if (client) client.token = null; push({ type: 'sessionExpired' }); }
      throw err;
    }
  });
}

function requireClient(): ServerClient {
  if (!client?.token) throw new Error('not signed in');
  return client;
}

const str = (v: unknown, max = 200) => { if (typeof v !== 'string' || v.length > max) throw new Error('bad argument'); return v; };
const id = (v: unknown) => { const s = str(v, 64); if (!/^[\w-]+$/.test(s)) throw new Error('bad id'); return s; };

async function importBundleFile(file: string): Promise<{ ok: boolean; error?: string; path?: string }> {
  const b = JSON.parse(await fs.readFile(file, 'utf8')) as { kind?: string; serverUrl: string; caPem: string; certPem: string; keyPem: string; username: string };
  if (b.kind !== 'it-eyes-admin-bundle' || !b.serverUrl?.startsWith('https://') || !b.keyPem || !b.certPem) return { ok: false, error: 'This is not an IT EYES admin bundle.' };
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return { ok: false, error: 'Secure storage is not available on this PC.' };
  const keyEnc = (await safeStorage.encryptStringAsync(b.keyPem)).toString('base64');
  cfg = { serverUrl: b.serverUrl, caPem: b.caPem, certPem: b.certPem, keyEnc, username: b.username, lang: cfg?.lang ?? pickLang(app.getLocale()) };
  await saveConfig(cfg);
  client = await makeClient(cfg);
  return { ok: true, path: file };
}

function registerIpc() {
  handle('status', () => ({ configured: !!cfg, username: cfg?.username ?? null, serverUrl: cfg?.serverUrl ?? null, lang: cfg?.lang ?? pickLang(app.getLocale()), loggedIn: !!client?.token }));

  handle('importBundle', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'IT EYES admin bundle', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    const file = r.filePaths[0];
    if (r.canceled || !file) return { ok: false };
    return importBundleFile(file);
  });

  handle('setLang', async (lang: unknown) => {
    const l = pickLang(str(lang, 8));
    if (cfg) { cfg.lang = l; await saveConfig(cfg); }
  });

  handle('login', async (password: unknown, totp: unknown): Promise<LoginOutcome> => {
    if (!cfg) return { ok: false, reason: 'not_configured' };
    client ??= await makeClient(cfg);
    try {
      const r = await client.request<{ ok: true; token: string; admin: { displayName: string } }>('POST', '/api/admin/login', { username: cfg.username, password: str(password, 512), totp: str(totp, 20).trim() });
      client.token = r.token;
      client.openPush(push, (connected) => push({ type: 'connection', connected }), () => { if (client) client.token = null; push({ type: 'sessionExpired' }); });
      return { ok: true, displayName: r.admin.displayName };
    } catch (e) {
      if (e instanceof ApiError) {
        const b = e.body as { reason?: 'invalid' | 'locked'; lockedUntil?: number } | null;
        if (b?.reason === 'locked') return { ok: false, reason: 'locked', lockedUntil: b.lockedUntil ?? 0 };
        if (e.status === 401 || e.status === 400 || e.status === 403) return { ok: false, reason: 'invalid' };
      }
      return { ok: false, reason: 'network', message: (e as Error).message };
    }
  });

  handle('logout', async () => {
    if (client?.token) await client.request('POST', '/api/admin/logout').catch(() => {});
    client?.closePush();
    if (client) client.token = null;
  });

  handle('devices', () => requireClient().request('GET', '/api/admin/devices'));
  handle('device', (d: unknown) => requireClient().request('GET', `/api/admin/devices/${id(d)}`));
  handle('pending', () => requireClient().request('GET', '/api/admin/pending'));
  handle('decide', (r: unknown, approve: unknown) => requireClient().request('POST', `/api/admin/pending/${id(r)}/${approve === true ? 'approve' : 'reject'}`));
  handle('revoke', (d: unknown) => requireClient().request('POST', `/api/admin/devices/${id(d)}/revoke`));
  // Generic call for the newer screens. Only admin API paths, no "..", limited methods; the server checks everything again.
  handle('api', (method: unknown, p: unknown, body: unknown) => {
    const m = str(method, 6);
    const pathStr = str(p, 300);
    if (!['GET', 'POST', 'PUT'].includes(m) || !/^\/api\/admin\/[\w\-/?=&.%]*$/.test(pathStr) || pathStr.includes('..')) throw new Error('bad request');
    return requireClient().request(m, pathStr, body === undefined ? undefined : body);
  });
  // Remote session: ask the server for a one-time MeshCentral link, then open it in an isolated window.
  handle('openRemote', async (deviceId: unknown, kind: unknown, unattended: unknown, reason: unknown) => {
    const k = str(kind, 10);
    if (!['view', 'control', 'terminal', 'files'].includes(k)) throw new Error('bad kind');
    const r = await requireClient().request<{ url: string; certFingerprint256: string; origin: string }>('POST', `/api/admin/devices/${id(deviceId)}/remote/session`,
      { kind: k, unattended: unattended === true, reason: typeof reason === 'string' ? reason.slice(0, 500) : null });
    openMeshWindow(r.url, r.origin, r.certFingerprint256, k);
    return { ok: true };
  });
  // Enrollment file for the Employee installer: created by the server, saved where the admin chooses.
  handle('saveEnrollBundle', async (uses: unknown, days: unknown) => {
    const b = await requireClient().request('POST', '/api/admin/enroll-bundle', { uses: Number(uses) || 40, days: Number(days) || 30, label: 'admin app' });
    const r = await dialog.showSaveDialog(win!, { defaultPath: 'enroll.json', filters: [{ name: 'IT EYES enrollment', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { saved: false };
    await fs.writeFile(r.filePath, JSON.stringify(b, null, 2), { mode: 0o600 });
    return { saved: true, path: r.filePath };
  });
  // Admin app update from the server (installer checked against the SHA-256 the server sends), then run it.
  handle('installAdminUpdate', async () => {
    const dest = path.join(app.getPath('temp'), `IT-EYES-Admin-Setup-${Date.now()}.exe`);
    await requireClient().download('/api/admin/updates/admin-installer', dest);
    const err = await shell.openPath(dest);
    if (err) throw new Error(err);
    setTimeout(() => app.quit(), 1500);
    return { ok: true };
  });
  handle('version', () => app.getVersion());
  handle('audit', (before: unknown) => requireClient().request('GET', `/api/admin/audit?limit=200${typeof before === 'number' ? `&before=${Math.floor(before)}` : ''}`));
}

/**
 * MeshCentral runs in its own in-memory browser session: nothing is stored on disk, only MeshCentral's exact
 * certificate (pinned SHA-256) is accepted, and navigation outside its origin is blocked.
 */
let meshSeq = 0;
function openMeshWindow(url: string, origin: string, fingerprint256: string, kind: string) {
  const ses = session.fromPartition(`mesh-${++meshSeq}`, { cache: false });
  ses.setCertificateVerifyProc((req, cb) => {
    try {
      const fp = new X509Certificate(req.certificate.data).fingerprint256;
      cb(fp === fingerprint256 && origin.includes(`//${req.hostname}:`) ? 0 : -2);
    } catch { cb(-2); }
  });
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'fullscreen'));
  const w = new BrowserWindow({
    width: 1280, height: 860, title: `IT EYES — ${kind}`, autoHideMenuBar: true, show: process.env.ITEYES_HIDE_WINDOWS !== '1',
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.removeMenu();
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, target) => { if (!target.startsWith(origin + '/')) e.preventDefault(); });
  w.on('closed', () => { void ses.clearStorageData(); });
  void w.loadURL(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 640, title: 'IT EYES', show: process.env.ITEYES_HIDE_WINDOWS !== '1', // hidden only for automated UI tests
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  void win.loadFile(RENDERER);
  win.on('closed', () => { win = null; });
}

/**
 * Packaging check used by CI: ITEYES_SMOKE=1 loads the real UI hidden, exits 0 when React rendered, 3 otherwise.
 * Proves the packaged app (asar, fuses, preload, renderer) starts. Does nothing else.
 */
async function smokeTest(renderer: string, preload: string) {
  const w = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  const fail = setTimeout(() => app.exit(3), 45_000);
  try {
    await w.loadFile(renderer);
    for (let i = 0; i < 60; i++) {
      // React mounted (the renderer bundle ran from the asar) and the preload bridge exists.
      const ok = await w.webContents.executeJavaScript(`(() => { const r = document.getElementById('root'); return !!r && Object.keys(r).some((k) => k.startsWith('__reactContainer')) && typeof window.iteyes === 'object'; })()`);
      if (ok === true) { clearTimeout(fail); console.log('ITEYES_SMOKE_OK'); app.exit(0); return; }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) { console.error(e); }
  app.exit(3);
}

if (process.env.ITEYES_SMOKE === '1') void app.whenReady().then(() => smokeTest(RENDERER, path.join(here, 'preload.cjs')));
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    cfg = await loadConfig();
    // Optional: it-eyes-admin --import-bundle <file>  (same as the Import button)
    const i = process.argv.indexOf('--import-bundle');
    const bundle = i > 0 ? process.argv[i + 1] : undefined;
    if (bundle) { const r = await importBundleFile(bundle); console.log(r.ok ? `Imported ${bundle}. Delete that file now.` : `Import failed: ${r.error}`); }
    registerIpc();
    createWindow();
  });
  app.on('window-all-closed', () => { client?.closePush(); app.quit(); });
}
