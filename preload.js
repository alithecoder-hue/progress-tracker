const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isElectron: true,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (json) => ipcRenderer.invoke('data:save', json),
  updateReminder: (state) => ipcRenderer.send('reminder:update', state),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  testNotification: () => ipcRenderer.invoke('notify:test')
});
