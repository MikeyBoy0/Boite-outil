'use strict';
/* Génère les icônes PNG à partir de assets/icon.svg :
 *   assets/icon.png                 512×512, fond transparent (application Windows)
 *   assets/pwa/icon-192.png         192×192, fond transparent (version web installable)
 *   assets/pwa/icon-512.png         512×512, fond transparent
 *   assets/pwa/maskable-512.png     512×512, fond plein, marge de sécurité (Android
 *                                   découpe l'icône en cercle, goutte, carré arrondi…)
 *   assets/pwa/apple-touch-icon.png 180×180, fond plein (iOS n'accepte pas la transparence)
 * Usage : npm run icon   (s'exécute dans Electron, qui sait rendre le SVG). */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ASSETS = path.join(__dirname, '..', 'assets');
const PWA = path.join(ASSETS, 'pwa');
const RENDER = 512;          // rendu à 512 px puis réduction : meilleur lissage
const BG = '#0c1420';        // fond du thème sombre de l'application

const OUTPUTS = [
  { file: path.join(ASSETS, 'icon.png'), size: 512, scale: 1, bg: null },
  { file: path.join(PWA, 'icon-192.png'), size: 192, scale: 1, bg: null },
  { file: path.join(PWA, 'icon-512.png'), size: 512, scale: 1, bg: null },
  { file: path.join(PWA, 'maskable-512.png'), size: 512, scale: 0.6, bg: BG },
  { file: path.join(PWA, 'apple-touch-icon.png'), size: 180, scale: 0.78, bg: BG },
];

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(ASSETS, 'icon.svg'), 'utf8');
  const src = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  fs.mkdirSync(PWA, { recursive: true });
  const win = new BrowserWindow({
    width: RENDER, height: RENDER, show: false, frame: false, transparent: true,
    useContentSize: true, webPreferences: { offscreen: true },
  });
  for (const o of OUTPUTS) {
    const px = Math.round(RENDER * o.scale);
    const html = `<html><body style="margin:0;width:${RENDER}px;height:${RENDER}px;display:grid;place-items:center;background:${o.bg || 'transparent'}">
      <img src="${src}" width="${px}" height="${px}" style="display:block"></body></html>`;
    await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: RENDER, height: RENDER });
    fs.writeFileSync(o.file, img.resize({ width: o.size, height: o.size, quality: 'best' }).toPNG());
    console.log(`${path.relative(path.join(__dirname, '..'), o.file)} : ${o.size}×${o.size}`);
  }
  app.quit();
});
