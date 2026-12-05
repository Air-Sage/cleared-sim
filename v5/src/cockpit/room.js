// The flight-deck room around the instrument panels, so the pilot can look all the way round: lined walls
// and ceiling with real window reveals (the fuselage wall is several centimetres thick) and glass, sun visors,
// side consoles with tiller, armrest and oxygen-mask box, pilot seats, observer seat, aft wall with the cockpit
// door, circuit-breaker panels, coat stowage, aft overhead panel, dome lights, headsets, fire extinguisher,
// crash axe and carpet. Window outlines come from cockpitWindows(), the same ones painted on the outside.
import * as THREE from 'three';
import { toCreasedNormals } from '../../lib/addons/BufferGeometryUtils.js';
import { AIRLINER_GEO, mono, cockpitWindows } from '../render/airliner.js';
import { makeCanvas } from './displays.js';
import { clamp, D2R } from '../geo.js';

const TAU = Math.PI * 2;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
function canvasTex(cv, { flipY = true, repeat = false } = {}) {
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.flipY = flipY; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });

// rounded box centred on the origin (all edges rounded with radius r)
export function rbox(w, h, d, r = 0.02) {
  r = Math.max(0.002, Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002));
  const iw = w - 2 * r, ih = h - 2 * r, c = Math.max(0.0005, Math.min(r, iw / 2, ih / 2) * 0.9);
  const s = new THREE.Shape();
  s.moveTo(-iw / 2 + c, -ih / 2); s.lineTo(iw / 2 - c, -ih / 2); s.quadraticCurveTo(iw / 2, -ih / 2, iw / 2, -ih / 2 + c);
  s.lineTo(iw / 2, ih / 2 - c); s.quadraticCurveTo(iw / 2, ih / 2, iw / 2 - c, ih / 2); s.lineTo(-iw / 2 + c, ih / 2);
  s.quadraticCurveTo(-iw / 2, ih / 2, -iw / 2, ih / 2 - c); s.lineTo(-iw / 2, -ih / 2 + c); s.quadraticCurveTo(-iw / 2, -ih / 2, -iw / 2 + c, -ih / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3, curveSegments: 3 });
  g.translate(0, 0, -Math.max(0.001, d - 2 * r) / 2);
  return toCreasedNormals(g, 0.7);
}
function mesh(g, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; }

// ------------------------------------------------------------------ canvases
function noiseCanvas(base, spots, n, size = 256, seed = 7, len = 2) {
  const cv = makeCanvas(size, size), x = cv.getContext('2d'), r = rng(seed);
  x.fillStyle = base; x.fillRect(0, 0, size, size);
  for (let i = 0; i < n; i++) { x.fillStyle = spots[i % spots.length]; const px = r() * size, py = r() * size; x.fillRect(px, py, len * (0.5 + r()), len * (0.5 + r())); }
  return cv;
}
// sheepskin seat cover: short curly tufts
function sheepCanvas(base) {
  const S = 256, cv = makeCanvas(S, S), x = cv.getContext('2d'), r = rng(11);
  x.fillStyle = base; x.fillRect(0, 0, S, S);
  x.lineCap = 'round';
  for (let i = 0; i < 2600; i++) {
    const px = r() * S, py = r() * S, a = r() * TAU, l = 2 + r() * 4, k = r();
    x.strokeStyle = k < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.13)'; x.lineWidth = 1 + r() * 1.5;
    x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + Math.cos(a + 1) * l, py + Math.sin(a + 1) * l, px + Math.cos(a) * l * 1.6, py + Math.sin(a) * l * 1.6); x.stroke();
  }
  return cv;
}
// circuit-breaker panel: groups of black breakers with labels, like the panels behind the pilots
function cbCanvas(wMM, hMM, title, seed, bg = '#3c4249') {
  const s = 2, cv = makeCanvas(Math.round(wMM * s), Math.round(hMM * s)), x = cv.getContext('2d'), r = rng(seed);
  x.scale(s, s);
  x.fillStyle = bg; x.fillRect(0, 0, wMM, hMM);
  x.strokeStyle = 'rgba(0,0,0,0.45)'; x.lineWidth = 1.2; x.strokeRect(1, 1, wMM - 2, hMM - 2);
  x.fillStyle = '#e8e8e2'; x.font = '700 11px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(title, wMM / 2, 9);
  const SYS = ['ELEC', 'FUEL', 'HYD', 'NAV', 'COM', 'AUTO FLT', 'ENG 1', 'ENG 2', 'APU', 'ANTI ICE', 'LIGHTS', 'AIR COND', 'BRAKES', 'FLT CTL', 'WARN', 'FIRE'];
  const LBL = ['PWR', 'CTL', 'IND', 'XFR', 'SPLY', 'HTR', 'MON', 'SYS 1', 'SYS 2', 'AC', 'DC', 'BUS', 'VLV', 'PUMP', 'SEL', 'DET', 'FAN', 'LT'];
  let y = 18;
  while (y < hMM - 30) {
    const rows = 2 + Math.floor(r() * 2), gh = rows * 17 + 12;
    if (y + gh > hMM - 6) break;
    x.strokeStyle = '#d9d9d3'; x.lineWidth = 0.6; x.strokeRect(5, y, wMM - 10, gh - 4);
    x.fillStyle = '#d9d9d3'; x.font = '600 7px Arial'; x.textAlign = 'left'; x.fillText(SYS[Math.floor(r() * SYS.length)], 9, y + 5);
    for (let row = 0; row < rows; row++) {
      const cy = y + 18 + row * 17;
      for (let cx = 14; cx < wMM - 10; cx += 15) {
        if (r() < 0.07) continue;
        x.fillStyle = '#cfd0c8'; x.font = '5px Arial'; x.textAlign = 'center'; x.fillText(LBL[Math.floor(r() * LBL.length)], cx, cy - 8);
        x.fillStyle = '#0b0c0d'; x.beginPath(); x.arc(cx, cy, 4.2, 0, TAU); x.fill();
        x.strokeStyle = '#55595e'; x.lineWidth = 0.8; x.stroke();
        x.fillStyle = 'rgba(255,255,255,0.18)'; x.beginPath(); x.arc(cx - 1.3, cy - 1.3, 1.4, 0, TAU); x.fill();
        if (r() < 0.012) { x.strokeStyle = '#f0f0f0'; x.lineWidth = 1.3; x.beginPath(); x.arc(cx, cy, 5.4, 0, TAU); x.stroke(); } // a pulled breaker shows its white collar
      }
    }
    y += gh + 4;
  }
  return cv;
}
// cabinet / door face: lining colour with seams, handle recess and placards
function doorCanvas(wMM, hMM, base, kind) {
  const s = 1, cv = makeCanvas(Math.round(wMM * s), Math.round(hMM * s)), x = cv.getContext('2d');
  x.scale(s, s);
  const g = x.createLinearGradient(0, 0, 0, hMM); g.addColorStop(0, base); g.addColorStop(1, shade(base, -0.12));
  x.fillStyle = g; x.fillRect(0, 0, wMM, hMM);
  x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 3; x.strokeRect(2, 2, wMM - 4, hMM - 4);
  x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(0, hMM - 160, wMM, 160); // kick plate
  x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 1.5; x.strokeRect(20, hMM - 150, wMM - 40, 130);
  x.fillStyle = '#222'; x.font = '700 22px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (kind === 'door') {
    x.fillStyle = '#111'; x.beginPath(); x.arc(wMM / 2, hMM * 0.29, 9, 0, TAU); x.fill(); // viewer
    x.strokeStyle = '#777'; x.lineWidth = 3; x.stroke();
    plac(x, wMM / 2, hMM * 0.38, 'FLIGHT DECK DOOR', '#d8d6cf', '#222', 15);
    plac(x, wMM / 2, hMM * 0.66, 'EMER ESCAPE: PULL PANEL', '#c9b100', '#111', 12);
    x.strokeStyle = 'rgba(0,0,0,0.30)'; x.lineWidth = 2; x.strokeRect(wMM * 0.2, hMM * 0.60, wMM * 0.6, hMM * 0.22);
  } else if (kind === 'coat') {
    x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 2; x.beginPath(); x.moveTo(wMM / 2, 6); x.lineTo(wMM / 2, hMM - 6); x.stroke();
    plac(x, wMM / 2, hMM * 0.12, 'COAT STOWAGE', '#d8d6cf', '#222', 15);
    plac(x, wMM / 2, hMM * 0.20, 'MAX 10 KG', '#d8d6cf', '#222', 11);
    for (const k of [-1, 1]) { x.fillStyle = '#2a2d31'; x.fillRect(wMM / 2 + k * 28 - 6, hMM * 0.45, 12, 60); }
  }
  return cv;
}
function plac(x, cx, cy, text, bg, fg, px) {
  x.font = `700 ${px}px Arial`; const w = x.measureText(text).width + px;
  x.fillStyle = bg; x.fillRect(cx - w / 2, cy - px * 0.8, w, px * 1.6);
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, cx, cy + 0.5);
}
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16), f = c => clamp(Math.round(c + (k > 0 ? (255 - c) * k : c * k)), 0, 255);
  return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map(v => v.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ room
export function buildRoom(ck) {
  const key = ck.ac.key, G = AIRLINER_GEO[key], airbus = ck.airbus, E = ck.eye;
  const ey = E.y, ez = E.z; // captain's eye
  const top = mono(G.top), bot = mono(G.bot), hw = mono(G.hw);
  const grp = new THREE.Group(); grp.name = 'flightdeck';
  const fy = ey - 1.30;           // floor
  const zb = ez + 1.85;           // aft wall with the door
  const zs = G.zTip + 0.3;        // lining starts just behind the radome bulkhead
  const z1 = zb + 0.005;
  const wins = cockpitWindows(key);
  const C = airbus
    ? { up: '#a9b1b9', low: '#5f6770', sill: '#474e56', dark: '#1b1e22', frame: '#3a4148', seat: '#30353b', sheep: '#a29b90', con: '#4b535b', carpet: '#3a4250' }
    : { up: '#b3aea3', low: '#66635d', sill: '#4c4a45', dark: '#1c1d1f', frame: '#45423d', seat: '#34332f', sheep: '#9b9286', con: '#55534e', carpet: '#45423f' };

  // ---- section of the fuselage and the lining inside it
  const sect = z => { const t = top(z), b = bot(z); return { w: hw(z), c: (t + b) / 2, h: (t - b) / 2 }; };
  const inset = phi => 0.03 + 0.045 * smooth(10, 32, phi); // lining depth: thinner at the crown, where the overhead panel sits
  // th: angle round from the crown, + towards the first officer's (right) side; d: depth in from the skin
  const S = (z, th, d, out = new THREE.Vector3()) => { const q = sect(z); return out.set((q.w - d) * Math.sin(th), q.c + (q.h - d) * Math.cos(th), z); };
  const Lin = (z, th, extra = 0, out) => S(z, th, inset(Math.abs(th) / D2R) + extra, out);
  const thOf = (side, phi) => (side === 'R' ? 1 : -1) * phi * D2R;
  // |x| of the lining at height y (and the angle there)
  const wallAt = (z, y, extra = 0) => {
    let a = 0, b = Math.PI;
    for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (Lin(z, m, extra).y > y) a = m; else b = m; }
    return { x: Lin(z, a, extra).x, th: a };
  };
  const wallX = (z, y, extra = 0) => wallAt(z, y, extra).x;
  ck.wallX = wallX;
  // height of the lining (ceiling) above a floor point, for the walk-around eye: search round from the crown
  ck.ceilY = (x, z) => {
    let a = 0, b = Math.PI / 2; const ax = Math.abs(x);
    for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (Lin(z, m).x < ax) a = m; else b = m; }
    return Lin(z, a).y;
  };
  ck.cabin = { fy, zb, ez, ey };

  // ---- lining canvas: u along z, v round the section (crown at the middle row)
  const LW = 2048, LH = 2048;
  const X = z => (z - zs) / (z1 - zs) * LW, Y = th => (th / TAU + 0.5) * LH;
  const pxz = LW / (z1 - zs), pxt = LH / (TAU * 1.85); // px per metre along z / round the wall
  const lc = makeCanvas(LW, LH), lx = lc.getContext('2d');
  lx.fillStyle = C.low; lx.fillRect(0, 0, LW, LH);
  const sill = 68;
  lx.fillStyle = C.up; lx.fillRect(0, Y(-sill * D2R), LW, Y(sill * D2R) - Y(-sill * D2R));
  // a little shading: ceiling lighter, towards the sill darker
  { const g = lx.createLinearGradient(0, Y(-sill * D2R), 0, Y(sill * D2R)); g.addColorStop(0, 'rgba(0,0,0,0.10)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.10)'); lx.fillStyle = g; lx.fillRect(0, Y(-sill * D2R), LW, Y(sill * D2R) - Y(-sill * D2R)); }
  lx.fillStyle = C.sill; for (const s of [-1, 1]) { const a = Y(s * sill * D2R), b = Y(s * (sill + 6) * D2R); lx.fillRect(0, Math.min(a, b), LW, Math.abs(b - a)); }
  const wsL = wins.find(w => w.name === 'ws' && w.side === 'L');
  // dark coaming under the windshield and beside the main panel
  for (const side of ['L', 'R']) {
    const ob = wsL.pts[1];
    const poly = [[zs, 0], [wsL.pts[0][0], 0], [wsL.pts[0][0], wsL.pts[0][1]], [ob[0], ob[1]], [ob[0] + 0.02, 100], [zs, 100]];
    lx.fillStyle = C.dark; lx.beginPath(); poly.forEach(([z, p], i) => { const px = X(z), py = Y(thOf(side, p)); i ? lx.lineTo(px, py) : lx.moveTo(px, py); }); lx.closePath(); lx.fill();
  }
  // panel seams aft of the windows and along the ceiling
  const zAftWin = Math.max(...wins.flatMap(w => w.pts.map(p => p[0])));
  lx.strokeStyle = 'rgba(0,0,0,0.22)'; lx.lineWidth = 2;
  for (let z = zAftWin + 0.12; z < zb; z += 0.52) { lx.beginPath(); lx.moveTo(X(z), 0); lx.lineTo(X(z), LH); lx.stroke(); }
  for (const p of [-18, 18, -sill, sill, -100, 100]) { lx.beginPath(); lx.moveTo(X(G.cockpit.ws[1] + 0.35), Y(p * D2R)); lx.lineTo(LW, Y(p * D2R)); lx.stroke(); }
  // eyeball air outlets and map lights above each pilot
  for (const side of ['L', 'R']) for (const [z, p, r] of [[ez + 0.45, 30, 9], [ez + 0.62, 30, 9], [ez + 0.15, 22, 7]]) {
    const px = X(z), py = Y(thOf(side, p));
    lx.fillStyle = '#2b2f34'; lx.beginPath(); lx.ellipse(px, py, r * pxz / 200, r * pxt / 200, 0, 0, TAU); lx.fill();
    lx.fillStyle = '#8c939a'; lx.beginPath(); lx.ellipse(px, py, r * pxz / 380, r * pxt / 380, 0, 0, TAU); lx.fill();
  }
  // grain
  { const r = rng(5); for (let i = 0; i < 26000; i++) { lx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.03)'; lx.fillRect(r() * LW, r() * LH, 2, 2); } }
  // window surrounds: a broad dark frame band, drawn in metres
  const winPath = (w, grow = 0) => { lx.beginPath(); w.pts.forEach(([z, p], i) => { const px = X(z), py = Y(thOf(w.side, p)); i ? lx.lineTo(px, py) : lx.moveTo(px, py); }); lx.closePath(); };
  lx.lineJoin = 'round';
  for (const w of wins) {
    winPath(w); lx.save(); lx.setTransform(pxz, 0, 0, pxt, 0, 0);
    lx.strokeStyle = C.frame; lx.lineWidth = 0.13; lx.stroke(); lx.restore();
  }
  // placard above the sliding windows (escape rope / strap stowage)
  for (const w of wins.filter(w => w.name === 'side1')) {
    const zc = (w.pts[1][0] + w.pts[2][0]) / 2, pc = Math.min(w.pts[1][1], w.pts[2][1]) - 6;
    lx.save(); lx.translate(X(zc), Y(thOf(w.side, pc))); if (w.side === 'L') lx.rotate(Math.PI);
    lx.scale(pxz / 2100, pxt / 2100);
    plac(lx, 0, 0, airbus ? 'ESCAPE ROPE' : 'ESCAPE STRAP', '#e8e4d8', '#1a1a1a', 30);
    lx.restore();
  }
  // cut the windows
  lx.globalCompositeOperation = 'destination-out'; lx.fillStyle = '#000'; for (const w of wins) { winPath(w); lx.fill(); } lx.globalCompositeOperation = 'source-over'; // opaque fill: the cut takes its alpha
  const liningTex = canvasTex(lc, { flipY: false });

  // ---- lining shell
  {
    const NZ = 110, K = 220, pos = [], uv = [], idx = [], v = new THREE.Vector3();
    for (let i = 0; i <= NZ; i++) {
      const z = zs + (z1 - zs) * i / NZ;
      for (let j = 0; j <= K; j++) { const th = -Math.PI + TAU * j / K; Lin(z, th, 0, v); pos.push(v.x, v.y, v.z); uv.push((z - zs) / (z1 - zs), j / K); }
    }
    for (let i = 0; i < NZ; i++) for (let j = 0; j < K; j++) { const a = i * (K + 1) + j, b = a + 1, c = a + K + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ map: liningTex, alphaTest: 0.5, alphaToCoverage: true, roughness: 0.9, metalness: 0 }); // smooth window edges with MSAA
    grp.add(new THREE.Mesh(g, m));
  }

  // ---- window reveals (wall thickness), glass and the frame seal
  const ring = (w, steps = 16) => { const out = []; for (let i = 0; i < w.pts.length; i++) { const a = w.pts[i], b = w.pts[(i + 1) % w.pts.length]; for (let k = 0; k < steps; k++) { const t = k / steps; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } } return out; };
  {
    const pos = [], col = [], idx = [], v = new THREE.Vector3();
    const cO = new THREE.Color('#121416'), cI = new THREE.Color(C.frame).multiplyScalar(0.9);
    for (const w of wins) {
      const rg = ring(w), base = pos.length / 3;
      for (const [z, p] of rg) {
        const th = thOf(w.side, p);
        S(z, th, 0.004, v); pos.push(v.x, v.y, v.z); col.push(cO.r, cO.g, cO.b);
        S(z, th, inset(p) + 0.004, v); pos.push(v.x, v.y, v.z); col.push(cI.r, cI.g, cI.b);
      }
      const n = rg.length;
      for (let i = 0; i < n; i++) { const a = base + i * 2, b = base + ((i + 1) % n) * 2; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    grp.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })));
  }
  {
    const pos = [], v = new THREE.Vector3();
    for (const w of wins) {
      const cont = ring(w, 10).map(([z, p]) => new THREE.Vector2(z, thOf(w.side, p) * 1.85));
      const tris = THREE.ShapeUtils.triangulateShape(cont, []);
      const put = q => { S(q.x, q.y / 1.85, 0.006, v); pos.push(v.x, v.y, v.z); };
      const split = (a, b, c, l) => {
        if (!l) { put(a); put(b); put(c); return; }
        const ab = a.clone().lerp(b, 0.5), bc = b.clone().lerp(c, 0.5), ca = c.clone().lerp(a, 0.5);
        split(a, ab, ca, l - 1); split(ab, b, bc, l - 1); split(ca, bc, c, l - 1); split(ab, bc, ca, l - 1);
      };
      for (const [i, j, k] of tris) split(cont[i], cont[j], cont[k], 2);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const glass = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9fb8c4, transparent: true, opacity: 0.09, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }));
    glass.renderOrder = 2; grp.add(glass);
  }
  // sun visors stowed above each windshield
  {
    const vm = new THREE.MeshStandardMaterial({ color: 0x1a1f25, transparent: true, opacity: 0.86, roughness: 0.3, side: THREE.DoubleSide, depthWrite: false });
    const railM = std(0x2a2e33, { metalness: 0.5, roughness: 0.4 });
    for (const w of wins.filter(w => w.name === 'ws')) {
      const [c0, , o1, c1] = [w.pts[0], w.pts[1], w.pts[2], w.pts[3]];
      const edgeZ = p => c1[0] + (o1[0] - c1[0]) * clamp((p - c1[1]) / (o1[1] - c1[1]), 0, 1);
      const pos = [], idx = [], NP = 8, NZ = 4, v = new THREE.Vector3();
      for (let i = 0; i <= NP; i++) { const p = 13 + 15 * i / NP; for (let j = 0; j <= NZ; j++) { const z = edgeZ(p) + 0.075 + 0.17 * j / NZ; Lin(z, thOf(w.side, p), 0.012, v); pos.push(v.x, v.y, v.z); } }
      for (let i = 0; i < NP; i++) for (let j = 0; j < NZ; j++) { const a = i * (NZ + 1) + j; idx.push(a, a + 1, a + NZ + 1, a + 1, a + NZ + 2, a + NZ + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const vis = new THREE.Mesh(g, vm); vis.renderOrder = 1; grp.add(vis);
      // the rail it slides on
      const a = Lin(edgeZ(13) + 0.07, thOf(w.side, 12), 0.008), b = Lin(edgeZ(29) + 0.07, thOf(w.side, 29), 0.008);
      const rail = mesh(new THREE.CylinderGeometry(0.006, 0.006, a.distanceTo(b), 6), railM); rail.position.copy(a).lerp(b, 0.5);
      rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); grp.add(rail);
    }
    // windshield wipers parked along the bottom of each windshield, outside the glass
    const wipM = std(0x15171a, { roughness: 0.5, metalness: 0.3 });
    const bar = (a, b, r, m) => { const o = mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), m); o.position.copy(a).lerp(b, 0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); grp.add(o); };
    for (const w of wins.filter(w => w.name === 'ws')) {
      const [c0, ob, ot] = w.pts;
      const at = (t, up) => { const z = c0[0] + (ob[0] - c0[0]) * t, p = c0[1] + (ob[1] - c0[1]) * t; const zz = z + ((ot[0] + c0[0]) / 2 - z) * up, pp = p + ((ot[1] + c0[1]) / 2 - p) * up; return S(zz, thOf(w.side, pp), -0.03); };
      const piv = at(0.86, 0.04);
      bar(piv, at(0.38, 0.074), 0.007, wipM);        // arm, meets the blade at its middle
      bar(at(0.12, 0.075), at(0.62, 0.075), 0.011, wipM); // blade
      grp.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 10), wipM, piv.x, piv.y, piv.z));
    }
  }

  // ---- floor (carpet)
  {
    const carpet = canvasTex(noiseCanvas(C.carpet, ['rgba(0,0,0,0.25)', 'rgba(255,255,255,0.06)', 'rgba(0,0,0,0.12)'], 9000, 256, 3, 1.6), { repeat: true });
    const pos = [], uv = [], idx = [], zf = ez - 1.10, N = 24;
    for (let i = 0; i <= N; i++) { const z = zf + (zb - zf) * i / N, w = wallX(z, fy) + 0.03; pos.push(-w, fy, z, w, fy, z); uv.push(-w / 0.5, z / 0.5, w / 0.5, z / 0.5); }
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.computeVertexNormals(); }
    grp.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: carpet, roughness: 1 })));
    // seat tracks
    const trackM = std(0x8a9096, { metalness: 0.6, roughness: 0.45 });
    for (const s of [-1, 1]) for (const k of [-1, 1]) grp.add(mesh(new THREE.BoxGeometry(0.035, 0.018, 0.95), trackM, s * 0.60 + k * 0.15, fy + 0.009, ez + 0.12));
  }

  // ---- aft wall with the cockpit door
  const doorW = 0.80, doorH = 1.93;
  {
    // outline seen from the front: up the left wall, over the top, down the right, then round the door opening
    const yTop = fy + 2.6, pts = [];
    const wl = wallAt(zb, fy);
    for (let i = 0; i <= 40; i++) { const th = -wl.th + (2 * wl.th) * i / 40; const p = Lin(zb, th); pts.push(new THREE.Vector2(-p.x, p.y)); } // shape x = -world x (mesh turned round)
    pts.push(new THREE.Vector2(-doorW / 2, fy), new THREE.Vector2(-doorW / 2, fy + doorH), new THREE.Vector2(doorW / 2, fy + doorH), new THREE.Vector2(doorW / 2, fy));
    const shape = new THREE.Shape(pts);
    const g = new THREE.ShapeGeometry(shape, 1);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 2) / 4, (uv.getY(i) - fy) / (yTop - fy));
    const bw = makeCanvas(1024, 640), bx = bw.getContext('2d');
    const gr = bx.createLinearGradient(0, 0, 0, 640); gr.addColorStop(0, C.up); gr.addColorStop(0.55, shade(C.up, -0.08)); gr.addColorStop(0.62, C.sill); gr.addColorStop(0.64, C.low); gr.addColorStop(1, shade(C.low, -0.15));
    bx.fillStyle = gr; bx.fillRect(0, 0, 1024, 640);
    bx.strokeStyle = 'rgba(0,0,0,0.25)'; bx.lineWidth = 2; for (const u of [0.18, 0.32, 0.68, 0.82]) { bx.beginPath(); bx.moveTo(u * 1024, 0); bx.lineTo(u * 1024, 640); bx.stroke(); }
    { const r = rng(9); for (let i = 0; i < 6000; i++) { bx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.03)'; bx.fillRect(r() * 1024, r() * 640, 2, 2); } }
    const wall = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: canvasTex(bw), roughness: 0.9 }));
    wall.rotation.y = Math.PI; wall.position.z = zb; grp.add(wall);
    // door frame, door leaf (set back), handle and the door-lock panel
    const frameM = std(C.frame, { roughness: 0.6 });
    for (const s of [-1, 1]) grp.add(mesh(new THREE.BoxGeometry(0.05, doorH + 0.05, 0.06), frameM, s * (doorW / 2 + 0.02), fy + doorH / 2, zb + 0.005));
    grp.add(mesh(new THREE.BoxGeometry(doorW + 0.09, 0.05, 0.06), frameM, 0, fy + doorH + 0.02, zb + 0.005));
    for (const s of [-1, 1]) grp.add(mesh(new THREE.BoxGeometry(0.004, doorH, 0.05), std(0x1c1f22), s * doorW / 2, fy + doorH / 2, zb + 0.03));
    const leafTex = canvasTex(doorCanvas(800, 1930, airbus ? '#8e979f' : '#9b968c', 'door'));
    const leaf = mesh(new THREE.PlaneGeometry(doorW - 0.01, doorH - 0.01), new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.75 }), 0, fy + doorH / 2, zb + 0.03);
    leaf.rotation.y = Math.PI; grp.add(leaf);
    const handleM = std(0xb9bec4, { metalness: 0.8, roughness: 0.3 });
    const h1 = mesh(new THREE.BoxGeometry(0.16, 0.028, 0.028), handleM, -doorW / 2 + 0.16, fy + 1.02, zb + 0.02); grp.add(h1);
    grp.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 16).rotateX(Math.PI / 2), handleM, -doorW / 2 + 0.09, fy + 1.02, zb + 0.012));
    const lockM = std(0x26292d); const lock = mesh(new THREE.BoxGeometry(0.12, 0.16, 0.03), lockM, doorW / 2 + 0.14, fy + 1.32, zb - 0.015); grp.add(lock);
    for (const [k, c] of [[0, 0x30ff60], [1, 0xffb020], [2, 0xff3a30]]) grp.add(mesh(new THREE.CircleGeometry(0.009, 12).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: c }), doorW / 2 + 0.14, fy + 1.37 - k * 0.04, zb - 0.031));
  }

  // ---- side consoles (lateral consoles on the Airbus, side panels on the Boeing)
  const conTop = ey - 0.64, conIn = 0.86, conF = ez - 0.80, conA = ez + 0.88;
  {
    const conM = std(C.con, { roughness: 0.8 }), darkM = std(0x1f2226);
    const N = 14, zsC = Array.from({ length: N + 1 }, (_, k) => conF + (conA - conF) * k / N);
    const outer = zsC.map(z => wallX(z, conTop) + 0.03), oMax = Math.max(...outer);
    for (const s of [-1, 1]) {
      // top face with its own texture
      const tc = makeCanvas(512, 1024), tx = tc.getContext('2d');
      tx.fillStyle = C.con; tx.fillRect(0, 0, 512, 1024);
      { const r = rng(s > 0 ? 21 : 22); for (let i = 0; i < 4000; i++) { tx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)'; tx.fillRect(r() * 512, r() * 1024, 2, 2); } }
      const U = ax => (ax - conIn) / (oMax - conIn) * 512, V = z => (z - conF) / (conA - conF) * 1024;
      tx.strokeStyle = 'rgba(0,0,0,0.35)'; tx.lineWidth = 3;
      for (const zz of [ez - 0.42, ez + 0.36]) { tx.beginPath(); tx.moveTo(0, V(zz)); tx.lineTo(512, V(zz)); tx.stroke(); }
      if (airbus) { tx.fillStyle = '#1c1f22'; tx.beginPath(); tx.ellipse(U(0.98), V(ez - 0.10), 46, 30, 0, 0, TAU); tx.fill(); }
      // cup holder and speaker grille
      tx.fillStyle = '#16181a'; tx.beginPath(); tx.ellipse(U(1.32), V(ez + 0.12), 30, 18, 0, 0, TAU); tx.fill();
      tx.fillStyle = '#25282c'; for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) { tx.beginPath(); tx.arc(U(1.12) + i * 9, V(ez - 0.62) + j * 9, 2.4, 0, TAU); tx.fill(); }
      const pos = [], uv = [], idx = [];
      for (let k = 0; k <= N; k++) { const z = zsC[k]; pos.push(s * conIn, conTop, z, s * outer[k], conTop, z); uv.push(0, 1 - V(z) / 1024, outer[k] > 0 ? U(outer[k]) / 512 : 1, 1 - V(z) / 1024); }
      for (let k = 0; k < N; k++) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.computeVertexNormals(); }
      grp.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: canvasTex(tc), roughness: 0.8 })));
      // inboard face, front and aft faces
      const hgt = conTop - fy;
      const inF = mesh(new THREE.PlaneGeometry(conA - conF, hgt), conM, s * conIn, fy + hgt / 2, (conF + conA) / 2); inF.rotation.y = -s * Math.PI / 2; grp.add(inF);
      for (const [z, k] of [[conF, 0], [conA, N]]) {
        const wdt = outer[k] - conIn, f = mesh(new THREE.PlaneGeometry(wdt, hgt), z === conF ? darkM : conM, s * (conIn + wdt / 2), fy + hgt / 2, z);
        f.rotation.y = z === conF ? Math.PI : 0; f.material = f.material.clone(); f.material.side = THREE.DoubleSide; grp.add(f);
      }
      // edge trim
      grp.add(mesh(new THREE.BoxGeometry(0.03, 0.03, conA - conF), darkM, s * (conIn + 0.012), conTop - 0.012, (conF + conA) / 2));
      // armrest behind the side-stick (Airbus) / at the side (Boeing)
      const arm = mesh(rbox(0.11, 0.07, 0.34, 0.03), std(0x2b2f34, { roughness: 0.95 }), s * (airbus ? 0.99 : 0.95), conTop + 0.06, ez + (airbus ? 0.16 : 0.22)); grp.add(arm);
      grp.add(mesh(new THREE.BoxGeometry(0.04, 0.05, 0.05), darkM, s * (airbus ? 0.99 : 0.95), conTop + 0.02, ez + (airbus ? 0.22 : 0.28)));
      // nose-wheel tiller: both sides on the A320, captain only on the 737
      if (airbus || s < 0) {
        const t = new THREE.Group(); t.position.set(s * (airbus ? 1.22 : 1.12), conTop + 0.035, ez - (airbus ? 0.34 : 0.42));
        t.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.025, 20), darkM, 0, -0.02, 0));
        t.add(mesh(new THREE.TorusGeometry(airbus ? 0.065 : 0.085, 0.012, 8, 28).rotateX(Math.PI / 2), std(0x3a3e43, { roughness: 0.5 }), 0, 0.01, 0));
        for (let i = 0; i < 3; i++) { const sp = mesh(new THREE.BoxGeometry(airbus ? 0.065 : 0.085, 0.008, 0.012), std(0x3a3e43), 0, 0.01, 0); sp.rotation.y = i * TAU / 3; sp.geometry.translate((airbus ? 0.065 : 0.085) / 2, 0, 0); t.add(sp); }
        t.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.05, 10), std(0x15171a), (airbus ? 0.055 : 0.075), 0.04, 0));
        grp.add(t);
      }
      // oxygen-mask stowage box
      const oc = makeCanvas(256, 320), ox = oc.getContext('2d');
      ox.fillStyle = '#6d747b'; ox.fillRect(0, 0, 256, 320); ox.strokeStyle = '#2b2f33'; ox.lineWidth = 6; ox.strokeRect(3, 3, 250, 314);
      ox.fillStyle = '#f2d21b'; ox.fillRect(30, 30, 196, 60); ox.fillStyle = '#111'; ox.font = '800 40px Arial'; ox.textAlign = 'center'; ox.textBaseline = 'middle'; ox.fillText('OXY', 128, 62);
      ox.fillStyle = '#eee'; ox.font = '700 19px Arial'; ox.fillText('PRESS TO TEST', 128, 140); ox.fillText('AND RESET', 128, 166);
      ox.fillStyle = '#1b1d20'; ox.fillRect(70, 196, 116, 50); ox.fillStyle = '#eee'; ox.font = '700 22px Arial'; ox.fillText('N    100%', 128, 274);
      const box = mesh(new THREE.BoxGeometry(0.17, 0.10, 0.22), [darkM, darkM, new THREE.MeshStandardMaterial({ map: canvasTex(oc), roughness: 0.6 }), darkM, darkM, darkM], s * Math.min(1.42, wallX(ez + 0.62, conTop + 0.1) - 0.12), conTop + 0.05, ez + 0.62);
      if (s < 0) box.rotation.y = Math.PI; grp.add(box);
      // headset lying on the console, cable to its jack
      const hs = new THREE.Group(); hs.position.set(s * 1.24, conTop + 0.004, ez + 0.36); hs.rotation.y = s * 0.5;
      const hsM = std(0x1b1d20, { roughness: 0.6 }), padM = std(0x0e0f10, { roughness: 1 });
      hs.add(mesh(new THREE.TorusGeometry(0.085, 0.011, 8, 22, Math.PI).rotateX(-Math.PI / 2), hsM, 0, 0.012, 0));
      for (const k of [-1, 1]) hs.add(mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.035, 18), padM, k * 0.085, 0.018, 0));
      const boom = mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.15, 6).rotateZ(Math.PI / 2), hsM, 0.085 + 0.07, 0.03, 0.04); boom.rotation.y = -0.4; hs.add(boom);
      hs.add(mesh(new THREE.SphereGeometry(0.014, 10, 8), padM, 0.085 + 0.14, 0.03, 0.09));
      hs.add(mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.3, 6).rotateX(Math.PI / 2), padM, -0.085, 0.008, 0.16));
      grp.add(hs);
    }
    // filler between the main instrument panel's outer edges and the walls
    for (const s of [-1, 1]) {
      const z = ez - 0.84, y0 = fy + 0.3, y1 = ey - 0.36, xo = wallX(z, ey - 0.6) + 0.03;
      const f = mesh(new THREE.PlaneGeometry(xo - 1.17, y1 - y0), std(0x30353b), s * (1.17 + (xo - 1.17) / 2), (y0 + y1) / 2, z); f.material.side = THREE.DoubleSide; grp.add(f);
    }
  }

  // ---- seats
  const sheep = canvasTex(sheepCanvas(C.sheep), { repeat: true }); sheep.repeat.set(6, 6);
  const seatM = std(C.seat, { roughness: 0.9 }), sheepM = new THREE.MeshStandardMaterial({ map: sheep, roughness: 1 });
  const strapM = std(0x2c3440, { roughness: 0.9 }), metalM = std(0x9aa0a6, { metalness: 0.7, roughness: 0.35 });
  const seat = (x, z, hs) => {
    const g = new THREE.Group(); g.position.set(x, fy, z);
    g.add(mesh(rbox(0.36, hs - 0.12, 0.42, 0.03), seatM, 0, (hs - 0.12) / 2, 0.03));
    g.add(mesh(rbox(0.50, 0.11, 0.50, 0.045), seatM, 0, hs - 0.055, 0));
    g.add(mesh(rbox(0.44, 0.03, 0.46, 0.012), sheepM, 0, hs + 0.006, -0.01));
    const back = new THREE.Group(); back.position.set(0, hs, 0.24); back.rotation.x = 0.2;
    back.add(mesh(rbox(0.50, 0.76, 0.12, 0.05), seatM, 0, 0.41, 0.04));
    back.add(mesh(rbox(0.42, 0.62, 0.03, 0.012), sheepM, 0, 0.38, -0.03));
    back.add(mesh(rbox(0.30, 0.19, 0.10, 0.04), seatM, 0, 0.88, 0.02));
    back.add(mesh(rbox(0.25, 0.13, 0.02, 0.008), sheepM, 0, 0.88, -0.035));
    for (const k of [-1, 1]) {
      back.add(mesh(new THREE.BoxGeometry(0.05, 0.56, 0.008), strapM, k * 0.09, 0.46, -0.05)); // shoulder straps
      back.add(mesh(new THREE.BoxGeometry(0.05, 0.12, 0.008), strapM, k * 0.09, 0.78, 0.0)); back.children.at(-1).rotation.x = -0.9;
    }
    g.add(back);
    for (const k of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(k * 0.27, hs + 0.20, 0.22);
      arm.add(mesh(rbox(0.065, 0.055, 0.36, 0.022), seatM, 0, 0, -0.16));
      arm.add(mesh(new THREE.BoxGeometry(0.03, 0.2, 0.04), seatM, 0, -0.1, 0.0));
      g.add(arm);
      g.add(mesh(new THREE.BoxGeometry(0.17, 0.008, 0.05), strapM, k * 0.12, hs + 0.026, -0.08)); // lap belt
    }
    g.add(mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.016, 18), metalM, 0, hs + 0.03, -0.09)); // rotary buckle
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.12, 0.008), strapM, 0, hs - 0.03, -0.20)); // crotch strap
    for (const k of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.06, 0.02, 0.05), std(0x111214), k * 0.14, hs - 0.13, -0.24)); // adjust handles
    return g;
  };
  const hsSeat = (ey - 0.92) - fy;
  for (const s of [-1, 1]) grp.add(seat(s * 0.60, ez + 0.06, hsSeat)); // the pilot sits here: eye about 0.45 m ahead of the headrest

  // ---- observer seat (folding, against the aft wall left of the door)
  {
    const g = new THREE.Group(); g.position.set(-0.74, fy, zb - 0.02);
    g.add(mesh(rbox(0.46, 0.08, 0.40, 0.03), seatM, 0, 0.46, -0.22));
    g.add(mesh(rbox(0.40, 0.025, 0.34, 0.01), sheepM, 0, 0.51, -0.22));
    g.add(mesh(rbox(0.46, 0.62, 0.07, 0.03), seatM, 0, 0.88, -0.05));
    for (const k of [-1, 1]) {
      g.add(mesh(new THREE.BoxGeometry(0.03, 0.46, 0.03), metalM, k * 0.2, 0.23, -0.05));
      const st = mesh(new THREE.BoxGeometry(0.03, 0.03, 0.42), metalM, k * 0.21, 0.40, -0.22); g.add(st);
      g.add(mesh(new THREE.BoxGeometry(0.05, 0.5, 0.008), strapM, k * 0.09, 0.92, -0.09));
    }
    grp.add(g);
  }

  // ---- circuit-breaker panels and coat stowage on the side walls behind the seats
  {
    const z0 = ez + 1.02, zA = zb - 0.02, y0 = fy + 0.40, y1 = ey + 0.12;
    for (const s of [-1, 1]) {
      const xf = Math.min(wallX(z0, y1), wallX(zA, y1)) - 0.03, xb = Math.max(wallX(z0, y0), wallX(zA, y0)) + 0.03;
      const len = zA - z0, hgt = y1 - y0;
      const cb = s > 0 || !airbus;
      const faceTex = canvasTex(cb ? cbCanvas(len * 1000, hgt * 1000, s > 0 ? (airbus ? '121VU' : 'P6 CIRCUIT BREAKER PANEL') : 'P18 CIRCUIT BREAKER PANEL', s > 0 ? 3 : 4)
        : doorCanvas(Math.round(len * 1000), Math.round(hgt * 1000), C.up, 'coat'));
      const face = mesh(new THREE.PlaneGeometry(len, hgt), new THREE.MeshStandardMaterial({ map: faceTex, roughness: cb ? 0.7 : 0.85 }), s * xf, (y0 + y1) / 2, (z0 + zA) / 2);
      face.rotation.y = -s * Math.PI / 2; grp.add(face);
      const body = mesh(new THREE.BoxGeometry(xb - xf, hgt + 0.04, len + 0.04), std(cb ? 0x2d3238 : shade(C.up, -0.15)), s * (xf + (xb - xf) / 2 + 0.004), (y0 + y1) / 2, (z0 + zA) / 2); grp.add(body);
      grp.add(mesh(new THREE.BoxGeometry(0.04, 0.03, len + 0.06), std(C.frame), s * (xf + 0.01), y1 + 0.02, (z0 + zA) / 2));
    }
  }
  // fire extinguisher and crash axe right of the door
  {
    const redM = std(0xb3241c, { roughness: 0.45, metalness: 0.2 }), blackM = std(0x121314, { roughness: 0.6 });
    const ext = new THREE.Group(); ext.position.set(0.66, fy + 0.30, zb - 0.08);
    ext.add(mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 20), redM));
    ext.add(mesh(new THREE.SphereGeometry(0.055, 18, 8, 0, TAU, 0, Math.PI / 2), redM, 0, 0.17, 0));
    ext.add(mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.06, 10), blackM, 0, 0.23, 0));
    ext.add(mesh(new THREE.BoxGeometry(0.1, 0.018, 0.03), blackM, 0.02, 0.27, 0));
    for (const y of [-0.08, 0.08]) ext.add(mesh(new THREE.TorusGeometry(0.058, 0.007, 6, 20).rotateX(Math.PI / 2), metalM, 0, y, 0));
    grp.add(ext);
    const axe = new THREE.Group(); axe.position.set(0.70, fy + 1.05, zb - 0.03); axe.rotation.z = 0.05;
    axe.add(mesh(new THREE.BoxGeometry(0.035, 0.38, 0.025), std(0xe0b512, { roughness: 0.5 }), 0, 0, 0));
    for (let i = 0; i < 4; i++) axe.add(mesh(new THREE.BoxGeometry(0.037, 0.03, 0.027), blackM, 0, -0.15 + i * 0.07, 0));
    axe.add(mesh(new THREE.BoxGeometry(0.13, 0.05, 0.012), redM, 0.035, 0.2, 0));
    grp.add(axe);
  }

  // ---- aft overhead panel (more breakers) and dome lights
  {
    const za = ez + 0.47, zA = ez + 0.98, wdt = 0.84;
    const yc = Math.min(Lin(za, 0.2).y, Lin(zA, 0.2).y) - 0.03;
    const tex = canvasTex(cbCanvas(wdt * 1000, (zA - za) * 1000, airbus ? 'AFT OVHD PANEL  49VU' : 'AFT OVERHEAD PANEL  P5', 6, '#3a4047'));
    const p = mesh(new THREE.PlaneGeometry(wdt, zA - za).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }), 0, yc, (za + zA) / 2);
    grp.add(p); // canvas up points aft: read with the head tilted back, like the overhead panel
    grp.add(mesh(new THREE.BoxGeometry(wdt + 0.04, 0.1, zA - za + 0.04), std(0x2a2e33), 0, yc + 0.051, (za + zA) / 2));
    ck.domeLights = [];
    for (const s of [-1, 1]) {
      const z = ez + 1.32, y = Lin(z, 0).y - 0.004;
      const ringM = std(0x8d9399, { metalness: 0.3 });
      const lamp = mesh(new THREE.CircleGeometry(0.06, 24).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8d4c8, emissive: 0xfff1d6, emissiveIntensity: 0, roughness: 0.4 }), s * 0.34, y - 0.012, z);
      grp.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.018, 24), ringM, s * 0.34, y - 0.002, z));
      grp.add(lamp); ck.domeLights.push(lamp.material);
    }
  }
  return grp;
}
