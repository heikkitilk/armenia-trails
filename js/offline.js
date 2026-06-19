/*
 * offline.js — make the Armenia vector tiles available with no network.
 *
 * Strategy: the whole PMTiles archive is fetched ONCE (with a progress bar),
 * stored in the Cache API, and then read from an in-memory ArrayBuffer through a
 * custom pmtiles.js Source. This needs no HTTP range support and works fully
 * offline forever after the first download.
 */
window.App = window.App || {};
(function () {
  var PMTILES_FILE = 'armenia.pmtiles';
  var CACHE = 'armenia-tiles-v1';
  var KEY = 'armenia';

  // pmtiles.js Source backed by an in-memory ArrayBuffer.
  function BufferSource(buffer, key) { this._buf = buffer; this._key = key; }
  BufferSource.prototype.getKey = function () { return this._key; };
  BufferSource.prototype.getBytes = function (offset, length) {
    return Promise.resolve({ data: this._buf.slice(offset, offset + length) });
  };

  function openCache() {
    return ('caches' in window) ? caches.open(CACHE) : Promise.resolve(null);
  }

  App.isMapCached = function () {
    return openCache().then(function (c) {
      return c ? c.match(PMTILES_FILE).then(function (r) { return !!r; }) : false;
    });
  };

  function fromCache() {
    return openCache().then(function (c) {
      if (!c) return null;
      return c.match(PMTILES_FILE).then(function (r) { return r ? r.arrayBuffer() : null; });
    });
  }

  function cachePut(buf) {
    return openCache().then(function (c) {
      if (!c) return;
      return c.put(PMTILES_FILE, new Response(buf, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.byteLength) }
      }));
    });
  }

  // Download the archive with progress, persist to cache, resolve the ArrayBuffer.
  function download(onProgress) {
    return fetch(PMTILES_FILE).then(function (resp) {
      if (!resp.ok) throw new Error('Map download failed: HTTP ' + resp.status);
      var total = parseInt(resp.headers.get('Content-Length') || '0', 10);
      if (!resp.body || !resp.body.getReader) {
        return resp.arrayBuffer().then(function (buf) {
          return cachePut(buf).then(function () { return buf; });
        });
      }
      var reader = resp.body.getReader();
      var chunks = [], received = 0;
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) return;
          chunks.push(res.value);
          received += res.value.length;
          if (onProgress) onProgress(received, total);
          return pump();
        });
      }
      return pump().then(function () {
        return new Blob(chunks).arrayBuffer().then(function (buf) {
          return cachePut(buf).then(function () { return buf; });
        });
      });
    });
  }

  // Register a pmtiles archive under a key, returning the archive.
  function register(buf, key) {
    if (!App._pmProtocol) {
      App._pmProtocol = new pmtiles.Protocol();
      maplibregl.addProtocol('pmtiles', App._pmProtocol.tile);
    }
    var archive = new pmtiles.PMTiles(new BufferSource(buf, key));
    App._pmProtocol.add(archive);
    return archive;
  }
  App._registerBuffer = register;

  /*
   * Ensure the base map is available.
   *  opts.onProgress(received, total) — download progress
   *  opts.allowDownload (default true) — if false and not cached, resolves null
   * Resolves { archive, key, bytes } or null.
   */
  App.loadOfflineMap = function (opts) {
    opts = opts || {};
    return fromCache().then(function (buf) {
      if (buf) return buf;
      if (opts.allowDownload === false) return null;
      return download(opts.onProgress);
    }).then(function (buf) {
      if (!buf) return null;
      return { archive: register(buf, KEY), key: KEY, bytes: buf.byteLength };
    });
  };

  App.clearOfflineMap = function () {
    return openCache().then(function (c) { return c ? c.delete(PMTILES_FILE) : null; });
  };
})();
