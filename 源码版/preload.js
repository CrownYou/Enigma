'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('enigmaAPI', {
  saveConfig: (content, defaultName) => ipcRenderer.invoke('config:save', { content, defaultName }),
  loadConfig: () => ipcRenderer.invoke('config:load'),
  getVersion: () => ipcRenderer.invoke('app:version')
});
