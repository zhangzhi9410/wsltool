import { contextBridge, ipcRenderer } from 'electron';
import type { Activity, Bridge } from './shared';

const desk: Bridge = {
  discover: () => ipcRenderer.invoke('desk:discover'),
  list: () => ipcRenderer.invoke('desk:list'),
  runtime: (name) => ipcRenderer.invoke('desk:runtime', name),
  online: () => ipcRenderer.invoke('desk:online'),
  machine: () => ipcRenderer.invoke('desk:machine'),
  config: () => ipcRenderer.invoke('desk:config'),
  distroConfig: (name) => ipcRenderer.invoke('desk:distroConfig', name),
  configDocs: (scope) => ipcRenderer.invoke('desk:configDocs', scope),
  configPath: (kind) => ipcRenderer.invoke('desk:configPath', kind),
  pick: (req) => ipcRenderer.invoke('desk:pick', req),
  run: (action) => ipcRenderer.invoke('desk:run', action),
  activity: () => ipcRenderer.invoke('desk:current'),
  onActivity: (listener) => {
    const receive = (_: Electron.IpcRendererEvent, a: Activity | null) =>
      listener(a);
    ipcRenderer.on('desk:activity', receive);
    return () => {
      ipcRenderer.off('desk:activity', receive);
    };
  },
  theme: (dark) => {
    void ipcRenderer.invoke('desk:theme', dark);
  },
};
contextBridge.exposeInMainWorld('desk', desk);
