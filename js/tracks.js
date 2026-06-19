/*
 * tracks.js — GPS track recording + track statistics.
 *   App.stats.haversine(a,b) -> metres            (a,b = {lon,lat})
 *   App.stats.finalize(track) -> track            (adds distance/duration/ascent/descent)
 *   App.Recorder.start({onUpdate,onError}) / .stop() / .active
 */
window.App = window.App || {};
(function () {
  var R = 6371008.8; // mean earth radius (m)
  function rad(d) { return d * Math.PI / 180; }

  App.stats = {
    haversine: function (a, b) {
      var dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
      var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
    },
    finalize: function (track) {
      var pts = track.points || [], dist = 0, ascent = 0, descent = 0;
      var ELE_NOISE = 3; // metres — ignore sub-3m wobble
      var lastEle = null;
      for (var i = 0; i < pts.length; i++) {
        if (i > 0) dist += App.stats.haversine(pts[i - 1], pts[i]);
        var e = pts[i].ele;
        if (e != null) {
          if (lastEle == null) lastEle = e;
          else {
            var d = e - lastEle;
            if (Math.abs(d) >= ELE_NOISE) { if (d > 0) ascent += d; else descent += -d; lastEle = e; }
          }
        }
      }
      var t0 = pts.length ? pts[0].t : null, t1 = pts.length ? pts[pts.length - 1].t : null;
      track.distance = dist;                       // metres
      track.duration = (t0 && t1) ? (t1 - t0) : 0; // ms
      track.ascent = Math.round(ascent);
      track.descent = Math.round(descent);
      return track;
    }
  };

  App.Recorder = {
    active: false,
    points: [],
    _watch: null,
    _cbs: null,

    start: function (cbs) {
      if (this.active) return;
      if (!navigator.geolocation) { if (cbs && cbs.onError) cbs.onError(new Error('Geolocation not available')); return; }
      this.active = true;
      this.points = [];
      this._cbs = cbs || {};
      var self = this;
      this._watch = navigator.geolocation.watchPosition(
        function (pos) {
          var c = pos.coords;
          // drop very inaccurate fixes once we already have a fix
          if (self.points.length && c.accuracy != null && c.accuracy > 50) return;
          var p = {
            lon: c.longitude, lat: c.latitude,
            ele: (c.altitude != null && !isNaN(c.altitude)) ? Math.round(c.altitude * 10) / 10 : null,
            t: pos.timestamp || Date.now(),
            acc: c.accuracy
          };
          var last = self.points[self.points.length - 1];
          // skip near-duplicate fixes (< 2 m) to keep tracks tidy
          if (last && App.stats.haversine(last, p) < 2 && p.ele == null) return;
          self.points.push(p);
          var t = App.stats.finalize({ points: self.points });
          if (self._cbs.onUpdate) self._cbs.onUpdate(t, self.points);
        },
        function (err) { if (self._cbs.onError) self._cbs.onError(err); },
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
      );
    },

    stop: function () {
      if (!this.active) return null;
      this.active = false;
      if (this._watch != null) navigator.geolocation.clearWatch(this._watch);
      this._watch = null;
      var track = App.stats.finalize({
        id: App.uid(),
        name: 'Hike ' + new Date().toLocaleString(),
        createdAt: Date.now(),
        points: this.points.slice()
      });
      return track;
    }
  };
})();
