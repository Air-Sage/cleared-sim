// Where an aircraft really parks at each gate.
// OpenStreetMap puts aeroway=gate nodes at the terminal door, usually on or inside the building outline, so parking
// the aircraft there leaves its nose in the terminal. For every gate this finds the aeroway=parking_position with the
// same name (or the nearest free one), stops at the end of its painted lead-in line facing along it, then backs the
// aircraft away from any building until the whole airframe is clear. Sets st.p (stop point, about at the nose gear;
// the CG sits 9 m behind it), st.hdg (true heading, nose in) and st.blocked (no clear spot found). Runs once per data set.

const R2D = 180 / Math.PI, D2R = Math.PI / 180;
const BACK = 9;        // CG this far behind the stop point (same as the player's spawn and the AI traffic)
const MAX_SLIDE = 90;  // give up after backing this far

function inside(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

function nearestTaxi(osm, p) {
  let best = null;
  for (const [a, b] of osm.edges) {
    const A = osm.nodes[a], B = osm.nodes[b];
    const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2));
    const q = [A[0] + dx * t, A[1] + dy * t], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d > 12 && (!best || d < best.d)) best = { d, p: q };
  }
  return best;
}

function taxiDist(osm, p) {
  let best = 1e9;
  for (const [a, b] of osm.edges) {
    const A = osm.nodes[a], B = osm.nodes[b];
    const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - A[0] - dx * t, p[1] - A[1] - dy * t));
  }
  return best;
}

// The lead-in line runs between the taxilane and the stop point, but OSM ways are drawn either way round. The stop
// end is the one nearer the gate door (when we know the door), else the one farther from the taxi network.
// Returns { p, hdg } with the heading the aircraft has on arrival there, or null for a degenerate line.
function leadIn(osm, line, door) {
  const a = line[0], b = line[line.length - 1];
  let toB;
  if (door) toB = Math.hypot(b[0] - door[0], b[1] - door[1]) <= Math.hypot(a[0] - door[0], a[1] - door[1]);
  else toB = taxiDist(osm, b) >= taxiDist(osm, a);
  const L = toB ? line : [...line].reverse(), end = L[L.length - 1];
  for (let i = L.length - 2; i >= 0; i--) {
    const q = L[i], d = Math.hypot(end[0] - q[0], end[1] - q[1]);
    if (d >= 12 || i === 0) return d < 2 ? null : { p: end, hdg: (Math.atan2(end[0] - q[0], end[1] - q[1]) * R2D + 360) % 360 };
  }
  return null;
}

const key = r => String(r ?? '').trim().toUpperCase().split(/[\s,;/]+/)[0];

export function resolveStands(osm) {
  if (osm.standsResolved) return;
  osm.standsResolved = true;
  const B = osm.buildings.filter(b => b.pts.length >= 3).map(b => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const q of b.pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    return { pts: b.pts, x0, x1, y0, y1 };
  });
  // 80 m grid of building boxes so each test looks at a handful of buildings, not all of them
  const CELL = 80, grid = new Map(), cell = (i, j) => i * 100003 + j;
  for (const b of B) for (let i = Math.floor(b.x0 / CELL); i <= Math.floor(b.x1 / CELL); i++) for (let j = Math.floor(b.y0 / CELL); j <= Math.floor(b.y1 / CELL); j++) {
    const k = cell(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b);
  }
  const inBuilding = p => (grid.get(cell(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))) || [])
    .some(b => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1 && inside(p, b.pts));
  // airframe outline relative to the CG (x right, y forward), A320 / 737-800 sized with a little margin
  const SHAPE = [[0, 22], [0, 15], [0, 8], [0, 0], [0, -8], [0, -15], [0, -21], [-3, 12], [3, 12],
    [-6, 2], [6, 2], [-12, -1], [12, -1], [-18, -4], [18, -4], [-7, -18], [7, -18]];
  const clearAt = (stop, fw, rt) => {
    const cg = [stop[0] - fw[0] * BACK, stop[1] - fw[1] * BACK];
    return !SHAPE.some(([x, y]) => inBuilding([cg[0] + fw[0] * y + rt[0] * x, cg[1] + fw[1] * y + rt[1] * x]));
  };

  const pps = osm.stands.filter(s => s.kind === 'parking_position');
  const used = new Set();
  const gates = osm.stands.filter(s => s.kind === 'gate');
  // same-name matches first, so a nearest-match for one gate can't take another gate's own position
  const match = new Map();
  for (const g of gates) {
    const k = key(g.ref); if (!k) continue;
    let best = null;
    for (const q of pps) if (!used.has(q) && key(q.ref) === k) { const d = Math.hypot(q.p[0] - g.p[0], q.p[1] - g.p[1]); if (d < 150 && (!best || d < best.d)) best = { d, q }; }
    if (best) { used.add(best.q); match.set(g, best.q); }
  }
  for (const g of gates) {
    if (match.has(g)) continue;
    let best = null;
    for (const q of pps) if (!used.has(q)) { const d = Math.hypot(q.p[0] - g.p[0], q.p[1] - g.p[1]); if (d < 80 && (!best || d < best.d)) best = { d, q }; }
    if (best) { used.add(best.q); match.set(g, best.q); }
  }

  // the game parks aircraft only at named gates (at every stand when an airport has fewer than six)
  const named = gates.filter(s => s.ref);
  for (const st of named.length >= 6 ? named : osm.stands) {
    const src = match.get(st) || st;
    const li = src.line && src.line.length >= 2 ? leadIn(osm, src.line, src !== st ? st.p : null) : null;
    let p = li ? li.p : src.p, hdg = li ? li.hdg : null;
    if (hdg == null) { const t = nearestTaxi(osm, p); hdg = t ? (Math.atan2(p[0] - t.p[0], p[1] - t.p[1]) * R2D + 360) % 360 : 0; }
    const fw = [Math.sin(hdg * D2R), Math.cos(hdg * D2R)], rt = [fw[1], -fw[0]];
    let s = 0;
    while (s <= MAX_SLIDE && !clearAt([p[0] - fw[0] * s, p[1] - fw[1] * s], fw, rt)) s += 1.5;
    st.gateP = st.p;
    if (s > MAX_SLIDE) { st.blocked = true; s = 0; }
    st.p = [p[0] - fw[0] * s, p[1] - fw[1] * s];
    st.hdg = hdg;
    st.slid = s;
    if (src !== st) st.pp = src.ref ?? '';
  }
}
