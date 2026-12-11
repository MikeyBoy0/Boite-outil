'use strict';
/*
 * Après `electron-builder --win dir` : transforme dist/win-unpacked en dossier
 * portable prêt à zipper.
 *
 *   dist/Boite-a-outils/            ← le dossier à copier où l'on veut
 *     Boite a outils.exe
 *     modules/*.html                ← copiés depuis le dossier source
 *     LISEZ-MOI.txt, LICENSE.txt
 *   dist/Boite-a-outils-<version>-win-x64.zip
 *   dist/Boite-a-outils-navigateur.html   ← même interface, sans installation
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const pkg = require('../package.json');

const APP = path.resolve(__dirname, '..');
const DIST = path.join(APP, 'dist');
const SRC_MODULES = path.resolve(APP, process.env.BAO_MODULES || 'modules');
const UNPACKED = path.join(DIST, 'win-unpacked');
const NAME = 'Boite-a-outils';
const FOLDER = path.join(DIST, NAME);
const ZIP = path.join(DIST, `${NAME}-${pkg.version}-win-x64.zip`);

if (!fs.existsSync(UNPACKED)) {
  console.error('dist/win-unpacked introuvable : lancez « npm run dist ».');
  process.exit(1);
}

// Un antivirus peut verrouiller brièvement les fichiers tout juste écrits.
function retry(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

retry(() => fs.rmSync(FOLDER, { recursive: true, force: true }));
retry(() => fs.renameSync(UNPACKED, FOLDER));

const modDir = path.join(FOLDER, 'modules');
fs.mkdirSync(modDir, { recursive: true });
const files = fs.readdirSync(SRC_MODULES).filter((f) => /\.html?$/i.test(f) && fs.statSync(path.join(SRC_MODULES, f)).isFile());
for (const f of files) fs.copyFileSync(path.join(SRC_MODULES, f), path.join(modDir, f));

const readme = `Boîte à outils — version ${pkg.version}
==================================

LANCER
  Double-cliquez sur « Boite a outils.exe ».
  Aucune installation : ce dossier peut être décompressé ou copié n'importe où
  (bureau, clé USB…). Tout ce dont l'application a besoin est dedans.

PREMIER LANCEMENT : « WINDOWS A PROTÉGÉ VOTRE ORDINATEUR »
  L'application n'est pas signée numériquement : Windows SmartScreen la
  bloque la première fois. Cliquez sur « Informations complémentaires »
  puis sur « Exécuter quand même ». Pour vérifier que le zip est bien celui
  publié, comparez son empreinte SHA-256 avec celle de la page du projet :
    Get-FileHash .\\Boite-a-outils-${pkg.version}-win-x64.zip

AJOUTER OU METTRE À JOUR UN MODULE
  Le même fichier .html que celui importé sur la plateforme fonctionne ici.
  - déposez-le dans le dossier « modules »,
  - ou glissez-le sur la fenêtre de l'application,
  - ou cliquez sur « Ajouter un module ».
  Un fichier du même nom remplace l'ancien. La liste se met à jour toute seule.

RETIRER UN MODULE
  Supprimez son fichier du dossier « modules ».

METTRE À JOUR (connexion Internet nécessaire)
  Bouton « Mises à jour » (flèche en bas du menu) :
  - « Mettre à jour les modules » ajoute les nouveaux modules publiés sur
    GitHub et met à jour les autres, sans redémarrer ;
  - « Mettre à jour l'application » télécharge la dernière version, remplace
    les fichiers et relance l'application.
  Vos modules ajoutés et vos réglages sont conservés.
  Au démarrage, l'application demande à GitHub s'il y a du nouveau et affiche
  une pastille sur le bouton si c'est le cas (aucune donnée personnelle n'est
  envoyée). Cette vérification se désactive dans le même panneau.
  Page du projet : https://github.com/MikeyBoy0/Boite-outil

RÉGLAGES
  Le thème et la taille de la fenêtre sont enregistrés dans le dossier
  « donnees », créé au premier lancement. Rien d'autre n'est écrit sur le PC,
  à part les fichiers temporaires d'une mise à jour, effacés ensuite.

LICENCE
  Logiciel libre sous licence MIT (voir LICENSE.txt), © 2026 MikeyBoy0.
  Electron et Chromium ont leurs propres licences : LICENSE.electron.txt et
  LICENSES.chromium.html.

RACCOURCIS
  Ctrl+K           rechercher un module
  Ctrl+B           masquer / afficher le menu
  F11              plein écran
  Ctrl + / - / 0   zoom
  Alt+← / Alt+→    module précédent / suivant
  F5               recharger
`;
fs.writeFileSync(path.join(FOLDER, 'LISEZ-MOI.txt'), '\uFEFF' + readme.replace(/\n/g, '\r\n'));
fs.writeFileSync(path.join(FOLDER, 'LICENSE.txt'), fs.readFileSync(path.join(APP, 'LICENSE'), 'utf8').replace(/\r?\n/g, '\r\n'));

fs.copyFileSync(path.join(APP, 'www', 'index.html'), path.join(DIST, `${NAME}-navigateur.html`));

retry(() => fs.rmSync(ZIP, { force: true }));
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
let r = fs.existsSync(tar)
  ? spawnSync(tar, ['-a', '-c', '-f', ZIP, '-C', DIST, NAME], { stdio: 'inherit' })
  : { status: 1 };
if (r.status !== 0) {
  r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `Compress-Archive -LiteralPath '${FOLDER}' -DestinationPath '${ZIP}' -Force`], { stdio: 'inherit' });
}
if (r.status !== 0) { console.error('Création du zip impossible.'); process.exit(1); }

// Empreintes SHA-256 (format de sha256sum) : l'application n'est pas signée,
// elles permettent de vérifier qu'un téléchargement n'a pas été modifié.
const WEB = path.join(DIST, NAME + '-navigateur.html');
const sha256 = (p) => require('node:crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sums = [ZIP, WEB].filter((p) => fs.existsSync(p)).map((p) => `${sha256(p)} *${path.basename(p)}`);
const SUMS = path.join(DIST, 'SHA256SUMS.txt');
fs.writeFileSync(SUMS, sums.join('\n') + '\n');

const mb = (p) => (fs.statSync(p).size / 1048576).toFixed(0) + ' Mo';
console.log(`\nDossier portable : ${path.relative(APP, FOLDER)} (${files.length} modules)`);
console.log(`Archive          : ${path.relative(APP, ZIP)} (${mb(ZIP)})`);
console.log(`Version web      : ${path.relative(APP, WEB)}`);
console.log(`Empreintes       : ${path.relative(APP, SUMS)}\n  ${sums.join('\n  ')}`);
