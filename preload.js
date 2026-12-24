'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('monitorForge', {
  reportExitState: state => { ipcRenderer.invoke('back-law:state', state).catch(() => {}); },
  snapshot: () => ipcRenderer.invoke('mf:snapshot'),
  processes: () => ipcRenderer.invoke('mf:processes'),
  settingsGet: () => ipcRenderer.invoke('mf:settings-get'),
  settingsSet: s => ipcRenderer.invoke('mf:settings-set', s),
  kill: (pid, signal, confirmed, comm) => ipcRenderer.invoke('mf:kill', { pid, signal, confirmed, comm }),
  exportHistory: (kind, history) => ipcRenderer.invoke('mf:export', { kind, history }),
  openGithub: () => ipcRenderer.invoke('mf:open-github'),
});
