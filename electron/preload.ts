import { contextBridge, ipcRenderer } from 'electron';

export interface SentexDesktopBridge {
  isDesktopApp: true;
  getHealth: () => Promise<Record<string, unknown>>;
  reconnect: () => Promise<Record<string, unknown>>;
  execute: (
    action: string,
    params?: Record<string, unknown>,
    approved?: boolean
  ) => Promise<{ ok: boolean; status: string; data?: Record<string, unknown>; error?: string }>;
  getAutoStart: () => Promise<boolean>;
  setAutoStart: (enabled: boolean) => Promise<{ ok: boolean; autoStartEnabled: boolean }>;
}

const sentexDesktopApi: SentexDesktopBridge = {
  isDesktopApp: true,
  getHealth: () => ipcRenderer.invoke('sentex:pc:health'),
  reconnect: () => ipcRenderer.invoke('sentex:pc:reconnect'),
  execute: (action, params = {}, approved = false) =>
    ipcRenderer.invoke('sentex:pc:execute', { action, params, approved }),
  getAutoStart: () => ipcRenderer.invoke('sentex:pc:getAutoStart'),
  setAutoStart: (enabled) => ipcRenderer.invoke('sentex:pc:setAutoStart', Boolean(enabled)),
};

contextBridge.exposeInMainWorld('sentexDesktop', sentexDesktopApi);
