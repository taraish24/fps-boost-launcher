const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('state:get'),
  listVersions: () => ipcRenderer.invoke('versions:list'),
  planMods: (version, enabledMods) => ipcRenderer.invoke('mods:plan', { version, enabledMods }),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  signInMicrosoft: () => ipcRenderer.invoke('auth:microsoft'),
  signInOffline: (username) => ipcRenderer.invoke('auth:offline', username),
  signOut: () => ipcRenderer.invoke('auth:logout'),
  launch: (settings) => ipcRenderer.invoke('game:launch', settings),
  onGameEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('game:event', listener);
    return () => ipcRenderer.removeListener('game:event', listener);
  }
});
