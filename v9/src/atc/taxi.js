// Taxi routing on the airport's real OpenStreetMap taxiway graph (nodes in metres east/north of the
// airport reference point). A* over (node, taxiway) states so routes prefer few taxiway changes,
// avoid taxiing along runways, and report the runways they cross.
import { clamp } from '../geo.js';

export class TaxiGraph {
  constructor(apt) {
    const os = apt.osm;
    this.apt = apt;
    this.nodes = os.nodes; this.ways = os.ways;
    this.adj = os.nodes.map(() => []);
    for (const [a, b, wi] of os.edges) {
      const A = os.nodes[a], B = os.nodes[b], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      this.adj[a].push({ to: b, wi, len }); this.adj[b].push({ to: a, wi, len });
    }
    // runway geometry for crossing / incursion tests
    this.rwys = apt.runways.map(r => {
      const [e0, e1] = r.ends, d = [e1.pos[0] - e0.pos[0], e1.pos[1] - e0.pos[1]], L = Math.hypot(d[0], d[1]);
      return { id: r.id, ends: r.ends, o: e0.pos, u: [d[0] / L, d[1] / L], L, half: (r.widFt || 150) * 0.3048 / 2 };
    });
  }
  kind(wi) { return this.ways[wi]?.[1] ?? 0; }
  name(wi) { return (this.ways[wi]?.[0] || '').trim(); }

  nearestNode(e, n, filter = null) {
    let best = -1, bd = 1e18;
    for (let i = 0; i < this.nodes.length; i++) {
      if (!this.adj[i].length) continue;
      if (filter && !filter(i)) continue;
      const p = this.nodes[i], d = (p[0] - e) ** 2 + (p[1] - n) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  onlyTaxiNode(i) { return this.adj[i].some(x => this.kind(x.wi) !== 2) && !this.adj[i].every(x => this.kind(x.wi) === 2); }

  // runway (if any) containing point e,n; margin in metres beyond the paved half-width
  runwayAt(e, n, margin = 0) {
    for (const r of this.rwys) {
      const dx = e - r.o[0], dy = n - r.o[1], s = dx * r.u[0] + dy * r.u[1], t = -dx * r.u[1] + dy * r.u[0];
      if (s > -30 && s < r.L + 30 && Math.abs(t) < r.half + margin) return r;
    }
    return null;
  }

  // hold-short point for a departure from runway end E (closest to the threshold, on the side of the terminal if possible)
  holdFor(E, fromEN = null) {
    const r = this.rwys.find(x => x.ends.includes(E));
    if (!r) return null;
    const dir = [Math.sin(E.hdg * Math.PI / 180), Math.cos(E.hdg * Math.PI / 180)];
    const cand = [];
    const consider = (p, node) => {
      const dx = p[0] - E.thr[0], dy = p[1] - E.thr[1];
      const along = dx * dir[0] + dy * dir[1], lat = -dx * dir[1] + dy * dir[0];
      if (along < -150 || along > 700 || Math.abs(lat) < r.half + 15 || Math.abs(lat) > r.half + 160) return;
      // must not be inside another runway
      if (this.runwayAt(p[0], p[1], 5)) return;
      let score = Math.abs(along + 30) + Math.abs(Math.abs(lat) - (r.half + 70)) * 0.5;
      if (fromEN) score += Math.hypot(p[0] - fromEN[0], p[1] - fromEN[1]) * 0.05;
      cand.push({ node, p, along, lat, score });
    };
    for (const h of this.apt.osm.holds || []) {
      const node = h.n ?? this.nearestNode(h.p[0], h.p[1]);
      if (node >= 0) consider(this.nodes[node], node);
    }
    if (!cand.length) for (let i = 0; i < this.nodes.length; i++) if (this.adj[i].length && this.onlyTaxiNode(i)) consider(this.nodes[i], i);
    cand.sort((a, b) => a.score - b.score);
    const c = cand[0]; if (!c) return null;
    // the taxi node connecting the hold to the runway (for the line-up path)
    return { ...c, rwy: r, side: Math.sign(c.lat) };
  }

  // A* from node a to node b. Returns {nodes, pts, names, crossings, length}
  route(a, b, { avoidRwy = null } = {}) {
    if (a < 0 || b < 0) return null;
    const N = this.nodes, goal = N[b];
    const key = (n, w) => n * 4096 + (w + 1);
    const open = new Heap();
    const g = new Map(), came = new Map();
    const h = n => Math.hypot(N[n][0] - goal[0], N[n][1] - goal[1]);
    const k0 = key(a, -1); g.set(k0, 0); open.push(k0, h(a));
    let endKey = null, iter = 0;
    while (open.size && iter++ < 200000) {
      const k = open.pop(); const n = Math.floor(k / 4096), w = (k % 4096) - 1;
      if (n === b) { endKey = k; break; }
      const gk = g.get(k);
      for (const e of this.adj[n]) {
        const kind = this.kind(e.wi);
        let c = e.len * (kind === 2 ? 8 : kind === 1 ? 1.25 : 1);
        if (w >= 0 && e.wi !== w && this.name(e.wi) !== this.name(w)) c += 60; // prefer fewer taxiway changes
        const nk = key(e.to, e.wi), ng = gk + c;
        if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); came.set(nk, k); open.push(nk, ng + h(e.to)); }
      }
    }
    if (endKey == null) return null;
    const ks = [endKey]; while (came.has(ks[0])) ks.unshift(came.get(ks[0]));
    const nodes = ks.map(k => Math.floor(k / 4096)), wis = ks.map(k => (k % 4096) - 1).slice(1);
    const pts = nodes.map(n => N[n]);
    // names in order, runway crossings
    const names = [], crossings = [];
    for (let i = 0; i < wis.length; i++) {
      const wi = wis[i], kind = this.kind(wi);
      if (kind === 2) {
        const p = N[nodes[i + 1]], r = this.runwayAt(p[0], p[1], 2);
        if (r && r !== avoidRwy && !crossings.includes(r)) crossings.push(r);
        continue;
      }
      const nm = this.name(wi);
      if (!nm || /LINE|APRON|STAND|RAMP|PLOT|BAY/i.test(nm)) continue;
      if (names[names.length - 1] !== nm) names.push(nm);
    }
    // also catch crossings via taxiway edges that pass over a runway
    for (let i = 1; i < pts.length; i++) {
      const m = [(pts[i][0] + pts[i - 1][0]) / 2, (pts[i][1] + pts[i - 1][1]) / 2], r = this.runwayAt(m[0], m[1], -2);
      if (r && r !== avoidRwy && !crossings.includes(r)) crossings.push(r);
    }
    let length = 0; for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { nodes, pts, names: names.slice(0, 6), crossings, length };
  }

  // signed cross-track distance of point to a polyline route and the index of the nearest segment
  track(pts, e, n) {
    let best = { d: 1e9, i: 0, t: 0 };
    for (let i = 1; i < pts.length; i++) {
      const A = pts[i - 1], B = pts[i], dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
      const t = clamp(((e - A[0]) * dx + (n - A[1]) * dy) / l2, 0, 1);
      const d = Math.hypot(e - A[0] - dx * t, n - A[1] - dy * t);
      if (d < best.d) best = { d, i, t };
    }
    return best;
  }
}

// crossing name for a runway as pilots say it: the end nearest the aircraft's heading is irrelevant,
// FAA uses the full designator pair's lower number first ("cross runway one left / one niner right" -> "1L")
export const rwyCrossName = r => r.ends[0].id;

class Heap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(k, p) {
    const K = this.k, P = this.p; let i = K.length; K.push(k); P.push(p);
    while (i > 0) { const j = (i - 1) >> 1; if (P[j] <= P[i]) break; [K[i], K[j]] = [K[j], K[i]]; [P[i], P[j]] = [P[j], P[i]]; i = j; }
  }
  pop() {
    const K = this.k, P = this.p, top = K[0], lk = K.pop(), lp = P.pop();
    if (K.length) {
      K[0] = lk; P[0] = lp; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < K.length && P[l] < P[m]) m = l; if (r < K.length && P[r] < P[m]) m = r; if (m === i) break; [K[i], K[m]] = [K[m], K[i]]; [P[i], P[m]] = [P[m], P[i]]; i = m; }
    }
    return top;
  }
}
