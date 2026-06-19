/*
 * storage.js — offline persistence for tracks & waypoints (IndexedDB) plus
 * small localStorage helpers for app state (last map view, settings).
 */
window.App = window.App || {};
(function () {
  var DB = 'armenia-hiking', VER = 1, _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (res, rej) {
      var rq = indexedDB.open(DB, VER);
      rq.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('waypoints')) db.createObjectStore('waypoints', { keyPath: 'id' });
      };
      rq.onsuccess = function () { _db = rq.result; res(_db); };
      rq.onerror = function () { rej(rq.error); };
    });
  }
  function os(store, mode) {
    return open().then(function (db) { return db.transaction(store, mode).objectStore(store); });
  }
  function reqP(r) {
    return new Promise(function (res, rej) {
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }

  App.store = {
    put: function (store, obj) { return os(store, 'readwrite').then(function (s) { return reqP(s.put(obj)); }); },
    get: function (store, id) { return os(store, 'readonly').then(function (s) { return reqP(s.get(id)); }); },
    all: function (store) { return os(store, 'readonly').then(function (s) { return reqP(s.getAll()); }); },
    del: function (store, id) { return os(store, 'readwrite').then(function (s) { return reqP(s.delete(id)); }); }
  };

  App.uid = function () {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  };

  // ---- lightweight app-state (localStorage) ----
  App.state = {
    saveView: function (v) {
      try { localStorage.setItem('av.view', JSON.stringify(v)); } catch (e) {}
    },
    loadView: function () {
      try { return JSON.parse(localStorage.getItem('av.view') || 'null'); } catch (e) { return null; }
    },
    set: function (k, v) { try { localStorage.setItem('av.' + k, JSON.stringify(v)); } catch (e) {} },
    get: function (k, dflt) {
      try { var x = localStorage.getItem('av.' + k); return x == null ? dflt : JSON.parse(x); } catch (e) { return dflt; }
    }
  };
})();
