const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');
contextBridge.exposeInMainWorld('tray', {
  info: () => ipcRenderer.invoke('tray:info'),
  accept: (lang: string) => ipcRenderer.invoke('tray:accept', lang),
  setLang: (lang: string) => ipcRenderer.invoke('tray:setLang', lang),
  close: () => ipcRenderer.invoke('tray:close'),
  onInfo: (cb: (i: unknown) => void) => { const h = (_e: unknown, i: unknown) => cb(i); ipcRenderer.on('tray:info', h); return () => ipcRenderer.removeListener('tray:info', h); },
});
