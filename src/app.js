/*
 * Boîte à outils — interface de navigation entre les modules.
 *
 * Deux contextes d'exécution, un seul code :
 *  - dans l'application (Electron), `window.bao` (preload) donne accès au
 *    dossier `modules/` posé à côté de l'exécutable : c'est lui qui fait foi ;
 *  - dans un navigateur, les modules intégrés au moment du build
 *    (`window.__BAO__.modules`) sont utilisés.
 *
 * Chaque module est rendu comme sur la plateforme : iframe sandboxée
 * (sans allow-same-origin) dans laquelle on injecte les variables de thème.
 */
(function () {
  'use strict';

  var BOOT = window.__BAO__ || {};
  var Parser = window.BaoModules;
  var bao = window.bao || null;
  var root = document.documentElement;
  var $ = function (id) { return document.getElementById(id); };

  var CATS = {
    outil: { label: 'Outils', icon: '🛠️' },
    exercice: { label: 'Exercices', icon: '🎯' },
    jeu: { label: 'Jeux', icon: '🎮' },
  };
  var THEME_VARS = ['--bg', '--bg-panel', '--bg-panel-2', '--line', '--text', '--text-dim',
    '--amber', '--teal', '--green', '--red', '--mono', '--sans'];
  var ACCENTS = [
    ['', 'Ambre', '#ffb900'], ['vert', 'Vert', '#21b55a'], ['bleu', 'Bleu', '#3778e3'],
    ['violet', 'Violet', '#9950e4'], ['rouge', 'Rouge', '#da4042'], ['cyan', 'Cyan', '#06b6d4'],
    ['rose', 'Rose', '#f43f5e'], ['orange', 'Orange', '#f97316'], ['emeraude', 'Émeraude', '#10b981'],
    ['indigo', 'Indigo', '#818cf8'], ['fuchsia', 'Fuchsia', '#e879f9'], ['lime', 'Citron vert', '#a3e635'],
    ['or', 'Or', '#eab308'], ['turquoise', 'Turquoise', '#2dd4bf'],
  ];
  /* Comme la plateforme, plus allow-downloads (exports SVG/PNG via <a download>)
   * et allow-modals (alert/confirm). Toujours SANS allow-same-origin. */
  var SANDBOX = 'allow-scripts allow-forms allow-downloads allow-modals';

  var els = {
    nav: $('nav'), content: $('content'), crumbs: $('crumbs'), q: $('q'),
    actions: $('tb-actions'), count: $('brand-count'), pop: $('theme-pop'), updPop: $('upd-pop'),
    btnTheme: $('btn-theme'), btnAdd: $('btn-add'), btnFolder: $('btn-folder'), btnUpdate: $('btn-update'), updPip: $('upd-pip'),
    btnInstall: $('btn-install'),
    drop: $('drop'), toast: $('toast'), file: $('file-input'),
  };
  var state = { modules: [], bySlug: new Map(), query: '', current: null, frame: null, folder: '' };

  /* ------------------------------------------------------------ utilitaires */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } },
  };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function tokens(q) { return norm(q).split(/\s+/).filter(Boolean); }
  function catInfo(c) {
    return CATS[c] || { label: c.charAt(0).toUpperCase() + c.slice(1), icon: '📦' };
  }
  function plural(n, w) { return n + ' ' + w + (n > 1 ? 's' : ''); }

  /* Surligne les termes cherchés sans tenir compte des accents ni de la casse. */
  function highlight(text, toks) {
    if (!toks.length) return esc(text);
    var low = '';
    for (var i = 0; i < text.length; i++) {
      var n = norm(text[i]);
      if (n.length !== 1) return esc(text);
      low += n;
    }
    var marks = [];
    toks.forEach(function (t) {
      for (var at = low.indexOf(t); at !== -1; at = low.indexOf(t, at + t.length)) {
        for (var k = at; k < at + t.length; k++) marks[k] = true;
      }
    });
    var out = '', open = false;
    for (var j = 0; j < text.length; j++) {
      var m = !!marks[j];
      if (m !== open) { out += m ? '<mark>' : '</mark>'; open = m; }
      out += esc(text[j]);
    }
    return open ? out + '</mark>' : out;
  }

  var toastTimer;
  /* action (facultative) : { label, run } → bouton dans le message, qui reste affiché plus longtemps. */
  function toast(msg, isError, action) {
    els.toast.textContent = msg;
    if (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = action.label;
      b.addEventListener('click', function () { els.toast.classList.remove('show'); action.run(); });
      els.toast.appendChild(b);
    }
    els.toast.classList.toggle('err', !!isError);
    els.toast.classList.toggle('has-act', !!action);
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, action ? 15000 : 3800);
  }

  /* --------------------------------------------------------------- modules */
  function setModules(list) {
    var seen = new Map();
    list.forEach(function (m) { seen.set(m.slug, m); });
    state.modules = Parser.sortModules(Array.from(seen.values())).map(function (m) {
      m._hay = norm([m.title, m.description, catInfo(m.category).label, m.file].join(' '));
      return m;
    });
    state.bySlug = new Map(state.modules.map(function (m) { return [m.slug, m]; }));
    els.count.textContent = plural(state.modules.length, 'module');
    if (state.current) state.current = state.bySlug.get(state.current.slug) || state.current;
    renderNav();
    if (!state.current) renderHome();
  }

  function filtered() {
    var toks = tokens(state.query);
    return state.modules.filter(function (m) {
      return toks.every(function (t) { return m._hay.indexOf(t) !== -1; });
    });
  }

  function groups(list) {
    var out = [], at = {};
    list.forEach(function (m) {
      if (!(m.category in at)) { at[m.category] = out.length; out.push({ cat: m.category, items: [] }); }
      out[at[m.category]].items.push(m);
    });
    return out;
  }

  function loadFolder() {
    return bao.listModules().then(function (res) {
      state.folder = res.dir;
      setModules(res.modules);
      if (res.errors && res.errors.length) toast('Illisible : ' + res.errors.join(', '), true);
    });
  }

  /* ------------------------------------------------------------------ menu */
  function renderNav() {
    var toks = tokens(state.query);
    var list = filtered();
    if (!list.length) {
      els.nav.innerHTML = '<div class="nav-empty">' +
        (state.modules.length ? 'Aucun module ne correspond.' : 'Aucun module pour l’instant.') + '</div>';
      return;
    }
    els.nav.innerHTML = groups(list).map(function (g) {
      var ci = catInfo(g.cat);
      return '<div class="nav-group"><div class="nav-head"><span>' + esc(ci.label) + '</span><span>' +
        g.items.length + '</span></div>' + g.items.map(function (m) {
          var tip = m.title + (m.description ? ' — ' + m.description : '');
          return '<a class="nav-item' + (state.current && state.current.slug === m.slug ? ' active' : '') +
            '" href="#/m/' + m.slug + '" data-slug="' + m.slug + '" title="' + esc(tip) + '">' +
            '<span class="nav-ico" aria-hidden="true">' + esc(m.icon || ci.icon) + '</span>' +
            '<span class="nav-lbl">' + highlight(m.shortTitle, toks) + '</span></a>';
        }).join('') + '</div>';
    }).join('');
  }

  function markActive() {
    var slug = state.current ? state.current.slug : null;
    Array.prototype.forEach.call(els.nav.querySelectorAll('.nav-item'), function (a) {
      var on = a.getAttribute('data-slug') === slug;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  /* --------------------------------------------------------------- accueil */
  function renderHome() {
    var toks = tokens(state.query);
    var list = filtered();
    var n = state.modules.length;
    var html = '<div class="home"><div class="hero"><h1>Boîte à outils</h1><p>' +
      (n ? plural(n, 'module') + ' — outils, exercices et jeux, utilisables hors ligne. ' +
        'Choisissez dans le menu<span class="kb-only"> ou cherchez avec <kbd>Ctrl K</kbd></span>.'
        : 'Aucun module pour l’instant.') + '</p></div>';

    groups(list).forEach(function (g) {
      var ci = catInfo(g.cat);
      html += '<section class="cat"><h2 class="cat-head"><span aria-hidden="true">' + ci.icon + '</span> ' +
        esc(ci.label) + ' <span class="n">' + g.items.length + '</span></h2><div class="grid">' +
        g.items.map(function (m) {
          return '<a class="card" href="#/m/' + m.slug + '"><div class="card-ico" aria-hidden="true">' +
            esc(m.icon || ci.icon) + '</div><div class="card-body"><div class="card-title">' +
            highlight(m.title, toks) + (m.temp ? '<span class="badge">temporaire</span>' : '') +
            '</div><p class="card-desc">' + highlight(m.description || m.file, toks) + '</p></div></a>';
        }).join('') + '</div></section>';
    });

    if (!list.length) {
      html += '<p class="empty">' + (n
        ? 'Aucun module ne correspond à « ' + esc(state.query) + ' ».'
        : 'Déposez des fichiers <code>.html</code> au format de la plateforme dans le dossier des modules, ' +
          'glissez-les sur cette fenêtre ou utilisez « Ajouter un module ».') + '</p>';
    }

    html += '<div class="foot-note">' + (bao
      ? 'Dossier des modules : <code>' + esc(state.folder) + '</code>'
      : (BOOT.web ? 'Version web, utilisable hors ligne' : 'Version navigateur') + ' · modules intégrés le ' + esc(new Date(BOOT.builtAt || Date.now()).toLocaleDateString('fr-FR')) +
        ' · glissez un .html sur la page pour l’essayer (non conservé)') +
      (BOOT.version ? ' · v' + esc(BOOT.version) : '') + '</div></div>';

    els.content.className = 'content';
    els.content.innerHTML = html;
  }

  function showHome() {
    state.current = null;
    state.frame = null;
    renderHome();
    els.content.scrollTop = 0;
    els.crumbs.innerHTML = '<span class="cur">Accueil</span>';
    els.actions.hidden = true;
    document.title = 'Boîte à outils';
    markActive();
  }

  /* ---------------------------------------------------------------- module */
  function themedHtml(m) {
    var cs = getComputedStyle(root);
    var vars = THEME_VARS.map(function (v) { return v + ':' + cs.getPropertyValue(v).trim() + ';'; }).join('');
    var scheme = (root.dataset.theme === 'light') ? 'light' : 'dark';
    return '<style>:root{' + vars + 'color-scheme:' + scheme + ';}' +
      'html{background:var(--bg);padding:14px 20px 36px;scrollbar-color:var(--line) transparent;}' +
      '@media (max-width:600px){html{padding:12px 12px 28px;}}' +
      'body{margin:0;font-family:var(--sans);color:var(--text);background:transparent;}</style>' + m.html;
  }

  function openModule(m) {
    state.current = m;
    var f = document.createElement('iframe');
    f.className = 'module-frame';
    f.setAttribute('sandbox', SANDBOX);
    f.setAttribute('allow', 'fullscreen; clipboard-write');
    f.title = m.title;
    f.srcdoc = themedHtml(m);
    // Focus dans le module à l'ouverture (jeux au clavier), mais pas lors d'un
    // rechargement pour changement de thème : le menu Apparence resterait fermé.
    f.dataset.autofocus = '1';
    f.addEventListener('load', function () {
      if (f.dataset.autofocus !== '1' || document.activeElement === els.q) return;
      try { f.contentWindow.focus(); } catch (e) { /* ignore */ }
    });
    els.content.className = 'content module';
    els.content.innerHTML = '';
    els.content.appendChild(f);
    state.frame = f;

    var ci = catInfo(m.category);
    els.crumbs.innerHTML = '<a href="#/">Accueil</a><span class="sep">›</span><span>' + esc(ci.label) +
      '</span><span class="sep">›</span><span class="cur" title="' + esc(m.description) + '">' +
      esc(m.icon ? m.icon + ' ' : '') + esc(m.title) + '</span>';
    els.actions.hidden = false;
    document.title = m.title + ' — Boîte à outils';
    markActive();
  }

  function go(slug, force) {
    var target = '#/m/' + slug;
    if (location.hash === target) { if (force && state.bySlug.has(slug)) openModule(state.bySlug.get(slug)); }
    else location.hash = target;
  }

  function route() {
    closeDrawer();
    var m = /^#\/m\/([\w-]+)/.exec(location.hash);
    var mod = m && state.bySlug.get(m[1]);
    if (mod) { if (!state.current || state.current.slug !== mod.slug) openModule(mod); }
    else showHome();
  }

  /* Messages venant du module ouvert (et seulement de lui). */
  window.addEventListener('message', function (e) {
    if (!state.frame || e.source !== state.frame.contentWindow) return;
    var d = e.data;
    if (d && d.type === 'libreskool:telecharger') saveDataUrl(d.nom, d.donnees);
  });

  /* Le tableau blanc (entre autres) envoie son export à la page parente, car
   * une iframe sandboxée ne peut pas télécharger elle-même sur la plateforme. */
  function saveDataUrl(name, dataUrl) {
    if (typeof dataUrl !== 'string' || !/^data:[\w.+-]+\/[\w.+-]+[;,]/.test(dataUrl)) return;
    var mime = dataUrl.slice(5, dataUrl.search(/[;,]/)).toLowerCase();
    var ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/webp': 'webp',
      'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'application/json': 'json' }[mime] || 'bin';
    var base = String(name || 'export').replace(/[^\w-]+/g, '').slice(0, 80) || 'export';
    var a = document.createElement('a');
    a.href = dataUrl;
    a.download = base + '.' + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* -------------------------------------------------------------- apparence */
  function buildSwatches() {
    $('swatches').innerHTML = ACCENTS.map(function (a) {
      return '<button type="button" class="swatch" data-accent="' + a[0] + '" title="' + esc(a[1]) +
        '" aria-label="' + esc(a[1]) + '" style="--c:' + a[2] + '"></button>';
    }).join('');
  }
  function syncPop() {
    var t = root.dataset.theme || 'dark', a = root.dataset.accent || '';
    Array.prototype.forEach.call(document.querySelectorAll('#seg-theme button'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.theme === t));
    });
    Array.prototype.forEach.call(document.querySelectorAll('.swatch'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.accent === a));
    });
  }
  /* Version web : la barre d'état du téléphone prend la couleur de la barre du haut
   * (même mélange que .topbar dans app.css : 55 % --bg-panel, 45 % --bg). */
  function syncThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    var cs = getComputedStyle(root);
    var rgb = function (v) {
      var m = /^#([0-9a-f]{6})$/i.exec(v.trim());
      return m ? [0, 2, 4].map(function (i) { return parseInt(m[1].substr(i, 2), 16); }) : null;
    };
    var a = rgb(cs.getPropertyValue('--bg-panel')), b = rgb(cs.getPropertyValue('--bg'));
    if (!a || !b) return;
    meta.content = '#' + a.map(function (v, i) {
      return ('0' + Math.round(v * 0.55 + b[i] * 0.45).toString(16)).slice(-2);
    }).join('');
  }
  function applyLook(theme, accent) {
    if (theme !== undefined) {
      if (theme === 'dark') delete root.dataset.theme; else root.dataset.theme = theme;
      store.set('bao.theme', theme);
    }
    if (accent !== undefined) {
      if (accent) root.dataset.accent = accent; else delete root.dataset.accent;
      store.set('bao.accent', accent);
    }
    syncPop();
    syncThemeColor();
    if (state.frame && state.current) {
      state.frame.dataset.autofocus = '';
      state.frame.srcdoc = themedHtml(state.current);
    }
  }
  /* Panneaux flottants (Apparence, Mises à jour) : un seul ouvert à la fois. */
  var POPS = [];
  function showPop(p, show) {
    if (show) POPS.forEach(function (o) { if (o !== p) showPop(o, false); });
    p.pop.hidden = !show;
    p.btn.setAttribute('aria-expanded', String(show));
    if (show && p.onOpen) p.onOpen();
  }
  function closePops() { POPS.forEach(function (p) { if (!p.pop.hidden) showPop(p, false); }); }
  var themePop = { pop: els.pop, btn: els.btnTheme };
  var updatePop = { pop: els.updPop, btn: els.btnUpdate, onOpen: function () { renderUpd(); } };
  POPS.push(themePop, updatePop);

  /* ---------------------------------------------------------- mises à jour */
  // upd.mods / upd.app : null, {busy}, {error}, {result}, {installing}, {done}
  var upd = { info: null, mods: null, app: null, progress: null };
  var ICON_MODS = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.3"/><rect x="11" y="3" width="6" height="6" rx="1.3"/><rect x="3" y="11" width="6" height="6" rx="1.3"/><path d="M14 11v6M11 14h6"/></svg>';
  var ICON_APP = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16.5 3.5v3.6h-3.6"/></svg>';

  function errText(err) {
    return String(err && err.message || err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }
  function mo(bytes) { return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0).replace('.', ',') + ' Mo'; }
  function frDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function busyUpd() {
    return !!((upd.mods && (upd.mods.busy || upd.mods.installing)) || (upd.app && (upd.app.busy || upd.app.installing)));
  }

  function modsHtml() {
    var s = upd.mods;
    if (!s) return '';
    if (s.busy) return '<div class="upd-res wait">Recherche sur GitHub…</div>';
    if (s.installing) return '<div class="upd-res wait">Installation…</div>';
    if (s.error) return '<div class="upd-res err">' + esc(s.error) + '</div>';
    if (s.done) return '<div class="upd-res ok">✓ ' + (s.done > 1 ? s.done + ' modules installés.' : '1 module installé.') + '</div>';
    var r = s.result;
    if (!r.items.length) return '<div class="upd-res ok">✓ Vos modules sont à jour (' + plural(r.total, 'module') + ' sur GitHub).</div>';
    return '<div class="upd-res"><div class="upd-sub">' + plural(r.items.length, 'module') + ' à installer :</div><ul class="upd-list">' +
      r.items.map(function (it) {
        return '<li><span class="tag' + (it.isNew ? ' new' : '') + '">' + (it.isNew ? 'Nouveau' : 'Mis à jour') + '</span>' +
          '<span aria-hidden="true">' + esc(it.icon || '📄') + '</span><span class="t" title="' + esc(it.file) + '">' + esc(it.title) + '</span></li>';
      }).join('') + '</ul><button type="button" class="upd-go" data-act="mods-install">Installer</button></div>';
  }

  function appHtml() {
    var s = upd.app;
    if (!s) return '';
    if (s.busy) return '<div class="upd-res wait">Recherche sur GitHub…</div>';
    if (s.error) return '<div class="upd-res err">' + esc(s.error) + '</div>';
    if (s.installing) {
      var p = upd.progress || { phase: 'download', received: 0, total: 0 };
      var pct = p.total ? Math.min(100, Math.round(p.received / p.total * 100)) : 0;
      var label = p.phase === 'extract' ? 'Décompression…' : p.phase === 'restart' ? 'Redémarrage…'
        : 'Téléchargement… ' + pct + ' %' + (p.total ? ' (' + mo(p.received) + ' sur ' + mo(p.total) + ')' : '');
      return '<div class="upd-res"><div class="bar"><span style="width:' + (p.phase === 'download' ? pct : 100) + '%"></span></div>' +
        '<div class="dim">' + esc(label) + '</div></div>';
    }
    var r = s.result;
    var link = '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">voir la version</a>';
    if (!r.canInstall) {
      return '<div class="upd-res">' + (r.newer ? 'Version <b>' + esc(r.latest) + '</b> disponible (' + link + '). '
        : r.older ? 'Votre version (' + esc(r.current) + ') est plus récente que la dernière publiée (' + esc(r.latest) + '). '
        : '✓ Vous avez la dernière version (' + esc(r.current) + '). ') + '<span class="dim">' + esc(r.reason) + '</span></div>';
    }
    if (r.newer) {
      return '<div class="upd-res"><div class="upd-sub">Version <b>' + esc(r.latest) + '</b> disponible' +
        (r.date ? ', publiée le ' + esc(frDate(r.date)) : '') + ' (vous avez la ' + esc(r.current) + ') · ' + link + '</div>' +
        '<button type="button" class="upd-go" data-act="app-install">Télécharger et redémarrer · ' + esc(mo(r.size)) + '</button>' +
        '<div class="dim small">L’application se ferme puis se rouvre seule. Vos modules et vos réglages sont conservés.</div></div>';
    }
    if (r.older) {
      return '<div class="upd-res ok">✓ Votre version (' + esc(r.current) + ') est plus récente que la dernière publiée (' +
        esc(r.latest) + ').</div>';
    }
    return '<div class="upd-res ok">✓ Vous avez la dernière version (' + esc(r.current) + '). ' +
      '<button type="button" class="link" data-act="app-install" title="Retélécharger et réinstaller cette version">Réinstaller</button></div>';
  }

  /* Ce qui attend d'être installé, d'après la dernière recherche. */
  function pending() {
    var a = upd.app && upd.app.result, m = upd.mods && upd.mods.result;
    return { app: a && a.newer ? a.latest : null, mods: m ? m.items.length : 0 };
  }
  function updatePip() {
    var p = pending(), parts = [];
    if (p.app) parts.push('version ' + p.app + ' disponible');
    if (p.mods) parts.push(plural(p.mods, 'module') + ' à installer');
    els.updPip.hidden = !parts.length;
    var label = parts.length ? 'Mises à jour : ' + parts.join(', ') : 'Mises à jour (modules et application)';
    els.btnUpdate.title = label;
    els.btnUpdate.setAttribute('aria-label', label);
  }

  var AUTO_KEY = 'bao.autoUpdate';
  function autoOn() { return store.get(AUTO_KEY, 'on') !== 'off'; }

  function renderUpd() {
    var dis = busyUpd() ? ' disabled' : '', p = pending(), pip = '<span class="pip" aria-hidden="true"></span>';
    els.updPop.innerHTML = '<div class="pop-head"><span class="pop-title">Mises à jour</span><span class="pop-ver">' +
      (upd.info ? 'version ' + esc(upd.info.version) : '') + '</span></div>' +
      '<button type="button" class="upd-act" data-act="mods"' + dis + '>' + ICON_MODS +
      '<span><strong>Mettre à jour les modules</strong><small>Nouveaux modules et corrections depuis GitHub, sans redémarrer</small></span>' +
      (p.mods ? pip : '') + '</button>' +
      modsHtml() +
      '<button type="button" class="upd-act" data-act="app"' + dis + '>' + ICON_APP +
      '<span><strong>Mettre à jour l’application</strong><small>Télécharge la dernière version publiée sur GitHub</small></span>' +
      (p.app ? pip : '') + '</button>' +
      appHtml() +
      '<label class="upd-auto"><input type="checkbox" data-act="auto"' + (autoOn() ? ' checked' : '') + '>' +
      'Rechercher les mises à jour au démarrage</label>';
    updatePip();
  }

  /* Recherche discrète au démarrage : pas de message si GitHub est injoignable,
   * et une recherche lancée entre-temps par l'utilisateur garde la priorité. */
  function autoCheck() {
    if (!autoOn() || navigator.onLine === false) return;
    bao.checkModuleUpdates().then(function (r) {
      if (!upd.mods) { upd.mods = { result: r }; renderUpd(); }
    }, function () {});
    bao.checkAppUpdate().then(function (r) {
      if (!upd.app) { upd.app = { result: r }; renderUpd(); }
    }, function () {});
  }

  function checkModuleUpdates() {
    upd.mods = { busy: true };
    renderUpd();
    bao.checkModuleUpdates()
      .then(function (r) { upd.mods = { result: r }; }, function (e) { upd.mods = { error: errText(e) }; })
      .then(renderUpd);
  }
  function installModuleUpdates() {
    upd.mods = { installing: true };
    renderUpd();
    bao.installModuleUpdates().then(function (slugs) {
      upd.mods = { done: slugs.length };
      toast(slugs.length > 1 ? slugs.length + ' modules installés.' : '1 module installé.');
      return loadFolder().then(function () {
        // Le module ouvert a changé : on le recharge (sans lui donner le focus, le panneau reste ouvert).
        var cur = state.current && state.bySlug.get(state.current.slug);
        if (cur && slugs.indexOf(cur.slug) !== -1) { openModule(cur); state.frame.dataset.autofocus = ''; }
      });
    }, function (e) { upd.mods = { error: errText(e) }; }).then(renderUpd);
  }
  function checkAppUpdate() {
    upd.app = { busy: true };
    renderUpd();
    bao.checkAppUpdate()
      .then(function (r) { upd.app = { result: r }; }, function (e) { upd.app = { error: errText(e) }; })
      .then(renderUpd);
  }
  function installAppUpdate() {
    var expected = upd.app && upd.app.result ? upd.app.result.latest : null;
    upd.app = { installing: true };
    upd.progress = null;
    renderUpd();
    bao.installAppUpdate(expected).catch(function (e) {
      upd.app = { error: errText(e) };
      renderUpd();
      toast('Mise à jour impossible : ' + errText(e), true);
    });
  }

  els.updPop.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || b.disabled || !bao) return;
    var act = b.getAttribute('data-act');
    if (act === 'auto') store.set(AUTO_KEY, b.checked ? 'on' : 'off');
    else if (act === 'mods') checkModuleUpdates();
    else if (act === 'mods-install') installModuleUpdates();
    else if (act === 'app') checkAppUpdate();
    else if (act === 'app-install') installAppUpdate();
  });

  /* ------------------------------------------------------- menu & clavier */
  // Grand écran : le menu se replie (choix mémorisé). Petit écran : c'est un
  // tiroir qui s'ouvre par-dessus le contenu et se referme après un choix.
  var smallMq = window.matchMedia('(max-width:760px)');
  function sideVisible() {
    return smallMq.matches ? root.classList.contains('side-open') : !root.classList.contains('side-hidden');
  }
  function syncSideBtn() {
    var b = $('btn-side');
    b.title = smallMq.matches ? 'Menu' : 'Afficher / masquer le menu (Ctrl+B)';
    b.setAttribute('aria-label', smallMq.matches ? 'Menu' : 'Afficher ou masquer le menu');
    b.setAttribute('aria-expanded', String(sideVisible()));
  }
  function closeDrawer() {
    if (!root.classList.contains('side-open')) return;
    root.classList.remove('side-open');
    closePops();
    syncSideBtn();
  }
  function toggleSidebar(force) {
    var show = force === undefined ? !sideVisible() : !!force;
    if (smallMq.matches) {
      root.classList.toggle('side-open', show);
      if (!show) closePops();
    } else {
      root.classList.toggle('side-hidden', !show);
      store.set('bao.sidebar', show ? 'shown' : 'hidden');
    }
    syncSideBtn();
  }
  function focusSearch() {
    if (!sideVisible()) toggleSidebar(true);
    els.q.focus();
    els.q.select();
  }
  smallMq.addEventListener('change', function () { root.classList.remove('side-open'); syncSideBtn(); });
  $('scrim').addEventListener('click', closeDrawer);
  // Choisir un module (même celui déjà ouvert) ou l'accueil referme le tiroir.
  els.nav.addEventListener('click', function (e) { if (e.target.closest('a')) closeDrawer(); });
  document.querySelector('.brand').addEventListener('click', closeDrawer);
  syncSideBtn();

  els.q.addEventListener('input', function () {
    state.query = els.q.value;
    renderNav();
    if (!state.current) renderHome();
  });
  els.q.addEventListener('keydown', function (e) {
    var first = els.nav.querySelector('.nav-item');
    if (e.key === 'Enter' && first) { e.preventDefault(); location.hash = first.getAttribute('href'); els.q.blur(); }
    else if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
    else if (e.key === 'Escape') {
      if (els.q.value) { els.q.value = ''; state.query = ''; renderNav(); if (!state.current) renderHome(); }
      else els.q.blur();
    }
  });
  els.nav.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var items = Array.prototype.slice.call(els.nav.querySelectorAll('.nav-item'));
    var i = items.indexOf(document.activeElement);
    if (i === -1) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && i === 0) els.q.focus();
    else (items[i + (e.key === 'ArrowDown' ? 1 : -1)] || items[i]).focus();
  });

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (mod && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); focusSearch(); }
    else if (mod && !e.shiftKey && !e.altKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); toggleSidebar(); }
    else if (e.key === '/' && !typing && !mod) { e.preventDefault(); focusSearch(); }
    else if (e.key === 'Escape') {
      if (POPS.some(function (p) { return !p.pop.hidden; })) closePops();
      else closeDrawer();
    }
  });

  $('btn-side').addEventListener('click', function () { toggleSidebar(); });
  $('btn-reload').addEventListener('click', function () { if (state.current) openModule(state.current); });
  els.btnTheme.addEventListener('click', function (e) { e.stopPropagation(); showPop(themePop, els.pop.hidden); });
  els.btnUpdate.addEventListener('click', function (e) { e.stopPropagation(); showPop(updatePop, els.updPop.hidden); });
  els.pop.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.theme) applyLook(t.dataset.theme, undefined);
    else if (t.classList.contains('swatch')) applyLook(undefined, t.dataset.accent);
  });
  document.addEventListener('click', function (e) {
    // composedPath : le chemin du clic tel qu'il était, même si le panneau a été redessiné entre-temps.
    var where = e.composedPath ? e.composedPath() : [e.target];
    POPS.forEach(function (p) { if (!p.pop.hidden && where.indexOf(p.pop) === -1) showPop(p, false); });
  });
  window.addEventListener('blur', closePops);

  /* ------------------------------------------------------ ajout de modules */
  function afterImport(saved) {
    if (!saved.length) return;
    var names = saved.map(function (s) { return s.title; });
    var replaced = saved.filter(function (s) { return s.replaced; }).length;
    toast(saved.length === 1
      ? (replaced ? 'Module mis à jour : ' : 'Module ajouté : ') + names[0]
      : plural(saved.length, 'module') + ' ajouté' + (saved.length > 1 ? 's' : '') +
        (replaced ? ' (dont ' + replaced + ' mis à jour)' : ''));
    go(saved[0].slug, true);
  }

  function importItems(items) {
    if (!items.length) return;
    if (bao) {
      bao.saveModules(items).then(function (saved) {
        return loadFolder().then(function () { afterImport(saved); });
      }).catch(function (err) { toast('Import impossible : ' + (err && err.message || err), true); });
      return;
    }
    var added = items.map(function (it) {
      var m = Parser.parseModule(it.name, it.content);
      m.temp = true;
      return m;
    });
    var saved = added.map(function (m) { return { slug: m.slug, title: m.title, replaced: state.bySlug.has(m.slug) }; });
    setModules(state.modules.concat(added));
    afterImport(saved);
  }

  function importFiles(files) {
    var list = Array.prototype.filter.call(files, function (f) { return /\.html?$/i.test(f.name); });
    if (!list.length) { toast('Seuls les fichiers .html sont acceptés.', true); return; }
    Promise.all(list.map(function (f) {
      return f.text().then(function (t) { return { name: f.name, content: t }; });
    })).then(importItems);
  }

  els.btnAdd.addEventListener('click', function () {
    if (bao) {
      bao.pickModules().then(function (saved) {
        if (saved.length) return loadFolder().then(function () { afterImport(saved); });
      }).catch(function (err) { toast('Import impossible : ' + (err && err.message || err), true); });
    } else {
      els.file.click();
    }
  });
  els.file.addEventListener('change', function () { importFiles(els.file.files); els.file.value = ''; });
  els.btnFolder.addEventListener('click', function () { if (bao) bao.openFolder(); });

  var dragDepth = 0;
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') !== -1; }
  window.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    els.drop.hidden = false;
  });
  window.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', function (e) {
    if (!hasFiles(e)) return;
    if (--dragDepth <= 0) { dragDepth = 0; els.drop.hidden = true; }
  });
  window.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    els.drop.hidden = true;
    importFiles(e.dataTransfer.files);
  });

  /* ------------------------------------------------- version web (PWA) */
  /* Le service worker (sw.js, version web seulement) garde le site en cache : il s'ouvre
   * hors ligne, et chaque ouverture en ligne vérifie s'il existe une nouvelle version,
   * téléchargée en arrière-plan puis utilisée au rechargement suivant. */
  function setupPwa() {
    syncThemeColor();
    if (!('serviceWorker' in navigator)) return;
    var sw = navigator.serviceWorker, hadCtrl = !!sw.controller, lastCheck = Date.now();
    sw.register('sw.js').then(function (reg) {
      // Application installée restée ouverte longtemps : revérifier en revenant dessus.
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
        if (Date.now() - lastCheck < 3600e3) return;
        lastCheck = Date.now();
        reg.update().catch(function () {});
      });
    }).catch(function () { /* fichier local, navigation privée… : le site marche sans */ });
    sw.addEventListener('controllerchange', function () {
      if (!hadCtrl) { hadCtrl = true; toast('Prête : la Boîte à outils fonctionne maintenant hors ligne.'); return; }
      toast('Nouvelle version téléchargée.', false, { label: 'Recharger', run: function () { location.reload(); } });
    });

    var deferred = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferred = e;
      els.btnInstall.hidden = false;
    });
    els.btnInstall.addEventListener('click', function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.then(function () { deferred = null; els.btnInstall.hidden = true; }, function () {});
    });
    window.addEventListener('appinstalled', function () {
      deferred = null;
      els.btnInstall.hidden = true;
      toast('Application installée.');
    });
  }

  /* -------------------------------------------------------------- démarrage */
  window.__shell = { focusSearch: focusSearch, toggleSidebar: toggleSidebar };
  buildSwatches();
  syncPop();
  window.addEventListener('hashchange', route);

  if (bao) {
    els.btnFolder.hidden = false;
    els.btnAdd.title = 'Copier des modules (.html au format de la plateforme) dans le dossier des modules';
    if (bao.appInfo) {
      els.btnUpdate.hidden = false;
      els.btnAdd.querySelector('.add-lbl').textContent = 'Ajouter';  // quatre boutons : place comptée
      bao.onUpdateProgress(function (p) { upd.progress = p; if (!els.updPop.hidden) renderUpd(); });
      bao.appInfo().then(function (info) {
        upd.info = info;
        if (info.justUpdated === 'ok') toast('Application mise à jour : version ' + info.version + '.');
        else if (info.justUpdated === 'echec') {
          toast('La mise à jour n’a pas pu remplacer tous les fichiers : fermez l’application et réessayez.', true);
        }
      });
      setTimeout(autoCheck, 3000);  // après le chargement des modules, pour ne pas ralentir l'ouverture
    }
    bao.onModulesChanged(function () { loadFolder(); });
    bao.onOpenModule(function (slug) { loadFolder().then(function () { go(slug, true); }); });
    loadFolder().then(route, function (err) { toast('Lecture des modules impossible : ' + err, true); route(); });
  } else {
    setModules(BOOT.modules || []);
    route();
    if (BOOT.web) setupPwa();
  }
})();
