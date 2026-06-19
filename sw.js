/*
 * sw.js — service worker. Precaches the app shell + libraries so the UI loads
 * with no network, and runtime-caches glyph fonts as they are requested.
 * The big armenia.pmtiles file is intentionally NOT handled here — offline.js
 * stores it in its own Cache ('armenia-tiles-*') with a download progress UI.
 */
var SHELL = 'armenia-shell-v6';
var PRECACHE = [
  './', 'index.html', 'manifest.webmanifest',
  'css/style.css',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/pmtiles.js', 'vendor/maplibre-contour.js',
  'js/style.js', 'js/storage.js', 'js/tracks.js', 'js/gpx.js', 'js/catalog.js',
  'js/offline.js', 'js/map.js', 'js/router.js', 'js/explore.js', 'js/app.js',
  'data/trails.json', 'data/search.json', 'data/graph.json', 'dem/flat.png'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then(function (c) {
    // App shell: add individually so one 404 can't break the whole install.
    var shell = Promise.all(PRECACHE.map(function (u) { return c.add(u).catch(function () {}); }));
    // DEM tiles: precache the whole list so hillshade + contours work offline
    // across the entire country, not just areas already panned to.
    var dem = fetch('dem/manifest.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (man) {
      if (!man || !man.tiles) return;
      return Promise.all(['dem/manifest.json'].concat(man.tiles).map(function (u) { return c.add(u).catch(function () {}); }));
    }).catch(function () {});
    // Glyph fonts: precache every range so labels render offline everywhere.
    var fonts = fetch('fonts/manifest.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (man) {
      if (!man || !man.files) return;
      return Promise.all(['fonts/manifest.json'].concat(man.files).map(function (u) { return c.add(u).catch(function () {}); }));
    }).catch(function () {});
    return Promise.all([shell, dem, fonts]);
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL && k.indexOf('armenia-tiles') !== 0) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  // Never intercept the big tile archive — app code owns its cache.
  if (url.pathname.endsWith('.pmtiles')) return;

  // App-shell navigation: serve cached index.html when offline.
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then(function (r) { return r || fetch(req); }));
    return;
  }

  // Same-origin assets (vendor, js, css, glyph fonts, DEM tiles): cache-first.
  if (url.origin === location.origin) {
    // DEM tiles beyond Armenia's bundled coverage (the 3D-pitched horizon) → serve a
    // flat tile instead of a 404, so the console stays clean and the horizon is flat.
    var isDemTile = url.pathname.indexOf('/dem/') >= 0 && url.pathname.endsWith('.png') &&
      url.pathname.indexOf('flat.png') < 0;
    e.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (resp) {
          if (resp && resp.ok) {
            var copy = resp.clone();
            caches.open(SHELL).then(function (c) { c.put(req, copy); });
            return resp;
          }
          if (isDemTile) return caches.match('dem/flat.png').then(function (f) { return f || resp; });
          return resp;
        }).catch(function () {
          if (isDemTile) return caches.match('dem/flat.png');
          return cached;
        });
      })
    );
  }
});
