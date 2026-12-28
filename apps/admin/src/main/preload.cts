// Sandboxed preload: CommonJS, no Node APIs beyond ipcRenderer wrappers.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

const call = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(`iteyes:${ch}`, ...args);

contextBridge.exposeInMainWorld('iteyes', {
  status: () => call('status'),
  importBundle: () => call('importBundle'),
  setLang: (lang: string) => call('setLang', lang),
  login: (password: string, totp: string) => call('login', password, totp),
  logout: () => call('logout'),
  devices: () => call('devices'),
  device: (id: string) => call('device', id),
  pending: () => call('pending'),
  decide: (requestId: string, approve: boolean) => call('decide', requestId, approve),
  revoke: (deviceId: string) => call('revoke', deviceId),
  audit: (beforeId?: number) => call('audit', beforeId),
  api: (method: string, path: string, body?: unknown) => call('api', method, path, body),
  openRemote: (deviceId: string, kind: string, unattended: boolean, reason: string | null) => call('openRemote', deviceId, kind, unattended, reason),
  saveEnrollBundle: (uses: number, days: number) => call('saveEnrollBundle', uses, days),
  installAdminUpdate: () => call('installAdminUpdate'),
  version: () => call('version'),
  onPush: (cb: (msg: unknown) => void) => {
    const h = (_e: unknown, msg: unknown) => cb(msg);
    ipcRenderer.on('iteyes:push', h);
    return () => ipcRenderer.removeListener('iteyes:push', h);
  },
});
