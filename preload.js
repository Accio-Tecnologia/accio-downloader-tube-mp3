const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  getFolder: () => ipcRenderer.invoke('get-folder'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
});
