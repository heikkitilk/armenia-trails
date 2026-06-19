/*
 * router.js — offline trail router. Loads the compact routing graph
 * (data/graph.json, built by data/build_graph.py) once on demand, then finds
 * the shortest trail-following path between any two map points with A*. No
 * backend, no network — this is what powers the "plan a route" feature.
 *
 * Graph format (v2, all integers, quantised to S units/deg from origin o):
 *   nx,ny,ne          node lon/lat (rel origin) + elevation (-9999 = unknown)
 *   ea,eb             edge endpoints (node indices)
 *   el,ew,eu,ed       edge length(m), weighted cost, ascent(m), descent(m)
 *   eo,gx,gy          per-edge geometry: points eo[i]..eo[i+1], delta-encoded
 *
 * Cost is class-weighted (paths cheapest) so routes prefer real trails; the A*
 * heuristic is straight-line metres, which is admissible because every edge's
 * weighted cost >= its true length.
 */
window.App = window.App || {};
(function () {
  var R = {};
  App.Router = R;

  var G = null;              // decoded graph
  var adj = null;            // adjacency: adj[node] = [nbrNode, cost, edgeIdx, dir]... flat
  var loading = null;        // in-flight load promise
  var geomCache = null;      // lazily-decoded edge geometries

  R.loaded = function () { return !!G; };

  // Load + index the graph (idempotent; returns a promise).
  R.load = function () {
    if (G) return Promise.resolve(R);
    if (loading) return loading;
    loading = fetch('data/graph.json')
      .then(function (r) { if (!r.ok) throw new Error('graph ' + r.status); return r.json(); })
      .then(function (g) { build(g); return R; })
      .catch(function (e) { loading = null; throw e; });
    return loading;
  };

  function build(g) {
    G = g;
    var N = g.nx.length, E = g.ea.length;
    // adjacency as parallel arrays grouped by node via CSR-style head/next lists
    var head = new Int32Array(N).fill(-1);
    var nextE = new Int32Array(E * 2);
    var toNode = new Int32Array(E * 2);
    var cost = new Float64Array(E * 2);
    var edgeOf = new Int32Array(E * 2);
    var dirOf = new Int8Array(E * 2);
    var p = 0;
    for (var e = 0; e < E; e++) {
      var a = g.ea[e], b = g.eb[e], w = g.ew[e] || g.el[e] || 1;
      toNode[p] = b; cost[p] = w; edgeOf[p] = e; dirOf[p] = 1; nextE[p] = head[a]; head[a] = p; p++;
      toNode[p] = a; cost[p] = w; edgeOf[p] = e; dirOf[p] = -1; nextE[p] = head[b]; head[b] = p; p++;
    }
    adj = { head: head, next: nextE, to: toNode, cost: cost, edge: edgeOf, dir: dirOf };
    geomCache = new Array(E);
  }

  // ---- coordinate helpers -------------------------------------------------
  function lonOf(i) { return G.o[0] + G.nx[i] / G.s; }
  function latOf(i) { return G.o[1] + G.ny[i] / G.s; }
  R.nodeEle = function (i) { var e = G.ne[i]; return e === -9999 ? null : e; };

  function haversine(aLon, aLat, bLon, bLat) {
    var R0 = 6371008.8, p1 = aLat * Math.PI / 180, p2 = bLat * Math.PI / 180;
    var dp = (bLat - aLat) * Math.PI / 180, dl = (bLon - aLon) * Math.PI / 180;
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R0 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Decode one edge's polyline (in lon/lat), cached. Always a→b direction.
  function edgeGeom(e) {
    var c = geomCache[e];
    if (c) return c;
    var s = G.eo[e], end = G.eo[e + 1], out = [];
    var ix = 0, iy = 0;
    for (var k = s; k < end; k++) {
      if (k === s) { ix = G.gx[k]; iy = G.gy[k]; }
      else { ix += G.gx[k]; iy += G.gy[k]; }
      out.push([G.o[0] + ix / G.s, G.o[1] + iy / G.s]);
    }
    geomCache[e] = out;
    return out;
  }

  // ---- snapping -----------------------------------------------------------
  // Nearest graph node to a lon/lat. Linear scan in quantised space (fast enough
  // for a tap: ~120k nodes ≈ a couple ms). Returns { node, distM }.
  R.snap = function (lon, lat) {
    if (!G) return null;
    var qx = (lon - G.o[0]) * G.s, qy = (lat - G.o[1]) * G.s;
    var nx = G.nx, ny = G.ny, n = nx.length;
    var best = -1, bd = Infinity;
    for (var i = 0; i < n; i++) {
      var dx = nx[i] - qx, dy = ny[i] - qy, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return null;
    return { node: best, distM: haversine(lon, lat, lonOf(best), latOf(best)), lon: lonOf(best), lat: latOf(best) };
  };

  // ---- A* -----------------------------------------------------------------
  // Returns null if no path. Otherwise { coords, lengthM, ascM, descM }.
  R.path = function (srcNode, dstNode) {
    if (!G) return null;
    if (srcNode === dstNode) return { coords: [[lonOf(srcNode), latOf(srcNode)]], lengthM: 0, ascM: 0, descM: 0 };
    var N = G.nx.length;
    var gScore = new Float64Array(N).fill(Infinity);
    var came = new Int32Array(N).fill(-1);      // incoming half-edge slot
    var closed = new Uint8Array(N);
    var dLon = lonOf(dstNode), dLat = latOf(dstNode);
    var heap = new MinHeap();
    gScore[srcNode] = 0;
    heap.push(srcNode, haversine(lonOf(srcNode), latOf(srcNode), dLon, dLat));
    var found = false;
    while (heap.size) {
      var u = heap.pop();
      if (u === dstNode) { found = true; break; }
      if (closed[u]) continue;
      closed[u] = 1;
      for (var p = adj.head[u]; p !== -1; p = adj.next[p]) {
        var v = adj.to[p];
        if (closed[v]) continue;
        var ng = gScore[u] + adj.cost[p];
        if (ng < gScore[v]) {
          gScore[v] = ng;
          came[v] = p;
          heap.push(v, ng + haversine(lonOf(v), latOf(v), dLon, dLat));
        }
      }
    }
    if (!found) return null;

    // reconstruct: collect half-edges back to src, then walk forward
    var slots = [];
    for (var x = dstNode; x !== srcNode;) {
      var slot = came[x];
      if (slot < 0) return null;
      slots.push(slot);
      // the half-edge `slot` points INTO x from its predecessor; predecessor =
      // the other endpoint of that half-edge's underlying edge.
      var e = adj.edge[slot];
      x = (adj.dir[slot] === 1) ? G.ea[e] : G.eb[e];
    }
    slots.reverse();

    var coords = [], lengthM = 0, ascM = 0, descM = 0;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i], e2 = adj.edge[s], dir = adj.dir[s];
      var g = edgeGeom(e2);
      var seq = dir === 1 ? g : g.slice().reverse();
      for (var j = (i === 0 ? 0 : 1); j < seq.length; j++) coords.push(seq[j]);
      lengthM += G.el[e2];
      ascM += dir === 1 ? G.eu[e2] : G.ed[e2];
      descM += dir === 1 ? G.ed[e2] : G.eu[e2];
    }
    return { coords: coords, lengthM: lengthM, ascM: ascM, descM: descM };
  };

  // High-level: route between two lon/lat points. snapMaxM = how far we'll snap
  // an endpoint to the network before giving up. Returns an object always:
  //   { ok, coords, lengthM, ascM, descM, snapStartM, snapEndM, reason }
  R.route = function (fromLngLat, toLngLat, snapMaxM) {
    snapMaxM = snapMaxM || 1500;
    var a = R.snap(fromLngLat[0], fromLngLat[1]);
    var b = R.snap(toLngLat[0], toLngLat[1]);
    if (!a || !b) return { ok: false, reason: 'no-graph' };
    var off = a.distM > snapMaxM || b.distM > snapMaxM;
    if (off) return { ok: false, reason: 'off-network', snapStartM: a.distM, snapEndM: b.distM };
    var pth = R.path(a.node, b.node);
    if (!pth) return { ok: false, reason: 'no-path', snapStartM: a.distM, snapEndM: b.distM };
    pth.ok = true; pth.snapStartM = a.distM; pth.snapEndM = b.distM;
    pth.snapStart = [lonOf(a.node), latOf(a.node)];
    pth.snapEnd = [lonOf(b.node), latOf(b.node)];
    return pth;
  };

  // ---- tiny binary min-heap (node id keyed by f-score) --------------------
  function MinHeap() { this.ids = []; this.fs = []; this.size = 0; }
  MinHeap.prototype.push = function (id, f) {
    var i = this.size++; this.ids[i] = id; this.fs[i] = f;
    while (i > 0) { var par = (i - 1) >> 1; if (this.fs[par] <= this.fs[i]) break; this._swap(i, par); i = par; }
  };
  MinHeap.prototype.pop = function () {
    var top = this.ids[0], n = --this.size;
    if (n > 0) { this.ids[0] = this.ids[n]; this.fs[0] = this.fs[n]; this._down(0, n); }
    return top;
  };
  MinHeap.prototype._down = function (i, n) {
    for (;;) {
      var l = 2 * i + 1, r = l + 1, m = i;
      if (l < n && this.fs[l] < this.fs[m]) m = l;
      if (r < n && this.fs[r] < this.fs[m]) m = r;
      if (m === i) break;
      this._swap(i, m); i = m;
    }
  };
  MinHeap.prototype._swap = function (i, j) {
    var a = this.ids[i]; this.ids[i] = this.ids[j]; this.ids[j] = a;
    var b = this.fs[i]; this.fs[i] = this.fs[j]; this.fs[j] = b;
  };
})();
