/*
 * Service worker de la version web (PWA), publié en site/sw.js par scripts/build-web.js.
 *
 *  - Hors ligne : la page (un seul fichier, avec tous les modules), le manifeste et les
 *    icônes sont mis en cache à l'installation ; le site s'ouvre ensuite depuis ce cache.
 *  - Mises à jour : le navigateur revérifie ce fichier à chaque ouverture en ligne. Sa
 *    VERSION est l'empreinte du site : dès qu'un module ou l'interface change, il diffère,
 *    le nouveau site est téléchargé en arrière-plan dans un nouveau cache, puis l'ancien
 *    est supprimé. La page ouverte propose alors « Recharger » (app.js, setupPwa).
 */
'use strict';
const VERSION = '__VERSION__';
const CACHE = 'bao-' + VERSION;
const FILES = ['./', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  // cache: 'reload' : ignorer le cache HTTP du navigateur, sinon on risquerait de
  // remettre en cache l'ancienne page (GitHub Pages la garde 10 minutes).
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bao-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  if (req.mode === 'navigate') {
    // Les modules sont dans l'ancre (#/m/…) : toute ouverture du site est la même page.
    if (url.pathname !== scope && url.pathname !== scope + 'index.html') return;
    e.respondWith(caches.open(CACHE).then((c) => c.match('./')).then((r) => r || fetch(req)));
    return;
  }
  if (!url.pathname.startsWith(scope)) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
