'use strict';
/*
 * Boîte à outils — processus principal Electron.
 *
 * Application portable : tout vit dans le dossier de l'exécutable.
 *   Boite a outils.exe
 *   modules/   ← les fichiers .html (même format que sur la plateforme)
 *   donnees/   ← réglages (thème, taille de fenêtre) et cache, créé au besoin
 *
 * Mises à jour (bouton « Mises à jour ») : les modules viennent de la branche
 * principale du dépôt GitHub, l'application de la dernière release publiée.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, net, shell, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
// Le fs d'Electron traite les .asar comme des dossiers : il ouvre et verrouille
// le app.asar d'une mise à jour décompressée, qui devient impossible à supprimer
// (EBUSY). original-fs les voit comme de simples fichiers.
const ofs = require('original-fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFile, spawn } = require('node:child_process');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { parseModule } = require('./lib/parse-module.js');

/* Dépôt public d'où viennent les mises à jour. */
const REPO = 'MikeyBoy0/Boite-outil';
const BRANCH = 'main';
const RELEASES_URL = `https://github.com/${REPO}/releases`;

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

/* -------------------------------------------------------- mises à jour */
const UPDATE_TMP = path.join(os.tmpdir(), 'boite-a-outils-maj');
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
/* Après une mise à jour, le script relance l'appli avec --maj=ok ou --maj=echec. */
const JUST_UPDATED = (process.argv.find((a) => a.startsWith('--maj=')) || '').slice(6) || null;

function friendlyNetError(err) {
  const m = String(err && err.message || err);
  return /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK|CONNECTION|ADDRESS_UNREACHABLE|TIMED_OUT|PROXY)/i.test(m) || /fetch/i.test(m)
    ? 'Impossible de joindre GitHub : vérifiez la connexion Internet.'
    : m;
}

async function fetchOk(url, accept) {
  let res;
  try {
    // Jamais de réponse en cache : une version publiée il y a une minute doit être vue.
    res = await net.fetch(url, {
      cache: 'no-store',
      headers: { Accept: accept || '*/*', 'Cache-Control': 'no-cache', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch (err) {
    throw new Error(friendlyNetError(err));
  }
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error('GitHub limite le nombre de vérifications par heure : réessayez un peu plus tard.');
  }
  if (res.status === 404) throw new Error('Introuvable sur GitHub (dépôt privé, ou aucune version publiée).');
  if (!res.ok) throw new Error(`GitHub a répondu « ${res.status} ».`);
  return res;
}
const githubApi = async (route) => (await fetchOk(`https://api.github.com/repos/${REPO}/${route}`, 'application/vnd.github+json')).json();

/* Empreinte d'un fichier telle que git la calcule : permet de savoir, sans rien
 * télécharger, si le module local est identique à celui du dépôt. */
const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/* ---- modules : comparaison avec la branche principale du dépôt */
let pendingModules = null;

async function checkModules() {
  const commit = await githubApi(`commits/${BRANCH}`);
  const list = await githubApi(`contents/modules?ref=${commit.sha}`);
  const remote = (Array.isArray(list) ? list : []).filter((f) => f.type === 'file' && /\.html?$/i.test(f.name) &&
    f.name === path.basename(f.name) && !/[<>:"|?*\x00-\x1f]/.test(f.name) && f.size <= MAX_MODULE_BYTES);
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  const todo = remote.filter((f) => {
    try { return blobSha(fs.readFileSync(path.join(MODULES_DIR, f.name))) !== f.sha; } catch { return true; }
  });
  // Téléchargés tout de suite (quelques dizaines de Ko chacun) pour afficher leurs titres.
  // L'adresse inclut le commit : pas de risque de recevoir une copie en cache plus ancienne.
  const files = new Map();
  await Promise.all(todo.map(async (f) => {
    const res = await fetchOk(`https://raw.githubusercontent.com/${REPO}/${commit.sha}/modules/${encodeURIComponent(f.name)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (blobSha(buf) !== f.sha) throw new Error(`${f.name} : contenu reçu incomplet, réessayez.`);
    files.set(f.name, buf);
  }));
  pendingModules = files;
  return {
    total: remote.length,
    date: commit.commit && commit.commit.committer && commit.commit.committer.date,
    items: todo.map((f) => {
      const m = parseModule(f.name, files.get(f.name).toString('utf8'));
      return { file: f.name, slug: m.slug, title: m.title, icon: m.icon, isNew: !fs.existsSync(path.join(MODULES_DIR, f.name)) };
    }),
  };
}

function installModules() {
  if (!pendingModules || !pendingModules.size) throw new Error('Relancez la recherche de mises à jour.');
  const done = [];
  for (const [name, buf] of pendingModules) {
    fs.writeFileSync(path.join(MODULES_DIR, name), buf);
    done.push(parseModule(name, buf.toString('utf8')).slug);
  }
  pendingModules = null;
  return done;
}

/* ---- application : dernière release GitHub */
let lastRelease = null;
let installing = false;

const versionParts = (v) => (String(v).match(/\d+/g) || []).slice(0, 3).map(Number).concat([0, 0, 0]).slice(0, 3);
function compareVersions(a, b) {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

function isWritable(dir) {
  const probe = path.join(dir, `.ecriture-${process.pid}`);
  try { fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); return true; } catch { return false; }
}

async function checkApp() {
  const rel = await githubApi('releases/latest');
  const asset = (rel.assets || []).find((a) => /win-x64\.zip$/i.test(a.name));
  const latest = String(rel.tag_name || '').replace(/^v/i, '');
  let reason = '';
  if (!app.isPackaged) reason = 'Pas de mise à jour automatique en mode développement (npm start).';
  else if (process.platform !== 'win32') reason = 'La mise à jour automatique ne fonctionne que sous Windows.';
  else if (!asset) reason = 'Cette version ne contient pas d’archive Windows.';
  else if (!isWritable(APP_DIR)) reason = 'Le dossier de l’application est en lecture seule : téléchargez la nouvelle version à la main.';
  lastRelease = { rel, asset };
  const cmp = compareVersions(latest, app.getVersion());
  return {
    current: app.getVersion(),
    latest,
    newer: cmp > 0,
    older: cmp < 0,
    date: rel.published_at,
    url: rel.html_url || RELEASES_URL,
    size: asset ? asset.size : 0,
    canInstall: !reason,
    reason,
  };
}

/* Téléchargement en flux, avec progression et vérification de l'empreinte. */
async function download(asset, dest, onProgress) {
  const res = await fetchOk(asset.browser_download_url);
  const total = Number(res.headers.get('content-length')) || asset.size || 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let received = 0, last = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.length;
      if (!out.write(value)) await once(out, 'drain');
      if (Date.now() - last > 150) { last = Date.now(); onProgress(received, total); }
    }
  } catch (err) {
    out.destroy();
    throw new Error(friendlyNetError(err));
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  onProgress(received, total);
  if (asset.size && received !== asset.size) throw new Error('Téléchargement incomplet : réessayez.');
  if (/^sha256:/i.test(asset.digest || '') && asset.digest.slice(7).toLowerCase() !== hash.digest('hex')) {
    throw new Error('Le fichier téléchargé est corrompu : réessayez.');
  }
}

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

function extractZip(zip, dest) {
  return new Promise((resolve, reject) => {
    execFile(path.join(SYSTEM32, 'tar.exe'), ['-xf', zip, '-C', dest], { windowsHide: true }, (err) => {
      if (!err) return resolve();
      // Repli, plus lent : PowerShell.
      execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
        `Expand-Archive -LiteralPath ${psQuote(zip)} -DestinationPath ${psQuote(dest)} -Force`],
      { windowsHide: true }, (err2) => (err2 ? reject(new Error('Décompression impossible.')) : resolve()));
    });
  });
}

/* Le dossier de l'appli dans l'archive : celui qui contient l'exe et resources/app.asar. */
function findAppDir(dir, depth = 0) {
  const entries = ofs.readdirSync(dir, { withFileTypes: true });
  if (entries.some((e) => e.isFile() && /\.exe$/i.test(e.name)) && ofs.existsSync(path.join(dir, 'resources', 'app.asar'))) return dir;
  if (depth >= 2) return null;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const found = findAppDir(path.join(dir, e.name), depth + 1);
    if (found) return found;
  }
  return null;
}

/* Les fichiers de l'appli sont verrouillés tant qu'elle tourne : un petit script
 * attend sa fermeture, recopie la nouvelle version par-dessus (les modules
 * ajoutés et le dossier donnees/ sont conservés), puis la relance. */
function launchReplacement(srcDir, exeName, workDir) {
  const noTrailing = (p) => p.replace(/\\$/, '\\.');
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$src = ${psQuote(noTrailing(srcDir))}`,
    `$dst = ${psQuote(noTrailing(APP_DIR))}`,
    `$exe = Join-Path $dst ${psQuote(exeName)}`,
    `$robocopy = Join-Path $env:SystemRoot 'System32\\robocopy.exe'`,
    `Wait-Process -Id ${process.pid} -Timeout 90`,
    'Start-Sleep -Milliseconds 800',
    '$ok = $false',
    'for ($i = 0; $i -lt 30 -and -not $ok; $i++) {',
    '  & $robocopy $src $dst /E /R:1 /W:1 /NP /NFL /NDL /NJH /NJS | Out-Null',
    '  if ($LASTEXITCODE -lt 8) { $ok = $true } else { Start-Sleep -Seconds 1 }',
    '}',
    "$etat = if ($ok) { 'ok' } else { 'echec' }",
    'Start-Process -FilePath $exe -ArgumentList "--maj=$etat"',
  ].join('\r\n');
  const file = path.join(workDir, 'installer.ps1');
  ofs.writeFileSync(file, '\uFEFF' + script, 'utf8');
  // Lanc\u00E9 directement depuis Electron, m\u00EAme \u00AB d\u00E9tach\u00E9 \u00BB, PowerShell est tu\u00E9 \u00E0 la
  // fermeture de l'appli. Passer par \u00AB cmd start \u00BB le rend vraiment ind\u00E9pendant.
  // Les chemins Windows ne peuvent pas contenir de guillemet : on peut les entourer.
  const line = `start "" /b "${POWERSHELL}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${file}"`;
  spawn(path.join(SYSTEM32, 'cmd.exe'), ['/d', '/s', '/c', `"${line}"`],
    { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

/* Supprime les restes des mises à jour précédentes ; ce qui résiste (fichier
 * encore ouvert ailleurs) sera retenté au prochain démarrage. */
function cleanUpdateTmp() {
  return ofs.promises.rm(UPDATE_TMP, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
}

/* expected : la version que l'utilisateur a vue et acceptée. On n'installe
 * jamais autre chose, ni une version plus ancienne que celle en place. */
async function installApp(sender, expected) {
  if (installing) throw new Error('Une mise à jour est déjà en cours.');
  const info = await checkApp();
  if (!info.canInstall) throw new Error(info.reason);
  if (info.older) throw new Error(`La dernière version publiée (${info.latest}) est plus ancienne que la vôtre (${info.current}) : rien à installer.`);
  if (expected && info.latest !== expected) throw new Error(`La version ${info.latest} vient d’être publiée : relancez la recherche.`);
  const { asset } = lastRelease;
  installing = true;
  const progress = (p) => { if (!sender.isDestroyed()) sender.send('update:progress', p); };
  try {
    // Un sous-dossier neuf à chaque essai : un reste verrouillé d'une tentative
    // précédente (version 1.2.0 et avant, antivirus…) ne bloque plus rien.
    await cleanUpdateTmp();
    const work = path.join(UPDATE_TMP, Date.now().toString(36));
    await ofs.promises.mkdir(work, { recursive: true });
    const zip = path.join(work, path.basename(asset.name));
    await download(asset, zip, (received, total) => progress({ phase: 'download', received, total }));
    progress({ phase: 'extract' });
    const out = path.join(work, 'extrait');
    await ofs.promises.mkdir(out, { recursive: true });
    await extractZip(zip, out);
    const src = findAppDir(out);
    if (!src) throw new Error('Archive inattendue : application introuvable dedans.');
    const exes = ofs.readdirSync(src).filter((f) => /\.exe$/i.test(f));
    const exeName = exes.find((f) => f.toLowerCase() === path.basename(process.execPath).toLowerCase()) || exes[0];
    await ofs.promises.rm(zip, { force: true });
    progress({ phase: 'restart' });
    launchReplacement(src, exeName, work);
    setTimeout(() => app.quit(), 400);
    return true;
  } catch (err) {
    installing = false;
    throw err;
  }
}

ipcMain.handle('app:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, justUpdated: JUST_UPDATED, releasesUrl: RELEASES_URL }));
ipcMain.handle('update:modules-check', () => checkModules());
ipcMain.handle('update:modules-install', () => installModules());
ipcMain.handle('update:app-check', () => checkApp());
ipcMain.handle('update:app-install', (e, expected) => installApp(e.sender, typeof expected === 'string' ? expected : null));

/* ------------------------------------------------------------- fenêtre */
const STATE_FILE =() => path.join(app.getPath('userData'), 'fenetre.json');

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
    // Restes d'une mise à jour précédente (archive décompressée, script).
    setTimeout(() => { if (!installing) cleanUpdateTmp(); }, 8000);
  });

  app.on('window-all-closed', () => app.quit());
}
