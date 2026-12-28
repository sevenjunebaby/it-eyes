import { app, BrowserWindow, desktopCapturer, ipcMain, Menu, nativeImage, Notification, screen, session, Tray, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TrayClient } from '@it-eyes/node-common';
import { PRIVACY_NOTICE_VERSION, pickLang, resources, type EmployeeMessage, type EmployeeTicket, type Lang } from '@it-eyes/shared';
import type { Banner, ChatState, CollectorState, TrayInfo } from './api-types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = () => path.join(app.getPath('userData'), 'tray-state.json');
const RENDERER = path.join(here, '..', 'renderer', 'index.html');

interface LocalState { lang: Lang; ackVersion: number; ackSent: boolean }
interface Status { type: 'status'; state: CollectorState; hostname: string; fingerprint: string | null; adminName: string | null }
let local: LocalState = { lang: 'en', ackVersion: 0, ackSent: false };
let status: Status | null = null;
let linkError: string | null = null;
let tray: Tray | null = null;
let win: BrowserWindow | null = null;
let bannerWin: BrowserWindow | null = null;
const link = new TrayClient();

// Conversation cache (only this user's, as sent by the server through the Collector)
const chat: ChatState = { tickets: [], messages: [], announcements: [], focusTicket: null };
const banners = new Map<string, Banner>();
let pendingRef = 0;
const pendingSends = new Map<number, (ok: boolean, error: string | null) => void>();

const state = (): CollectorState => status?.state ?? 'no_collector';
const tr = () => resources[local.lang].translation;
async function saveLocal() { await fs.writeFile(STATE_FILE(), JSON.stringify(local)); }

function info(): TrayInfo {
  return {
    lang: local.lang, adminName: status?.adminName ?? 'IT', hostname: status?.hostname ?? os.hostname(), state: state(), fingerprint: status?.fingerprint ?? null,
    acknowledged: local.ackVersion >= PRIVACY_NOTICE_VERSION, linked: link.connected, linkError, account: link.account,
  };
}

/** Status-coloured round icon drawn in code (BGRA bitmap), so no image files are needed. */
function icon(color: [number, number, number], badge = false) {
  const size = 32, buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - 15.5, y - 15.5), o = (y * size + x) * 4;
    const ring = d < 15 && d > 11, pupil = d < 6;
    const dot = badge && Math.hypot(x - 26, y - 6) < 6;
    const c = dot ? [220, 38, 38] : color;
    if (ring || pupil || dot) { buf[o] = c[2]!; buf[o + 1] = c[1]!; buf[o + 2] = c[0]!; buf[o + 3] = 255; }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

const unread = () => chat.messages.filter((m) => m.sender !== 'employee' && m.id > lastSeenId).length;
let lastSeenId = 0;

function refreshTray() {
  if (!tray) return;
  const s = state();
  const t = tr();
  const label = s === 'connected' ? t.tray.statusConnected : s === 'pending' ? t.tray.statusPending : t.tray.statusDisconnected;
  tray.setImage(icon(s === 'connected' ? [22, 163, 74] : s === 'pending' ? [234, 138, 12] : [120, 120, 120], unread() > 0 || banners.size > 0));
  tray.setToolTip(`IT EYES — ${label}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label, enabled: false },
    { type: 'separator' },
    { label: t.chat.title, click: () => openWindow('chat') },
    { label: t.chat.newRequest, click: () => openWindow('chat', 'new') },
    { label: t.tray.openPrivacy, click: () => openWindow('privacy') },
  ]));
  win?.webContents.send('tray:info', info());
}

function pushChat() { win?.webContents.send('tray:chat', chat); refreshTray(); }

function maybeSendAck() {
  if (local.ackVersion >= PRIVACY_NOTICE_VERSION && !local.ackSent && state() === 'connected') {
    if (link.send({ type: 'privacyAck', lang: local.lang, noticeVersion: local.ackVersion })) { local.ackSent = true; void saveLocal(); }
  }
}

function openWindow(view: 'chat' | 'privacy', focus?: number | 'new') {
  const v = local.ackVersion < PRIVACY_NOTICE_VERSION ? 'privacy' : view;
  if (focus !== undefined) chat.focusTicket = focus;
  if (win) { win.webContents.send('tray:view', v, focus ?? null); if (process.env.ITEYES_HIDE_WINDOWS !== '1') { win.show(); win.focus(); } return; }
  win = new BrowserWindow({
    width: 640, height: 760, minWidth: 460, minHeight: 500, title: 'IT EYES', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  void win.loadFile(RENDERER, { query: { view: v } });
  win.once('ready-to-show', () => { if (process.env.ITEYES_HIDE_WINDOWS !== '1') win?.show(); }); // hidden only for automated UI tests
  win.on('closed', () => { win = null; });
}

/**
 * Visible banner while IT views or controls this PC. Always on top, on every screen's top edge, cannot be closed by
 * the page; it disappears only when the session ends. (MeshCentral also shows its own privacy bar.)
 */
function refreshBanner() {
  const list = [...banners.values()];
  if (list.length === 0) { bannerWin?.destroy(); bannerWin = null; return; }
  if (!bannerWin) {
    const { workArea } = screen.getPrimaryDisplay();
    const w = Math.min(760, workArea.width - 40);
    bannerWin = new BrowserWindow({
      width: w, height: 56, x: workArea.x + Math.round((workArea.width - w) / 2), y: workArea.y + 6, frame: false, resizable: false, movable: true,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, closable: false, minimizable: false, maximizable: false, fullscreenable: false, show: false,
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    bannerWin.setAlwaysOnTop(true, 'screen-saver');
    bannerWin.setVisibleOnAllWorkspaces(true);
    void bannerWin.loadFile(RENDERER, { query: { view: 'banner' } });
    bannerWin.once('ready-to-show', () => { if (process.env.ITEYES_HIDE_WINDOWS !== '1') bannerWin?.showInactive(); });
  }
  bannerWin.webContents.send('tray:banner', list);
}

function guard(e: IpcMainInvokeEvent) {
  const ok = (w: BrowserWindow | null) => !!w && e.sender === w.webContents;
  if (!(ok(win) || ok(bannerWin)) || !(e.senderFrame?.url ?? '').startsWith('file://')) throw new Error('forbidden');
}

function mergeChat(tickets: EmployeeTicket[], messages: EmployeeMessage[]) {
  const byId = new Map(chat.tickets.map((t) => [t.id, t]));
  for (const t of tickets) byId.set(t.id, t);
  chat.tickets = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const ids = new Set(chat.messages.map((m) => m.id));
  for (const m of messages) if (!ids.has(m.id)) chat.messages.push(m);
  chat.messages.sort((a, b) => a.id - b.id);
}

function onCollectorMessage(m: Record<string, unknown>) {
  switch (m.type) {
    case 'status': status = m as unknown as Status; linkError = null; refreshTray(); maybeSendAck(); break;
    case 'chat': mergeChat(m.tickets as EmployeeTicket[], m.messages as EmployeeMessage[]); pushChat(); break;
    case 'notify': {
      const ticketId = m.ticketId as number;
      // One Windows notification per problem; clicking it opens the conversation where the problem is the first message.
      if (Notification.isSupported()) {
        const n = new Notification({ title: String(m.title), body: String(m.body).slice(0, 250), icon: icon([234, 138, 12]) });
        n.on('click', () => openWindow('chat', ticketId));
        n.show();
      }
      link.send({ type: 'chatSync', sinceId: chat.messages.at(-1)?.id ?? 0 });
      break;
    }
    case 'announcement': {
      const a = { id: m.id as number, body: String(m.body), author: String(m.author), createdAt: m.createdAt as number };
      if (!chat.announcements.some((x) => x.id === a.id)) {
        chat.announcements.unshift(a);
        if (Notification.isSupported()) { const n = new Notification({ title: tr().chat.announcement, body: a.body.slice(0, 250) }); n.on('click', () => openWindow('chat')); n.show(); }
        pushChat();
      }
      break;
    }
    case 'session': {
      const kind = String(m.kind);
      if (m.active) banners.set(kind, { kind, adminName: String(m.adminName), unattended: m.unattended === true, reason: (m.reason as string | null) ?? null });
      else banners.delete(kind);
      refreshBanner(); refreshTray();
      break;
    }
    case 'sendResult': {
      const cb = pendingSends.get(m.ref as number);
      if (cb) { pendingSends.delete(m.ref as number); cb(m.ok === true, (m.error as string | null) ?? null); }
      break;
    }
    default: break;
  }
}

/** Screenshot only when the employee clicks "Attach a screenshot"; they see it before sending. Our own window is hidden first. */
async function captureScreen(): Promise<{ name: string; mime: 'image/jpeg'; dataB64: string; preview: string } | null> {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const scale = d.scaleFactor || 1;
  const visible = win?.isVisible();
  win?.hide();
  await new Promise((r) => setTimeout(r, 350));
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(d.size.width * scale), height: Math.round(d.size.height * scale) } });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
    if (!src) return null;
    let img = src.thumbnail;
    let jpg = img.toJPEG(80);
    while (jpg.length > 2_500_000 && img.getSize().width > 800) { img = img.resize({ width: Math.round(img.getSize().width * 0.75) }); jpg = img.toJPEG(75); }
    const b64 = jpg.toString('base64');
    return { name: 'screenshot.jpg', mime: 'image/jpeg', dataB64: b64, preview: `data:image/jpeg;base64,${b64}` };
  } finally { if (visible) win?.show(); }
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
      const ok = await w.webContents.executeJavaScript(`(() => { const r = document.getElementById('root'); return !!r && Object.keys(r).some((k) => k.startsWith('__reactContainer')) && typeof window.tray === 'object'; })()`);
      if (ok === true) { clearTimeout(fail); console.log('ITEYES_SMOKE_OK'); app.exit(0); return; }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) { console.error(e); }
  app.exit(3);
}

if (process.env.ITEYES_SMOKE === '1') void app.whenReady().then(() => smokeTest(RENDERER, path.join(here, 'preload.cjs')));
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openWindow('chat'));
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.iteyes.employee');
    session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => cb({})); // the page itself may never capture the screen
    try { local = { ...local, ...(JSON.parse(await fs.readFile(STATE_FILE(), 'utf8')) as Partial<LocalState>) }; } catch { local.lang = pickLang(app.getLocale()); }
    // Start with Windows for this user (no admin rights needed). Only for the installed app, not in development.
    // Autostart for every user is set by the Employee installer (HKLM Run key), not per user here.

    ipcMain.handle('tray:info', (e) => { guard(e); return info(); });
    ipcMain.handle('tray:chatState', (e) => { guard(e); return chat; });
    ipcMain.handle('tray:setLang', async (e, l: unknown) => { guard(e); local.lang = pickLang(String(l)); await saveLocal(); refreshTray(); });
    ipcMain.handle('tray:accept', async (e, l: unknown) => {
      guard(e);
      local.lang = pickLang(String(l)); local.ackVersion = PRIVACY_NOTICE_VERSION; local.ackSent = false;
      await saveLocal(); maybeSendAck(); refreshTray();
    });
    ipcMain.handle('tray:close', (e) => { guard(e); win?.close(); });
    ipcMain.handle('tray:seen', (e, upTo: unknown) => {
      guard(e);
      if (typeof upTo !== 'number') return;
      lastSeenId = Math.max(lastSeenId, upTo);
      const lastByTicket = new Map<number, number>();
      for (const m of chat.messages) if (m.id <= upTo) lastByTicket.set(m.ticketId, m.id);
      for (const [ticketId, id] of lastByTicket) link.send({ type: 'chatRead', ticketId, upToId: id });
      refreshTray();
    });
    ipcMain.handle('tray:send', (e, ticketId: unknown, body: unknown, attachment: unknown) => {
      guard(e);
      const ref = ++pendingRef;
      const a = attachment as { name: string; mime: string; dataB64: string } | null;
      const ok = link.send({ type: 'chatSend', ref, ticketId: typeof ticketId === 'number' ? ticketId : null, body: String(body ?? '').slice(0, 4000), lang: local.lang,
        attachment: a ? { name: String(a.name).slice(0, 200), mime: a.mime, dataB64: String(a.dataB64) } : null });
      if (!ok) return { ok: false, error: 'offline' };
      return new Promise((resolve) => {
        const timer = setTimeout(() => { pendingSends.delete(ref); resolve({ ok: false, error: 'timeout' }); }, 20_000);
        pendingSends.set(ref, (ok2, error) => { clearTimeout(timer); resolve({ ok: ok2, error }); if (ok2) setTimeout(() => link.send({ type: 'chatSync', sinceId: chat.messages.at(-1)?.id ?? 0 }), 300); });
      });
    });
    ipcMain.handle('tray:screenshot', async (e) => { guard(e); return captureScreen(); });

    tray = new Tray(icon([120, 120, 120]));
    tray.on('click', () => openWindow('chat'));
    refreshTray();
    link.on('message', onCollectorMessage);
    link.on('up', () => { linkError = null; refreshTray(); });
    link.on('down', (err) => { status = null; linkError = err; banners.clear(); refreshBanner(); refreshTray(); });
    link.start();
    if (local.ackVersion < PRIVACY_NOTICE_VERSION) openWindow('privacy'); // first run: show what is collected
    else if (!process.argv.includes('--hidden')) openWindow('chat');
  });
  app.on('window-all-closed', () => { /* keep running in the tray */ });
}
