'use strict';
/*
 * Assemble l'interface en un seul fichier : www/index.html.
 *  - chargé par l'application Electron (qui lit ensuite le dossier modules/) ;
 *  - utilisable tel quel dans un navigateur : les modules du dossier source y
 *    sont intégrés.
 * scripts/build-web.js réutilise build({ web: true }) pour la version web installable.
 *
 * Usage : node scripts/build.js [dossier des modules]   (défaut : modules)
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseModule, sortModules } = require('../lib/parse-module.js');
const pkg = require('../package.json');

const APP = path.resolve(__dirname, '..');
const OUT = path.join(APP, 'www', 'index.html');

const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
// JSON sûr à l'intérieur d'un <script> : aucun « </script> » ni « <!-- » possible.
const inlineJson = (v) => JSON.stringify(v)
  .replace(/</g, '\\u003c');

/* Balises propres à la version web : manifeste, icônes d'écran d'accueil, couleur de la barre d'état. */
const PWA_HEAD = [
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
  '<meta name="theme-color" content="#0f1928">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="Boîte à outils">',
].join('\n');

function build(opts = {}) {
  const src = path.resolve(APP, opts.src || 'modules');
  const files = fs.readdirSync(src).filter((f) => /\.html?$/i.test(f) && fs.statSync(path.join(src, f)).isFile());
  const modules = sortModules(files.map((f) => parseModule(f, fs.readFileSync(path.join(src, f), 'utf8'))));
  const builtAt = new Date().toISOString();
  const data = { version: pkg.version, builtAt, modules };
  if (opts.web) data.web = true;

  const svg = read('assets/icon.svg');
  const parts = {
    CSS: read('src/app.css'),
    PARSER: read('lib/parse-module.js'),
    APP: read('src/app.js'),
    DATA: inlineJson(data),
    FAVICON: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
    PWA_HEAD: opts.web ? PWA_HEAD : '',
  };
  for (const k of ['CSS', 'PARSER', 'APP']) {
    if (/<\/script/i.test(parts[k])) throw new Error(`« </script » interdit dans ${k} (il casserait le fichier inline)`);
  }

  const html = read('src/index.html').replace(/\/\*@(\w+)@\*\/\n?/g, (m, k) => {
    if (!(k in parts)) throw new Error(`Marqueur inconnu : ${m}`);
    return parts[k] + (m.endsWith('\n') && parts[k] ? '\n' : '');
  });
  return { html, modules, builtAt, src };
}

const summary = (modules) => {
  const byCat = modules.reduce((acc, m) => ((acc[m.category] = (acc[m.category] || 0) + 1), acc), {});
  return `${modules.length} modules (${Object.entries(byCat).map(([c, n]) => `${n} ${c}`).join(', ')})`;
};

if (require.main === module) {
  const { html, modules, src } = build({ src: process.argv[2] || process.env.BAO_MODULES });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`www/index.html : ${summary(modules)} depuis ${src}`);
}

module.exports = { build, summary };
