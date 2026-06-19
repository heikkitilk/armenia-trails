/*
 * explore.js — the trail-platform UI: offline search, Explore/Discover list,
 * trail-detail sheet with elevation profile, and turn-by-turn-ish follow navigation.
 *
 * Depends on App.Catalog (data), App.Units (formatting), App.map (the MapLibre map),
 * and the DOM containers in index.html (#searchbar, #search-results, #panel, #navbar).
 */
window.App = window.App || {};
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var map = null;
  var stack = [];            // panel view stack: 'explore' | {trail}
  var exploreState = { sort: 'featured', diff: 'all', q: '' };
  var nav = null;            // active navigation session

  var E = {};
  App.Explore = E;

  E.init = function (m) {
    map = m;
    App.setCatalogData(map);
    wireSearch();
    wireExploreLauncher();
    wirePanel();
    wireNav();
  };

  // ====================================================================== //
  //  SEARCH
  // ====================================================================== //
  function wireSearch() {
    var inp = $('search-input'), clear = $('search-clear'), res = $('search-results');
    var t = null;
    inp.addEventListener('input', function () {
      clear.style.display = inp.value ? 'flex' : 'none';
      clearTimeout(t); t = setTimeout(runSearch, 90);
    });
    inp.addEventListener('focus', function () { if (inp.value) runSearch(); });
    clear.addEventListener('click', function () { inp.value = ''; clear.style.display = 'none'; res.classList.remove('open'); inp.focus(); });
    document.addEventListener('click', function (e) {
      if (!$('searchbar').contains(e.target) && !res.contains(e.target)) res.classList.remove('open');
    });
  }
  function runSearch() {
    var q = $('search-input').value.trim(), res = $('search-results');
    if (!q) { res.classList.remove('open'); return; }
    var near = map ? [map.getCenter().lng, map.getCenter().lat] : null;
    var items = App.Catalog.search(q, near, 24);
    if (!items.length) {
      res.innerHTML = '<div class="sr-empty">No matches for “' + esc(q) + '”</div>';
      res.classList.add('open'); return;
    }
    res.innerHTML = items.map(function (r) {
      var icon = App.Catalog.kindIcon(r.t);
      var sub = r.t === 'trail' ? (r.meta || 'Trail')
        : App.Catalog.kindLabel(r.t) + (r.e ? ' · ' + App.Units.elev(r.e) : '') +
          (r.dkm != null ? ' · ' + (r.dkm < 1 ? Math.round(r.dkm * 1000) + ' m' : r.dkm.toFixed(1) + ' km') + ' away' : '');
      return '<button class="sr-item" data-t="' + r.t + '" data-id="' + esc(r.id || '') +
        '" data-c="' + (r.c ? r.c.join(',') : '') + '" data-n="' + esc(r.n) + '">' +
        '<span class="sr-ic">' + icon + '</span>' +
        '<span class="sr-main"><span class="sr-name">' + esc(r.n) + '</span>' +
        '<span class="sr-sub">' + esc(sub) + '</span></span></button>';
    }).join('');
    res.querySelectorAll('.sr-item').forEach(function (el) { el.addEventListener('click', onSearchPick); });
    res.classList.add('open');
  }
  function onSearchPick() {
    var t = this.getAttribute('data-t'), id = this.getAttribute('data-id');
    var c = this.getAttribute('data-c'), n = this.getAttribute('data-n');
    $('search-results').classList.remove('open');
    $('search-input').blur();
    if (t === 'trail' && id) { E.openTrail(id); return; }
    if (c) {
      var ll = c.split(',').map(Number);
      map.flyTo({ center: ll, zoom: t === 'peak' || t === 'spring' || t === 'waterfall' ? 14 : 12, duration: 700 });
      App.dropPin(ll, n);
    }
  }

  // ====================================================================== //
  //  PANEL (Explore list + Trail detail), with a small view stack
  // ====================================================================== //
  function wireExploreLauncher() {
    $('explore-btn').addEventListener('click', function () { openExplore(); });
  }
  function wirePanel() {
    $('panel-close').addEventListener('click', closePanel);
    $('panel-scrim').addEventListener('click', closePanel);
    $('panel-back').addEventListener('click', function () {
      stack.pop();
      if (!stack.length) { closePanel(); return; }
      renderTop();
    });
  }
  function openPanel() { $('panel').classList.add('open'); $('panel-scrim').classList.add('open'); }
  function closePanel() { $('panel').classList.remove('open'); $('panel-scrim').classList.remove('open'); stack = []; }
  E.close = closePanel;
  function renderTop() {
    var top = stack[stack.length - 1];
    $('panel-back').style.display = stack.length > 1 ? 'flex' : 'none';
    if (top === 'explore') renderExplore();
    else if (top && top.trail) renderDetail(top.trail);
  }

  // re-render the open panel (e.g. after a units change)
  E.refresh = function () { if (stack.length) renderTop(); };

  E.openExplore = openExplore;
  function openExplore() {
    if (!App.Catalog.trails.length) { App.toast && App.toast('Trail catalog unavailable'); return; }
    stack = ['explore']; openPanel(); renderTop();
  }
  E.openTrail = function (id) {
    var tr = App.Catalog.byId(id); if (!tr) return;
    if (!stack.length) stack = ['explore'];
    stack.push({ trail: tr }); openPanel(); renderTop();
    App.selectTrailOnMap(map, tr);
  };

  // ---- Explore list ------------------------------------------------------
  function renderExplore() {
    $('panel-title').textContent = 'Explore trails';
    var body = $('panel-body');
    var near = map ? [map.getCenter().lng, map.getCenter().lat] : null;
    var list = App.Catalog.trails.slice();

    // filter
    if (exploreState.diff !== 'all') list = list.filter(function (t) { return t.diff === exploreState.diff; });
    if (exploreState.q) {
      var nq = App.Catalog.norm(exploreState.q);
      list = list.filter(function (t) { return App.Catalog.norm(t.name).indexOf(nq) >= 0 || (t.near && App.Catalog.norm(t.near).indexOf(nq) >= 0); });
    }
    // sort
    var s = exploreState.sort;
    list.sort(function (a, b) {
      if (s === 'featured') return (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || b.len - a.len;
      if (s === 'len') return b.len - a.len;
      if (s === 'asc') return b.asc - a.asc;
      if (s === 'easy') return diffRank(a.diff) - diffRank(b.diff) || a.len - b.len;
      if (s === 'near' && near) return App.Catalog.approxKm(near, a.center) - App.Catalog.approxKm(near, b.center);
      return 0;
    });

    var h = '';
    h += '<div class="filters">' +
      sortChips() +
      '<div class="chiprow">' + diffChips() + '</div>' +
      '</div>';
    h += '<div class="ex-count">' + list.length + ' trails' + (exploreState.diff !== 'all' ? ' · ' + exploreState.diff : '') + '</div>';
    h += '<div class="ex-list">';
    list.slice(0, 200).forEach(function (t) {
      h += trailCard(t, near);
    });
    h += '</div>';
    body.innerHTML = h;
    body.scrollTop = 0;
    body.querySelectorAll('[data-sort]').forEach(function (el) { el.addEventListener('click', function () { exploreState.sort = el.getAttribute('data-sort'); renderExplore(); }); });
    body.querySelectorAll('[data-diff]').forEach(function (el) { el.addEventListener('click', function () { exploreState.diff = el.getAttribute('data-diff'); renderExplore(); }); });
    body.querySelectorAll('[data-trail]').forEach(function (el) { el.addEventListener('click', function () { E.openTrail(el.getAttribute('data-trail')); }); });
  }
  function diffRank(d) { return { Easy: 0, Moderate: 1, Hard: 2, Expert: 3 }[d] || 9; }
  function sortChips() {
    var opts = [['featured', 'Featured'], ['near', 'Nearest'], ['len', 'Longest'], ['asc', 'Most climb'], ['easy', 'Easiest']];
    return '<div class="chiprow">' + opts.map(function (o) {
      return '<button class="chip' + (exploreState.sort === o[0] ? ' on' : '') + '" data-sort="' + o[0] + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function diffChips() {
    var opts = [['all', 'All'], ['Easy', 'Easy'], ['Moderate', 'Moderate'], ['Hard', 'Hard'], ['Expert', 'Expert']];
    return opts.map(function (o) {
      var col = o[0] === 'all' ? '' : ' style="--c:' + App.Catalog.diffColor(o[0]) + '"';
      return '<button class="chip dchip' + (exploreState.diff === o[0] ? ' on' : '') + '"' + col + ' data-diff="' + o[0] + '">' + o[1] + '</button>';
    }).join('');
  }
  function trailCard(t, near) {
    var dkm = near ? App.Catalog.approxKm(near, t.center) : null;
    var away = dkm != null ? (dkm < 1 ? Math.round(dkm * 1000) + ' m' : dkm.toFixed(dkm < 100 ? 1 : 0) + ' km') + ' away' : '';
    return '<button class="tcard" data-trail="' + esc(t.id) + '">' +
      '<div class="tcard-spark">' + sparkline(t, 88, 40) + '</div>' +
      '<div class="tcard-main">' +
      '<div class="tcard-name">' + (t.featured ? '<span class="star">★</span>' : '') + esc(t.name) + '</div>' +
      '<div class="tcard-meta"><span class="dpill" style="background:' + App.Catalog.diffColor(t.diff) + '">' + t.diff + '</span>' +
      '<span>' + App.Units.dist(t.len) + '</span><span>↑ ' + App.Units.gain(t.asc) + '</span>' +
      '<span>' + App.Catalog.typeLabel(t.type) + '</span></div>' +
      '<div class="tcard-sub">' + (t.near ? 'near ' + esc(t.near) : '') + (away ? ' · ' + away : '') + ' · ~' + fmtHrs(t.hrs) + '</div>' +
      '</div><div class="tcard-go">›</div></button>';
  }

  // ---- Trail detail ------------------------------------------------------
  function renderDetail(t) {
    $('panel-title').textContent = t.name.length > 30 ? t.name.slice(0, 29) + '…' : t.name;
    var body = $('panel-body');
    var width = Math.max(260, body.clientWidth - 28);
    var h = '';
    h += '<div class="dt-head">';
    h += '<div class="dt-title">' + (t.featured ? '<span class="star">★</span>' : '') + esc(t.name) + '</div>';
    if (t.name_hy) h += '<div class="dt-hy">' + esc(t.name_hy) + '</div>';
    h += '<div class="dt-chips"><span class="dpill" style="background:' + App.Catalog.diffColor(t.diff) + '">' + t.diff + '</span>' +
      '<span class="chip2">' + App.Catalog.typeLabel(t.type) + '</span>' +
      (t.near ? '<span class="chip2">near ' + esc(t.near) + '</span>' : '') + '</div>';
    h += '</div>';

    h += '<div class="dt-stats">' +
      stat(App.Units.dist(t.len), 'Length') +
      stat('↑ ' + App.Units.gain(t.asc), 'Ascent') +
      stat('↓ ' + App.Units.gain(t.desc), 'Descent') +
      stat('~' + fmtHrs(t.hrs), 'Est. time') +
      stat(App.Units.elev(t.emax), 'High point') +
      stat(App.Units.elev(t.emin), 'Low point') +
      '</div>';

    h += '<div class="dt-actions">' +
      '<button class="act primary" data-act="navigate">▶ Navigate</button>' +
      '<button class="act" data-act="show">Show on map</button>' +
      '<button class="act" data-act="gpx">Save GPX</button>' +
      '</div>';

    h += '<div class="dt-sec">Elevation profile</div>';
    h += '<div class="dt-profile" id="dt-profile">' + profileSVG(t, width, 168) + '</div>';
    h += '<div class="dt-prof-read" id="dt-prof-read"></div>';

    var meta = [];
    if (t.sac) meta.push(['SAC scale', t.sac.replace(/_/g, ' ')]);
    if (t.surface) meta.push(['Surface', t.surface.replace(/_/g, ' ')]);
    if (t.net) meta.push(['Network', t.net]);
    if (t.ref) meta.push(['Ref', t.ref]);
    if (meta.length) {
      h += '<div class="dt-sec">Details</div><div class="dt-meta">';
      meta.forEach(function (m) { h += '<div class="kv"><span>' + esc(m[0]) + '</span><b>' + esc(m[1]) + '</b></div>'; });
      h += '</div>';
    }
    if (t.desc_txt) h += '<div class="dt-sec">About</div><div class="dt-desc">' + esc(t.desc_txt) + '</div>';
    var safe = safeUrl(t.url);
    if (safe) h += '<div class="dt-desc"><a href="' + esc(safe) + '" target="_blank" rel="noopener">More info ›</a></div>';
    h += '<div class="dt-attr">Route data © OpenStreetMap contributors. Stats &amp; elevation computed from open DEM — verify on the ground.</div>';

    body.innerHTML = h;
    body.scrollTop = 0;
    body.querySelectorAll('[data-act]').forEach(function (el) { el.addEventListener('click', function () { detailAction(el.getAttribute('data-act'), t); }); });
    wireProfile(t);
    App.selectTrailOnMap(map, t, false);
  }
  function detailAction(act, t) {
    if (act === 'show') { App.fitBbox(map, t.bbox); App.selectTrailOnMap(map, t, false); closePanel(); }
    else if (act === 'gpx') exportTrailGpx(t);
    else if (act === 'navigate') { closePanel(); E.startNav(t); }
  }
  function exportTrailGpx(t) {
    var track = { name: t.name, points: t.pts.map(function (p, i) { return { lon: p[0], lat: p[1], ele: t.profile[i] }; }) };
    App.downloadText(slug(t.name) + '.gpx', App.gpx.exportTrack(track));
  }

  // ---- elevation profile SVG --------------------------------------------
  function profileGeom(t, W, H) {
    var pad = { l: 2, r: 2, t: 8, b: 2 };
    var prof = t.profile, n = prof.length;
    var vals = prof.map(function (e) { return e == null ? null : e; });
    var lo = Math.min.apply(null, vals.filter(function (v) { return v != null; }));
    var hi = Math.max.apply(null, vals.filter(function (v) { return v != null; }));
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    var span = Math.max(40, hi - lo);
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    function X(i) { return pad.l + (n <= 1 ? 0 : i / (n - 1) * iw); }
    function Y(e) { return pad.t + ih - ((e - lo) / span) * ih; }
    return { X: X, Y: Y, lo: lo, hi: hi, n: n, prof: prof, iw: iw, ih: ih, pad: pad };
  }
  function profileSVG(t, W, H) {
    var g = profileGeom(t, W, H), col = App.Catalog.diffColor(t.diff);
    var d = '', area = '', started = false, lastY = g.Y(g.lo);
    for (var i = 0; i < g.n; i++) {
      var e = g.prof[i]; if (e == null) continue;
      var x = g.X(i), y = g.Y(e);
      d += (started ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      if (!started) area += 'M' + x.toFixed(1) + ' ' + (g.pad.t + g.ih).toFixed(1) + ' L' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      else area += 'L' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      started = true; lastY = y;
    }
    area += 'L' + g.X(g.n - 1).toFixed(1) + ' ' + (g.pad.t + g.ih).toFixed(1) + ' Z';
    var gid = 'pg' + Math.floor(g.hi);
    return '<svg class="prof-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="' + gid + '" x1="0" x2="0" y1="0" y2="1">' +
      '<stop offset="0" stop-color="' + col + '" stop-opacity="0.40"/><stop offset="1" stop-color="' + col + '" stop-opacity="0.05"/>' +
      '</linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#' + gid + ')"/>' +
      '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<line class="prof-cursor" x1="-9" y1="0" x2="-9" y2="' + H + '" stroke="#222" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>' +
      '<circle class="prof-dot" r="4" cx="-9" cy="0" fill="' + col + '" stroke="#fff" stroke-width="1.5" opacity="0"/>' +
      '<text class="prof-hi" x="4" y="12">' + App.Units.elev(g.hi) + '</text>' +
      '<text class="prof-lo" x="4" y="' + (H - 4) + '">' + App.Units.elev(g.lo) + '</text>' +
      '</svg>';
  }
  function wireProfile(t) {
    var wrap = $('dt-profile'); if (!wrap) return;
    var svg = wrap.querySelector('svg'), cursor = svg.querySelector('.prof-cursor'), dot = svg.querySelector('.prof-dot');
    var read = $('dt-prof-read');
    var W = svg.viewBox.baseVal.width, H = svg.viewBox.baseVal.height;
    var g = profileGeom(t, W, H);
    function at(clientX) {
      var rect = svg.getBoundingClientRect();
      var fx = (clientX - rect.left) / rect.width * W;
      var i = Math.max(0, Math.min(g.n - 1, Math.round((fx - g.pad.l) / g.iw * (g.n - 1))));
      var e = g.prof[i]; if (e == null) return;
      var x = g.X(i), y = g.Y(e);
      cursor.setAttribute('x1', x); cursor.setAttribute('x2', x); cursor.setAttribute('opacity', '0.5');
      dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.setAttribute('opacity', '1');
      var distM = (i / (g.n - 1)) * t.len;
      read.textContent = App.Units.dist(distM) + '  ·  ' + App.Units.elev(e);
      read.style.opacity = '1';
      App.setData(map, 'navpos', App.fc([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: t.pts[i] } }]));
    }
    function clearCur() { cursor.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); read.style.opacity = '0.55'; if (!nav) App.setData(map, 'navpos', App.fc([])); }
    svg.addEventListener('pointermove', function (e) { at(e.clientX); });
    svg.addEventListener('pointerdown', function (e) { at(e.clientX); });
    svg.addEventListener('pointerleave', clearCur);
    read.textContent = 'Tap the profile to read distance & elevation';
    read.style.opacity = '0.55';
  }
  // sparkline for list cards (tiny, no labels/interaction)
  function sparkline(t, W, H) {
    var g = profileGeom(t, W, H), col = App.Catalog.diffColor(t.diff), d = '', s = false;
    for (var i = 0; i < g.n; i += Math.max(1, Math.floor(g.n / 36))) {
      var e = g.prof[i]; if (e == null) continue;
      d += (s ? 'L' : 'M') + g.X(i).toFixed(1) + ' ' + g.Y(e).toFixed(1) + ' '; s = true;
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" preserveAspectRatio="none">' +
      '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2"/></svg>';
  }

  // ====================================================================== //
  //  NAVIGATION (follow mode + off-route alert)
  // ====================================================================== //
  function wireNav() {
    $('nav-exit').addEventListener('click', function () { E.stopNav(); });
    $('nav-recenter').addEventListener('click', function () { if (nav) nav.recenter = true; try { App.geolocate.trigger(); } catch (e) {} });
  }
  E.startNav = function (t) {
    nav = { trail: t, watch: null, offSince: 0, recenter: true, lastIdx: 0 };
    App.selectTrailOnMap(map, t);
    $('navbar').classList.add('open');
    $('nav-name').textContent = t.name;
    $('nav-sub').textContent = 'Locating…';
    document.body.classList.add('navigating');
    if (!navigator.geolocation) { $('nav-sub').textContent = 'GPS unavailable'; return; }
    try { App.geolocate.trigger(); } catch (e) {}
    nav.watch = navigator.geolocation.watchPosition(onNavFix, function () {}, { enableHighAccuracy: true, maximumAge: 1500, timeout: 20000 });
  };
  E.stopNav = function () {
    if (nav && nav.watch != null) navigator.geolocation.clearWatch(nav.watch);
    nav = null;
    $('navbar').classList.remove('open');
    document.body.classList.remove('navigating');
    App.setData(map, 'navpos', App.fc([]));
  };
  function onNavFix(pos) {
    if (!nav) return;
    var p = [pos.coords.longitude, pos.coords.latitude];
    var pr = nearestOnTrail(p, nav.trail);
    App.setData(map, 'navpos', App.fc([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: nav.trail.pts[pr.idx] } }]));
    var remain = (1 - pr.idx / (nav.trail.pts.length - 1)) * nav.trail.len;
    var off = pr.distM;
    var ele = nav.trail.profile[pr.idx];
    $('nav-sub').innerHTML = (off > 45 ? '<b class="off">⚠ ' + Math.round(off) + ' m off route</b> · ' : '') +
      App.Units.dist(remain) + ' to end · ' + App.Units.elev(ele);
    // off-route alert (debounced, buzz once)
    if (off > 60) {
      if (!nav.offSince) { nav.offSince = Date.now(); buzz(); App.toast && App.toast('Off route — ' + Math.round(off) + ' m from the trail'); }
    } else { nav.offSince = 0; }
    if (nav.recenter) { map.easeTo({ center: p, zoom: Math.max(map.getZoom(), 14.5), duration: 600 }); nav.recenter = false; }
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) {} }

  // nearest point on the (resampled) trail polyline to p=[lon,lat]
  function nearestOnTrail(p, t) {
    var best = { idx: 0, distM: Infinity };
    var pts = t.pts;
    for (var i = 0; i < pts.length; i++) {
      var d = approxM(p, pts[i]);
      if (d < best.distM) { best.distM = d; best.idx = i; }
    }
    return best;
  }
  function approxM(a, b) {
    var dx = (a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180) * 111320, dy = (a[1] - b[1]) * 111320;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // ---- helpers -----------------------------------------------------------
  function stat(v, l) { return '<div class="st"><div class="st-v">' + v + '</div><div class="st-l">' + l + '</div></div>'; }
  function fmtHrs(h) { if (h == null) return '–'; if (h < 1) return Math.round(h * 60) + ' min'; var H = Math.floor(h), m = Math.round((h - H) * 60); return H + 'h' + (m ? ' ' + m + 'm' : ''); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function safeUrl(u) { return (typeof u === 'string' && /^https?:\/\//i.test(u)) ? u : null; }
  function slug(s) { return String(s || 'trail').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'trail'; }
})();
