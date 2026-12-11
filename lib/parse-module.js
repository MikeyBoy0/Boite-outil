/*
 * Lecture d'un module au format MODULE_SPEC (le même fichier .html que celui
 * importé dans la plateforme) :
 *
 *   <!--
 *   title: Nom du module
 *   category: outil | exercice | jeu
 *   description: Une phrase.
 *   -->
 *   <style>…</style> <h2>🧮 Titre</h2> … (HTML + JS du module)
 *
 * Fichier partagé : chargé par Node (script de build, processus Electron)
 * ET inliné tel quel dans la page (import par glisser-déposer dans la
 * version navigateur). Il ne doit donc utiliser aucune API Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BaoModules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CATEGORY_ORDER = ['outil', 'exercice', 'jeu'];
  var EMOJI_RE = /^\s*((?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|⃣|‍\p{Extended_Pictographic}️?)*)\s*/u;
  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, e) {
      if (e[0] === '#') {
        var n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
    });
  }

  /* En-tête : une ligne non indentée « clé: valeur » ouvre une clé ; une ligne
   * indentée prolonge la précédente (cf. l'exemple multi-ligne de la spec). */
  function parseHeader(html) {
    var m = html.match(/^\s*<!--([\s\S]*?)-->/);
    var meta = {};
    if (!m) return meta;
    var key = null;
    m[1].split(/\r?\n/).forEach(function (line) {
      var kv = /^\S/.test(line) && line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
      if (kv) {
        key = kv[1].toLowerCase();
        meta[key] = kv[2].trim();
      } else if (key && line.trim()) {
        meta[key] = (meta[key] + ' ' + line.trim()).trim();
      }
    });
    return meta;
  }

  function firstHeading(html) {
    var m = html.match(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i);
    if (!m) return '';
    return decodeEntities(m[1].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
  }

  function prettify(name) {
    var s = name.replace(/[-_]+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /* « Exercice — Trouver la bonne commande » → « Trouver la bonne commande » :
   * dans le menu, le groupe « Exercices » dit déjà ce que c'est. */
  function shorten(title) {
    var s = title.replace(/^(exercices?|outils?|jeux?)\s*[—–:-]\s*/i, '');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : title;
  }

  function parseModule(fileName, html) {
    html = String(html).replace(/^﻿/, '');
    var base = String(fileName).replace(/^.*[\\/]/, '').replace(/\.html?$/i, '');
    var slug = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'module';
    var meta = parseHeader(html);
    var heading = firstHeading(html);
    var em = heading.match(EMOJI_RE);
    var icon = em ? em[1] : '';
    var headingText = em ? heading.slice(em[0].length) : heading;
    var title = meta.title || headingText || prettify(base);
    return {
      slug: slug,
      file: base + '.html',
      title: title,
      shortTitle: shorten(title),
      category: (meta.category || 'outil').trim().toLowerCase(),
      description: meta.description || '',
      icon: icon,
      html: html,
    };
  }

  function categoryRank(c) {
    var i = CATEGORY_ORDER.indexOf(c);
    return i === -1 ? CATEGORY_ORDER.length : i;
  }

  function sortModules(list) {
    return list.slice().sort(function (a, b) {
      return categoryRank(a.category) - categoryRank(b.category)
        || a.category.localeCompare(b.category, 'fr')
        || a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
    });
  }

  return { parseModule: parseModule, sortModules: sortModules, CATEGORY_ORDER: CATEGORY_ORDER };
});
