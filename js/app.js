/*
 * app.js — application orchestrator. Boots the offline map, wires the UI
 * (record, waypoints, GPX import/export, menu) and persists everything locally.
 */
window.App = window.App || {};
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var map = null, dropMode = false, routing = null;
  var hasTerrain = false;             // flipped on once terrain tiles are bundled
  var popup = null, searchMarker = null;

  document.addEventListener('DOMContentLoaded', boot);

  function boot() {
    registerSW();
    $('overlay-btn').addEventListener('click', startDownload);
    window.addEventListener('online', refreshDownloadBtn);
    window.addEventListener('offline', refreshDownloadBtn);
    App.isMapCached().then(function (cached) {
      if (cached) loadFromCache(); else showDownload();
    }).catch(showDownload);
  }

  // ---------- boot / map-data acquisition --------------------------------
  function showDownload() {
    $('overlay-title').textContent = 'Armenia Trails';
    $('overlay-text').textContent = 'One-time ~51 MB download. After that the entire country map — trails, peaks, springs, contours of terrain — works fully offline with no signal.';
    $('overlay-progress').style.display = 'none';
    $('overlay-btn').style.display = '';
    refreshDownloadBtn();
    $('overlay').style.display = 'flex';
  }
  function refreshDownloadBtn() {
    var b = $('overlay-btn');
    if (navigator.onLine) { b.disabled = false; b.textContent = 'Download offline map (~51 MB)'; }
    else { b.disabled = true; b.textContent = 'Offline — connect once to download'; }
  }
  function startDownload() {
    $('overlay-btn').disabled = true;
    $('overlay-progress').style.display = 'block';
    $('overlay-sub').textContent = 'Starting…';
    App.loadOfflineMap({ onProgress: onProgress })
      .then(function (res) { initMapApp(res); })
      .catch(function (e) { $('overlay-sub').textContent = 'Failed: ' + e.message; $('overlay-btn').disabled = false; });
  }
  function onProgress(recv, total) {
    var pct = total ? Math.round(recv / total * 100) : 0;
    $('overlay-bar').style.width = pct + '%';
    $('overlay-sub').textContent = fmtMB(recv) + (total ? ' / ' + fmtMB(total) : '') + '  (' + pct + '%)';
  }
  function loadFromCache() {
    $('overlay-title').textContent = 'Armenia Trails';
    $('overlay-text').textContent = 'Loading offline map…';
    $('overlay-progress').style.display = 'none';
    $('overlay-btn').style.display = 'none';
    $('overlay').style.display = 'flex';
    App.loadOfflineMap({ allowDownload: false })
      .then(function (res) { if (res) initMapApp(res); else showDownload(); })
      .catch(showDownload);
  }

  // ---------- map init ----------------------------------------------------
  function initMapApp(res) {
    detectTerrain().then(function (terrain) {
      hasTerrain = !!terrain;
      var view = App.state.loadView();
      var style = App.buildStyle({ pmtilesKey: res.key, glyphs: 'fonts/{fontstack}/{range}.pbf', terrain: terrain });
      map = App.initMap({
        container: 'map', style: style,
        center: view ? view.center : [44.95, 40.3],
        zoom: view ? view.zoom : 7
      });
      App.map = map;

      map.on('load', function () {
        App.addOverlays(map);
        renderSaved();
        wireUI();
        hideOverlay();
        App.Catalog.load().then(function () {
          App.Explore.init(map);
          if (App.state.get('terrain3d', false)) setTerrain3d(true);
          maybeOnboard();
        }).catch(function (e) { console.warn('catalog:', e && e.message); });
      });
      map.on('moveend', function () {
        App.state.saveView({ center: map.getCenter().toArray(), zoom: map.getZoom() });
      });
      map.on('error', function (e) { if (e && e.error) console.warn('map:', e.error.message || e.error); });
    });
  }

  // Detect bundled DEM tiles and set up maplibre-contour (hillshade + contours).
  function detectTerrain() {
    return fetch('dem/manifest.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (man) {
      if (!man || !window.mlcontour) return null;
      var dem = new mlcontour.DemSource({
        url: 'dem/{z}/{x}/{y}.png', encoding: man.encoding || 'terrarium',
        maxzoom: man.maxzoom || 10, worker: false
      });
      dem.setupMaplibre(maplibregl);
      App._dem = dem;
      return {
        maxzoom: man.maxzoom || 10,
        demTiles: [dem.sharedDemProtocolUrl],
        contourTiles: [dem.contourProtocolUrl({
          thresholds: { 9: [500, 2500], 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [25, 100], 14: [20, 100], 15: [10, 50] },
          elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours'
        })]
      };
    }).catch(function () { return null; });
  }
  function hideOverlay() { var o = $('overlay'); o.style.opacity = '0'; setTimeout(function () { o.style.display = 'none'; o.style.opacity = '1'; }, 350); }

  // First-run coach card (shown once).
  function maybeOnboard() {
    if (App.state.get('onboarded', false)) return;
    var el = $('onboard'); if (!el) return;
    el.classList.add('show');
    var go = $('onboard-go');
    if (go) go.addEventListener('click', function () { el.classList.remove('show'); App.state.set('onboarded', true); });
  }

  // ---------- render saved tracks / waypoints ----------------------------
  function renderSaved() {
    App.store.all('tracks').then(function (ts) {
      App._tracks = ts || [];
      App.setData(map, 'tracks', App.fc(App._tracks.map(function (t) { return App.lineFeature(t.points, { id: t.id, name: t.name }); })));
    });
    App.store.all('waypoints').then(function (ws) {
      App._waypoints = ws || [];
      App.setData(map, 'waypoints', App.fc(App._waypoints.map(function (w) { return App.pointFeature(w, { id: w.id, name: w.name }); })));
    });
  }

  // ---------- UI wiring ---------------------------------------------------
  function wireUI() {
    $('fab-record').addEventListener('click', toggleRecord);
    $('fab-waypoint').addEventListener('click', armWaypoint);
    $('fab-route').addEventListener('click', togglePlan);
    $('rb-undo').addEventListener('click', undoVia);
    $('rb-clear').addEventListener('click', clearVias);
    $('rb-save').addEventListener('click', saveRoute);
    $('rb-exit').addEventListener('click', exitPlan);
    $('menu-btn').addEventListener('click', openSheet);
    $('sheet-scrim').addEventListener('click', closeSheet);
    $('sheet-close').addEventListener('click', closeSheet);
    $('file-input').addEventListener('change', onFile);

    map.on('click', onMapClick);
    map.on('mouseenter', 'wp-dot', function () { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'wp-dot', function () { if (!dropMode) map.getCanvas().style.cursor = ''; });
  }

  function onMapClick(e) {
    if (routing) { addVia(e.lngLat); return; }
    if (dropMode) { dropWaypoint(e.lngLat); return; }
    // points first (waypoints, peaks, POIs)
    var feats = map.queryRenderedFeatures(e.point, { layers: presentLayers(['wp-dot', 'peak-dot', 'peak-label', 'poi']) });
    if (feats.length) {
      var f = feats[0], p = f.properties || {};
      if (f.layer.id === 'wp-dot') waypointPopup(e.lngLat, p);
      else infoPopup(e.lngLat, p, f.layer.id);
      return;
    }
    // then a named catalog trail line (with a small tap tolerance)
    var tl = presentLayers(['catalog-line']);
    if (tl.length) {
      var box = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
      var tf = map.queryRenderedFeatures(box, { layers: tl });
      if (tf.length && tf[0].properties && tf[0].properties.id) App.Explore.openTrail(tf[0].properties.id);
    }
  }
  function presentLayers(ids) { return ids.filter(function (id) { return map.getLayer(id); }); }

  // ---------- recording ---------------------------------------------------
  function toggleRecord() { if (routing) exitPlan(); App.Recorder.active ? stopRecord() : startRecord(); }
  function startRecord() {
    App.Recorder.start({
      onUpdate: function (t, points) { App.setData(map, 'rec', App.fc([App.lineFeature(points)])); updateStats(t); },
      onError: function (err) { toast('GPS: ' + (err.message || 'error')); }
    });
    $('fab-record').classList.add('recording');
    $('statsbar').style.display = 'flex';
    updateStats({ distance: 0, duration: 0, ascent: 0, descent: 0 });
    try { App.geolocate.trigger(); } catch (e) {}
  }
  function stopRecord() {
    var track = App.Recorder.stop();
    $('fab-record').classList.remove('recording');
    $('statsbar').style.display = 'none';
    App.setData(map, 'rec', App.fc([]));
    if (track && track.points.length > 1) {
      App.store.put('tracks', track).then(function () { renderSaved(); toast('Track saved · ' + fmtKm(track.distance)); });
    } else { toast('Track too short — discarded'); }
  }
  function updateStats(t) {
    $('st-dist').textContent = fmtKm(t.distance);
    $('st-time').textContent = fmtDur(t.duration);
    $('st-asc').textContent = '↑ ' + (t.ascent || 0) + ' m';
    $('st-desc').textContent = '↓ ' + (t.descent || 0) + ' m';
  }

  // ---------- waypoints ---------------------------------------------------
  function armWaypoint() {
    if (routing) exitPlan();
    dropMode = !dropMode;
    $('fab-waypoint').classList.toggle('active', dropMode);
    map.getCanvas().style.cursor = dropMode ? 'crosshair' : '';
    if (dropMode) toast('Tap the map to drop a waypoint');
  }
  function dropWaypoint(lngLat) {
    dropMode = false; $('fab-waypoint').classList.remove('active'); map.getCanvas().style.cursor = '';
    var name = window.prompt('Waypoint name:', 'Waypoint');
    if (name === null) return;
    var w = { id: App.uid(), name: name || 'Waypoint', lon: lngLat.lng, lat: lngLat.lat, ele: null, createdAt: Date.now() };
    App.store.put('waypoints', w).then(function () { renderSaved(); toast('Waypoint saved'); });
  }
  function waypointPopup(lngLat, props) {
    closePopup();
    var html = '<div class="pop"><strong>' + escapeHtml(props.name || 'Waypoint') + '</strong>' +
      '<button class="pop-del" data-id="' + escapeHtml(props.id) + '">Delete</button></div>';
    popup = new maplibregl.Popup({ closeButton: true, offset: 12 }).setLngLat(lngLat).setHTML(html).addTo(map);
    var el = popup.getElement().querySelector('.pop-del');
    if (el) el.addEventListener('click', function () {
      App.store.del('waypoints', this.getAttribute('data-id')).then(function () { renderSaved(); closePopup(); toast('Waypoint deleted'); });
    });
  }
  function infoPopup(lngLat, props, layerId) {
    closePopup();
    var name = props['name:latin'] || props['name:en'] || props.name || (layerId.indexOf('peak') === 0 ? 'Peak' : 'Point of interest');
    var sub = '';
    if (props.ele != null && props.ele !== '') sub = '<div class="pop-sub">' + Math.round(props.ele) + ' m</div>';
    else if (props.subclass) sub = '<div class="pop-sub">' + escapeHtml(String(props.subclass).replace(/_/g, ' ')) + '</div>';
    popup = new maplibregl.Popup({ closeButton: true, offset: 10 }).setLngLat(lngLat)
      .setHTML('<div class="pop"><strong>' + escapeHtml(name) + '</strong>' + sub + '</div>').addTo(map);
  }
  function closePopup() { if (popup) { popup.remove(); popup = null; } }

  // ---------- route planner ----------------------------------------------
  // Tap points; the router (router.js) snaps a trail-following path between
  // consecutive points using the offline graph. Legs with no on-network path
  // fall back to a dashed straight line.
  function togglePlan() {
    if (routing) { exitPlan(); return; }
    if (dropMode) armWaypoint();                 // cancel waypoint-drop mode
    if (App.Explore && App.Explore.stopNav) App.Explore.stopNav();
    if (App.Explore && App.Explore.close) App.Explore.close();   // dismiss explore/detail panel
    closePopup(); closeSheet();
    routing = { vias: [], legs: [], markers: [], totals: { len: 0, asc: 0, desc: 0, off: false } };
    $('fab-route').classList.add('active');
    $('routebar').classList.add('open');
    document.body.classList.add('planning');
    map.getCanvas().style.cursor = 'crosshair';
    $('rb-title').textContent = 'Plan a route';
    $('rb-stats').textContent = 'Loading trail network…';
    saveEnabled(false);
    App.Router.load()
      .then(function () { if (routing) updateRouteStats(); })
      .catch(function (e) { if (routing) $('rb-stats').textContent = 'Routing data unavailable'; console.warn('router:', e && e.message); });
  }
  function exitPlan() {
    routing = null;
    $('fab-route').classList.remove('active');
    $('routebar').classList.remove('open');
    document.body.classList.remove('planning');
    if (map) { map.getCanvas().style.cursor = ''; App.setData(map, 'routes', App.fc([])); App.setData(map, 'routepts', App.fc([])); }
  }
  function addVia(lngLat) {
    if (!routing) return;
    if (!App.Router.loaded()) { toast('Trail network still loading…'); return; }
    routing.vias.push({ lng: lngLat.lng, lat: lngLat.lat });
    recomputeRoute();
  }
  function undoVia() { if (routing && routing.vias.length) { routing.vias.pop(); recomputeRoute(); } }
  function clearVias() { if (routing) { routing.vias = []; recomputeRoute(); } }

  function recomputeRoute() {
    var vias = routing.vias, n = vias.length;
    // snap each via so its marker sits on the trail (within tolerance)
    var markers = vias.map(function (v, i) {
      var s = App.Router.snap(v.lng, v.lat);
      var on = s && s.distM <= 1500;
      return { lon: on ? s.lon : v.lng, lat: on ? s.lat : v.lat,
        role: i === 0 ? 'start' : (i === n - 1 && n > 1 ? 'end' : 'mid'), label: String(i + 1) };
    });
    var legs = [], totLen = 0, totAsc = 0, totDesc = 0, anyOff = false;
    for (var j = 1; j < n; j++) {
      var r = App.Router.route([vias[j - 1].lng, vias[j - 1].lat], [vias[j].lng, vias[j].lat]);
      if (r && r.ok && r.coords.length > 1) {
        legs.push({ coords: r.coords, off: false });
        totLen += r.lengthM; totAsc += r.ascM; totDesc += r.descM;
      } else {
        var a = markers[j - 1], b = markers[j];
        legs.push({ coords: [[a.lon, a.lat], [b.lon, b.lat]], off: true });
        totLen += haversineM(a.lon, a.lat, b.lon, b.lat); anyOff = true;
      }
    }
    routing.legs = legs; routing.markers = markers;
    routing.totals = { len: totLen, asc: totAsc, desc: totDesc, off: anyOff };
    App.setRouteLegs(map, legs);
    App.setRouteVias(map, markers);
    updateRouteStats();
  }

  function updateRouteStats() {
    var n = routing.vias.length, t = routing.totals, st = $('rb-stats');
    if (n === 0) { st.textContent = 'Tap the map to add points'; saveEnabled(false); return; }
    if (n === 1) { st.textContent = 'Tap again to add the next point'; saveEnabled(false); return; }
    var hrs = t.len / 1000 / 4.5 + t.asc / 600;
    var d = App.Units ? App.Units.dist(t.len) : fmtKm(t.len);
    var up = App.Units ? App.Units.gain(t.asc) : (Math.round(t.asc) + ' m');
    st.innerHTML = d + ' · ↑ ' + up + ' · ~' + fmtHrs(hrs) +
      (t.off ? ' · <span class="rb-off">⚠ some legs off-trail</span>' : '');
    saveEnabled(true);
  }
  function saveEnabled(on) { var b = $('rb-save'); if (b) { b.disabled = !on; b.classList.toggle('disabled', !on); } }

  function saveRoute() {
    if (!routing || routing.vias.length < 2) return;
    var pts = [];
    routing.legs.forEach(function (lg) {
      lg.coords.forEach(function (c, i) { if (pts.length && i === 0) return; pts.push({ lon: c[0], lat: c[1], ele: null }); });
    });
    if (pts.length < 2) { toast('Route too short to save'); return; }
    var t = routing.totals;
    var track = { id: App.uid(), name: 'Planned route ' + dateStamp(), createdAt: Date.now(),
      points: pts, distance: Math.round(t.len), duration: 0, ascent: Math.round(t.asc), descent: Math.round(t.desc) };
    App.store.put('tracks', track).then(function () {
      exitPlan(); renderSaved();
      toast('Route saved to My tracks · ' + fmtKm(t.len) + ' — export GPX from the menu');
    });
  }
  function fmtHrs(h) { if (h == null) return '–'; if (h < 1) return Math.round(h * 60) + ' min'; var H = Math.floor(h), m = Math.round((h - H) * 60); return H + 'h' + (m ? ' ' + m + 'm' : ''); }
  function haversineM(aLon, aLat, bLon, bLat) {
    var R = 6371008.8, p1 = aLat * Math.PI / 180, p2 = bLat * Math.PI / 180;
    var dp = (bLat - aLat) * Math.PI / 180, dl = (bLon - aLon) * Math.PI / 180;
    var x = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }

  // ---------- menu sheet --------------------------------------------------
  function openSheet() { buildSheet(); $('sheet').classList.add('open'); $('sheet-scrim').classList.add('open'); }
  function closeSheet() { $('sheet').classList.remove('open'); $('sheet-scrim').classList.remove('open'); }

  function buildSheet() {
    Promise.all([App.store.all('tracks'), App.store.all('waypoints'), App.isMapCached()]).then(function (r) {
      var tracks = r[0] || [], wps = r[1] || [];
      var body = $('sheet-body');
      var h = '';

      h += section('Trips');
      h += '<button class="row btn" data-act="import">Import GPX file</button>';
      h += '<button class="row btn" data-act="export">Export all as GPX</button>';

      h += section('My tracks (' + tracks.length + ')');
      if (!tracks.length) h += '<div class="muted">No recorded tracks yet. Tap the ● button to record a hike.</div>';
      tracks.slice().reverse().forEach(function (t) {
        h += '<div class="row item"><div class="item-main"><div class="item-title">' + escapeHtml(t.name) + '</div>' +
          '<div class="item-sub">' + fmtKm(t.distance) + ' · ' + fmtDur(t.duration) + ' · ↑' + (t.ascent || 0) + ' m</div></div>' +
          '<div class="item-actions">' +
          '<button class="mini" data-act="focus" data-id="' + t.id + '">View</button>' +
          '<button class="mini" data-act="track-export" data-id="' + t.id + '">GPX</button>' +
          '<button class="mini danger" data-act="track-del" data-id="' + t.id + '">Del</button></div></div>';
      });

      h += section('Waypoints (' + wps.length + ')');
      if (!wps.length) h += '<div class="muted">No waypoints. Tap the pin button, then tap the map.</div>';
      wps.slice().reverse().forEach(function (w) {
        h += '<div class="row item"><div class="item-main"><div class="item-title">' + escapeHtml(w.name) + '</div>' +
          '<div class="item-sub">' + w.lat.toFixed(4) + ', ' + w.lon.toFixed(4) + '</div></div>' +
          '<div class="item-actions">' +
          '<button class="mini" data-act="wp-focus" data-id="' + w.id + '">View</button>' +
          '<button class="mini danger" data-act="wp-del" data-id="' + w.id + '">Del</button></div></div>';
      });

      h += section('Map layers');
      h += layerToggle('trails', 'Named trails', !!(App.Catalog && App.Catalog.trails.length), trailsVisible());
      h += layerToggle('contours', 'Terrain contours', hasTerrain);
      h += layerToggle('hillshade', 'Hillshade relief', hasTerrain);
      h += prefToggle('terrain3d', '3D terrain', hasTerrain, App.state.get('terrain3d', false));

      h += section('Units');
      var units = App.state.get('units', 'metric');
      h += '<div class="seg" id="seg-units">' +
        '<button class="seg-btn' + (units === 'metric' ? ' on' : '') + '" data-units="metric">Metric · km, m</button>' +
        '<button class="seg-btn' + (units === 'imperial' ? ' on' : '') + '" data-units="imperial">Imperial · mi, ft</button></div>';

      h += section('Storage');
      h += '<div class="muted">Offline map: ' + (r[2] ? 'downloaded (~51 MB)' : 'not downloaded') + '</div>';
      h += '<button class="row btn danger" data-act="clear">Remove offline map</button>';

      h += section('About');
      h += '<div class="muted">Armenia Trails — offline topographic hiking map. Map data © OpenStreetMap contributors, © OpenMapTiles. Built with MapLibre + PMTiles.</div>';

      body.innerHTML = h;
      body.querySelectorAll('[data-act]').forEach(function (el) { el.addEventListener('click', onSheetAction); });
      body.querySelectorAll('.toggle input').forEach(function (el) { el.addEventListener('change', onToggle); });
      body.querySelectorAll('[data-units]').forEach(function (el) { el.addEventListener('click', function () { setUnits(el.getAttribute('data-units')); }); });
    });
  }
  function section(t) { return '<div class="sec">' + t + '</div>'; }
  function layerToggle(key, label, enabled, forceChecked) {
    var visible = forceChecked != null ? forceChecked
      : (enabled && map.getLayer(visKeyLayer(key)) && map.getLayoutProperty(visKeyLayer(key), 'visibility') !== 'none');
    return '<label class="row toggle' + (enabled ? '' : ' disabled') + '"><span>' + label + (enabled ? '' : ' — not downloaded') +
      '</span><input type="checkbox" data-layer="' + key + '"' + (visible ? ' checked' : '') + (enabled ? '' : ' disabled') + '></label>';
  }
  function prefToggle(key, label, enabled, checked) {
    return '<label class="row toggle' + (enabled ? '' : ' disabled') + '"><span>' + label + (enabled ? '' : ' — needs terrain') +
      '</span><input type="checkbox" data-layer="' + key + '"' + (checked ? ' checked' : '') + (enabled ? '' : ' disabled') + '></label>';
  }
  function visKeyLayer(key) { return key === 'contours' ? 'contour-line' : key === 'trails' ? 'catalog-line' : 'hillshade'; }
  function trailsVisible() { return !(map.getLayer('catalog-line') && map.getLayoutProperty('catalog-line', 'visibility') === 'none'); }

  function onSheetAction(e) {
    var act = this.getAttribute('data-act'), id = this.getAttribute('data-id');
    if (act === 'import') $('file-input').click();
    else if (act === 'export') exportAll();
    else if (act === 'focus') focusTrack(id);
    else if (act === 'track-export') exportTrack(id);
    else if (act === 'track-del') delTrack(id);
    else if (act === 'wp-focus') focusWaypoint(id);
    else if (act === 'wp-del') App.store.del('waypoints', id).then(function () { renderSaved(); buildSheet(); });
    else if (act === 'clear') clearOffline();
  }
  function onToggle() {
    var key = this.getAttribute('data-layer'), on = this.checked;
    if (key === 'contours') setVis(['contour-line', 'contour-label'], on);
    if (key === 'hillshade') setVis(['hillshade'], on);
    if (key === 'trails') setVis(['catalog-line'], on);
    if (key === 'terrain3d') setTerrain3d(on);
  }
  function setVis(ids, on) { ids.forEach(function (id) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }); }
  function setTerrain3d(on) {
    var src = map.getSource('demterrain') ? 'demterrain' : 'dem';
    if (!hasTerrain || !map.getSource(src)) return;
    if (on) { map.setTerrain({ source: src, exaggeration: 1.4 }); map.easeTo({ pitch: 62, duration: 700 }); }
    else { map.setTerrain(null); map.easeTo({ pitch: 0, duration: 500 }); }
    App.state.set('terrain3d', on);
  }
  function setUnits(u) {
    App.state.set('units', u);
    if (App.Explore && App.Explore.refresh) App.Explore.refresh();
    buildSheet();
    toast(u === 'imperial' ? 'Units: miles & feet' : 'Units: kilometres & metres');
  }

  function focusTrack(id) { var t = find(App._tracks, id); if (t) { App.fitPoints(map, t.points); closeSheet(); } }
  function focusWaypoint(id) { var w = find(App._waypoints, id); if (w) { map.flyTo({ center: [w.lon, w.lat], zoom: 15 }); closeSheet(); } }
  function delTrack(id) { App.store.del('tracks', id).then(function () { renderSaved(); buildSheet(); toast('Track deleted'); }); }
  function exportTrack(id) { App.store.get('tracks', id).then(function (t) { if (t) download(slug(t.name) + '.gpx', App.gpx.exportTrack(t)); }); }
  function exportAll() {
    Promise.all([App.store.all('tracks'), App.store.all('waypoints')]).then(function (r) {
      if (!(r[0] || []).length && !(r[1] || []).length) { toast('Nothing to export yet'); return; }
      download('armenia-trails-' + dateStamp() + '.gpx', App.gpx.exportData(r[0] || [], r[1] || []));
    });
  }
  function clearOffline() {
    App.clearOfflineMap().then(function () { toast('Offline map removed — reload to re-download'); buildSheet(); });
  }

  // ---------- GPX file import --------------------------------------------
  function onFile() {
    var file = this.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var parsed = App.gpx.parse(rd.result), ops = [], pts = [];
        parsed.tracks.forEach(function (t) { ops.push(App.store.put('tracks', t)); pts = pts.concat(t.points); });
        parsed.waypoints.forEach(function (w) { ops.push(App.store.put('waypoints', w)); pts.push(w); });
        Promise.all(ops).then(function () {
          renderSaved(); App.fitPoints(map, pts); closeSheet();
          toast('Imported ' + parsed.tracks.length + ' track(s), ' + parsed.waypoints.length + ' waypoint(s)');
        });
      } catch (err) { toast('Import failed: ' + err.message); }
    };
    rd.readAsText(file);
    this.value = '';
  }

  // ---------- helpers -----------------------------------------------------
  function registerSW() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW:', e); }); }
  function find(arr, id) { arr = arr || []; for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function download(filename, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' }));
    var a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    toast('Exported ' + filename);
  }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2800); }
  function fmtMB(b) { return (b / 1048576).toFixed(1) + ' MB'; }
  function fmtKm(m) { return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m'; }
  function fmtDur(ms) { var s = Math.floor((ms || 0) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (h ? h + 'h ' : '') + m + 'm ' + (ss < 10 ? '0' : '') + ss + 's'; }
  function dateStamp() { return new Date().toISOString().slice(0, 10); }
  function slug(s) { return String(s || 'track').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'track'; }
  function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // ---- shared helpers used by explore.js --------------------------------
  App.toast = toast;
  App.downloadText = download;
  App.dropPin = function (lngLat, name) {
    if (searchMarker) searchMarker.remove();
    searchMarker = new maplibregl.Marker({ color: '#d6322b' })
      .setLngLat(lngLat)
      .setPopup(new maplibregl.Popup({ offset: 26, closeButton: true }).setText(name || 'Location'))
      .addTo(map);
    searchMarker.togglePopup();
  };
})();
