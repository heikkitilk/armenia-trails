/*
 * style.js — builds a hiking-tuned MapLibre style for the OpenMapTiles vector schema
 * (the schema Planetiler emits). Trails are emphasised; roads are de-emphasised.
 *
 * App.buildStyle({ pmtilesKey, glyphs, hasTerrain }) -> MapLibre style object
 *
 * All data comes from a single offline vector source (the in-memory PMTiles archive,
 * registered under `pmtilesKey`). Glyphs are served from a local, bundled font dir so
 * labels work with no network. If the terrain PMTiles (contours + hillshade) has been
 * built, pass hasTerrain:true to switch those layers on.
 */
window.App = window.App || {};

App.buildStyle = function buildStyle(opts) {
  opts = opts || {};
  var KEY = opts.pmtilesKey || 'armenia';
  var glyphs = opts.glyphs || 'fonts/{fontstack}/{range}.pbf';
  var terrain = opts.terrain || null;       // { demTiles, contourTiles, maxzoom }
  var hasTerrain = !!terrain;

  // ---- palette (warm topographic / outdoor) ------------------------------
  var C = {
    paper:      '#f4f1ea',
    water:      '#a6d2e0',
    waterLine:  '#5a9fc0',
    wood:       '#c8ddb4',
    scrub:      '#d6e3c0',
    grass:      '#dfe9cd',
    wetland:    '#cfe0d8',
    rock:       '#e6e0d4',
    ice:        '#eef4f6',
    residential:'#ece8e0',
    park:       '#d8ead0',
    building:   '#e2d9c9',
    buildingLn: '#d3c8b4',
    road:       '#ffffff',
    roadCasing: '#d8cdb8',
    roadMinor:  '#fbf8f1',
    track:      '#9a6a3c',
    path:       '#c75b2c',
    pathHalo:   '#fbf3e9',
    steps:      '#b5471f',
    boundary:   '#9a7bb0',
    contour:    '#b08a5a',
    contourLbl: '#8c6a40',
    peak:       '#6f4a26',
    label:      '#3c3327',
    labelHalo:  '#f7f3ea',
    waterLbl:   '#2f6f8f',
    poi:        '#5a6b3a'
  };

  var FONT = ['Noto Sans Regular'];
  var FONT_B = ['Noto Sans Bold'];

  // Prefer a latin/english name when present, fall back to local (Armenian) name.
  var NAME = [
    'coalesce',
    ['get', 'name:latin'],
    ['get', 'name:en'],
    ['get', 'name']
  ];

  var sources = {};
  sources[KEY] = { type: 'vector', url: 'pmtiles://' + KEY };
  if (hasTerrain) {
    // Clip DEM requests to the bundled Armenia coverage so pitched/3D views don't
    // 404 on horizon tiles beyond the country (matches data/build_dem.py bbox).
    var DEM_BOUNDS = [43.3, 38.7, 46.8, 41.4];
    sources.dem = {
      type: 'raster-dem', encoding: 'terrarium',
      tiles: terrain.demTiles, maxzoom: terrain.maxzoom || 10, tileSize: 256, bounds: DEM_BOUNDS
    };
    // a separate DEM source for 3D terrain (MapLibre warns against sharing the
    // hillshade source); tiles are identical so they share the tile cache.
    sources.demterrain = {
      type: 'raster-dem', encoding: 'terrarium',
      tiles: terrain.demTiles, maxzoom: terrain.maxzoom || 10, tileSize: 256, bounds: DEM_BOUNDS
    };
    sources.contours = { type: 'vector', tiles: terrain.contourTiles, maxzoom: 15, bounds: DEM_BOUNDS };
  }

  var layers = [];

  // ---- background --------------------------------------------------------
  layers.push({ id: 'background', type: 'background', paint: { 'background-color': C.paper } });

  // ---- hillshade (under everything but the paper) ------------------------
  if (hasTerrain) {
    layers.push({
      id: 'hillshade', type: 'hillshade', source: 'dem',
      paint: {
        'hillshade-exaggeration': 0.45,
        'hillshade-shadow-color': '#5b5340',
        'hillshade-highlight-color': '#ffffff',
        'hillshade-accent-color': '#8a7f63'
      }
    });
  }

  // ---- landcover / landuse ----------------------------------------------
  layers.push({
    id: 'landcover-wood', type: 'fill', source: KEY, 'source-layer': 'landcover',
    filter: ['match', ['get', 'class'], ['wood', 'forest'], true, false],
    paint: { 'fill-color': C.wood, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.35, 12, 0.7] }
  });
  layers.push({
    id: 'landcover-grass', type: 'fill', source: KEY, 'source-layer': 'landcover',
    filter: ['match', ['get', 'class'], ['grass', 'meadow', 'scrub', 'heath'], true, false],
    paint: { 'fill-color': C.grass, 'fill-opacity': 0.6 }
  });
  layers.push({
    id: 'landcover-rock', type: 'fill', source: KEY, 'source-layer': 'landcover',
    filter: ['match', ['get', 'class'], ['rock', 'bare_rock', 'scree'], true, false],
    paint: { 'fill-color': C.rock, 'fill-opacity': 0.7 }
  });
  layers.push({
    id: 'landcover-ice', type: 'fill', source: KEY, 'source-layer': 'landcover',
    filter: ['match', ['get', 'class'], ['ice', 'glacier', 'snow'], true, false],
    paint: { 'fill-color': C.ice, 'fill-opacity': 0.9 }
  });
  layers.push({
    id: 'landuse-residential', type: 'fill', source: KEY, 'source-layer': 'landuse',
    filter: ['match', ['get', 'class'], ['residential', 'suburb', 'neighbourhood'], true, false],
    paint: { 'fill-color': C.residential, 'fill-opacity': 0.7 }
  });
  layers.push({
    id: 'landuse-park', type: 'fill', source: KEY, 'source-layer': 'park',
    paint: { 'fill-color': C.park, 'fill-opacity': 0.5 }
  });

  // ---- water -------------------------------------------------------------
  layers.push({
    id: 'water', type: 'fill', source: KEY, 'source-layer': 'water',
    paint: { 'fill-color': C.water }
  });
  layers.push({
    id: 'waterway', type: 'line', source: KEY, 'source-layer': 'waterway',
    filter: ['match', ['get', 'class'], ['river', 'canal', 'stream', 'ditch'], true, false],
    paint: {
      'line-color': C.waterLine,
      'line-width': ['interpolate', ['linear'], ['zoom'],
        9, 0.5,
        12, ['match', ['get', 'class'], 'river', 2, 1],
        16, ['match', ['get', 'class'], 'river', 5, 2]]
    }
  });

  // ---- contours (under roads, over land) ---------------------------------
  if (hasTerrain) {
    layers.push({
      id: 'contour-line', type: 'line', source: 'contours', 'source-layer': 'contours',
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': C.contour,
        'line-width': ['case', ['>', ['get', 'level'], 0], 1.2, 0.5],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 12, 0.4, 14, 0.6]
      }
    });
    layers.push({
      id: 'contour-label', type: 'symbol', source: 'contours', 'source-layer': 'contours',
      filter: ['>', ['get', 'level'], 0],
      minzoom: 13,
      layout: {
        'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'],
        'text-font': FONT, 'text-size': 10, 'symbol-spacing': 250
      },
      paint: { 'text-color': C.contourLbl, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.3 }
    });
  }

  // ---- roads (de-emphasised greys) --------------------------------------
  var ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'];
  layers.push({
    id: 'road-casing', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['all', ['match', ['get', 'class'], ROAD_CLASSES, true, false]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': C.roadCasing,
      'line-width': ['interpolate', ['linear'], ['zoom'],
        8, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 1.6, 0.6],
        14, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 6, ['secondary', 'tertiary'], 4, 2.5],
        17, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 12, 8]]
    }
  });
  layers.push({
    id: 'road-fill', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['all', ['match', ['get', 'class'], ROAD_CLASSES, true, false]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], C.road, C.roadMinor],
      'line-width': ['interpolate', ['linear'], ['zoom'],
        8, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 1, 0.3],
        14, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 4.5, ['secondary', 'tertiary'], 2.6, 1.4],
        17, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 9, 6]]
    }
  });

  // ---- TRACKS (dirt roads, 4x4) — brown dashed ---------------------------
  layers.push({
    id: 'track', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['==', ['get', 'class'], 'track'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': C.track,
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 14, 1.6, 17, 3],
      'line-dasharray': [4, 2],
      'line-opacity': 0.85
    }
  });

  // ---- PATHS / FOOTWAYS — the hero layer: red-orange, halo, dashed -------
  layers.push({
    id: 'path-halo', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['==', ['get', 'class'], 'path'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': C.pathHalo,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 5.5],
      'line-opacity': 0.7
    }
  });
  layers.push({
    id: 'path', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['all', ['==', ['get', 'class'], 'path'], ['!=', ['get', 'subclass'], 'steps']],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-color': C.path,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 14, 1.6, 17, 3],
      'line-dasharray': [3, 1.5]
    }
  });
  layers.push({
    id: 'steps', type: 'line', source: KEY, 'source-layer': 'transportation',
    filter: ['all', ['==', ['get', 'class'], 'path'], ['==', ['get', 'subclass'], 'steps']],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-color': C.steps,
      'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 17, 6],
      'line-dasharray': [0.6, 0.6]
    }
  });

  // ---- buildings ---------------------------------------------------------
  layers.push({
    id: 'building', type: 'fill', source: KEY, 'source-layer': 'building',
    minzoom: 14,
    paint: {
      'fill-color': C.building, 'fill-outline-color': C.buildingLn,
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 0.8]
    }
  });

  // ---- admin boundaries --------------------------------------------------
  layers.push({
    id: 'boundary', type: 'line', source: KEY, 'source-layer': 'boundary',
    filter: ['<=', ['get', 'admin_level'], 4],
    paint: {
      'line-color': C.boundary,
      'line-dasharray': [3, 2],
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 10, 1.6]
    }
  });

  // ======================= LABELS ========================================

  // water labels
  layers.push({
    id: 'water-name', type: 'symbol', source: KEY, 'source-layer': 'water_name',
    minzoom: 11,
    layout: {
      'text-field': NAME, 'text-font': FONT, 'text-size': 11,
      'symbol-placement': 'point', 'text-max-width': 6
    },
    paint: { 'text-color': C.waterLbl, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.2 }
  });

  // paths/trails name labels (along the line)
  layers.push({
    id: 'path-name', type: 'symbol', source: KEY, 'source-layer': 'transportation_name',
    minzoom: 14,
    filter: ['match', ['get', 'class'], ['path', 'track'], true, false],
    layout: {
      'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT,
      'text-size': 11, 'symbol-spacing': 300
    },
    paint: { 'text-color': C.path, 'text-halo-color': C.pathHalo, 'text-halo-width': 1.4 }
  });

  // road name labels
  layers.push({
    id: 'road-name', type: 'symbol', source: KEY, 'source-layer': 'transportation_name',
    minzoom: 13,
    filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], true, false],
    layout: {
      'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT,
      'text-size': 11, 'symbol-spacing': 250
    },
    paint: { 'text-color': C.label, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.4 }
  });

  // POIs relevant to hiking
  var HIKE_POIS = ['alpine_hut', 'wilderness_hut', 'viewpoint', 'camp_site', 'picnic_site',
    'drinking_water', 'spring', 'waterfall', 'cave_entrance', 'guidepost', 'information',
    'shelter', 'hot_spring', 'monastery', 'ruins', 'attraction', 'artwork'];
  layers.push({
    id: 'poi', type: 'symbol', source: KEY, 'source-layer': 'poi',
    minzoom: 13,
    filter: ['match', ['get', 'subclass'], HIKE_POIS, true, false],
    layout: {
      'text-field': NAME, 'text-font': FONT, 'text-size': 10,
      'text-anchor': 'top', 'text-offset': [0, 0.6], 'text-max-width': 7,
      'text-optional': true
    },
    paint: { 'text-color': C.poi, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.2 }
  });

  // ---- PEAKS — circle marker + name/elevation ----------------------------
  layers.push({
    id: 'peak-dot', type: 'circle', source: KEY, 'source-layer': 'mountain_peak',
    minzoom: 11,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 15, 3.5],
      'circle-color': C.peak,
      'circle-stroke-color': C.labelHalo, 'circle-stroke-width': 0.8, 'circle-opacity': 0.9
    }
  });
  layers.push({
    id: 'peak-label', type: 'symbol', source: KEY, 'source-layer': 'mountain_peak',
    minzoom: 11,
    filter: ['has', 'name'],
    layout: {
      'text-field': ['case',
        ['has', 'ele'], ['concat', NAME, '\n', ['to-string', ['get', 'ele']], ' m'],
        NAME],
      'text-font': FONT_B, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.5],
      'text-max-width': 8, 'text-optional': true
    },
    paint: { 'text-color': C.peak, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.4 }
  });

  // ---- place labels ------------------------------------------------------
  layers.push({
    id: 'place-village', type: 'symbol', source: KEY, 'source-layer': 'place',
    filter: ['match', ['get', 'class'], ['village', 'hamlet', 'suburb', 'neighbourhood', 'isolated_dwelling'], true, false],
    minzoom: 11,
    layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 15, 14], 'text-max-width': 7 },
    paint: { 'text-color': C.label, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.4 }
  });
  layers.push({
    id: 'place-town', type: 'symbol', source: KEY, 'source-layer': 'place',
    filter: ['match', ['get', 'class'], ['city', 'town'], true, false],
    minzoom: 7,
    layout: { 'text-field': NAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 12, 12, 18], 'text-max-width': 8 },
    paint: { 'text-color': C.label, 'text-halo-color': C.labelHalo, 'text-halo-width': 1.6 }
  });

  return {
    version: 8,
    name: 'Armenia Trails',
    glyphs: glyphs,
    sources: sources,
    layers: layers,
    // sane center: Yerevan-ish; the app overrides from saved view / GPS
    center: [44.95, 40.3],
    zoom: 7
  };
};
