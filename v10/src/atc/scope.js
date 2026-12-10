// Controller displays drawn on 2-D canvases: a STARS-style terminal radar scope and an ASDE-X-style
// surface movement display. Coordinates are metres east/north of the airport reference point.
import { FT, KT, NM, D2R, clamp, wrap360 } from '../geo.js';

const C = { bg: '#02080d', map: '#2b5a4a', mapDim: '#1a3a30', ring: '#123028', rwy: '#cfd8dc', txt: '#8fd9c0', tgt: '#f2f2f2', me: '#53e3ff', sel: '#ffe14a', water: '#04182a', hist: '#3f88b8', warn: '#ff5a4a' };
const font = (px, w = 500) => `${w} ${px}px "SF Mono", Menlo, Consolas, monospace`;

export function drawRadar(x, W, H, atc, view) {
  const apt = atc.apt, rng = view.rangeNm || 25;
  const cx = W / 2 + (view.panX || 0), cy = H / 2 + (view.panY || 0), k = Math.min(W, H) / 2 / (rng * NM);
  const P = (e, n) => [cx + e * k, cy - n * k];
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  // water
  x.fillStyle = C.water;
  for (const poly of apt.osm.waters || []) { x.beginPath(); poly.forEach((q, i) => { const [px, py] = P(q[0], q[1]); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.fill(); }
  // range rings
  x.strokeStyle = C.ring; x.lineWidth = 1;
  for (let r = 5; r <= rng * 1.5; r += 5) { x.beginPath(); x.arc(cx, cy, r * NM * k, 0, 7); x.stroke(); }
  // extended centrelines of the arrival runways with 1 nm ticks
  x.setLineDash([6, 6]); x.strokeStyle = C.map;
  for (const E of atc.activeArrivalEnds()) {
    const d = [Math.sin(E.hdg * D2R), Math.cos(E.hdg * D2R)];
    const a = P(E.thr[0], E.thr[1]), b = P(E.thr[0] - d[0] * 15 * NM, E.thr[1] - d[1] * 15 * NM);
    x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke();
    x.setLineDash([]);
    for (let m = 1; m <= 15; m++) { const p = P(E.thr[0] - d[0] * m * NM, E.thr[1] - d[1] * m * NM), L = m % 5 ? 3 : 7; x.beginPath(); x.moveTo(p[0] - d[1] * L, p[1] - d[0] * L); x.lineTo(p[0] + d[1] * L, p[1] + d[0] * L); x.stroke(); }
    x.setLineDash([6, 6]);
  }
  x.setLineDash([]);
  // runways
  x.strokeStyle = C.rwy; x.lineWidth = 2.5;
  for (const r of apt.runways) { const a = P(...r.ends[0].pos), b = P(...r.ends[1].pos); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
  // other airports nearby
  x.fillStyle = C.txt; x.font = font(10);
  for (const o of atc.g.world.airports.values()) {
    if (o === apt) continue;
    const [e, n] = apt.enOf(o.lat, o.lon), [px, py] = P(e, n);
    if (px < 0 || py < 0 || px > W || py > H) continue;
    x.strokeStyle = C.mapDim; x.lineWidth = 1.5;
    for (const r of o.runways) { const a = apt.enOf(r.ends[0].lat, r.ends[0].lon), b = apt.enOf(r.ends[1].lat, r.ends[1].lon); const A = P(...a), B = P(...b); x.beginPath(); x.moveTo(A[0], A[1]); x.lineTo(B[0], B[1]); x.stroke(); }
    x.fillText(o.icao, px + 8, py - 8);
  }
  // navaids + fixes
  x.font = font(9);
  for (const n of apt.navaids || []) {
    const [px, py] = P(...apt.enOf(n.lat, n.lon)); if (px < -20 || py < -20 || px > W + 20 || py > H + 20) continue;
    x.strokeStyle = C.map; x.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283; x.lineTo(px + Math.cos(a) * 5, py + Math.sin(a) * 5); } x.closePath(); x.stroke();
    x.fillStyle = C.map; x.fillText(n.id, px + 7, py + 3);
  }
  const fx = apt.fixes || {};
  let nf = 0;
  for (const id in fx) {
    const [lat, lon] = fx[id]; const [e, n] = apt.enOf(lat, lon);
    if (Math.hypot(e, n) > rng * NM * 0.95) continue;
    const [px, py] = P(e, n);
    x.strokeStyle = C.mapDim; x.beginPath(); x.moveTo(px, py - 3.5); x.lineTo(px + 3, py + 2.5); x.lineTo(px - 3, py + 2.5); x.closePath(); x.stroke();
    if (nf++ < 60 && rng <= 12) { x.fillStyle = C.mapDim; x.fillText(id, px + 5, py + 3); }
  }
  // targets
  const hits = [];
  const tg = atc.targets();
  for (const t of tg) {
    if (t.agl < 150 && t.distNm < 3) continue; // on the ground: ASDE-X shows it
    const [px, py] = P(t.e, t.n);
    if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
    const col = t.sel ? C.sel : t.me ? C.me : C.tgt;
    x.fillStyle = C.hist; for (let i = 0; i < t.hist.length; i++) { const [hx, hy] = P(...t.hist[i]); x.globalAlpha = 1 - i / t.hist.length * 0.8; x.fillRect(hx - 1.5, hy - 1.5, 3, 3); } x.globalAlpha = 1;
    x.strokeStyle = col; x.lineWidth = 1.5; x.strokeRect(px - 3.5, py - 3.5, 7, 7);
    // velocity vector (1 minute)
    const vv = t.gsKt * KT * 60 * k;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.sin(t.hdg * D2R) * vv, py - Math.cos(t.hdg * D2R) * vv); x.stroke();
    // data block
    const bx = px + 22, by = py - 22;
    x.beginPath(); x.moveTo(px + 4, py - 4); x.lineTo(bx - 2, by + 4); x.stroke();
    x.fillStyle = col; x.font = font(12, 700); x.fillText(t.code, bx, by);
    x.font = font(12); x.fillText(String(Math.round(t.altFt / 100)).padStart(3, '0') + (t.vs > 300 ? '↑' : t.vs < -300 ? '↓' : ' ') + ' ' + String(Math.round(t.gsKt / 10)).padStart(2, '0'), bx, by + 14);
    x.fillText(t.type + (t.squawk ? ' ' + t.squawk : ''), bx, by + 28);
    hits.push({ t, x: px, y: py, r: 18 });
  }
  // header
  x.fillStyle = C.txt; x.font = font(12);
  const d = new Date(atc.g.simStart + atc.g.simT * 1000);
  x.fillText(`${d.toISOString().slice(11, 19)}Z   ${apt.icao}  ATIS ${atc.atisLetter}   ALTM ${atc.altimeterText()}   WIND ${atc.windText()}   RANGE ${rng} NM`, 10, 18);
  // caption bottom-right, above the band the DOM caption chip (.av-cap) covers along the bottom edge
  x.textAlign = 'right';
  x.fillText('STARS · ' + (atc.stationName('APP') || 'APPROACH'), W - 10, H - capBand(x) - 6);
  x.textAlign = 'left';
  return hits;
}

// height in canvas pixels of the bottom band covered by the DOM caption chip (.av-cap: bottom 5px + ~18px tall, CSS px)
function capBand(x) {
  const cw = x.canvas.clientWidth;
  return Math.ceil(28 * (cw ? x.canvas.width / cw : 1));
}

export function drawSurface(x, W, H, atc, view) {
  const apt = atc.apt, os = apt.osm;
  if (!view.fit) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const r of apt.runways) for (const e of r.ends) { x0 = Math.min(x0, e.pos[0]); x1 = Math.max(x1, e.pos[0]); y0 = Math.min(y0, e.pos[1]); y1 = Math.max(y1, e.pos[1]); }
    view.fit = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(x1 - x0, y1 - y0) * 1.08 + 400 };
  }
  const z = view.zoom || 1, f = view.fit;
  const k = Math.min(W, H) / f.span * z;
  const ox = W / 2 - (f.cx + (view.panE || 0)) * k, oy = H / 2 + (f.cy + (view.panN || 0)) * k;
  const P = (e, n) => [ox + e * k, oy - n * k];
  x.fillStyle = '#0b1016'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#181f27';
  for (const a of os.aprons || []) { x.beginPath(); a.forEach((q, i) => { const [px, py] = P(q[0], q[1]); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.fill(); }
  x.fillStyle = '#26303b';
  for (const b of os.buildings || []) { if (b.k !== 'terminal' && b.h < 12) continue; x.beginPath(); b.pts.forEach((q, i) => { const [px, py] = P(q[0], q[1]); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.fill(); }
  // taxiways
  x.strokeStyle = '#3a4652'; x.lineWidth = Math.max(1, 18 * k); x.lineCap = 'round';
  x.beginPath();
  for (const [a, b, wi] of os.edges) { if (os.ways[wi]?.[1] === 2) continue; const A = P(...os.nodes[a]), B = P(...os.nodes[b]); x.moveTo(A[0], A[1]); x.lineTo(B[0], B[1]); }
  x.stroke();
  // runways
  for (const r of apt.runways) {
    const a = r.ends[0].pos, b = r.ends[1].pos, w = (r.widFt || 150) * FT;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], v = [-u[1] * w / 2, u[0] * w / 2];
    const busy = atc.runwayState(r);
    x.fillStyle = busy === 'occupied' ? '#5a2a2a' : busy === 'arrival' ? '#4a4320' : '#5b6670';
    x.beginPath(); for (const q of [[a[0] + v[0], a[1] + v[1]], [b[0] + v[0], b[1] + v[1]], [b[0] - v[0], b[1] - v[1]], [a[0] - v[0], a[1] - v[1]]]) { const [px, py] = P(q[0], q[1]); x.lineTo(px, py); } x.closePath(); x.fill();
    x.fillStyle = '#e7eef3'; x.font = font(11, 700);
    for (const e of r.ends) { const [px, py] = P(e.pos[0] - u[0] * 0, e.pos[1]); x.fillText(e.id, px - 10, py - 6); }
  }
  // taxiway labels (one per way, at the middle edge)
  x.fillStyle = '#7f95a8'; x.font = font(10);
  const done = new Set();
  if (k > 0.12) for (const [a, b, wi] of os.edges) { const nm = (os.ways[wi]?.[0] || '').trim(); if (!nm || done.has(nm) || nm.length > 4 || os.ways[wi][1] === 2) continue; done.add(nm); const A = os.nodes[a], B = os.nodes[b]; const [px, py] = P((A[0] + B[0]) / 2, (A[1] + B[1]) / 2); x.fillText(nm, px + 3, py - 3); }
  // the player's assigned taxi route
  if (atc.route) {
    x.strokeStyle = 'rgba(80,255,140,0.85)'; x.lineWidth = 3; x.setLineDash([8, 5]); x.beginPath();
    atc.route.pts.forEach((q, i) => { const [px, py] = P(q[0], q[1]); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke(); x.setLineDash([]);
  }
  // hold bars of the departure runway
  if (atc.holdPt) { const [px, py] = P(...atc.holdPt.p); x.strokeStyle = '#ffd34d'; x.lineWidth = 3; x.beginPath(); x.arc(px, py, 6, 0, 7); x.stroke(); }
  // targets on / near the surface (decluttered labels so parked aircraft on dense aprons never collide)
  const hits = [], drawList = [];
  for (const t of atc.targets()) {
    if (t.agl > 400 || t.distNm > 6) continue;
    const [px, py] = P(t.e, t.n);
    if (px < -30 || py < -30 || px > W + 30 || py > H + 30) continue;
    const col = t.sel ? C.sel : t.me ? C.me : t.agl > 15 ? '#ffb15a' : '#f2f2f2';
    x.save(); x.translate(px, py); x.rotate(t.hdg * D2R);
    const s = Math.max(5, 20 * k);
    x.fillStyle = col; x.beginPath(); x.moveTo(0, -s); x.lineTo(s * 0.18, -s * 0.2); x.lineTo(s * 0.9, s * 0.25); x.lineTo(s * 0.15, s * 0.15); x.lineTo(s * 0.12, s * 0.7); x.lineTo(s * 0.4, s * 0.95); x.lineTo(-s * 0.4, s * 0.95); x.lineTo(-s * 0.12, s * 0.7); x.lineTo(-s * 0.15, s * 0.15); x.lineTo(-s * 0.9, s * 0.25); x.lineTo(-s * 0.18, -s * 0.2); x.closePath(); x.fill();
    x.restore();
    const pri = t.sel ? 0 : t.me ? 1 : t.agl > 15 ? 2 : (t.gsKt > 2 || (t.ai && t.ai.phase !== 'parked')) ? 3 : 4;
    drawList.push({ t, px, py, col, pri, s });
    hits.push({ t, x: px, y: py, r: 16 });
  }
  drawList.sort((a, b) => a.pri - b.pri);
  // keep clear of the top header, the bottom caption chip and every aircraft symbol (labels never cover a symbol)
  const cap = capBand(x);
  const placed = [[0, 0, 210, 26], [0, H - cap, W, H], ...drawList.map(d => [d.px - d.s, d.py - d.s, d.px + d.s, d.py + d.s])];
  const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  for (const item of drawList) {
    const { t, px, py, col, pri, s } = item;
    const o = Math.max(10, s + 4); // horizontal gap from the symbol centre, grows with the zoomed symbol
    const sub = t.type + ' ' + t.phaseZh;
    x.font = font(11, 700); const w1 = x.measureText(t.code).width;
    x.font = font(10); const w2 = x.measureText(sub).width;
    const compact = pri >= 4 && z < 1.6;
    const lw = (compact ? w1 : Math.max(w1, w2)) + 6, lh = compact ? 15 : 27;
    const slots = [
      [px + o, py - 18], [px + o, py + 4],
      [px - lw - o, py - 18], [px - lw - o, py + 4],
      [px + o + 4, py - 38], [px + o + 4, py + 24],
      [px - lw - o - 4, py - 38], [px - lw - o - 4, py + 24],
    ];
    let pick = null;
    for (const [lx, ly] of slots) {
      if (lx < 4 || ly < 24 || lx + lw > W - 4 || ly + lh > H - cap) continue;
      const box = [lx - 2, ly - 2, lx + lw + 2, ly + lh + 2];
      if (!placed.some(p => overlap(p, box))) { pick = [lx, ly, box]; break; }
    }
    if (!pick && pri <= 2) { const lx = clamp(px + o, 4, W - lw - 4), ly = clamp(py - 18, 24, H - lh - cap); pick = [lx, ly, [lx, ly, lx + lw, ly + lh]]; }
    if (!pick) continue;
    const [lx, ly, box] = pick;
    placed.push(box);
    if (Math.hypot(lx - px, ly - py) > 22) {
      x.strokeStyle = 'rgba(159,179,196,0.45)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(px, py); x.lineTo(lx + (lx < px ? lw : 0), ly + 8); x.stroke();
    }
    x.fillStyle = 'rgba(11,16,22,0.72)'; x.fillRect(lx - 2, ly, lw + 2, lh);
    x.fillStyle = col; x.font = font(11, 700); x.fillText(t.code, lx, ly + 11);
    if (!compact) { x.font = font(10); x.fillStyle = '#9fb3c4'; x.fillText(sub, lx, ly + 23); }
  }
  x.fillStyle = C.txt; x.font = font(12); x.fillText('ASDE-X · ' + apt.icao + ' 场面监视', 10, 18);
  return hits;
}
