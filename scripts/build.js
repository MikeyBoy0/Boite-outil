'use strict';
/*
 * Assemble l'interface en un seul fichier : www/index.html.
 *  - chargé par l'application Electron (qui lit ensuite le dossier modules/) ;
 *  - utilisable tel quel dans un navigateur : les modules du dossier source y
 *    sont intégrés.
 *
 * Usage : node scripts/build.js [dossier des modules]   (défaut : modules)
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseModule, sortModules } = require('../lib/parse-module.js');
const pkg = require('../package.json');

const APP = path.resolve(__dirname, '..');
const SRC = path.resolve(APP, process.argv[2] || process.env.BAO_MODULES || 'modules');
const OUT = path.join(APP, 'www', 'index.html');

const files = fs.readdirSync(SRC).filter((f) => /\.html?$/i.test(f) && fs.statSync(path.join(SRC, f)).isFile());
const modules = sortModules(files.map((f) => parseModule(f, fs.readFileSync(path.join(SRC, f), 'utf8'))));

const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
// JSON sûr à l'intérieur d'un <script> : aucun « </script> » ni « <!-- » possible.
const inlineJson = (v) => JSON.stringify(v)
  .replace(/</g, '\\u003c');

const svg = read('assets/icon.svg');
const parts = {
  CSS: read('src/app.css'),
  PARSER: read('lib/parse-module.js'),
  APP: read('src/app.js'),
  DATA: inlineJson({ version: pkg.version, builtAt: new Date().toISOString(), modules }),
  FAVICON: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
};
for (const k of ['CSS', 'PARSER', 'APP']) {
  if (/<\/script/i.test(parts[k])) throw new Error(`« </script » interdit dans ${k} (il casserait le fichier inline)`);
}

const html = read('src/index.html').replace(/\/\*@(\w+)@\*\//g, (m, k) => {
  if (!(k in parts)) throw new Error(`Marqueur inconnu : ${m}`);
  return parts[k];
});

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html);

const byCat = modules.reduce((acc, m) => ((acc[m.category] = (acc[m.category] || 0) + 1), acc), {});
console.log(`www/index.html : ${modules.length} modules (${Object.entries(byCat).map(([c, n]) => `${n} ${c}`).join(', ')}) depuis ${SRC}`);
