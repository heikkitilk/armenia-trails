/*
 * map.js — MapLibre map creation, native controls, and the runtime overlay
 * layers the app draws on top of the offline basemap (recording, saved tracks,
 * imported GPX routes, waypoints).
 */
window.App = window.App || {};
(function () {
  // Greater-Armenia panning bounds (with a little margin for border trails).
  var MAX_BOUNDS = [[42.8, 38.3], [47.4, 41.7]];

  App.initMap = function (opts) {
    var map = new maplibregl.Map({
      container: opts.container,
      style: opts.style,
      center: opts.center || [44.95, 40.3],
      zoom: opts.zoom != null ? opts.zoom : 7,
      minZoom: 5,
      maxZoom: 18,            // overzoom the z14 vector tiles for trail detail
      maxBounds: MAX_BOUNDS,
      attributionControl: false,
      dragRotate: true,
      pitchWithRotate: false
    });

    map.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: '© OpenMapTiles © OpenStreetMap contributors'
    }), 'bottom-right');
    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), 'top-right');

    var geo = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showUserHeading: true,
      showAccuracyCircle: true
    });
    map.addControl(geo, 'top-right');
    App.geolocate = geo;

    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
    return map;
  };

  function fc(features) { return { type: 'FeatureCollection', features: features || [] }; }
  App.fc = fc;
  App.lineFeature = function (points, props) {
    return { type: 'Feature', properties: props || {}, geometry: { type: 'LineString', coordinates: (points || []).map(function (p) { return [p.lon, p.lat]; }) } };
  };
  App.pointFeature = function (p, props) {
    return { type: 'Feature', properties: props || {}, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } };
  };
  App.setData = function (map, id, geojson) { var s = map.getSource(id); if (s) s.setData(geojson); };

  // id of the first symbol (label) layer, so we can slip the trail overlay UNDER labels.
  function firstSymbol(map) {
    var ls = map.getStyle().layers || [];
    for (var i = 0; i < ls.length; i++) if (ls[i].type === 'symbol') return ls[i].id;
    return undefined;
  }

  // Create empty overlay sources + layers (called once, after style load).
  App.addOverlays = function (map) {
    ['catalog', 'catalog-sel', 'routes', 'routepts', 'tracks', 'rec', 'waypoints', 'navpos'].forEach(function (id) {
      if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: fc([]) });
    });

    // ---- curated named-trail catalog (under labels, colour = difficulty) ----
    var before = firstSymbol(map);
    var DIFFCOLOR = ['match', ['get', 'diff'],
      'Easy', '#2e8b57', 'Moderate', '#1f6feb', 'Hard', '#e8820c', 'Expert', '#d6322b', '#7a52a0'];
    map.addLayer({
      id: 'catalog-line', type: 'line', source: 'catalog',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': DIFFCOLOR,
        'line-width': ['interpolate', ['linear'], ['zoom'],
          8, ['case', ['==', ['get', 'featured'], 1], 2.2, 1.2],
          13, ['case', ['==', ['get', 'featured'], 1], 4, 2.6],
          16, 5.5],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 12, 0.78]
      }
    }, before);

    // selected-trail highlight (bold, white casing + bright core), above labels
    map.addLayer({
      id: 'catalog-sel-casing', type: 'line', source: 'catalog-sel',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 11], 'line-opacity': 0.9 }
    });
    map.addLayer({
      id: 'catalog-sel', type: 'line', source: 'catalog-sel',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#d6322b', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6.5] }
    });

    // ---- planned route (route planner): white casing + blue core, dashed where
    //      a leg falls back to a straight line (off the trail network) ----
    map.addLayer({
      id: 'routes-casing', type: 'line', source: 'routes',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 11], 'line-opacity': 0.85 }
    });
    map.addLayer({
      id: 'routes-line', type: 'line', source: 'routes',
      filter: ['!=', ['get', 'off'], 1],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1f6feb', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 6.5] }
    });
    map.addLayer({
      id: 'routes-dash', type: 'line', source: 'routes',
      filter: ['==', ['get', 'off'], 1],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#1f6feb', 'line-width': 3, 'line-opacity': 0.7, 'line-dasharray': [1.5, 1.5] }
    });
    map.addLayer({
      id: 'tracks-line', type: 'line', source: 'tracks',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#7b2ff7', 'line-width': 3.5, 'line-opacity': 0.9 }
    });
    map.addLayer({
      id: 'rec-line', type: 'line', source: 'rec',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ff2222', 'line-width': 4.5 }
    });
    map.addLayer({
      id: 'wp-dot', type: 'circle', source: 'waypoints',
      paint: { 'circle-radius': 6, 'circle-color': '#ff6d00', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }
    });
    map.addLayer({
      id: 'wp-label', type: 'symbol', source: 'waypoints',
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12,
        'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true
      },
      paint: { 'text-color': '#b34700', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 }
    });

    // route-planner via points: green start, red end, blue numbered waypoints
    map.addLayer({
      id: 'routept-dot', type: 'circle', source: 'routepts',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 8, 16, 11],
        'circle-color': ['match', ['get', 'role'], 'start', '#2e8b57', 'end', '#d6322b', '#1f6feb'],
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5
      }
    });
    map.addLayer({
      id: 'routept-label', type: 'symbol', source: 'routepts',
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12,
        'text-allow-overlap': true, 'text-ignore-placement': true
      },
      paint: { 'text-color': '#ffffff' }
    });

    // navigation: projected position on the followed trail
    map.addLayer({
      id: 'navpos', type: 'circle', source: 'navpos',
      paint: { 'circle-radius': 7, 'circle-color': '#d6322b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 }
    });
  };

  // ---- route-planner map helpers ------------------------------------------
  // legs: [{ coords:[[lon,lat]...], off:bool }]   vias: [{ lon, lat, role, label }]
  App.setRouteLegs = function (map, legs) {
    App.setData(map, 'routes', fc((legs || []).map(function (lg) {
      return { type: 'Feature', properties: { off: lg.off ? 1 : 0 },
        geometry: { type: 'LineString', coordinates: lg.coords } };
    })));
  };
  App.setRouteVias = function (map, vias) {
    App.setData(map, 'routepts', fc((vias || []).map(function (v) {
      return { type: 'Feature', properties: { role: v.role || 'mid', label: v.label || '' },
        geometry: { type: 'Point', coordinates: [v.lon, v.lat] } };
    })));
  };

  // ---- catalog / trail-selection map helpers ------------------------------
  App.setCatalogData = function (map) {
    if (App.Catalog && App.Catalog.trails.length) App.setData(map, 'catalog', App.Catalog.geojson());
  };
  App.selectTrailOnMap = function (map, trail, fit) {
    if (!trail) return;
    App.setData(map, 'catalog-sel', fc([App.Catalog.lineFor(trail)]));
    if (fit !== false) App.fitBbox(map, trail.bbox);
  };
  App.clearTrailSelection = function (map) { App.setData(map, 'catalog-sel', fc([])); };
  App.fitBbox = function (map, b, pad) {
    if (!b) return;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad || 70, maxZoom: 15, duration: 600 });
  };

  App.fitPoints = function (map, points, pad) {
    if (!points || !points.length) return;
    var b = new maplibregl.LngLatBounds([points[0].lon, points[0].lat], [points[0].lon, points[0].lat]);
    points.forEach(function (p) { b.extend([p.lon, p.lat]); });
    map.fitBounds(b, { padding: pad || 60, maxZoom: 15, duration: 600 });
  };
})();
