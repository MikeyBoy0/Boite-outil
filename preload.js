'use strict';
/* Pont minimal entre la page et le processus principal : uniquement la
 * gestion du dossier des modules. Les modules eux-mêmes (iframes sandboxées)
 * n'y ont pas accès. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bao', {
  listModules: () => ipcRenderer.invoke('modules:list'),
  saveModules: (items) => ipcRenderer.invoke('modules:save', items),
  pickModules: () => ipcRenderer.invoke('modules:pick'),
  openFolder: () => ipcRenderer.invoke('modules:open-folder'),
  onModulesChanged: (cb) => { ipcRenderer.on('modules:changed', () => cb()); },
  onOpenModule: (cb) => { ipcRenderer.on('module:open', (_e, slug) => cb(slug)); },
});
