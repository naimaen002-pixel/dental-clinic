const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  saveText: (name, content) => ipcRenderer.invoke('app:save-text', { name, content })
});
