'use strict';
/*
 * Sert site/ en local comme GitHub Pages (sous /Boite-outil/), pour essayer la version web :
 *   node scripts/build-web.js && node scripts/serve-web.js [port]
 * puis ouvrir http://localhost:8642/Boite-outil/ (localhost compte comme un site sécurisé :
 * le service worker et l'installation y fonctionnent).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', 'site');
const BASE = '/Boite-outil/';
const PORT = Number(process.argv[2]) || 8642;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json',
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith(BASE)) {
    res.writeHead(302, { Location: BASE });
    return res.end();
  }
  let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Introuvable');
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'max-age=600',          // comme GitHub Pages
  });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, 'localhost', () => console.log(`Version web : http://localhost:${PORT}${BASE}`));
