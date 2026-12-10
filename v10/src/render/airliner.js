// Procedural exterior models of the A320-200 and 737-800, built from published dimensions
// (span, length, height, track, wheelbase, engine positions) with moving flight-control
// surfaces, high-lift devices, landing gear, thrust reversers, spinning fans and lights.
// Liveries are fictional house colours, not real airlines.
import * as THREE from 'three';
import { toCreasedNormals, mergeGeometries } from '../../lib/addons/BufferGeometryUtils.js';
import { D2R, clamp } from '../geo.js';
import { TYPES } from '../aircraft/types.js';

// ------------------------------------------------------------------ helpers
function mono(knots) {
  const n = knots.length, xs = knots.map(k => k[0]), ys = knots.map(k => k[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// grid of rings -> indexed geometry (rings: array of arrays of [x,y,z], all same length; closed loops)
function loft(rings, { uv = null, closed = true } = {}) {
  const nr = rings.length, nc = rings[0].length, cols = closed ? nc + 1 : nc;
  const pos = new Float32Array(nr * cols * 3), uvs = new Float32Array(nr * cols * 2);
  for (let i = 0; i < nr; i++) for (let j = 0; j < cols; j++) {
    const p = rings[i][j % nc], k = i * cols + j;
    pos.set(p, k * 3);
    const t = uv ? uv(i, j, p) : [i / (nr - 1), j / (cols - 1)];
    uvs.set(t, k * 2);
  }
  const idx = [];
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < cols - 1; j++) {
    const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}
// cap a closed ring with a fan; outward = direction the cap should face
function cap(ring, outward) {
  const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length, s[2] + p[2] / ring.length], [0, 0, 0]);
  const pos = [];
  for (let j = 0; j < ring.length; j++) {
    const a = ring[j], b = ring[(j + 1) % ring.length];
    const n = new THREE.Vector3().crossVectors(new THREE.Vector3(a[0] - c[0], a[1] - c[1], a[2] - c[2]), new THREE.Vector3(b[0] - c[0], b[1] - c[1], b[2] - c[2]));
    if (n.dot(outward) >= 0) pos.push(...c, ...a, ...b); else pos.push(...c, ...b, ...a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(pos.length / 3 * 2).fill(0.5), 2));
  return g;
}
// make triangles of a closed-ish surface face away from its centroid
function orientOutward(g) {
  g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3());
  const p = g.attributes.position, idx = g.index.array;
  let s = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    a.fromBufferAttribute(p, idx[i]); b.fromBufferAttribute(p, idx[i + 1]); d.fromBufferAttribute(p, idx[i + 2]);
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), d.clone().sub(a));
    s += n.dot(a.add(b).add(d).multiplyScalar(1 / 3).sub(c));
  }
  if (s < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  return g;
}
function finish(parts, crease = 40) {
  const list = parts.map(g => { const ng = g.index ? g.toNonIndexed() : g; if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(ng.attributes.position.count * 2).fill(0), 2)); return ng; });
  const m = mergeGeometries(list, false);
  return toCreasedNormals(m, crease * D2R);
}

// NACA 4-digit style section, closed trailing edge. Returns loop for chord range [a,b].
function foil(a, b, n, tc, camber = 0.02, pc = 0.4) {
  const yt = x => 5 * tc * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = x => camber === 0 ? 0 : (x < pc ? camber / (pc * pc) * (2 * pc * x - x * x) : camber / ((1 - pc) ** 2) * ((1 - 2 * pc) + 2 * pc * x - x * x));
  const xs = []; for (let i = 0; i <= n; i++) { const t = i / n; xs.push(a + (b - a) * (1 - Math.cos(t * Math.PI)) / 2); }
  const up = xs.slice().reverse().map(x => [x, yc(x) + yt(x)]);
  const lo = xs.map(x => [x, yc(x) - yt(x)]);
  if (a === 0) lo.shift();
  if (b >= 0.999) lo.pop();
  return up.concat(lo);
}

function foilUpper(x, tc, camber = 0.02, pc = 0.4) {
  const yt = 5 * tc * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = x < pc ? camber / (pc * pc) * (2 * pc * x - x * x) : camber / ((1 - pc) ** 2) * ((1 - 2 * pc) + 2 * pc * x - x * x);
  return yc + yt;
}
// lifting surface piece: stations [{x,y,z (LE), c, tc, g (cant rad), tw (deg incidence)}], chord range [a,b]
function surface(stations, a, b, { n = 14, camber = 0.02, mirror = false } = {}) {
  const rings = stations.map(s => foil(a, b, n, s.tc, camber).map(([xc, yc]) => {
    const tw = (s.tw || 0) * D2R, ct = Math.cos(tw), st = Math.sin(tw);
    const along = (xc - 0.25) * s.c, th = yc * s.c;
    const dz = 0.25 * s.c + along * ct + th * st * 0, dy = th - along * st;
    const g = s.g || 0;
    const x = s.x - Math.sin(g) * dy, y = s.y + Math.cos(g) * dy, z = s.z + dz;
    return [mirror ? -x : x, y, z];
  }));
  const g = orientOutward(loft(rings));
  const r0 = rings[0], r1 = rings[rings.length - 1];
  const cen = r => new THREE.Vector3(...r.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0])).multiplyScalar(1 / r.length);
  const c0 = cen(r0), c1 = cen(r1);
  return [g, cap(r0, c0.clone().sub(c1)), cap(r1, c1.clone().sub(c0))];
}

// ------------------------------------------------------------------ type geometry
const GEO = {
  A320: {
    zTip: -17.30, len: 37.57,
    top: [[-17.30, -0.50], [-17.15, -0.05], [-16.9, 0.30], [-16.4, 0.68], [-15.8, 0.93], [-15.38, 1.05], [-15.05, 1.42], [-14.75, 1.78], [-14.3, 1.97], [-13.5, 2.05], [-12.0, 2.07], [12.5, 2.07], [16.0, 1.66], [18.5, 1.35], [20.27, 1.12]],
    bot: [[-17.30, -0.50], [-17.1, -0.95], [-16.6, -1.40], [-15.6, -1.80], [-14.2, -2.00], [-12.5, -2.07], [6.5, -2.07], [10.0, -1.75], [13.0, -1.05], [15.5, -0.29], [18.0, 0.25], [20.27, 0.60]],
    hw: [[-17.30, 0.0], [-17.22, 0.42], [-16.9, 0.85], [-16.3, 1.30], [-15.5, 1.65], [-14.6, 1.86], [-13.5, 1.95], [-12.5, 1.975], [9.5, 1.975], [13.0, 1.55], [16.0, 1.0], [18.5, 0.55], [20.27, 0.22]],
    winRow: { y: 0.45, from: -10.6, to: 11.9, pitch: 0.533, w: 0.23, h: 0.33 },
    doors: [{ z: -12.0, w: 0.81, y0: -0.95, y1: 1.02 }, { z: 12.8, w: 0.81, y0: -0.95, y1: 1.02 }],
    exits: [-0.95, 0.05], exitW: 0.51,
    cargo: [[-7.6, -5.9], [5.6, 7.3]],
    cockpit: { ws: [-15.38, -14.82] }, // windshield centre post: lower and upper end (side windows: cockpitWindows)
    wing: { zLE0: -4.4, root: 7.4, kink: 6.3, tipX: 17.5, tipC: 1.5, sweep: 27, dih: 5.1, y0: -1.35, tcR: 0.15, tcT: 0.105, flaps: [[2.0, 6.3], [6.3, 13.2]], ail: [13.2, 16.6], slats: [[2.3, 5.2], [6.4, 17.3]], spoilers: [[2.4, 6.1], [6.5, 12.9]] },
    winglet: 'sharklet',
    fin: { z: 12.0, y: 1.3, c: 6.4, top: 8.48, sweep: 40, tipC: 2.0 },
    hs: { z: 15.0, y: 0.70, c: 3.9, semi: 6.22, sweep: 32, tipC: 1.3, dih: 6 },
    eng: { x: 5.75, y: -1.80, z: -5.9, r: 1.0, len: 4.6, flat: 0, pylonTop: -0.92 },
    gearH: { main: -1.25, nose: -1.75 }, tyre: { main: 0.585, nose: 0.38, mainW: 0.40, noseW: 0.22, mainSpread: 0.465, noseSpread: 0.25 },
    fairing: { y: -1.55, z: 0.4, sx: 2.25, sy: 0.75, sz: 6.5 },
  },
  B738: {
    zTip: -19.60, len: 39.47,
    top: [[-19.6, -0.45], [-19.48, -0.05], [-19.25, 0.28], [-18.85, 0.66], [-18.45, 0.93], [-18.27, 1.04], [-17.95, 1.44], [-17.65, 1.80], [-17.2, 1.97], [-16.4, 2.0], [-15.0, 2.0], [12.0, 2.0], [15.5, 1.62], [18.0, 1.42], [19.87, 1.25]],
    bot: [[-19.6, -0.45], [-19.42, -0.90], [-18.9, -1.35], [-18.0, -1.75], [-16.8, -1.95], [-15.5, -2.0], [6.0, -2.0], [9.5, -1.65], [13.0, -0.95], [17.0, 0.27], [19.87, 0.75]],
    hw: [[-19.6, 0.0], [-19.52, 0.40], [-19.2, 0.82], [-18.6, 1.25], [-17.9, 1.60], [-17.0, 1.82], [-16.0, 1.88], [9.0, 1.88], [12.5, 1.5], [15.5, 1.0], [18.0, 0.58], [19.87, 0.25]],
    winRow: { y: 0.42, from: -13.6, to: 13.0, pitch: 0.508, w: 0.24, h: 0.34 },
    doors: [{ z: -15.0, w: 0.86, y0: -1.0, y1: 1.0 }, { z: 13.9, w: 0.76, y0: -1.0, y1: 1.0 }],
    exits: [-0.35, 0.62], exitW: 0.51,
    cargo: [[-10.4, -9.2], [6.2, 7.4]],
    cockpit: { ws: [-18.27, -17.72] },
    wing: { zLE0: -4.6, root: 7.6, kink: 5.8, tipX: 17.4, tipC: 1.25, sweep: 28, dih: 6.0, y0: -1.45, tcR: 0.15, tcT: 0.105, flaps: [[2.0, 5.8], [5.8, 12.8]], ail: [12.8, 16.4], slats: [[2.3, 4.4], [5.4, 17.2]], spoilers: [[2.4, 5.5], [6.0, 12.5]] },
    winglet: 'blended',
    fin: { z: 10.2, y: 1.3, c: 7.0, top: 9.85, sweep: 35, tipC: 2.2 },
    hs: { z: 14.2, y: 0.65, c: 4.2, semi: 7.17, sweep: 30, tipC: 1.3, dih: 7 },
    eng: { x: 4.91, y: -1.35, z: -7.0, r: 0.98, len: 4.4, flat: 0.78, pylonTop: -0.72 },
    gearH: { main: -1.35, nose: -1.75 }, tyre: { main: 0.565, nose: 0.343, mainW: 0.38, noseW: 0.20, mainSpread: 0.44, noseSpread: 0.23 },
    fairing: { y: -1.45, z: 0.5, sx: 2.1, sy: 0.70, sz: 6.0 },
  },
};

export const LIVERIES = {
  LUMEN: { name: 'LUMEN', icao: 'LMN', call: 'LUMEN', title: 'LUMEN', body: '#f4f6f8', belly: '#1d2b53', stripe: '#19b3b1', tail: '#1d2b53', tail2: '#19b3b1', cowl: '#1d2b53', lip: '#19b3b1', font: '800 {s}px "Avenir Next", "Helvetica Neue", Arial, sans-serif', titleColor: '#1d2b53', emblem: 'star' },
  BAYLINE: { name: 'Bayline', icao: 'BYL', call: 'BAYLINE', title: 'Bayline', body: '#f7f7f5', belly: '#c8ccd0', stripe: '#d1343a', tail: '#d1343a', tail2: '#ffffff', cowl: '#d1343a', lip: '#e8e8e8', font: 'italic 700 {s}px Georgia, "Times New Roman", serif', titleColor: '#b3262c', emblem: 'wave' },
  PINEWOOD: { name: 'Pinewood', icao: 'PWD', call: 'PINEWOOD', title: 'PINEWOOD', body: '#f3f4ef', belly: '#2e5e3e', stripe: '#8fc23f', tail: '#2e5e3e', tail2: '#8fc23f', cowl: '#d9dcd5', lip: '#2e5e3e', font: '700 {s}px "Gill Sans", "Trebuchet MS", sans-serif', titleColor: '#2e5e3e', emblem: 'tree' },
  SUNMESA: { name: 'Sun Mesa', icao: 'SMX', call: 'SUN MESA', title: 'SUN MESA', body: '#fbf8f2', belly: '#e9e3d6', stripe: '#f08a24', tail: '#f08a24', tail2: '#ffd34d', cowl: '#f08a24', lip: '#5a3a1a', font: '800 {s}px "Futura", "Avenir Next", Arial, sans-serif', titleColor: '#c85d12', emblem: 'sun' },
};

// ------------------------------------------------------------------ livery painting
function liveryCanvas(G, L, reg) {
  const W = 4096, H = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const top = mono(G.top), bot = mono(G.bot);
  const U = z => (z - G.zTip) / G.len * W;
  // phi (deg from top) for a body height y at station z
  const phiAt = (z, y) => { const t = top(z), b = bot(z), c = (t + b) / 2, h = (t - b) / 2; return Math.acos(clamp((y - c) / h, -1, 1)) / D2R; };
  const V = (side, phi) => (side === 'R' ? phi / 360 : 1 - phi / 360) * H;
  const band = (side, z0, z1, phi0, phi1, fill) => { x.fillStyle = fill; const a = V(side, phi0), b = V(side, phi1); x.fillRect(U(z0), Math.min(a, b), U(z1) - U(z0), Math.abs(b - a)); };
  // base
  x.fillStyle = L.body; x.fillRect(0, 0, W, H);
  for (const s of ['R', 'L']) {
    band(s, G.zTip - 1, G.zTip + G.len + 1, 113, 181, L.belly);
    band(s, G.zTip - 1, G.zTip + G.len + 1, 108.5, 111.5, L.stripe);
  }
  // polygon in (z, y-at-station) coords on one side
  const poly = (side, pts, fill, stroke) => {
    x.beginPath(); pts.forEach(([z, y], i) => { const px = U(z), py = V(side, phiAt(z, y)); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.closePath();
    if (fill) { x.fillStyle = fill; x.fill(); } if (stroke) { x.strokeStyle = stroke; x.lineWidth = 2; x.stroke(); }
  };
  const rrect = (side, zc, yc, w, h, r, fill, stroke) => {
    const pts = []; const N = 6;
    const cs = [[zc + w / 2 - r, yc + h / 2 - r, 0], [zc - w / 2 + r, yc + h / 2 - r, 90], [zc - w / 2 + r, yc - h / 2 + r, 180], [zc + w / 2 - r, yc - h / 2 + r, 270]];
    for (const [cz, cy, a0] of cs) for (let i = 0; i <= N; i++) { const a = (a0 + 90 * i / N) * D2R; pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]); }
    poly(side, pts, fill, stroke);
  };
  const wr = G.winRow;
  const skip = [...G.doors.map(d => [d.z - d.w / 2 - 0.25, d.z + d.w / 2 + 0.25]), ...G.exits.map(e => [e - 0.32, e + 0.32])];
  for (const s of ['R', 'L']) {
    for (let z = wr.from; z <= wr.to; z += wr.pitch) {
      if (skip.some(([a, b]) => z > a && z < b)) continue;
      rrect(s, z, wr.y, wr.w, wr.h, 0.09, '#232a33');
      rrect(s, z - 0.02, wr.y + 0.03, wr.w * 0.6, wr.h * 0.35, 0.05, 'rgba(150,170,190,0.35)');
    }
    for (const d of G.doors) { rrect(s, d.z, (d.y0 + d.y1) / 2, d.w, d.y1 - d.y0, 0.12, null, 'rgba(40,40,45,0.75)'); rrect(s, d.z, wr.y + 0.25, 0.2, 0.25, 0.08, '#232a33'); }
    for (const e of G.exits) { rrect(s, e, wr.y - 0.18, G.exitW, 0.92, 0.1, null, 'rgba(40,40,45,0.7)'); rrect(s, e, wr.y, wr.w, wr.h, 0.09, '#232a33'); }
    if (s === 'R') for (const [a, b] of G.cargo) rrect(s, (a + b) / 2, -1.35, b - a, 0.95, 0.1, null, 'rgba(40,40,45,0.6)');
  }
  // cockpit windows (shared with the interior mask)
  drawCockpitWindows(x, G, U, V, top, bot, '#151b22');
  // titles
  const title = (side, text, zc, y0, y1, color, font) => {
    const p0 = phiAt(zc, y1), p1 = phiAt(zc, y0);
    const hPx = Math.abs(V(side, p1) - V(side, p0));
    const tc = document.createElement('canvas'); const fs = Math.round(hPx * 1.25);
    const tx = tc.getContext('2d'); tx.font = font.replace('{s}', fs); const tw = tx.measureText(text).width;
    tc.width = Math.ceil(tw + 8); tc.height = Math.ceil(hPx);
    tx.font = font.replace('{s}', fs); tx.fillStyle = color; tx.textBaseline = 'alphabetic'; tx.fillText(text, 4, hPx * 0.86);
    // keep the text proportions in metres: width along fuselage in px is metres*W/len, height around is ~phi px
    const mPerPxH = (y1 - y0) / hPx, wantLenM = tc.width * mPerPxH, wPx = wantLenM / G.len * W;
    const xc = U(zc), yTop = Math.min(V(side, p0), V(side, p1));
    x.save();
    if (side === 'R') { x.translate(xc + wPx / 2, yTop); x.scale(-1, 1); x.drawImage(tc, 0, 0, wPx, hPx); }
    else { x.translate(xc - wPx / 2, yTop + hPx); x.scale(1, -1); x.drawImage(tc, 0, 0, wPx, hPx); }
    x.restore();
  };
  for (const s of ['R', 'L']) {
    title(s, L.title, G.zTip + G.len * 0.25, 0.82, 1.55, L.titleColor, L.font);
    title(s, reg, G.zTip + G.len * 0.83, -0.25, 0.08, '#3a3f45', '600 {s}px Arial, sans-serif');
  }
  return cv;
}
// Cockpit window outlines as polygons of [z, phi] (phi = degrees round from the crown), laid out from the
// pilots' design eye with the sight angles of the real flight decks: windshield from the centre post to about
// 50 deg left, sliding side window 58-98 deg, fixed aft window 106-127 deg, each from about 20 deg below to
// 14 deg above the eye. Corners are [azimuth left of the nose, elevation] rays projected onto the skin; 'z0' / 'z1'
// pin the windshield's centre post to the nose profile. Shared by the painted exterior and the cockpit interior.
const WIN_DESIGN = {
  ws: [['z0', 1.7], [50, -19], [46, 24], ['z1', 1.4]],
  side1: [[58, -21], [58, 16], [98, 14], [98, -22]],
  side2: [[106, -20], [106, 13], [127, 11], [123, -17]],
};
export function cockpitWindows(key) {
  const G = GEO[key];
  if (G.winPolys) return G.winPolys;
  const top = mono(G.top), bot = mono(G.bot), hw = mono(G.hw), E = TYPES[key].eye;
  const sect = z => { const t = top(z), b = bot(z); return { w: hw(z), c: (t + b) / 2, h: (t - b) / 2 }; };
  const outside = (x, y, z) => { const q = sect(z); return (x / q.w) ** 2 + ((y - q.c) / q.h) ** 2 > 1; };
  const proj = (az, el) => {
    const d = [-Math.sin(az * D2R) * Math.cos(el * D2R), Math.sin(el * D2R), -Math.cos(az * D2R) * Math.cos(el * D2R)];
    const at = t => [E[0] + d[0] * t, E[1] + d[1] * t, E[2] + d[2] * t];
    let a = 0, b = 0.05; while (!outside(...at(b)) && b < 6) b += 0.05;
    for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (outside(...at(m))) b = m; else a = m; }
    const p = at(a), q = sect(p[2]);
    return [p[2], Math.atan2(Math.abs(p[0]) / q.w, (p[1] - q.c) / q.h) / D2R];
  };
  const out = [];
  for (const [name, corners] of Object.entries(WIN_DESIGN)) {
    const pts = corners.map(([a, b]) => a === 'z0' ? [G.cockpit.ws[0], b] : a === 'z1' ? [G.cockpit.ws[1], b] : proj(a, b));
    for (const side of ['R', 'L']) out.push({ side, name, pts });
  }
  return (G.winPolys = out);
}
function drawCockpitWindows(x, G, U, V, top, bot, fill) {
  const key = Object.keys(GEO).find(k => GEO[k] === G);
  x.fillStyle = fill;
  for (const w of cockpitWindows(key)) {
    x.beginPath(); w.pts.forEach(([z, ph], i) => { const px = U(z), py = V(w.side, ph); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.closePath(); x.fill();
  }
}

function finCanvas(L) {
  const W = 512, H = 512, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  x.translate(0, H); x.scale(1, -1); // draw with y up (fin root at bottom)
  x.fillStyle = L.tail; x.fillRect(0, 0, W, H);
  x.fillStyle = L.tail2; x.strokeStyle = L.tail2;
  const cx = W * 0.62, cy = H * 0.55;
  if (L.emblem === 'star') {
    x.beginPath(); for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, r = i % 2 ? 26 : 92; x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 1.0); } x.closePath(); x.fill();
    x.lineWidth = 10; x.beginPath(); x.arc(cx - 40, cy - 70, 210, 0.15, 1.35); x.stroke();
  } else if (L.emblem === 'wave') {
    x.lineWidth = 26; for (let k = 0; k < 3; k++) { x.beginPath(); for (let i = 0; i <= 40; i++) { const px = i / 40 * W, py = H * 0.35 + k * 60 + Math.sin(i / 40 * 6.28 + k) * 30; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); }
  } else if (L.emblem === 'tree') {
    x.beginPath(); x.moveTo(cx, cy + 120); x.lineTo(cx - 85, cy - 40); x.lineTo(cx + 85, cy - 40); x.closePath(); x.fill();
    x.beginPath(); x.moveTo(cx, cy + 40); x.lineTo(cx - 105, cy - 120); x.lineTo(cx + 105, cy - 120); x.closePath(); x.fill();
  } else {
    x.beginPath(); x.arc(cx, cy, 80, 0, 7); x.fill(); x.lineWidth = 12;
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; x.beginPath(); x.moveTo(cx + Math.cos(a) * 100, cy + Math.sin(a) * 100); x.lineTo(cx + Math.cos(a) * 140, cy + Math.sin(a) * 140); x.stroke(); }
  }
  return cv;
}
function fanCanvas() {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const x = cv.getContext('2d');
  x.fillStyle = '#1b1d20'; x.fillRect(0, 0, S, S);
  x.translate(S / 2, S / 2);
  for (let i = 0; i < 24; i++) {
    x.rotate(Math.PI * 2 / 24);
    const g = x.createLinearGradient(0, 0, S / 2, 0); g.addColorStop(0, '#5b6168'); g.addColorStop(1, '#8b9299');
    x.fillStyle = g; x.beginPath(); x.moveTo(18, -3); x.quadraticCurveTo(70, -14, S / 2, -12); x.lineTo(S / 2, 0); x.quadraticCurveTo(70, 2, 18, 4); x.fill();
  }
  x.fillStyle = '#e8e8e8'; x.beginPath(); x.arc(0, 0, 30, 0, 7); x.fill();
  x.strokeStyle = '#222'; x.lineWidth = 6; x.beginPath(); for (let i = 0; i < 40; i++) { const a = i / 40 * 4.5, r = 4 + i * 0.6; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); } x.stroke();
  return cv;
}
const texCache = new Map();
function canvasTex(key, make, srgb = true) {
  if (texCache.has(key)) return texCache.get(key);
  const t = new THREE.CanvasTexture(make()); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8;
  texCache.set(key, t); return t;
}

// ------------------------------------------------------------------ glow lights
export function glowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 800 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 color; attribute float size; attribute float inten;
      uniform float uScale; varying vec3 vC; varying float vI;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float px = size * uScale / max(0.5, -mv.z);
        gl_PointSize = clamp(max(px, 2.5) * (0.6 + 0.8 * sqrt(inten)), 0.0, 90.0);
        vC = color; vI = inten;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vC; varying float vI;
      void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
        float a = (exp(-r * r * 7.0) + 0.25 * exp(-r * r * 1.6)) * vI; if (a < 0.006) discard;
        gl_FragColor = vec4(vC * a * 1.6, a);
        #include <logdepthbuf_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

// ------------------------------------------------------------------ model
const geoCache = new Map();

export class AirlinerModel {
  constructor(typeKey, type, liveryKey = 'LUMEN', reg = 'N320LM', { player = false } = {}) {
    this.typeKey = typeKey; this.type = type; this.G = GEO[typeKey]; this.L = LIVERIES[liveryKey] || LIVERIES.LUMEN;
    this.group = new THREE.Group(); this.group.name = 'airliner-' + typeKey;
    this.player = player;
    this.fanAngle = [0, 0]; this.wheelAngle = 0; this.t = Math.random() * 10;
    this.smokes = [];
    this.build(reg);
  }
  get profile() { return { top: mono(this.G.top), bot: mono(this.G.bot), hw: mono(this.G.hw) }; }

  fuselageGeom() {
    const key = this.typeKey + ':fus'; if (geoCache.has(key)) return geoCache.get(key);
    const G = this.G, top = mono(G.top), bot = mono(G.bot), hw = mono(G.hw);
    const zs = new Set();
    for (let i = 0; i <= 44; i++) zs.add(G.zTip + 5.2 * Math.pow(i / 44, 1.55));
    for (let z = G.zTip + 5.6; z < G.zTip + G.len - 11; z += 1.0) zs.add(z);
    for (let i = 0; i <= 36; i++) zs.add(G.zTip + G.len - 11 + 11 * i / 36);
    const zl = [...zs].sort((a, b) => a - b);
    const K = 72;
    const rings = zl.map(z => {
      const t = top(z), b = bot(z), w = Math.max(0.002, hw(z)), c = (t + b) / 2, h = Math.max(0.002, (t - b) / 2);
      const r = [];
      for (let j = 0; j < K; j++) { const th = j / K * Math.PI * 2; r.push([w * Math.sin(th), c + h * Math.cos(th), z]); }
      return r;
    });
    const g = loft(rings, { uv: (i, j) => [(zl[i] - G.zTip) / G.len, j / K] });
    // rings run nose->tail, theta clockwise seen from behind: fix outward winding
    orientOutward(g); g.computeVertexNormals();
    const tail = rings[rings.length - 1];
    const capG = cap(tail, new THREE.Vector3(0, 0, 1)); capG.computeVertexNormals();
    geoCache.set(key, { body: g, tailCap: capG, zl });
    return geoCache.get(key);
  }

  wingStations(mirror = false) {
    const W = this.G.wing, tl = Math.tan(W.sweep * D2R), dih = Math.tan(W.dih * D2R);
    const teIn = W.zLE0 + W.root; // straight inboard trailing edge
    const kinkLE = W.zLE0 + W.kink * tl, kinkC = teIn - kinkLE;
    const tipLE = W.zLE0 + W.tipX * tl;
    const at = x => {
      const zLE = W.zLE0 + x * tl;
      const zTE = x <= W.kink ? teIn : teIn + (x - W.kink) / (W.tipX - W.kink) * (tipLE + W.tipC - teIn);
      const f = x / W.tipX;
      return { x, y: W.y0 + x * dih, z: zLE, c: zTE - zLE, tc: W.tcR + (W.tcT - W.tcR) * f, tw: 2.0 - 3.5 * f };
    };
    return { at, kinkC, tipLE };
  }

  build(reg) {
    const G = this.G, T = this.type, L = this.L, grp = this.group;
    const liv = canvasTex('liv:' + this.typeKey + ':' + L.icao + ':' + reg, () => liveryCanvas(G, L, reg));
    const bodyMat = new THREE.MeshStandardMaterial({ map: liv, metalness: 0.25, roughness: 0.34 });
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xb9bec4, metalness: 0.55, roughness: 0.42 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.4, roughness: 0.6 });
    const gearMat = new THREE.MeshStandardMaterial({ color: 0xd4d6d8, metalness: 0.6, roughness: 0.35 });
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1b, metalness: 0, roughness: 0.9 });
    const cowlMat = new THREE.MeshStandardMaterial({ color: L.cowl, metalness: 0.3, roughness: 0.3 });
    const lipMat = new THREE.MeshStandardMaterial({ color: 0xd7dade, metalness: 0.85, roughness: 0.25 });
    const finMat = new THREE.MeshStandardMaterial({ map: canvasTex('fin:' + L.icao, () => finCanvas(L)), metalness: 0.2, roughness: 0.35 });
    this.mats = { bodyMat, wingMat, darkMat, gearMat, tyreMat, cowlMat, finMat };
    const add = (geom, mat, parent = grp, shadow = true) => { const m = new THREE.Mesh(geom, mat); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; };

    // fuselage
    const F = this.fuselageGeom();
    this.fuselage = add(F.body, bodyMat);
    add(F.tailCap, darkMat);
    // belly fairing
    const fa = G.fairing;
    const fg = new THREE.SphereGeometry(1, 40, 20); fg.scale(fa.sx, fa.sy, fa.sz); fg.translate(0, fa.y, fa.z);
    add(fg, new THREE.MeshStandardMaterial({ color: L.belly, metalness: 0.25, roughness: 0.4 }));

    // wings (fixed part [0, 0.74]) + centre box
    const ws = this.wingStations();
    const Wg = G.wing;
    const xs = [0, 2.0, Wg.kink, (Wg.kink + Wg.tipX) / 2, Wg.tipX];
    const allBreaks = [...new Set([...xs, ...Wg.flaps.flat(), ...Wg.ail, ...Wg.slats.flat(), ...Wg.spoilers.flat()])].filter(v => v >= 0 && v <= Wg.tipX).sort((a, b) => a - b);
    for (const mirror of [false, true]) {
      const parts = [];
      parts.push(...surface(allBreaks.map(ws.at), 0, 0.74, { mirror }));
      // trailing edge pieces that do not move
      const fixedTE = [[0, Wg.flaps[0][0]], [Wg.ail[1], Wg.tipX]];
      for (const [a, b] of fixedTE) if (b > a) parts.push(...surface([ws.at(a), ws.at(b)], 0.74, 1.0, { mirror }));
      // winglet
      const tip = ws.at(Wg.tipX);
      const wl = G.winglet === 'sharklet'
        ? [tip, { x: tip.x + 0.22, y: tip.y + 0.32, z: tip.z + 0.30, c: tip.c * 0.82, tc: 0.10, g: 0.75 }, { x: tip.x + 0.38, y: tip.y + 0.80, z: tip.z + 0.75, c: tip.c * 0.62, tc: 0.09, g: 1.40 }, { x: tip.x + 0.45, y: tip.y + 2.35, z: tip.z + 1.80, c: 0.38, tc: 0.08, g: 1.45 }]
        : [tip, { x: tip.x + 0.25, y: tip.y + 0.22, z: tip.z + 0.45, c: tip.c * 0.8, tc: 0.10, g: 0.6 }, { x: tip.x + 0.45, y: tip.y + 0.75, z: tip.z + 1.15, c: tip.c * 0.6, tc: 0.09, g: 1.25 }, { x: tip.x + 0.55, y: tip.y + 2.45, z: tip.z + 2.9, c: 0.36, tc: 0.08, g: 1.38 }];
      parts.push(...surface(wl, 0, 1, { mirror, camber: 0.01 }));
      add(finish(parts), wingMat);
    }
    { const s0 = ws.at(0); const cb = surface([{ ...s0, x: -2.0 }, { ...s0, x: 2.0 }], 0, 1); add(finish(cb), wingMat); }

    // moving wing parts
    this.surf = { flaps: [], ail: [], slats: [], spoil: [], elev: [], rud: null, hs: null };
    const pivotPart = (parts, p0, p1, mat, parent = grp) => {
      const P0 = new THREE.Vector3(...p0), P1 = new THREE.Vector3(...p1);
      const axis = P1.clone().sub(P0).normalize(); if (axis.x < 0 || (Math.abs(axis.x) < 0.3 && axis.y < 0)) axis.negate();
      const geom = finish(parts); geom.translate(-P0.x, -P0.y, -P0.z);
      const piv = new THREE.Group(); piv.position.copy(P0); parent.add(piv);
      const m = new THREE.Mesh(geom, mat); m.castShadow = true; m.receiveShadow = true; piv.add(m);
      return { piv, axis, base: P0.clone(), mesh: m };
    };
    const hinge = (st, xc, mirror) => { const s = st; const yLE = s.y; return [mirror ? -s.x : s.x, yLE - 0.02 * s.c, s.z + xc * s.c]; };
    for (const mirror of [false, true]) {
      const side = mirror ? -1 : 1;
      for (const [a, b] of Wg.flaps) {
        const sa = ws.at(a), sb = ws.at(b);
        const p = pivotPart(surface([sa, sb], 0.74, 1.0, { mirror }), hinge(sa, 0.74, mirror), hinge(sb, 0.74, mirror), wingMat);
        p.side = side; p.chord = (sa.c + sb.c) / 2 * 0.26; this.surf.flaps.push(p);
      }
      { const sa = ws.at(Wg.ail[0]), sb = ws.at(Wg.ail[1]);
        const p = pivotPart(surface([sa, sb], 0.74, 1.0, { mirror }), hinge(sa, 0.74, mirror), hinge(sb, 0.74, mirror), wingMat); p.side = side; this.surf.ail.push(p); }
      for (const [a, b] of Wg.slats) {
        const sa = ws.at(a), sb = ws.at(b);
        const p = pivotPart(surface([sa, sb], 0, 0.14, { mirror }), hinge(sa, 0.14, mirror), hinge(sb, 0.14, mirror), wingMat);
        p.side = side; p.chord = (sa.c + sb.c) / 2 * 0.14; p.mesh.visible = false; this.surf.slats.push(p);
      }
      for (const [a, b] of Wg.spoilers) {
        // thin plates on the upper surface just ahead of the flaps
        const n = 5;
        for (let i = 0; i < n; i++) {
          const xa = a + (b - a) * i / n + 0.05, xb = a + (b - a) * (i + 1) / n - 0.05;
          const sa = ws.at(xa), sb = ws.at(xb);
          const up = (s, xc) => s.y + foilUpper(xc, s.tc) * s.c - (xc - 0.25) * s.c * Math.sin((s.tw || 0) * D2R);
          const P = (s, xc) => [mirror ? -s.x : s.x, up(s, xc) + 0.02, s.z + xc * s.c];
          const q = [P(sa, 0.58), P(sb, 0.58), P(sb, 0.74), P(sa, 0.74)];
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3], ...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]], 3)); g.computeVertexNormals();
          const p = pivotPart([g], q[0], q[1], wingMat); p.side = side; p.idx = i + (a < 3 ? 0 : n); p.mesh.visible = false; this.surf.spoil.push(p);
        }
      }
    }

    // horizontal stabiliser (THS rotates; elevators hinge on it)
    const H = G.hs, htl = Math.tan(H.sweep * D2R), hd = Math.tan(H.dih * D2R);
    const hsAt = x => ({ x, y: H.y + x * hd, z: H.z + x * htl, c: H.c + (H.tipC - H.c) * x / H.semi, tc: 0.10, tw: 0 });
    const hsPiv = new THREE.Group(); const hsP0 = new THREE.Vector3(0, H.y, H.z + H.c * 0.62); hsPiv.position.copy(hsP0); grp.add(hsPiv);
    this.surf.hs = { piv: hsPiv, axis: new THREE.Vector3(1, 0, 0) };
    for (const mirror of [false, true]) {
      const parts = surface([hsAt(0), hsAt(H.semi * 0.5), hsAt(H.semi)], 0, 0.70, { mirror, camber: -0.01 });
      const g = finish(parts); g.translate(-hsP0.x, -hsP0.y, -hsP0.z); const m = new THREE.Mesh(g, wingMat); m.castShadow = true; hsPiv.add(m);
      const sa = hsAt(0.9), sb = hsAt(H.semi * 0.97);
      const hp = s => [mirror ? -s.x : s.x, s.y - hsP0.y, s.z + 0.70 * s.c - hsP0.z];
      const parts2 = surface([sa, sb], 0.70, 1.0, { mirror, camber: -0.01 }).map(gg => { gg.translate(-hsP0.x, -hsP0.y, -hsP0.z); return gg; });
      const p = pivotPart(parts2, hp(sa), hp(sb), wingMat, hsPiv); this.surf.elev.push(p);
    }
    // fin + rudder
    const Fi = G.fin, ftl = Math.tan(Fi.sweep * D2R), fh = Fi.top - Fi.y;
    const finAt = t => ({ x: 0, y: Fi.y + fh * t, z: Fi.z + fh * t * ftl, c: Fi.c + (Fi.tipC - Fi.c) * t, tc: 0.105, g: Math.PI / 2 });
    {
      const parts = surface([finAt(0), finAt(0.5), finAt(1)], 0, 0.68, { camber: 0 });
      const g = finish(parts);
      // planar UVs for the tail art
      const p = g.attributes.position, uv = new Float32Array(p.count * 2);
      const z0 = Fi.z, z1 = Fi.z + fh * ftl + Fi.tipC, y0 = Fi.y, y1 = Fi.top;
      for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getZ(i) - z0) / (z1 - z0); uv[i * 2 + 1] = (p.getY(i) - y0) / (y1 - y0); }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      add(g, finMat);
      const sa = finAt(0.06), sb = finAt(0.97);
      const hp = s => [0, s.y, s.z + 0.68 * s.c];
      const rp = pivotPart(surface([sa, sb], 0.68, 1.0, { camber: 0 }), hp(sa), hp(sb), finMat);
      // the rudder carries the same art: re-map UVs in pivot-local coords
      const rg = rp.mesh.geometry, rpos = rg.attributes.position, ruv = new Float32Array(rpos.count * 2);
      for (let i = 0; i < rpos.count; i++) { ruv[i * 2] = (rpos.getZ(i) + rp.base.z - z0) / (z1 - z0); ruv[i * 2 + 1] = (rpos.getY(i) + rp.base.y - y0) / (y1 - y0); }
      rg.setAttribute('uv', new THREE.BufferAttribute(ruv, 2));
      this.surf.rud = rp;
    }

    // engines
    this.engines = [];
    const E = G.eng;
    const prof = [ // [axial from inlet, radius] fractions of len / r
      [0.115, 0.80], [0.04, 0.84], [0.0, 0.88], [0.012, 0.95], [0.05, 0.99], [0.20, 1.0], [0.42, 0.985], [0.62, 0.90], [0.70, 0.84],
      [0.70, 0.64], [0.78, 0.60], [0.88, 0.52], [0.90, 0.40], [1.02, 0.10], [1.04, 0.0],
    ];
    const lathe = new THREE.LatheGeometry(prof.map(([a, r]) => new THREE.Vector2(r * E.r, a * E.len)), 48);
    lathe.rotateX(Math.PI / 2); // lathe axis +y -> body +z (aft)
    // flatten the bottom of the 737 nacelle
    if (E.flat) { const p = lathe.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < -E.r * E.flat) p.setY(i, -E.r * E.flat + (y + E.r * E.flat) * 0.45); } }
    lathe.computeVertexNormals();
    const fanTex = canvasTex('fan', fanCanvas);
    for (const side of [-1, 1]) {
      const eg = new THREE.Group(); eg.position.set(side * E.x, E.y, E.z); grp.add(eg);
      const n = new THREE.Mesh(lathe, cowlMat); n.castShadow = true; n.receiveShadow = true; eg.add(n);
      // lip ring
      const lip = new THREE.Mesh(new THREE.TorusGeometry(E.r * 0.86, E.r * 0.045, 8, 48), lipMat); lip.position.z = 0.02; eg.add(lip);
      // translating reverser sleeve (dark band revealed when it moves aft)
      const cascade = new THREE.Mesh(new THREE.CylinderGeometry(E.r * 0.93, E.r * 0.93, 0.5, 40, 1, true), darkMat);
      cascade.rotation.x = Math.PI / 2; cascade.position.z = E.len * 0.55; cascade.visible = false; eg.add(cascade);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(E.r * 0.80, 48), new THREE.MeshStandardMaterial({ map: fanTex, metalness: 0.6, roughness: 0.4 }));
      fan.position.z = E.len * 0.115 + 0.01; fan.rotation.y = Math.PI; eg.add(fan);
      const spin = new THREE.Mesh(new THREE.ConeGeometry(E.r * 0.26, E.r * 0.42, 24), new THREE.MeshStandardMaterial({ color: 0xe9eaec, metalness: 0.5, roughness: 0.3 }));
      spin.rotation.x = -Math.PI / 2; spin.position.z = E.len * 0.115 - E.r * 0.2; eg.add(spin);
      // pylon
      const wsx = ws.at(E.x);
      const ps = new THREE.Shape();
      const zf = E.z + E.len * 0.25, zw = wsx.z + wsx.c * 0.55, yb = E.y + E.r * 0.8, yt = wsx.y - 0.05;
      ps.moveTo(zf, yb); ps.lineTo(zf + 0.6, yb + (yt - yb) * 0.9); ps.lineTo(wsx.z + 0.2, yt + 0.1); ps.lineTo(zw + 0.6, yt - 0.05); ps.lineTo(zw, yt - 0.45); ps.lineTo(E.z + E.len * 0.9, yb - 0.1); ps.lineTo(zf, yb);
      const pg = new THREE.ExtrudeGeometry(ps, { depth: 0.42, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2 });
      // shape x = z, shape y = y, extrude along +z -> rotate so that extrude axis is body x
      pg.rotateY(-Math.PI / 2); pg.translate(side * E.x + 0.21, 0, 0);
      // rotateY(-90deg): shape x -> body z, extrude axis -> body -x
      pg.computeVertexNormals();
      const pm = new THREE.Mesh(pg, wingMat); pm.castShadow = true; grp.add(pm);
      this.engines.push({ g: eg, fan, spin, cascade, nac: n });
    }

    // landing gear
    this.gear = [];
    const Ty = G.tyre;
    const wheelGeom = (r, w) => { const g = new THREE.CylinderGeometry(r, r, w, 28); g.rotateZ(Math.PI / 2); return g; };
    const hubGeom = (r, w) => { const g = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w * 1.04, 16); g.rotateZ(Math.PI / 2); return g; };
    const gp = [T.gear.nose, T.gear.left, T.gear.right];
    gp.forEach((p, gi) => {
      const nose = gi === 0, r = nose ? Ty.nose : Ty.main, w = nose ? Ty.noseW : Ty.mainW, spread = nose ? Ty.noseSpread : Ty.mainSpread;
      const topY = nose ? G.gearH.nose : G.gearH.main;
      const piv = new THREE.Group(); piv.position.set(p[0], topY, p[2]); grp.add(piv);
      const legLen = (p[1] + r) - topY; // negative
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(nose ? 0.09 : 0.14, nose ? 0.09 : 0.14, -legLen * 0.62, 12), gearMat);
      strut.position.y = legLen * 0.31; strut.castShadow = true; piv.add(strut);
      const lower = new THREE.Group(); lower.position.y = legLen; piv.add(lower); // axle point
      const oleo = new THREE.Mesh(new THREE.CylinderGeometry(nose ? 0.06 : 0.1, nose ? 0.06 : 0.1, -legLen * 0.5, 10), new THREE.MeshStandardMaterial({ color: 0xeeeeee, metalness: 0.95, roughness: 0.15 }));
      oleo.position.y = -legLen * 0.25; lower.add(oleo);
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, spread * 2 + 0.1, 8).rotateZ(Math.PI / 2), gearMat); lower.add(axle);
      const wheels = [];
      for (const s of [-1, 1]) {
        const wg = new THREE.Group(); wg.position.x = s * spread; lower.add(wg);
        const tyre = new THREE.Mesh(wheelGeom(r, w), tyreMat); tyre.castShadow = true; wg.add(tyre);
        const hub = new THREE.Mesh(hubGeom(r, w), gearMat); wg.add(hub);
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, r * 0.9, 0.06), darkMat); wg.add(spoke);
        wheels.push(wg);
      }
      if (!nose) {
        const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.9, 6), gearMat);
        brace.position.set(-Math.sign(p[0]) * 0.75, legLen * 0.25, 0); brace.rotation.z = Math.sign(p[0]) * 0.9; piv.add(brace);
      } else {
        const light = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.08), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x000000 }));
        light.position.set(0, legLen * 0.45, -0.15); piv.add(light); this.taxiLens = light;
      }
      this.gear.push({ piv, lower, wheels, legLen, nose, side: Math.sign(p[0]), r });
    });

    // lights
    const W2 = this.wingStations().at(Wg.tipX);
    const tipNav = s => new THREE.Vector3(s * (W2.x + (G.winglet === 'sharklet' ? 0.2 : 0.3)), W2.y + 0.15, W2.z + 0.2);
    const tailZ = G.zTip + G.len;
    this.lightDefs = [
      { k: 'navL', p: tipNav(-1), c: [1, 0.1, 0.08], s: 0.35 },
      { k: 'navR', p: tipNav(1), c: [0.1, 1, 0.3], s: 0.35 },
      { k: 'navT', p: new THREE.Vector3(0, mono(G.top)(tailZ) - 0.2, tailZ + 0.05), c: [1, 1, 1], s: 0.3 },
      { k: 'strL', p: tipNav(-1).add(new THREE.Vector3(0, 0, 0.6)), c: [1, 1, 1], s: 1.2 },
      { k: 'strR', p: tipNav(1).add(new THREE.Vector3(0, 0, 0.6)), c: [1, 1, 1], s: 1.2 },
      { k: 'strT', p: new THREE.Vector3(0, mono(G.top)(tailZ) - 0.1, tailZ + 0.1), c: [1, 1, 1], s: 1.0 },
      { k: 'bcnT', p: new THREE.Vector3(0, 2.15, 1.5), c: [1, 0.12, 0.08], s: 0.7 },
      { k: 'bcnB', p: new THREE.Vector3(0, G.fairing.y - G.fairing.sy - 0.1, G.fairing.z + 1.5), c: [1, 0.12, 0.08], s: 0.7 },
      { k: 'ldgL', p: new THREE.Vector3(-(E.x + 1.6), this.wingStations().at(E.x + 1.6).y - 0.3, this.wingStations().at(E.x + 1.6).z + 0.5), c: [1, 0.97, 0.9], s: 0.9, dir: true },
      { k: 'ldgR', p: new THREE.Vector3(E.x + 1.6, this.wingStations().at(E.x + 1.6).y - 0.3, this.wingStations().at(E.x + 1.6).z + 0.5), c: [1, 0.97, 0.9], s: 0.9, dir: true },
      { k: 'taxi', p: new THREE.Vector3(0, T.gear.nose[1] + 1.0, T.gear.nose[2] - 0.25), c: [1, 0.95, 0.85], s: 0.6, dir: true },
      { k: 'logoL', p: new THREE.Vector3(-1.5, G.hs.y + 0.3, G.hs.z + 1), c: [1, 0.95, 0.85], s: 0.3 },
      { k: 'logoR', p: new THREE.Vector3(1.5, G.hs.y + 0.3, G.hs.z + 1), c: [1, 0.95, 0.85], s: 0.3 },
    ];
    const n = this.lightDefs.length;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(this.lightDefs.flatMap(l => l.p.toArray()), 3));
    lg.setAttribute('color', new THREE.Float32BufferAttribute(this.lightDefs.flatMap(l => l.c), 3));
    lg.setAttribute('size', new THREE.Float32BufferAttribute(this.lightDefs.map(l => l.s), 1));
    lg.setAttribute('inten', new THREE.Float32BufferAttribute(new Array(n).fill(0), 1));
    this.glowMat = glowMaterial();
    this.glows = new THREE.Points(lg, this.glowMat); this.glows.frustumCulled = false; this.glows.renderOrder = 25;
    grp.add(this.glows);
    if (this.player) {
      this.landingSpot = new THREE.SpotLight(0xfff4e6, 0, 1400, 0.16, 0.6, 1.6);
      this.landingSpot.position.set(0, -1.6, -6); this.landingSpot.target.position.set(0, -12, -200);
      grp.add(this.landingSpot); grp.add(this.landingSpot.target);
      this.taxiSpot = new THREE.SpotLight(0xfff0dd, 0, 260, 0.55, 0.7, 1.6);
      this.taxiSpot.position.set(0, T.gear.nose[1] + 1.0, T.gear.nose[2] - 0.4); this.taxiSpot.target.position.set(0, -4, T.gear.nose[2] - 40);
      grp.add(this.taxiSpot); grp.add(this.taxiSpot.target);
    }
  }

  // ------------------------------------------------------------------ animation
  // st: { elev, ail, rud, ih, flapDeg, slatDeg, spoilL, spoilR, gear, strokes[3], steer, gs (m/s), onGround,
  //       n1:[..], rev:[0..1], lights:{...}, night (0..1) }
  update(st, dt, scale) {
    this.t += dt;
    const S = this.surf, G = this.G;
    const rot = (p, ang) => p.piv.quaternion.setFromAxisAngle(p.axis, ang * D2R);
    // flaps: Fowler motion + rotation
    const fd = st.flapDeg || 0, fk = clamp(fd / 40, 0, 1);
    for (const p of S.flaps) {
      const ext = Math.sqrt(fk) * p.chord * 0.75;
      p.piv.position.copy(p.base).add(new THREE.Vector3(0, -ext * 0.18, ext));
      rot(p, fd * 0.9);
    }
    const sd = st.slatDeg || 0, sk = clamp(sd / 27, 0, 1);
    for (const p of S.slats) {
      p.mesh.visible = sk > 0.01;
      p.piv.position.copy(p.base).add(new THREE.Vector3(0, -sk * p.chord * 0.35, -sk * p.chord * 0.55));
      rot(p, -sd * 0.8);
    }
    for (const p of S.ail) rot(p, (p.side > 0 ? -1 : 1) * (st.ail || 0) * 0.9);
    for (const p of S.spoil) {
      const v = p.side < 0 ? st.spoilL || 0 : st.spoilR || 0;
      p.mesh.visible = v > 0.01;
      rot(p, -v * (p.idx === 0 || p.idx === 5 ? 40 : 48));
    }
    S.hs.piv.quaternion.setFromAxisAngle(S.hs.axis, -(st.ih || 0) * D2R);
    for (const p of S.elev) rot(p, -(st.elev || 0) * 0.9);
    rot(S.rud, st.rud || 0);
    // gear
    const g = st.gear ?? 1;
    const k = 1 - g;
    this.wheelSpeed = st.onGround ? (st.gs || 0) : (this.wheelSpeed || 0) * Math.exp(-dt * 0.25);
    this.wheelAngle += this.wheelSpeed * dt;
    this.gear.forEach((gr, i) => {
      gr.piv.visible = g > 0.01;
      if (gr.nose) gr.piv.rotation.set(k * Math.PI / 2 * 0.98, 0, 0);
      else gr.piv.rotation.set(0, 0, (gr.side > 0 ? -1 : 1) * k * Math.PI / 2 * 0.98);
      const stroke = st.strokes ? st.strokes[i] || 0 : 0;
      gr.lower.position.y = gr.legLen + stroke;
      if (gr.nose) gr.lower.rotation.y = -(st.steer || 0) * D2R;
      for (const w of gr.wheels) w.rotation.x = -this.wheelAngle / gr.r;
    });
    // engines
    this.engines.forEach((e, i) => {
      const n1 = st.n1 ? st.n1[i] || 0 : 0;
      this.fanAngle[i] = (this.fanAngle[i] + n1 / 100 * 26 * dt) % (Math.PI * 2);
      e.fan.rotation.z = this.fanAngle[i]; e.spin.rotation.y = this.fanAngle[i];
      const rv = st.rev ? st.rev[i] || 0 : 0;
      e.cascade.visible = rv > 0.02; e.cascade.scale.y = 0.2 + rv;
    });
    // lights
    const L = st.lights || {}, night = st.night ?? 0;
    const inten = this.glows.geometry.attributes.inten;
    const dayDim = 0.35 + 0.65 * night;
    const t = this.t;
    const strobeOn = L.strobe === 'ON' || (L.strobe === 'AUTO' && !st.onGround);
    const strobe = strobeOn ? ((t % 1.25) < 0.06 || ((t % 1.25) > 0.16 && (t % 1.25) < 0.22) ? 3.0 : 0) : 0;
    const beacon = L.beacon ? Math.max(0, Math.sin(t * Math.PI * 2 * 0.95)) ** 6 * 2.2 : 0;
    const vals = {
      navL: L.nav ? 1.2 * dayDim : 0, navR: L.nav ? 1.2 * dayDim : 0, navT: L.nav ? 1.0 * dayDim : 0,
      strL: strobe, strR: strobe, strT: strobe,
      bcnT: beacon * (0.5 + 0.5 * night), bcnB: beacon * (0.5 + 0.5 * night),
      ldgL: L.landing ? 2.2 * dayDim : 0, ldgR: L.landing ? 2.2 * dayDim : 0,
      taxi: (L.taxi || L.turnoff) && (st.gear ?? 1) > 0.95 ? 1.6 * dayDim : 0,
      logoL: L.logo ? 0.6 * night : 0, logoR: L.logo ? 0.6 * night : 0,
    };
    this.lightDefs.forEach((l, i) => inten.setX(i, vals[l.k] || 0));
    inten.needsUpdate = true;
    if (scale) this.glowMat.uniforms.uScale.value = scale;
    if (this.landingSpot) {
      this.landingSpot.intensity = L.landing ? 6.0e5 * night : 0;
      this.taxiSpot.intensity = (L.taxi || L.turnoff) && (st.gear ?? 1) > 0.95 ? 1.2e5 * night : 0;
    }
    this.updateSmoke(dt);
  }
  spawnTouchdownSmoke(scene, pos, quat, up, intensity = 1) {
    if (!scene) return;
    const tex = canvasTex('tire-smoke', () => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 6, 64, 64, 60);
      g.addColorStop(0, 'rgba(238,242,248,0.82)'); g.addColorStop(0.45, 'rgba(215,222,232,0.38)'); g.addColorStop(1, 'rgba(200,210,220,0)');
      x.fillStyle = g; x.fillRect(0, 0, 128, 128);
      return c;
    }, false);
    const T = this.type;
    const wheels = [T.gear.left, T.gear.right];
    const aft = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    for (const w of wheels) {
      for (let i = 0; i < 6; i++) {
        const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.65 * clamp(intensity, 0.5, 1.3) });
        const sp = new THREE.Sprite(mat);
        const wp = new THREE.Vector3(w[0] + (Math.random() - 0.5) * 0.7, w[1] + 0.35 + Math.random() * 0.3, w[2] + (Math.random() - 0.5) * 1.2).applyQuaternion(quat).add(pos);
        sp.position.copy(wp);
        const s0 = 1.4 + Math.random() * 0.9;
        sp.scale.setScalar(s0);
        sp.renderOrder = 18;
        scene.add(sp);
        const vel = aft.clone().multiplyScalar(2 + Math.random() * 4)
          .addScaledVector(up, 0.9 + Math.random() * 1.4)
          .addScaledVector(right, Math.sign(w[0]) * (0.6 + Math.random() * 1.6));
        this.smokes.push({ sp, mat, vel, age: 0, life: 1.3 + Math.random() * 0.7, s0, s1: (4.8 + Math.random() * 2.5) * clamp(intensity, 0.7, 1.35), op0: mat.opacity });
      }
    }
  }
  updateSmoke(dt) {
    if (!this.smokes?.length || dt <= 0) return;
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const p = this.smokes[i];
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1) { p.sp.parent?.remove(p.sp); p.mat.dispose(); this.smokes.splice(i, 1); continue; }
      p.sp.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-dt * 1.8));
      const sc = p.s0 + (p.s1 - p.s0) * Math.sqrt(u);
      p.sp.scale.setScalar(sc);
      p.mat.opacity = p.op0 * (1 - u) * (1 - u);
    }
  }
  rebaseSmoke(old, nf, qRel) {
    for (const p of this.smokes || []) {
      const e = old.localToEcef(p.sp.position); nf.ecefToLocal(e, p.sp.position);
      p.vel.applyQuaternion(qRel);
    }
  }
}

// geometry of the nose section, used by the cockpit as its inner shell
export function noseShell(typeKey, zBack) {
  const G = GEO[typeKey], top = mono(G.top), bot = mono(G.bot), hw = mono(G.hw);
  const zs = []; for (let i = 0; i <= 60; i++) zs.push(G.zTip + 0.25 + (zBack - G.zTip - 0.25) * Math.pow(i / 60, 1.2));
  const K = 96;
  const rings = zs.map(z => { const t = top(z), b = bot(z), w = hw(z), c = (t + b) / 2, h = (t - b) / 2; const r = []; for (let j = 0; j < K; j++) { const th = j / K * Math.PI * 2; r.push([w * Math.sin(th), c + h * Math.cos(th), z]); } return r; });
  const g = loft(rings, { uv: (i, j) => [(zs[i] - G.zTip) / G.len, j / K] });
  orientOutward(g); g.computeVertexNormals();
  // window mask: white = wall, black = glass
  const W = 4096, H = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const U = z => (z - G.zTip) / G.len * W, V = (side, phi) => (side === 'R' ? phi / 360 : 1 - phi / 360) * H;
  drawCockpitWindows(x, G, U, V, top, bot, '#000');
  const mask = new THREE.CanvasTexture(cv); mask.flipY = false;
  return { geom: g, mask, G, profile: { top, bot, hw } };
}
export { GEO as AIRLINER_GEO, mono };
