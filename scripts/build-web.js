'use strict';
/*
 * Construit la version web installable (PWA) dans site/ :
 *   index.html             l'interface et tous les modules (comme www/index.html)
 *   manifest.webmanifest   nom, couleurs et icônes de l'application installée
 *   sw.js                  service worker : hors ligne et mises à jour en arrière-plan
 *   icons/                 icônes (générées par npm run icon dans assets/pwa/)
 *
 * Publiée sur https://mikeyboy0.github.io/Boite-outil/ par .github/workflows/pages.yml
 * à chaque push sur main. N'utilise que Node : pas besoin de npm install.
 *
 * Usage : node scripts/build-web.js [dossier des modules]   puis, pour l'essayer : node scripts/serve-web.js
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { build, summary } = require('./build.js');
const pkg = require('../package.json');

const APP = path.resolve(__dirname, '..');
const OUT = path.join(APP, 'site');
const ICONS = ['icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png'];
const BG = '#0c1420';        // --bg du thème sombre : écran de démarrage
const BAR = '#0f1928';       // couleur de la barre du haut (55 % --bg-panel, 45 % --bg)

const { html, modules, builtAt } = build({ web: true, src: process.argv[2] || process.env.BAO_MODULES });

const manifest = {
  id: './',
  name: 'Boîte à outils',
  short_name: 'Boîte à outils',
  description: `${modules.length} modules — outils, exercices et jeux, utilisables hors ligne.`,
  lang: 'fr',
  dir: 'ltr',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: BG,
  theme_color: BAR,
  categories: ['education', 'utilities'],
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'icons'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
const hash = crypto.createHash('sha256');
hash.update(html.split(builtAt).join(''));   // la date de build seule ne fait pas une nouvelle version
hash.update(JSON.stringify(manifest));
for (const f of ICONS) {
  const buf = fs.readFileSync(path.join(APP, 'assets', 'pwa', f));
  fs.writeFileSync(path.join(OUT, 'icons', f), buf);
  hash.update(buf);
}
const sw = fs.readFileSync(path.join(APP, 'src', 'sw.js'), 'utf8');
hash.update(sw);
const version = `${pkg.version}-${hash.digest('hex').slice(0, 12)}`;
fs.writeFileSync(path.join(OUT, 'sw.js'), sw.replace('__VERSION__', version));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

console.log(`site/ : ${summary(modules)}, version du cache ${version}`);
