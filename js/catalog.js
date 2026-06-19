/*
 * catalog.js — the offline TRAIL CATALOG + SEARCH data layer.
 *
 * Loads the build-time artifacts (data/trails.json, data/search.json), and exposes:
 *   App.Catalog.load()                     -> Promise (resilient: empty on failure)
 *   App.Catalog.trails                     -> [trail, …]
 *   App.Catalog.byId(id)                   -> trail | null
 *   App.Catalog.search(query, near)        -> ranked [result, …]
 *   App.Catalog.featured()                 -> featured trails
 *   App.Catalog.geojson()                  -> FeatureCollection of all trail lines
 *   App.Units.dist / .elev / .gain         -> unit-aware strings
 *   App.Catalog.diffColor(d) / .typeLabel(t) / .kindIcon(k) / .kindLabel(k)
 *
 * A "trail" = { id,name,name_hy,len,asc,desc,emin,emax,type,diff,hrs,bbox,center,
 *               near,net,ref,sym,surface,sac,desc_txt,url,pts:[[lon,lat]…],profile:[m…],featured }
 */
window.App = window.App || {};
(function () {
  var C = { trails: [], _byId: {}, _search: [], loaded: false };

  C.load = function () {
    if (C.loaded) return Promise.resolve(C);
    return Promise.all([
      fetch('data/trails.json').then(okJson).catch(function () { return null; }),
      fetch('data/search.json').then(okJson).catch(function () { return null; })
    ]).then(function (r) {
      var t = r[0], s = r[1];
      C.trails = (t && t.trails) ? t.trails : [];
      C._byId = {};
      C.trails.forEach(function (x) { C._byId[x.id] = x; });
      C._search = (s && s.items) ? s.items : [];
      C._search.forEach(function (x) { x._norm = norm(x.n); });
      C.loaded = true;
      return C;
    });
  };
  function okJson(resp) { if (!resp.ok) throw new Error('HTTP ' + resp.status); return resp.json(); }

  C.byId = function (id) { return C._byId[id] || null; };
  C.featured = function () { return C.trails.filter(function (t) { return t.featured; }); };

  // ---- search ------------------------------------------------------------
  // Diacritic-insensitive, case-insensitive normalisation (Latin + Armenian kept).
  function norm(s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[`'’.,()\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  C.norm = norm;

  /* Rank: exact > prefix > word-prefix > substring; trails/peaks/towns boosted;
     proximity to `near` ([lon,lat]) breaks ties. Returns up to `limit` results. */
  C.search = function (query, near, limit) {
    var q = norm(query);
    if (!q) return [];
    limit = limit || 24;
    var out = [];
    for (var i = 0; i < C._search.length; i++) {
      var it = C._search[i], n = it._norm, idx = n.indexOf(q), sc;
      if (idx < 0) continue;
      if (n === q) sc = 100;
      else if (idx === 0) sc = 80;
      else if (n.indexOf(' ' + q) >= 0) sc = 60;     // word-start
      else sc = 40 - Math.min(20, idx);              // earlier substring = better
      sc += typeBoost(it.t);
      var d = null;
      if (near && it.c) { d = approxKm(near, it.c); sc -= Math.min(8, d / 40); }
      out.push({ it: it, sc: sc, d: d });
    }
    out.sort(function (a, b) { return b.sc - a.sc || (a.d || 1e9) - (b.d || 1e9); });
    return out.slice(0, limit).map(function (r) {
      return { n: r.it.n, t: r.it.t, c: r.it.c, id: r.it.id, e: r.it.e, meta: r.it.meta, dkm: r.d };
    });
  };
  function typeBoost(t) {
    return t === 'trail' ? 14 : t === 'town' ? 10 : t === 'peak' ? 6 :
      t === 'monastery' ? 6 : t === 'village' ? 3 : 0;
  }
  function approxKm(a, b) {
    var dx = (a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180) * 111, dy = (a[1] - b[1]) * 111;
    return Math.sqrt(dx * dx + dy * dy);
  }
  C.approxKm = approxKm;

  // ---- map geometry ------------------------------------------------------
  C.geojson = function () {
    return {
      type: 'FeatureCollection',
      features: C.trails.map(function (t) {
        return {
          type: 'Feature',
          properties: { id: t.id, name: t.name, diff: t.diff, featured: t.featured ? 1 : 0 },
          geometry: { type: 'LineString', coordinates: t.pts }
        };
      })
    };
  };
  C.lineFor = function (t) {
    return { type: 'Feature', properties: { id: t.id, name: t.name },
      geometry: { type: 'LineString', coordinates: t.pts } };
  };

  // ---- presentation ------------------------------------------------------
  var DIFF = { Easy: '#2e8b57', Moderate: '#1f6feb', Hard: '#e8820c', Expert: '#d6322b' };
  C.diffColor = function (d) { return DIFF[d] || '#666'; };
  C.typeLabel = function (t) {
    return t === 'loop' ? 'Loop' : t === 'out-and-back' ? 'Out & back' : 'Point to point';
  };
  var KIND = {
    trail: ['🥾', 'Trail'], peak: ['▲', 'Peak'], town: ['◉', 'Town'], village: ['○', 'Village'],
    spring: ['💧', 'Spring'], monastery: ['⛪', 'Monastery'], viewpoint: ['👁', 'Viewpoint'],
    waterfall: ['🌊', 'Waterfall'], pass: ['⛰', 'Mountain pass'], hut: ['🏠', 'Hut/shelter']
  };
  C.kindIcon = function (k) { return (KIND[k] || ['📍'])[0]; };
  C.kindLabel = function (k) { return (KIND[k] || ['Place'])[1] || 'Place'; };

  App.Catalog = C;

  // ---- units -------------------------------------------------------------
  function imperial() { return App.state.get('units', 'metric') === 'imperial'; }
  App.Units = {
    isImperial: imperial,
    dist: function (m) {
      if (imperial()) { var mi = m / 1609.344; return (mi < 0.1 ? Math.round(m / 0.3048) + ' ft' : mi.toFixed(mi < 10 ? 1 : 0) + ' mi'); }
      return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
    },
    elev: function (m) {
      if (m == null) return '–';
      return imperial() ? Math.round(m / 0.3048) + ' ft' : Math.round(m) + ' m';
    },
    gain: function (m) { return App.Units.elev(m); },
    speed: function () { return imperial() ? 'mph' : 'km/h'; }
  };
})();
