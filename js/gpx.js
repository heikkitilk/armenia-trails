/*
 * gpx.js — import & export GPX 1.1 (tracks + waypoints).
 *   App.gpx.exportData(tracks, waypoints) -> string
 *   App.gpx.exportTrack(track)            -> string
 *   App.gpx.parse(text) -> { tracks:[...], waypoints:[...] }
 *
 * Track shape used across the app:
 *   { id, name, createdAt, points:[{lon,lat,ele,t}], distance, duration, ascent, descent }
 * Waypoint shape:
 *   { id, name, lon, lat, ele, createdAt, note }
 */
window.App = window.App || {};
(function () {
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function iso(t) {
    if (!t) return null;
    try { return new Date(t).toISOString(); } catch (e) { return null; }
  }

  function wptXml(w) {
    var s = '  <wpt lat="' + w.lat + '" lon="' + w.lon + '">\n';
    if (w.ele != null) s += '    <ele>' + w.ele + '</ele>\n';
    s += '    <name>' + esc(w.name || 'Waypoint') + '</name>\n';
    if (w.note) s += '    <desc>' + esc(w.note) + '</desc>\n';
    s += '  </wpt>\n';
    return s;
  }
  function trkXml(t) {
    var s = '  <trk>\n    <name>' + esc(t.name || 'Track') + '</name>\n    <trkseg>\n';
    (t.points || []).forEach(function (p) {
      s += '      <trkpt lat="' + p.lat + '" lon="' + p.lon + '">';
      if (p.ele != null) s += '<ele>' + p.ele + '</ele>';
      var tm = iso(p.t); if (tm) s += '<time>' + tm + '</time>';
      s += '</trkpt>\n';
    });
    s += '    </trkseg>\n  </trk>\n';
    return s;
  }

  function header() {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Armenia Trails" ' +
      'xmlns="http://www.topografix.com/GPX/1/1" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n';
  }

  App.gpx = {
    exportData: function (tracks, waypoints) {
      var s = header();
      (waypoints || []).forEach(function (w) { s += wptXml(w); });
      (tracks || []).forEach(function (t) { s += trkXml(t); });
      return s + '</gpx>\n';
    },
    exportTrack: function (t) {
      return header() + trkXml(t) + '</gpx>\n';
    },
    parse: function (text) {
      var doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid GPX file');
      var out = { tracks: [], waypoints: [] };

      var wpts = doc.getElementsByTagName('wpt');
      for (var i = 0; i < wpts.length; i++) {
        var w = wpts[i];
        out.waypoints.push({
          id: App.uid(),
          lat: parseFloat(w.getAttribute('lat')),
          lon: parseFloat(w.getAttribute('lon')),
          ele: num(child(w, 'ele')),
          name: txt(child(w, 'name')) || 'Imported waypoint',
          note: txt(child(w, 'desc')) || '',
          createdAt: Date.now()
        });
      }

      var trks = doc.getElementsByTagName('trk');
      for (var j = 0; j < trks.length; j++) {
        var trk = trks[j];
        var pts = [];
        var trkpts = trk.getElementsByTagName('trkpt');
        for (var k = 0; k < trkpts.length; k++) {
          var p = trkpts[k];
          pts.push({
            lat: parseFloat(p.getAttribute('lat')),
            lon: parseFloat(p.getAttribute('lon')),
            ele: num(child(p, 'ele')),
            t: time(child(p, 'time'))
          });
        }
        if (!pts.length) continue;
        var name = txt(child(trk, 'name')) || 'Imported track';
        out.tracks.push(App.stats.finalize({
          id: App.uid(), name: name, createdAt: Date.now(), points: pts
        }));
      }
      // routes (rte) treated as tracks
      var rtes = doc.getElementsByTagName('rte');
      for (var r = 0; r < rtes.length; r++) {
        var rte = rtes[r], rpts = [];
        var rpt = rte.getElementsByTagName('rtept');
        for (var m = 0; m < rpt.length; m++) {
          rpts.push({ lat: parseFloat(rpt[m].getAttribute('lat')), lon: parseFloat(rpt[m].getAttribute('lon')), ele: num(child(rpt[m], 'ele')), t: null });
        }
        if (rpts.length) out.tracks.push(App.stats.finalize({ id: App.uid(), name: txt(child(rte, 'name')) || 'Imported route', createdAt: Date.now(), points: rpts }));
      }
      return out;
    }
  };

  function child(el, tag) { var n = el.getElementsByTagName(tag); return n.length ? n[0] : null; }
  function txt(el) { return el ? (el.textContent || '').trim() : ''; }
  function num(el) { var t = txt(el); return t === '' ? null : parseFloat(t); }
  function time(el) { var t = txt(el); if (!t) return null; var d = Date.parse(t); return isNaN(d) ? null : d; }
})();
