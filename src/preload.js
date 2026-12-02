// The bridge between the app and its windows: only these calls, nothing else from Node.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screens', {
  platform: process.platform,
  snapshot: () => ipcRenderer.invoke('snapshot'),
  live: () => ipcRenderer.invoke('live'),
  cmd: (c) => ipcRenderer.invoke('cmd', c),
  outline: (id) => ipcRenderer.invoke('outline', id),
  edit: (name, args) => ipcRenderer.invoke('edit', name, args),
  frame: () => ipcRenderer.invoke('frame'),
  updateState: () => ipcRenderer.invoke('update-state'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  on: (event, fn) => {
    const ok = ['live', 'library', 'remote', 'frame', 'tick', 'connect', 'open-settings', 'update'];
    if (!ok.includes(event)) return;
    ipcRenderer.on(event, (_e, data) => fn(data));
  },
});
