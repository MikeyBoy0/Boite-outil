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
    actions: $('tb-actions'), count: $('brand-count'), pop: $('theme-pop'),
    btnTheme: $('btn-theme'), btnAdd: $('btn-add'), btnFolder: $('btn-folder'),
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
  function toast(msg, isError) {
    els.toast.textContent = msg;
    els.toast.classList.toggle('err', !!isError);
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 3800);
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
        'Choisissez dans le menu ou cherchez avec <kbd>Ctrl K</kbd>.'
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
      : 'Version navigateur · modules intégrés le ' + esc(new Date(BOOT.builtAt || Date.now()).toLocaleDateString('fr-FR')) +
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
    if (state.frame && state.current) {
      state.frame.dataset.autofocus = '';
      state.frame.srcdoc = themedHtml(state.current);
    }
  }
  function togglePop(open) {
    var show = open === undefined ? els.pop.hidden : open;
    els.pop.hidden = !show;
    els.btnTheme.setAttribute('aria-expanded', String(show));
  }

  /* ------------------------------------------------------- menu & clavier */
  function toggleSidebar(force) {
    var hide = force === undefined ? !root.classList.contains('side-hidden') : !force;
    root.classList.toggle('side-hidden', hide);
    store.set('bao.sidebar', hide ? 'hidden' : 'shown');
  }
  function focusSearch() {
    if (root.classList.contains('side-hidden')) toggleSidebar(true);
    els.q.focus();
    els.q.select();
  }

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
    else if (e.key === 'Escape' && !els.pop.hidden) togglePop(false);
  });

  $('btn-side').addEventListener('click', function () { toggleSidebar(); });
  $('btn-reload').addEventListener('click', function () { if (state.current) openModule(state.current); });
  els.btnTheme.addEventListener('click', function (e) { e.stopPropagation(); togglePop(); });
  els.pop.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.theme) applyLook(t.dataset.theme, undefined);
    else if (t.classList.contains('swatch')) applyLook(undefined, t.dataset.accent);
  });
  document.addEventListener('click', function (e) {
    if (!els.pop.hidden && !els.pop.contains(e.target)) togglePop(false);
  });
  window.addEventListener('blur', function () { togglePop(false); });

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

  /* -------------------------------------------------------------- démarrage */
  window.__shell = { focusSearch: focusSearch, toggleSidebar: toggleSidebar };
  buildSwatches();
  syncPop();
  window.addEventListener('hashchange', route);

  if (bao) {
    els.btnFolder.hidden = false;
    els.btnAdd.title = 'Copier des modules (.html au format de la plateforme) dans le dossier des modules';
    bao.onModulesChanged(function () { loadFolder(); });
    bao.onOpenModule(function (slug) { loadFolder().then(function () { go(slug, true); }); });
    loadFolder().then(route, function (err) { toast('Lecture des modules impossible : ' + err, true); route(); });
  } else {
    setModules(BOOT.modules || []);
    route();
  }
})();
