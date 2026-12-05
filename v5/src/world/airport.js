// Airport scenery built from FAA runway surveys (runway geometry, markings, approach lights, PAPI)
// and OpenStreetMap (taxiways, aprons, terminals, gates, holding points, control tower).
import * as THREE from 'three';
import { Frame, FT, D2R, R2D, clamp, A as EARTH_A } from '../geo.js';
import { biased, lightMaterial } from './materials.js';
import { resolveStands } from './stands.js';

const RE = 6371000;
const WHITE = [1, 1, 1], YELLOW = [1, 0.82, 0.25], GREEN = [0.3, 1, 0.45], RED = [1, 0.15, 0.1], BLUE = [0.25, 0.4, 1], AMBER = [1, 0.7, 0.2];

function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  up.pop(); lo.pop(); return lo.concat(up);
}

export class Airport {
  constructor(data) {
    Object.assign(this, data);
    this.d = data;
    this.frame = new Frame(data.lat, data.lon);
    // flatten region: convex hull of everything paved, grown by 120 m
    const pts = [];
    for (const r of data.runways) for (const e of r.ends) pts.push(e.pos);
    for (const n of data.osm.nodes) pts.push(n);
    for (const a of data.osm.aprons) for (const q of a) pts.push(q);
    const h = hull(pts);
    const cx = h.reduce((s, q) => s + q[0], 0) / h.length, cy = h.reduce((s, q) => s + q[1], 0) / h.length;
    this.hull = h.map(q => { const dx = q[0] - cx, dy = q[1] - cy, l = Math.hypot(dx, dy) || 1; return [q[0] + dx / l * 120, q[1] + dy / l * 120]; });
    this.radius = Math.max(...this.hull.map(q => Math.hypot(q[0], q[1])));
    this.elevM = data.elevFt * FT;
    // runway end lookup
    this.ends = new Map();
    for (const r of data.runways) for (const e of r.ends) { e.rw = r; e.opp = r.ends.find(x => x !== e); this.ends.set(e.id, e); }
    // tower (fallback: centroid of terminals)
    if (!data.osm.tower) {
      const t = data.osm.buildings.filter(b => b.k === 'terminal');
      const c = t.length ? t.reduce((s, b) => [s[0] + b.pts[0][0] / t.length, s[1] + b.pts[0][1] / t.length], [0, 0]) : [300, 300];
      this.tower = { p: [c[0] + 120, c[1] + 120], h: 70, synthetic: true };
    } else this.tower = data.osm.tower;
    resolveStands(data.osm); // aircraft stop points at the gates, clear of the terminal buildings
    this.group = null;
  }
  planeAt(e, n) { const p = this.plane; return p[0] + p[1] * e + p[2] * n; }
  distOutside(e, n) {
    const H = this.hull; let inside = true, best = 1e9;
    for (let i = 0, j = H.length - 1; i < H.length; j = i++) {
      const a = H[j], b = H[i];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      if (ex * (n - a[1]) - ey * (e - a[0]) < 0) inside = false;
      const t = clamp(((e - a[0]) * ex + (n - a[1]) * ey) / (ex * ex + ey * ey), 0, 1);
      best = Math.min(best, Math.hypot(e - a[0] - t * ex, n - a[1] - t * ey));
    }
    return inside ? -best : best;
  }
  // airport-local three coords for (east, north) on the airport surface
  local(e, n, dy = 0, out = new THREE.Vector3()) {
    return out.set(e, this.planeAt(e, n) - (e * e + n * n) / (2 * RE) + dy, -n);
  }
  geoOf(e, n, dy = 0) { return this.frame.toGeo(this.local(e, n, dy)); }
  enOf(lat, lon) { const v = this.frame.toLocal(lat, lon, 0); return [v.x, -v.z]; }
  place(world) {
    if (!this.group) return;
    world.toLocal(this.lat, this.lon, 0, this.group.position);
    world.quatFrom(this.lat, this.lon, this.group.quaternion);
    this.group.updateMatrixWorld(true);
  }

  // ------------------------------------------------------------------ scenery
  build(tex) {
    const g = new THREE.Group(); g.name = 'apt-' + this.icao;
    this.group = g;
    const L = this.local.bind(this);
    const quads = { white: [], yellow: [], pave: [], apron: [], rubber: [], dark: [] };
    const pushQuad = (arr, p0, p1, p2, p3, dy = 0) => { arr.push(L(p0[0], p0[1], dy), L(p1[0], p1[1], dy), L(p2[0], p2[1], dy), L(p0[0], p0[1], dy), L(p2[0], p2[1], dy), L(p3[0], p3[1], dy)); };
    // rectangle in a runway frame (origin o, unit d along, unit r right): s0..s1 along, t0..t1 lateral
    const rect = (arr, o, d, r, s0, s1, t0, t1) => {
      const P = (s, t) => [o[0] + d[0] * s + r[0] * t, o[1] + d[1] * s + r[1] * t];
      pushQuad(arr, P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1));
    };
    const lights = [];
    const addLight = (e, n, col, size = 1, dir = null, extra = 0, kind = 0, dy = 0.4) => {
      const p = L(e, n, dy);
      lights.push({ p, col, size, dir: dir ? new THREE.Vector3(dir[0], 0, -dir[1]) : null, extra, kind });
    };
    const labels = [];

    // ---- runways ----
    for (const rw of this.runways) {
      const [A, B] = rw.ends;
      const len = Math.hypot(B.pos[0] - A.pos[0], B.pos[1] - A.pos[1]);
      const w = rw.widFt * FT;
      const d = [(B.pos[0] - A.pos[0]) / len, (B.pos[1] - A.pos[1]) / len];
      const r = [d[1], -d[0]];
      // pavement in segments so it follows the plane and the curvature
      const seg = Math.max(1, Math.round(len / 60));
      for (let i = 0; i < seg; i++) rect(quads.pave, A.pos, d, r, len * i / seg, len * (i + 1) / seg, -w / 2 - 1.5, w / 2 + 1.5);
      // edge stripes
      rect(quads.white, A.pos, d, r, 0, len, -w / 2 + 0.3, -w / 2 + 1.2);
      rect(quads.white, A.pos, d, r, 0, len, w / 2 - 1.2, w / 2 - 0.3);
      // per-end markings (in that end's landing direction)
      for (const E of [A, B]) {
        const O = E === A ? A.pos : B.pos;
        const dd = E === A ? d : [-d[0], -d[1]];
        const rr = [dd[1], -dd[0]];
        const disp = Math.hypot(E.thr[0] - O[0], E.thr[1] - O[1]);
        const T = [O[0] + dd[0] * disp, O[1] + dd[1] * disp];
        const nStripes = w >= 60 ? 16 : w >= 45 ? 12 : w >= 30 ? 8 : 6;
        const half = nStripes / 2, sw = 1.75, gap = (w / 2 - 3 - 3 - half * sw) / Math.max(1, half - 1);
        for (let k = 0; k < half; k++) {
          const t0 = 3 + k * (sw + gap);
          rect(quads.white, T, dd, rr, 6, 6 + 45.7, t0, t0 + sw); rect(quads.white, T, dd, rr, 6, 6 + 45.7, -t0 - sw, -t0);
        }
        // threshold bar if displaced, arrows in displaced area
        if (disp > 20) {
          rect(quads.white, T, dd, rr, -1.5, 1.5, -w / 2 + 1, w / 2 - 1);
          for (let s = 30; s < disp - 30; s += 60) {
            rect(quads.white, O, dd, rr, s, s + 36, -0.45, 0.45);
            const tip = s + 36;
            for (const sg of [-1, 1]) { const P = (a, b) => [O[0] + dd[0] * a + rr[0] * b, O[1] + dd[1] * a + rr[1] * b]; pushQuad(quads.white, P(tip - 9, sg * 3.6), P(tip, sg * 0.0), P(tip + 0.9, sg * 0.6), P(tip - 8.1, sg * 4.2)); }
          }
        }
        // designation (texture quad, read from the approach)
        labels.push({ T, dd, rr, s: 6 + 45.7 + 12, id: E.id, w });
        // aiming point and touchdown zone
        const inner = Math.min(11, w / 2 - 10);
        if (w >= 30) {
          rect(quads.white, T, dd, rr, 310, 310 + 45.7, inner, inner + 9.1); rect(quads.white, T, dd, rr, 310, 310 + 45.7, -inner - 9.1, -inner);
          const tdz = [[152, 3], [457, 2], [610, 2], [762, 1], [914, 1]];
          for (const [s, nb] of tdz) for (let k = 0; k < nb; k++) {
            const t0 = inner + k * 3.35;
            rect(quads.white, T, dd, rr, s, s + 22.9, t0, t0 + 1.83); rect(quads.white, T, dd, rr, s, s + 22.9, -t0 - 1.83, -t0);
          }
          // rubber deposits in the touchdown zone
          rect(quads.rubber, T, dd, rr, 250, 900, -w * 0.28, w * 0.28);
        }
        // ---- lights for this landing direction ----
        const rr2 = rr;
        // threshold (green, facing approach) and end (red, facing rollout) rows
        for (let k = -7; k <= 7; k++) {
          const t = k / 7 * (w / 2 + 1);
          addLight(T[0] + rr2[0] * t, T[1] + rr2[1] * t, GREEN, 1.2, [-dd[0], -dd[1]], 0.5);
          addLight(O[0] + rr2[0] * t - dd[0] * 1, O[1] + rr2[1] * t - dd[1] * 1, RED, 1.0, [dd[0], dd[1]], 0.5);
        }
        // approach lighting system
        const als = (E.als || '').toUpperCase();
        if (als && als !== 'NONE' && als !== 'N') {
          const long = /ALSF|SALSF|ALSF2|ALSF1/.test(als), med = /MALS|SSAL|SALS|ODALS/.test(als);
          const reach = long ? 730 : med ? 427 : 300;
          const step = long ? 30.5 : 61;
          for (let s = step; s <= reach + 1; s += step) {
            for (let k = -2; k <= 2; k++) { const t = k * 1.0; addLight(T[0] - dd[0] * s + rr2[0] * t, T[1] - dd[1] * s + rr2[1] * t, WHITE, 1.25, [-dd[0], -dd[1]], 0.15, 0, 0.8); }
          }
          // 1000 ft crossbar
          for (let k = -10; k <= 10; k++) { if (Math.abs(k) < 3) continue; addLight(T[0] - dd[0] * 305 + rr2[0] * k * 1.5, T[1] - dd[1] * 305 + rr2[1] * k * 1.5, WHITE, 1.2, [-dd[0], -dd[1]], 0.15, 0, 0.8); }
          // ALSF-2 red side rows (first 1000 ft)
          if (/ALSF2|ALSF-2/.test(als)) for (let s = 30.5; s <= 300; s += 30.5) for (const sg of [-1, 1]) for (let k = 0; k < 3; k++) addLight(T[0] - dd[0] * s + rr2[0] * sg * (11 + k * 1.5), T[1] - dd[1] * s + rr2[1] * sg * (11 + k * 1.5), RED, 1.0, [-dd[0], -dd[1]], 0.15, 0, 0.8);
          // sequenced flashers ("rabbit")
          const fl0 = long ? 305 : 488, fl1 = long ? 730 : 732;
          const nfl = Math.round((fl1 - fl0) / 30.5);
          if (long || /R$/.test(als)) for (let k = 0; k <= nfl; k++) { const s = fl1 - k * 30.5; addLight(T[0] - dd[0] * s, T[1] - dd[1] * s, [1, 1, 1], 2.2, [-dd[0], -dd[1]], k / (nfl + 1), 2, 1.2); }
        }
        // PAPI
        if (E.vgsi && /^P/.test(E.vgsi)) {
          const left = !/R$/.test(E.vgsi);
          const ang = E.vgsiAngle || 3.0, tch = (E.tchFt || 50) * FT;
          const dist = tch / Math.tan(ang * D2R) + 10;
          const side = left ? -1 : 1;
          const thr = [ang + 0.5, ang + 0.17, ang - 0.17, ang - 0.5]; // inner unit first
          for (let k = 0; k < 4; k++) {
            const t = side * (w / 2 + 15 + k * 9);
            addLight(T[0] + dd[0] * dist + rr2[0] * t, T[1] + dd[1] * dist + rr2[1] * t, WHITE, 1.8, [-dd[0], -dd[1]], thr[k], 1, 0.9);
          }
          E.papiPos = [T[0] + dd[0] * dist, T[1] + dd[1] * dist];
        }
        // touchdown zone lights
        if (E.tdzl) for (let s = 30; s <= 900; s += 30) for (const sg of [-1, 1]) for (let k = 0; k < 3; k++) addLight(T[0] + dd[0] * s + rr2[0] * sg * (11 + k * 1.5), T[1] + dd[1] * s + rr2[1] * sg * (11 + k * 1.5), WHITE, 0.7, [-dd[0], -dd[1]], 0.3, 0, 0.15);
        E.T = T; E.dir = dd; E.right = rr2; E.lenM = len; E.widM = w; E.disp = disp;
      }
      // edge lights (white, last 600 m yellow seen from each end — approximated by position)
      for (let s = 0; s <= len + 0.1; s += 60) for (const sg of [-1, 1]) {
        const col = (s > len - 600 || s < 600) && rw.lights === 'HIGH' ? [1, 0.93, 0.75] : WHITE;
        addLight(A.pos[0] + d[0] * s + r[0] * sg * (w / 2 + 1.5), A.pos[1] + d[1] * s + r[1] * sg * (w / 2 + 1.5), col, 0.85);
      }
      // centerline lights
      if (A.cl || B.cl) for (let s = 8; s < len - 8; s += 15.2) {
        const fromEnd = Math.min(s, len - s);
        const k = Math.round(s / 15.2);
        const col = fromEnd < 300 ? RED : fromEnd < 900 && k % 2 ? RED : WHITE;
        addLight(A.pos[0] + d[0] * s, A.pos[1] + d[1] * s, col, 0.6, null, 0, 0, 0.12);
      }
      // centerline stripes
      const s0 = Math.min(len / 2, Math.hypot(A.thr[0] - A.pos[0], A.thr[1] - A.pos[1]) + 6 + 45.7 + 12 + 18.3 + 15);
      const s1 = len - (Math.hypot(B.thr[0] - B.pos[0], B.thr[1] - B.pos[1]) + 6 + 45.7 + 12 + 18.3 + 15);
      for (let s = s0; s + 36.6 < s1; s += 61) rect(quads.white, A.pos, d, r, s, s + 36.6, -0.46, 0.46);
      rw.dir = d; rw.right = r; rw.len = len; rw.w = w;
    }

    // ---- taxiways ----
    const os = this.osm;
    const twLines = [];
    os.edges.forEach(([a, b, wi]) => {
      const way = os.ways[wi]; if (way[1] === 2) return; // runway ways come from FAA data
      const pa = os.nodes[a], pb = os.nodes[b];
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1], l = Math.hypot(dx, dy); if (l < 0.3) return;
      const ux = dx / l, uy = dy / l, rx = uy, ry = -ux, hw = way[2] / 2;
      pushQuad(quads.pave, [pa[0] + rx * hw, pa[1] + ry * hw], [pb[0] + rx * hw, pb[1] + ry * hw], [pb[0] - rx * hw, pb[1] - ry * hw], [pa[0] - rx * hw, pa[1] - ry * hw]);
      // yellow centerline (~15 cm painted, drawn 30 cm for visibility)
      pushQuad(quads.yellow, [pa[0] + rx * 0.16, pa[1] + ry * 0.16], [pb[0] + rx * 0.16, pb[1] + ry * 0.16], [pb[0] - rx * 0.16, pb[1] - ry * 0.16], [pa[0] - rx * 0.16, pa[1] - ry * 0.16]);
      twLines.push([pa, pb, way]);
    });
    // round joints
    const deg = new Map();
    os.edges.forEach(([a, b, wi]) => { if (os.ways[wi][1] === 2) return; for (const n of [a, b]) deg.set(n, Math.max(deg.get(n) || 0, os.ways[wi][2])); });
    for (const [n, w] of deg) {
      const c = os.nodes[n], hw = w / 2, segs = 10;
      for (let k = 0; k < segs; k++) {
        const a0 = k / segs * Math.PI * 2, a1 = (k + 1) / segs * Math.PI * 2;
        quads.pave.push(L(c[0], c[1]), L(c[0] + Math.cos(a1) * hw, c[1] + Math.sin(a1) * hw), L(c[0] + Math.cos(a0) * hw, c[1] + Math.sin(a0) * hw));
      }
    }
    // taxiway lights: green centerline on taxiways, blue edges sparse
    for (const [pa, pb, way] of twLines) {
      const l = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const ux = (pb[0] - pa[0]) / l, uy = (pb[1] - pa[1]) / l;
      for (let s = 0; s < l; s += 30) {
        if (way[1] === 0) addLight(pa[0] + ux * s, pa[1] + uy * s, GREEN, 0.45, null, 0, 0, 0.1);
        if (way[1] === 0 && (Math.floor(s / 30) % 2 === 0)) for (const sg of [-1, 1]) addLight(pa[0] + ux * s + uy * sg * (way[2] / 2 + 1), pa[1] + uy * s - ux * sg * (way[2] / 2 + 1), BLUE, 0.5, null, 0, 0, 0.35);
      }
    }
    // holding positions: four yellow lines across the taxiway + runway guard lights
    this.holdInfo = [];
    for (const h of os.holds) {
      if (h.n == null) continue;
      const c = os.nodes[h.n];
      const e = os.edges.find(([a, b, wi]) => (a === h.n || b === h.n) && os.ways[wi][1] !== 2); if (!e) continue;
      const o = os.nodes[e[0] === h.n ? e[1] : e[0]];
      let ux = c[0] - o[0], uy = c[1] - o[1]; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
      // orient so +u points toward the nearest runway centreline
      const near = this.nearestRunway(c[0], c[1]);
      if (near) { const toR = [near.p[0] - c[0], near.p[1] - c[1]]; if (toR[0] * ux + toR[1] * uy < 0) { ux = -ux; uy = -uy; } }
      const hw = os.ways[e[2]][2] / 2, rx = uy, ry = -ux;
      for (let k = 0; k < 4; k++) {
        const s = -0.9 + k * 0.6;
        const dashed = k >= 2;
        if (!dashed) pushQuad(quads.yellow, [c[0] + ux * s + rx * hw, c[1] + uy * s + ry * hw], [c[0] + ux * (s + 0.3) + rx * hw, c[1] + uy * (s + 0.3) + ry * hw], [c[0] + ux * (s + 0.3) - rx * hw, c[1] + uy * (s + 0.3) - ry * hw], [c[0] + ux * s - rx * hw, c[1] + uy * s - ry * hw]);
        else for (let t = -hw; t < hw; t += 1.8) pushQuad(quads.yellow, [c[0] + ux * s + rx * t, c[1] + uy * s + ry * t], [c[0] + ux * (s + 0.3) + rx * t, c[1] + uy * (s + 0.3) + ry * t], [c[0] + ux * (s + 0.3) + rx * (t + 0.9), c[1] + uy * (s + 0.3) + ry * (t + 0.9)], [c[0] + ux * s + rx * (t + 0.9), c[1] + uy * s + ry * (t + 0.9)]);
      }
      for (const sg of [-1, 1]) addLight(c[0] - ux * 1.5 + rx * sg * (hw + 2), c[1] - uy * 1.5 + ry * sg * (hw + 2), AMBER, 1.1, [-ux, -uy], sg > 0 ? 0 : 0.5, 3, 0.6);
      this.holdInfo.push({ n: h.n, ref: h.ref, p: c, toRunway: [ux, uy], runway: near?.end?.rw?.id });
    }
    // aprons
    for (const poly of os.aprons) {
      const pts = poly.map(q => new THREE.Vector2(q[0], q[1]));
      if (pts.length > 3 && pts[0].distanceTo(pts[pts.length - 1]) < 0.5) pts.pop();
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch { continue; }
      for (const t of tris) for (const i of t) quads.apron.push(L(pts[i].x, pts[i].y));
    }
    // stand lead-in lines
    for (const s of os.stands) if (s.line) for (let i = 1; i < s.line.length; i++) {
      const pa = s.line[i - 1], pb = s.line[i]; const dx = pb[0] - pa[0], dy = pb[1] - pa[1], l = Math.hypot(dx, dy) || 1, rx = dy / l * 0.12, ry = -dx / l * 0.12;
      pushQuad(quads.yellow, [pa[0] + rx, pa[1] + ry], [pb[0] + rx, pb[1] + ry], [pb[0] - rx, pb[1] - ry], [pa[0] - rx, pa[1] - ry]);
    }

    const mk = (arr, mat, layer) => {
      if (!arr.length) return null;
      const geo = new THREE.BufferGeometry().setFromPoints(arr);
      const uv = new Float32Array(arr.length * 2);
      for (let i = 0; i < arr.length; i++) { uv[i * 2] = arr[i].x / 25; uv[i * 2 + 1] = arr[i].z / 25; }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, biased(mat, layer)); m.receiveShadow = true; m.renderOrder = layer; g.add(m); return m;
    };
    mk(quads.apron, new THREE.MeshLambertMaterial({ map: tex.concrete, color: 0xb9b6ae }), 1);
    mk(quads.pave, new THREE.MeshLambertMaterial({ map: tex.asphalt, color: 0x9a9894 }), 2);
    mk(quads.rubber, new THREE.MeshLambertMaterial({ map: tex.rubber, transparent: true, opacity: 0.55, depthWrite: false, color: 0x222222 }), 3);
    mk(quads.white, new THREE.MeshLambertMaterial({ color: 0xf2f2ee }), 4);
    mk(quads.yellow, new THREE.MeshLambertMaterial({ color: 0xe8b632 }), 4);
    // runway designators
    for (const lb of labels) {
      const t = tex.designator(lb.id);
      const len = 18.3 * (lb.id.length > 2 ? 2.15 : 1.15), wd = Math.min(lb.w * 0.55, 20);
      const P = (s, tt) => L(lb.T[0] + lb.dd[0] * s + lb.rr[0] * tt, lb.T[1] + lb.dd[1] * s + lb.rr[1] * tt);
      const geo = new THREE.BufferGeometry().setFromPoints([P(lb.s, -wd / 2), P(lb.s, wd / 2), P(lb.s + len, wd / 2), P(lb.s, -wd / 2), P(lb.s + len, wd / 2), P(lb.s + len, -wd / 2)]);
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, biased(new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.4, depthWrite: false }), 5));
      m.renderOrder = 5; g.add(m);
    }

    // ---- buildings ----
    this.buildBuildings(g, tex);
    // ---- tower + beacon ----
    this.buildTower(g);
    if (this.tower) addLight(this.tower.p[0], this.tower.p[1], [0.4, 1, 0.5], 4, null, 0, 4, this.tower.h + 4);

    // ---- light points ----
    const n = lights.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), dir = new Float32Array(n * 4), ex = new Float32Array(n * 2);
    lights.forEach((l, i) => {
      pos.set([l.p.x, l.p.y, l.p.z], i * 3); col.set(l.col, i * 3);
      if (l.dir) dir.set([l.dir.x, 0, l.dir.z, 1], i * 4); else dir.set([0, 0, 0, 0], i * 4);
      ex[i * 2] = l.extra; ex[i * 2 + 1] = l.kind + l.size * 10;
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    lg.setAttribute('ldir', new THREE.BufferAttribute(dir, 4));
    lg.setAttribute('lex', new THREE.BufferAttribute(ex, 2));
    this.lightMat = lightMaterial();
    this.lights = new THREE.Points(lg, this.lightMat);
    this.lights.frustumCulled = false; this.lights.renderOrder = 20;
    g.add(this.lights);
    this.lightCount = n;
    // windsocks
    this.socks = [];
    for (const w of os.windsocks.slice(0, 6)) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6, 6), new THREE.MeshLambertMaterial({ color: 0xdddddd }));
      pole.position.copy(L(w[0], w[1], 3)); g.add(pole);
      const sock = new THREE.Mesh(new THREE.ConeGeometry(0.45, 3.6, 12, 1, true), new THREE.MeshLambertMaterial({ map: tex.sock, side: THREE.DoubleSide }));
      sock.geometry.rotateX(-Math.PI / 2); sock.geometry.translate(0, 0, -1.8);
      sock.position.copy(L(w[0], w[1], 5.8)); g.add(sock); this.socks.push(sock);
    }
    return g;
  }

  nearestRunway(e, n) {
    let best = null;
    for (const rw of this.runways) {
      const [A, B] = rw.ends;
      const dx = B.pos[0] - A.pos[0], dy = B.pos[1] - A.pos[1], l2 = dx * dx + dy * dy;
      const t = clamp(((e - A.pos[0]) * dx + (n - A.pos[1]) * dy) / l2, 0, 1);
      const p = [A.pos[0] + dx * t, A.pos[1] + dy * t];
      const dist = Math.hypot(e - p[0], n - p[1]);
      if (!best || dist < best.dist) best = { dist, p, t, end: t < 0.5 ? A : B, rw };
    }
    return best;
  }

  buildBuildings(g, tex) {
    const groups = { terminal: { pos: [], uv: [], col: [] }, hangar: { pos: [], uv: [], col: [] }, other: { pos: [], uv: [], col: [] }, roof: { pos: [], uv: [], col: [] } };
    const v = new THREE.Vector3();
    const push = (G, p, u, vv, c) => { G.pos.push(p.x, p.y, p.z); G.uv.push(u, vv); G.col.push(c, c, c); };
    for (const b of this.osm.buildings) {
      const kind = b.k === 'terminal' ? 'terminal' : b.k === 'hangar' ? 'hangar' : 'other';
      const pts = b.pts; if (pts.length < 3) continue;
      let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], c = pts[(i + 1) % pts.length]; area += a[0] * c[1] - c[0] * a[1]; }
      const h = b.h || (kind === 'terminal' ? 17 : kind === 'hangar' ? 21 : Math.abs(area) > 8000 ? 14 : b.k === 'house' || b.k === 'residential' ? 7 : 9);
      const base = Math.min(...pts.map(q => this.planeAt(q[0], q[1]))) - 1.5;
      const ccw = area > 0;
      const shade = 0.82 + ((pts[0][0] * 13.1 + pts[0][1] * 7.3) % 1 + 1) % 1 * 0.18;
      const G = groups[kind];
      let ulen = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        const [p0, p1] = ccw ? [a, c] : [c, a];
        const seg = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const y0 = base, y1 = base + h + 1.5;
        const curv = q => (q[0] * q[0] + q[1] * q[1]) / (2 * RE);
        const A0 = new THREE.Vector3(p0[0], y0 - curv(p0), -p0[1]), A1 = new THREE.Vector3(p1[0], y0 - curv(p1), -p1[1]);
        const B0 = new THREE.Vector3(p0[0], y1 - curv(p0), -p0[1]), B1 = new THREE.Vector3(p1[0], y1 - curv(p1), -p1[1]);
        // texture height: terminal tile = 4 glazed storeys of 4.5 m, other buildings 4 rows of 3.5 m, hangar wall = one tile
        const u0 = ulen / 12, u1 = (ulen + seg) / 12, vt = kind === 'terminal' ? h / 18 : kind === 'hangar' ? 1 : h / 14;
        push(G, A0, u0, 0, shade); push(G, A1, u1, 0, shade); push(G, B1, u1, vt, shade);
        push(G, A0, u0, 0, shade); push(G, B1, u1, vt, shade); push(G, B0, u0, vt, shade);
        ulen += seg;
      }
      // roof
      const v2 = pts.map(q => new THREE.Vector2(q[0], q[1]));
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(v2, []); } catch { continue; }
      const R = groups.roof;
      for (const t of tris) {
        const order = ccw ? t : [t[0], t[2], t[1]];
        for (const i of order) { const q = pts[i]; push(R, new THREE.Vector3(q[0], base + h + 1.5 - (q[0] * q[0] + q[1] * q[1]) / (2 * RE), -q[1]), 0, 0, shade * (kind === 'terminal' ? 0.95 : 0.8)); }
      }
    }
    const mats = {
      terminal: new THREE.MeshLambertMaterial({ map: tex.terminal, vertexColors: true }),
      hangar: new THREE.MeshLambertMaterial({ map: tex.hangar, vertexColors: true }),
      other: new THREE.MeshLambertMaterial({ map: tex.building, vertexColors: true }),
      roof: new THREE.MeshLambertMaterial({ color: 0xa7a59f, vertexColors: true }),
    };
    for (const k in groups) {
      const G = groups[k]; if (!G.pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(G.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(G.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(G.col, 3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mats[k]); m.castShadow = k !== 'roof'; m.receiveShadow = true; g.add(m);
    }
    // jet bridges
    const jb = [];
    for (const line of this.osm.jetBridges || []) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) continue;
      const box = new THREE.BoxGeometry(2.8, 3, l);
      const ang = Math.atan2(b[0] - a[0], b[1] - a[1]);
      box.rotateY(-ang + Math.PI);
      const mid = this.local((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 5.2);
      box.translate(mid.x, mid.y, mid.z);
      jb.push(box);
    }
    if (jb.length) {
      const merged = mergeGeoms(jb);
      const m = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color: 0xc9cbcc })); m.castShadow = true; g.add(m);
    }
  }

  buildTower(g) {
    const t = this.tower; if (!t) return;
    const h = Math.max(30, t.h || 70);
    const base = this.local(t.p[0], t.p[1], 0);
    const grp = new THREE.Group(); grp.position.copy(base);
    const concrete = new THREE.MeshLambertMaterial({ color: 0xd8d6d0 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.2, h - 9, 16), concrete); shaft.position.y = (h - 9) / 2; grp.add(shaft);
    const under = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 3.6, 3, 8), concrete); under.position.y = h - 10.5; grp.add(under);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 7.4, 5, 8, 1, true), new THREE.MeshPhongMaterial({ color: 0x1d2c38, shininess: 80, specular: 0x88aacc, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
    glass.position.y = h - 6.5; grp.add(glass);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.0, 1.6, 8), concrete); roof.position.y = h - 3.2; grp.add(roof);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 6, 6), new THREE.MeshLambertMaterial({ color: 0xbb3322 })); mast.position.y = h; grp.add(mast);
    g.add(grp); this.towerGroup = grp;
    this.towerEye = this.local(t.p[0], t.p[1], h - 6.2);
  }
}

function mergeGeoms(list) {
  let n = 0; for (const g of list) n += g.index ? g.index.count : g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
export { mergeGeoms };
