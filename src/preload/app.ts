import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS } from '../shared/api';

contextBridge.exposeInMainWorld('api', Object.fromEntries(Object.entries(CHANNELS).map(
  ([method, channel]) => [method, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)])));
