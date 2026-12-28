import { app, BrowserWindow, ipcMain, Menu, nativeImage, session, Tray, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIVACY_NOTICE_VERSION, pickLang, resources, type Lang } from '@it-eyes/shared';
import { CollectorLink, type CollectorStatus } from './pipe.js';
import type { CollectorState, TrayInfo } from './api-types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = () => path.join(app.getPath('userData'), 'tray-state.json');

interface LocalState { lang: Lang; ackVersion: number; ackSent: boolean }
let local: LocalState = { lang: 'en', ackVersion: 0, ackSent: false };
let status: CollectorStatus | null = null;
let tray: Tray | null = null;
let win: BrowserWindow | null = null;
const link = new CollectorLink();

const userName = () => (process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${os.userInfo().username}` : os.userInfo().username);
const state = (): CollectorState => (status?.state as CollectorState | undefined) ?? 'no_collector';
const tr = () => resources[local.lang].translation;

async function saveLocal() { await fs.writeFile(STATE_FILE(), JSON.stringify(local)); }

function info(): TrayInfo {
  return { lang: local.lang, adminName: status?.adminName ?? 'IT', hostname: status?.hostname ?? os.hostname(), state: state(), fingerprint: status?.fingerprint ?? null, acknowledged: local.ackVersion >= PRIVACY_NOTICE_VERSION };
}

/** Status-coloured round icon drawn in code (BGRA bitmap), so no image files are needed. */
function icon(color: [number, number, number]) {
  const size = 32, buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - 15.5, y - 15.5), o = (y * size + x) * 4;
    const ring = d < 15 && d > 11, pupil = d < 6;
    if (ring || pupil) { buf[o] = color[2]; buf[o + 1] = color[1]; buf[o + 2] = color[0]; buf[o + 3] = 255; }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function refreshTray() {
  if (!tray) return;
  const s = state();
  const t = tr().tray;
  const label = s === 'connected' ? t.statusConnected : s === 'pending' ? t.statusPending : t.statusDisconnected;
  tray.setImage(icon(s === 'connected' ? [22, 163, 74] : s === 'pending' ? [234, 138, 12] : [120, 120, 120]));
  tray.setToolTip(`IT EYES — ${label}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label, enabled: false },
    { type: 'separator' },
    { label: t.openPrivacy, click: () => openWindow() },
  ]));
  win?.webContents.send('tray:info', info());
}

function maybeSendAck() {
  if (local.ackVersion >= PRIVACY_NOTICE_VERSION && !local.ackSent && state() === 'connected') {
    if (link.send({ type: 'privacyAck', userName: userName(), lang: local.lang, noticeVersion: local.ackVersion })) { local.ackSent = true; void saveLocal(); }
  }
}

function openWindow() {
  if (win) { win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 620, height: 720, resizable: true, minimizable: false, maximizable: false, title: 'IT EYES', autoHideMenuBar: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  void win.loadFile(path.join(here, '..', 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

function guard(e: IpcMainInvokeEvent) { if (!win || e.sender !== win.webContents || !(e.senderFrame?.url ?? '').startsWith('file://')) throw new Error('forbidden'); }

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openWindow());
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.iteyes.employee');
    session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    try { local = { ...local, ...(JSON.parse(await fs.readFile(STATE_FILE(), 'utf8')) as Partial<LocalState>) }; } catch { local.lang = pickLang(app.getLocale()); }
    // Start with Windows for this user (no admin rights needed). Only for the installed app, not in development.
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true });

    ipcMain.handle('tray:info', (e) => { guard(e); return info(); });
    ipcMain.handle('tray:setLang', async (e, l: unknown) => { guard(e); local.lang = pickLang(String(l)); await saveLocal(); refreshTray(); });
    ipcMain.handle('tray:accept', async (e, l: unknown) => {
      guard(e);
      local.lang = pickLang(String(l)); local.ackVersion = PRIVACY_NOTICE_VERSION; local.ackSent = false;
      await saveLocal(); maybeSendAck(); refreshTray();
    });
    ipcMain.handle('tray:close', (e) => { guard(e); win?.close(); });

    tray = new Tray(icon([120, 120, 120]));
    refreshTray();
    link.on('status', (s: CollectorStatus) => { status = s; refreshTray(); maybeSendAck(); });
    link.on('down', () => { status = null; refreshTray(); });
    link.start();
    if (local.ackVersion < PRIVACY_NOTICE_VERSION) openWindow(); // first run: show what is collected
  });
  app.on('window-all-closed', () => { /* keep running in the tray */ });
}
