import { contextBridge, ipcRenderer } from 'electron';
import type { Activity, Bridge } from './shared';

const desk: Bridge = {
  discover: () => ipcRenderer.invoke('desk:discover'),
  list: () => ipcRenderer.invoke('desk:list'),
  runtime: (name) => ipcRenderer.invoke('desk:runtime', name),
  disks: () => ipcRenderer.invoke('desk:disks'),
  health: () => ipcRenderer.invoke('desk:health'),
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
  copy: (text) => ipcRenderer.invoke('desk:copy', text),
  wslcStatus: () => ipcRenderer.invoke('desk:wslc-status'),
  wslcList: (kind) => ipcRenderer.invoke('desk:wslc-list', kind),
  wslcSettings: () => ipcRenderer.invoke('desk:wslc-settings'),
  wslcView: (req) => ipcRenderer.invoke('desk:wslc-view', req),
  wslcRepairSettings: () => ipcRenderer.invoke('desk:wslc-repair-settings'),
  wslcPick: (kind) => ipcRenderer.invoke('desk:wslc-pick', kind),
  wslcDocs: (settings) => ipcRenderer.invoke('desk:wslc-docs', settings),
};
contextBridge.exposeInMainWorld('desk', desk);
