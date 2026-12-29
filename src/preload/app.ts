import { contextBridge, ipcRenderer } from 'electron';
import { BROWSER_CHANNELS, BROWSER_SHORTCUT, BROWSER_STATE, CHANNELS, SAVE_NOW } from '../shared/api';

const methods = (channels: Record<string, string>) => Object.fromEntries(Object.entries(channels).map(
  ([method, channel]) => [method, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)]));

const subscribe = (channel: string) => (listener: (data: unknown) => void) => {
  const relay = (_event: unknown, data: unknown) => listener(data);
  ipcRenderer.on(channel, relay);
  return () => { ipcRenderer.off(channel, relay); };
};

contextBridge.exposeInMainWorld('api', {
  ...methods(CHANNELS),
  saveNow: (calls: unknown): unknown => ipcRenderer.sendSync(SAVE_NOW, calls),
  browser: { ...methods(BROWSER_CHANNELS), onState: subscribe(BROWSER_STATE), onShortcut: subscribe(BROWSER_SHORTCUT) },
});
