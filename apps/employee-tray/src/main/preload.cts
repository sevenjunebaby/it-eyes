// Sandboxed preload: CommonJS, exposes only these calls.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');
const on = (ch: string) => (cb: (...a: unknown[]) => void) => { const h = (_e: unknown, ...a: unknown[]) => cb(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
contextBridge.exposeInMainWorld('tray', {
  info: () => ipcRenderer.invoke('tray:info'),
  chatState: () => ipcRenderer.invoke('tray:chatState'),
  accept: (lang: string) => ipcRenderer.invoke('tray:accept', lang),
  setLang: (lang: string) => ipcRenderer.invoke('tray:setLang', lang),
  close: () => ipcRenderer.invoke('tray:close'),
  seen: (upTo: number) => ipcRenderer.invoke('tray:seen', upTo),
  send: (ticketId: number | null, body: string, attachment: unknown) => ipcRenderer.invoke('tray:send', ticketId, body, attachment),
  screenshot: () => ipcRenderer.invoke('tray:screenshot'),
  onInfo: on('tray:info'),
  onChat: on('tray:chat'),
  onView: on('tray:view'),
  onBanner: on('tray:banner'),
});
