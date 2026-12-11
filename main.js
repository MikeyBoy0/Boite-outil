'use strict';
/*
 * Boîte à outils — processus principal Electron.
 *
 * Application portable : tout vit dans le dossier de l'exécutable.
 *   Boite a outils.exe
 *   modules/   ← les fichiers .html (même format que sur la plateforme)
 *   donnees/   ← réglages (thème, taille de fenêtre) et cache, créé au besoin
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { parseModule } = require('./lib/parse-module.js');

const APP_DIR = app.isPackaged ? path.dirname(process.execPath) : __dirname;
// En développement (`npm start`), on lit directement le dossier source des modules.
const MODULES_DIR = process.env.BAO_MODULES
  ? path.resolve(process.env.BAO_MODULES)
  : app.isPackaged ? path.join(APP_DIR, 'modules') : path.join(__dirname, 'modules');
const INDEX = path.join(__dirname, 'www', 'index.html');
const INDEX_URL = pathToFileURL(INDEX).href;
const MAX_MODULE_BYTES = 20 * 1024 * 1024;

/* Portable : rien dans %APPDATA%. Si le dossier est en lecture seule (clé
 * verrouillée, CD…), on se rabat sur l'emplacement standard. */
if (app.isPackaged) {
  const data = path.join(APP_DIR, 'donnees');
  try {
    fs.mkdirSync(data, { recursive: true });
    fs.accessSync(data, fs.constants.W_OK);
    app.setPath('userData', data);
  } catch { /* emplacement par défaut */ }
}

/* ------------------------------------------------------------------ modules */
function listModules() {
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  const modules = [];
  const errors = [];
  for (const name of fs.readdirSync(MODULES_DIR)) {
    if (!/\.html?$/i.test(name)) continue;
    const file = path.join(MODULES_DIR, name);
    try {
      if (!fs.statSync(file).isFile()) continue;
      modules.push(parseModule(name, fs.readFileSync(file, 'utf8')));
    } catch {
      errors.push(name);
    }
  }
  return { dir: MODULES_DIR, modules, errors };
}

/* Copie des modules dans le dossier. Un fichier du même nom est remplacé :
 * c'est ainsi qu'on met un module à jour. */
function saveModules(items) {
  if (!Array.isArray(items)) throw new Error('format invalide');
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  return items.map((it) => {
    if (!it || typeof it.name !== 'string' || typeof it.content !== 'string') throw new Error('format invalide');
    const name = path.basename(it.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    if (!/\.html?$/i.test(name)) throw new Error(`${name} n'est pas un fichier .html`);
    if (Buffer.byteLength(it.content) > MAX_MODULE_BYTES) throw new Error(`${name} est trop volumineux`);
    const dest = path.join(MODULES_DIR, name);
    const replaced = fs.existsSync(dest);
    fs.writeFileSync(dest, it.content, 'utf8');
    const m = parseModule(name, it.content);
    return { slug: m.slug, title: m.title, replaced };
  });
}

function saveFiles(paths) {
  return saveModules(paths.map((p) => ({ name: path.basename(p), content: fs.readFileSync(p, 'utf8') })));
}

ipcMain.handle('modules:list', () => listModules());
ipcMain.handle('modules:save', (_e, items) => saveModules(items));
ipcMain.handle('modules:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win, {
    title: 'Ajouter des modules',
    buttonLabel: 'Ajouter',
    filters: [{ name: 'Modules HTML', extensions: ['html', 'htm'] }],
    properties: ['openFile', 'multiSelections'],
  });
  return res.canceled ? [] : saveFiles(res.filePaths);
});
ipcMain.handle('modules:open-folder', () => {
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  return shell.openPath(MODULES_DIR);
});

/* Un fichier .html lâché sur la fenêtre (hors de la zone gérée par la page)
 * déclenche une navigation : on l'intercepte pour l'importer. */
function importDropped(win, url) {
  try {
    const [saved] = saveFiles([fileURLToPath(url)]);
    win.webContents.send('module:open', saved.slug);
  } catch (err) {
    dialog.showMessageBox(win, { type: 'error', message: 'Import impossible', detail: String(err.message || err) });
  }
}

function watchModules(win) {
  let timer = null;
  try {
    const watcher = fs.watch(MODULES_DIR, (_evt, name) => {
      if (name && !/\.html?$/i.test(String(name))) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!win.isDestroyed()) win.webContents.send('modules:changed'); }, 400);
    });
    win.on('closed', () => watcher.close());
  } catch { /* pas de surveillance possible : les ajouts via l'appli restent pris en compte */ }
}

/* ------------------------------------------------------------- fenêtre */
const STATE_FILE = () => path.join(app.getPath('userData'), 'fenetre.json');

function loadBounds() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')); } catch { return {}; }
}
function saveBounds(win) {
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(STATE_FILE(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch { /* sans importance */ }
}

function createWindow() {
  const saved = loadBounds();
  const win = new BrowserWindow({
    width: saved.width || 1340,
    height: saved.height || 860,
    x: saved.x,
    y: saved.y,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: 'Boîte à outils',
    backgroundColor: '#0c1420',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => saveBounds(win));

  const wc = win.webContents;
  const history = () => wc.navigationHistory;
  const back = () => { if (history().canGoBack()) history().goBack(); };
  const forward = () => { if (history().canGoForward()) history().goForward(); };
  const zoom = (d) => wc.setZoomLevel(Math.max(-3, Math.min(5, wc.getZoomLevel() + d)));

  // Pas de barre de menus : les raccourcis utiles sont gérés ici, y compris
  // quand le focus est dans le module (iframe).
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const key = input.key.toLowerCase();
    const callPage = (js) => { e.preventDefault(); wc.executeJavaScript(js).catch(() => {}); };
    if (input.key === 'F11') { e.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
    else if (input.key === 'F12' || (ctrl && input.shift && key === 'i')) { e.preventDefault(); wc.toggleDevTools(); }
    else if (input.key === 'F5' || (ctrl && !input.shift && key === 'r')) { e.preventDefault(); wc.reload(); }
    else if (ctrl && !input.shift && !input.alt && key === 'k') callPage('window.__shell && __shell.focusSearch()');
    else if (ctrl && !input.shift && !input.alt && key === 'b') callPage('window.__shell && __shell.toggleSidebar()');
    else if (ctrl && (key === '+' || key === '=' || input.code === 'NumpadAdd')) { e.preventDefault(); zoom(0.5); }
    else if (ctrl && (key === '-' || input.code === 'NumpadSubtract')) { e.preventDefault(); zoom(-0.5); }
    else if (ctrl && (key === '0' || key === 'à' || input.code === 'Numpad0')) { e.preventDefault(); wc.setZoomLevel(0); }
    else if (input.alt && !ctrl && key === 'arrowleft') { e.preventDefault(); back(); }
    else if (input.alt && !ctrl && key === 'arrowright') { e.preventDefault(); forward(); }
  });
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') back();
    else if (cmd === 'browser-forward') forward();
  });

  // Rien ne doit remplacer l'interface : les liens web partent dans le navigateur.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (url.split('#')[0] === INDEX_URL) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
    else if (/^file:.*\.html?$/i.test(url)) importDropped(win, url);
  });
  wc.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || /^(about|data|blob):/i.test(e.url)) return;
    e.preventDefault();
    if (/^https?:/i.test(e.url)) shell.openExternal(e.url);
    else if (/^file:.*\.html?$/i.test(e.url)) importDropped(win, e.url);
  });

  win.loadFile(INDEX);
  watchModules(win);
  return win;
}

/* ------------------------------------------------------------- démarrage */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    // Exports des modules (SVG, PNG…) : boîte « Enregistrer sous ».
    session.defaultSession.on('will-download', (_e, item) => {
      item.setSaveDialogOptions({
        title: 'Enregistrer',
        defaultPath: path.join(app.getPath('downloads'), item.getFilename()),
      });
    });
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
