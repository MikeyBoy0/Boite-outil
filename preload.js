'use strict';
/* Pont minimal entre la page et le processus principal : le dossier des
 * modules et les mises à jour. Les modules eux-mêmes (iframes sandboxées)
 * n'y ont pas accès. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bao', {
  listModules: () => ipcRenderer.invoke('modules:list'),
  saveModules: (items) => ipcRenderer.invoke('modules:save', items),
  pickModules: () => ipcRenderer.invoke('modules:pick'),
  openFolder: () => ipcRenderer.invoke('modules:open-folder'),
  onModulesChanged: (cb) => { ipcRenderer.on('modules:changed', () => cb()); },
  onOpenModule: (cb) => { ipcRenderer.on('module:open', (_e, slug) => cb(slug)); },

  appInfo: () => ipcRenderer.invoke('app:info'),
  checkModuleUpdates: () => ipcRenderer.invoke('update:modules-check'),
  installModuleUpdates: () => ipcRenderer.invoke('update:modules-install'),
  checkAppUpdate: () => ipcRenderer.invoke('update:app-check'),
  installAppUpdate: (expectedVersion) => ipcRenderer.invoke('update:app-install', expectedVersion),
  onUpdateProgress: (cb) => { ipcRenderer.on('update:progress', (_e, p) => cb(p)); },
});
