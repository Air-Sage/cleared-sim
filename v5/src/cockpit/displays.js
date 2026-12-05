// Glass-cockpit displays drawn on canvases: PFD, ND, engine/warning display (Airbus E/WD or Boeing
// upper EICAS) and the system display. Layout and symbology follow the published conventions of each
// family closely enough to learn from, but are drawn from scratch.
import { clamp, wrap360, wrap180, D2R, R2D, FT, KT, NM, distNm, bearing } from '../geo.js';

const C = { grn: '#2fe35f', cyan: '#3ad6ff', mag: '#ff52f0', amb: '#ffae1a', red: '#ff3b30', wht: '#f2f2f2', yel: '#ffe93b', sky: '#2f8fe0', gnd: '#8a5a2b', bg: '#000', grey: '#5a6068' };
const F = (px, w = 600) => `${w} ${px}px "Helvetica Neue", Arial, sans-serif`;
const M = px => `600 ${px}px "SF Mono", Menlo, Consolas, monospace`;

export function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function txt(x, s, px, py, col = C.wht, font = F(18), align = 'center', base = 'middle') { x.fillStyle = col; x.font = font; x.textAlign = align; x.textBaseline = base; x.fillText(s, px, py); }
function line(x, a, b, c, d, col = C.wht, w = 2) { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke(); }

// --------------------------------------------------------------------------- PFD
export function drawPFD(x, g, S = 512) {
  const ac = g.ac, a = ac.air, f = ac.fdm, af = ac.af, T = ac.type, sys = ac.sys, s = sys.sw;
  const airbus = T.family === 'airbus';
  x.save(); x.scale(S / 512, S / 512);
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 512);
  const powered = sys.ac || sys.dc && sys.irsAlign > 0.99;
  if (!sys.dc) { x.restore(); return; }
  const aligned = sys.irsAlign >= 1;
  const cx = 250, cy = 250;
  // ---- attitude ----
  const pitch = a.pitch || 0, bank = a.bank || 0, ppd = 7.2; // px per degree
  x.save();
  x.beginPath(); x.rect(120, 92, 262, 316); x.clip();
  if (aligned) {
    x.translate(cx, cy); x.rotate(-bank * D2R);
    const off = pitch * ppd;
    x.fillStyle = airbus ? '#2a8fe6' : '#2c7fd0'; x.fillRect(-400, -800 + off, 800, 800);
    x.fillStyle = airbus ? '#8b5426' : '#7d4f22'; x.fillRect(-400, off, 800, 800);
    line(x, -400, off, 400, off, C.wht, 2);
    // pitch ladder
    x.font = F(15); x.fillStyle = C.wht;
    for (let p = -30; p <= 30; p += 2.5) {
      if (p === 0) continue;
      const y = off - p * ppd; if (Math.abs(y) > 140) continue;
      const big = p % 10 === 0, mid = p % 5 === 0;
      const w = big ? 52 : mid ? 30 : 12;
      if (!mid && Math.abs(p) > 20) continue;
      line(x, -w, y, w, y, C.wht, 2);
      if (big) { txt(x, Math.abs(p), -w - 16, y, C.wht, F(15)); txt(x, Math.abs(p), w + 16, y, C.wht, F(15)); }
    }
    x.restore();
    // bank scale
    x.save(); x.translate(cx, cy);
    x.strokeStyle = C.wht; x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 128, (-90 - 45) * D2R, (-90 + 45) * D2R); x.stroke();
    for (const b of [-45, -30, -20, -10, 10, 20, 30, 45]) { const r1 = 128, r2 = Math.abs(b) % 30 === 0 ? 144 : 138; const an = (-90 + b) * D2R; line(x, Math.cos(an) * r1, Math.sin(an) * r1, Math.cos(an) * r2, Math.sin(an) * r2); }
    x.fillStyle = C.yel; x.beginPath(); x.moveTo(0, -128); x.lineTo(-8, -142); x.lineTo(8, -142); x.closePath(); x.fill();
    x.rotate(-bank * D2R);
    x.fillStyle = Math.abs(bank) > 35 ? C.amb : C.yel; x.beginPath(); x.moveTo(0, -125); x.lineTo(-9, -110); x.lineTo(9, -110); x.closePath(); x.fill();
    // sideslip index (Airbus: trapezoid under the roll index)
    const beta = clamp((a.beta || 0) * R2D * 4, -20, 20);
    x.fillStyle = Math.abs(beta) > 12 ? C.amb : C.yel; x.fillRect(-10 + beta, -107, 20, 5);
    x.restore();
  } else {
    x.fillStyle = '#000'; x.fillRect(120, 92, 262, 316);
    txt(x, 'ATT', cx, cy, C.red, F(28, 700));
    if (s.adirs) txt(x, airbus ? `ALIGN ${Math.ceil((1 - sys.irsAlign) * 90 / 6)} MN` : 'ALIGN', cx, cy + 40, C.amb, F(16));
  }
  x.restore();
  if (aligned) {
    // aircraft symbol
    x.fillStyle = '#000'; x.strokeStyle = C.yel; x.lineWidth = 4;
    const wing = (sx) => { x.beginPath(); x.moveTo(cx + sx * 34, cy); x.lineTo(cx + sx * 92, cy); x.lineTo(cx + sx * 92, cy + 3); x.stroke(); };
    wing(-1); wing(1); x.strokeRect(cx - 4, cy - 4, 8, 8);
    // flight director
    if (af.fd && !f.onGround && (af.vert || af.lat)) {
      const fdP = clamp((af.fdPitch || 0) - pitch, -12, 12) * ppd, fdR = clamp((af.fdRoll || 0) - bank, -30, 30) * 2.2;
      line(x, cx - 70, cy - fdP, cx + 70, cy - fdP, C.grn, 3);
      line(x, cx + fdR, cy - 70, cx + fdR, cy + 70, C.grn, 3);
    }
    // ILS deviation scales
    const r1 = ac.nav.rx.nav1;
    if (r1 && r1.kind === 'ILS' && (s.lsOn ?? true)) {
      const ld = clamp(r1.locDev ?? 0, -2.2, 2.2), gd = clamp(r1.gsDev ?? 0, -2.2, 2.2);
      for (let i = -2; i <= 2; i++) if (i) { x.strokeStyle = C.wht; x.lineWidth = 2; x.beginPath(); x.arc(cx + i * 32, 395, 4, 0, 7); x.stroke(); x.beginPath(); x.arc(392, cy + i * 32, 4, 0, 7); x.stroke(); }
      line(x, cx, 386, cx, 404, C.yel, 3); line(x, 384, cy, 400, cy, C.yel, 3);
      if (r1.valid) { x.fillStyle = C.mag; diamond(x, cx + ld * 32, 395, 9); }
      if (r1.gsValid) { x.fillStyle = C.mag; diamond(x, 392, cy - gd * 32, 9); }
      txt(x, r1.ident || '', 20, 470, C.mag, F(15), 'left');
      if (r1.dme != null) txt(x, (r1.dme).toFixed(1) + ' NM', 20, 490, C.mag, F(15), 'left');
    }
    // radio altitude
    if ((a.ra ?? 9999) < 2500) txt(x, Math.round(a.ra < 50 ? a.ra : a.ra / 10 * 1) * (a.ra < 50 ? 1 : 10) + '', cx, 372, (a.ra < (g.minimums || 200)) ? C.amb : C.grn, F(24, 700));
  }
  // ---- speed tape ----
  const ias = a.ias || 0, kpx = 3.6;
  x.save(); x.beginPath(); x.rect(18, 92, 82, 316); x.clip();
  x.fillStyle = '#4a4f57'; x.fillRect(18, 92, 82, 316);
  for (let v = Math.floor((ias - 50) / 10) * 10; v <= ias + 50; v += 10) {
    if (v < 30) continue;
    const y = cy - (v - ias) * kpx;
    line(x, 88, y, 100, y, C.wht, 2);
    if (v % 20 === 0) txt(x, String(v).padStart(3, ' '), 80, y, C.wht, M(19), 'right');
  }
  // VLS / alpha prot / Vmax bands (Airbus) or min/max maneuver (Boeing)
  const perf = ac.perf || {};
  const cfg = T.flaps[Math.round(f.flapPos)] || T.flaps[0];
  const vs1g = Math.sqrt(2 * f.mass * 9.81 / (Math.max(0.3, a.rho || 1.2) * T.dims.wingArea * cfg.CLmax)) / KT * Math.sqrt((a.rho || 1.225) / 1.225);
  if (!f.onGround && ias > 30) {
    const vls = vs1g * 1.23, vmax = Math.min(T.speeds.vmo, cfg.vfe, f.gear > 0.05 ? T.speeds.vle : 999);
    const vprot = vs1g * 1.1;
    const y1 = cy - (vls - ias) * kpx, y2 = cy - (vprot - ias) * kpx;
    x.fillStyle = C.amb; x.fillRect(96, y1, 4, y2 - y1);
    for (let y = y2; y < 420; y += 10) { x.fillStyle = y % 20 < 10 ? C.amb : '#000'; x.fillRect(96, y, 4, 10); }
    const ym = cy - (vmax - ias) * kpx;
    for (let y = ym; y > 80; y -= 10) { x.fillStyle = ((ym - y) / 10 | 0) % 2 ? '#000' : C.red; x.fillRect(96, y - 10, 4, 10); }
  }
  // V-speed bugs on the ground / takeoff
  if (f.onGround || (a.ra ?? 0) < 400) {
    const bug = (v, lbl, col) => { if (!v) return; const y = cy - (v - ias) * kpx; if (y < 92 || y > 408) return; line(x, 92, y, 100, y, col, 3); txt(x, lbl, 104, y, col, F(13), 'left'); };
    if (f.onGround && (a.gs || 0) < 160) { bug(perf.v1, '1', C.cyan); bug(perf.vr, 'R', C.cyan); }
  }
  x.restore();
  // speed target
  const spdT = af.spdTarget;
  if (spdT) { const y = cy - (spdT - ias) * kpx; x.fillStyle = af.fcu.spdManaged ? C.mag : C.cyan; tri(x, 102, clamp(y, 92, 408), 9); }
  // speed trend
  const trend = (f.accLong || 0) / KT * 10;
  if (Math.abs(trend) > 2) { line(x, 106, cy, 106, cy - trend * kpx, C.yel, 3); x.fillStyle = C.yel; tri(x, 106, cy - trend * kpx, 6, trend > 0 ? -1 : 1, true); }
  // speed window
  x.fillStyle = '#000'; x.fillRect(22, cy - 17, 66, 34); x.strokeStyle = C.yel; x.lineWidth = 2; x.strokeRect(22, cy - 17, 66, 34);
  txt(x, Math.round(ias), 82, cy + 1, C.wht, M(24), 'right');
  if ((a.mach || 0) > 0.45) txt(x, '.' + Math.round((a.mach || 0) * 1000).toString().padStart(3, '0').slice(0, 3), 58, 430, C.grn, M(18));
  if (spdT && af.fcu.spdManaged !== true) txt(x, af.fcu.useMach ? '.' + Math.round(af.fcu.mach * 100) : Math.round(af.fcu.spd), 58, 80, C.cyan, M(17));
  if (f.stallWarn) { txt(x, 'STALL', cx, 150, C.red, F(32, 800)); }
  // ---- altitude tape ----
  const alt = a.altInd || 0, fpx = 0.32;
  x.save(); x.beginPath(); x.rect(410, 92, 64, 316); x.clip();
  x.fillStyle = '#4a4f57'; x.fillRect(410, 92, 64, 316);
  for (let h = Math.floor((alt - 600) / 100) * 100; h <= alt + 600; h += 100) {
    const y = cy - (h - alt) * fpx;
    line(x, 410, y, 420, y, C.wht, 2);
    if (h % 500 === 0) txt(x, String(Math.round(h / 100)).padStart(3, '0'), 448, y, C.wht, M(17));
  }
  // ground reference (RA)
  if ((a.ra ?? 9999) < 600) { const yg = cy + (a.ra) * fpx; x.fillStyle = 'rgba(255,0,0,0.45)'; x.fillRect(410, yg, 64, 408 - yg); }
  x.restore();
  // selected altitude
  const selAlt = af.fcu.alt;
  { const y = clamp(cy - (selAlt - alt) * fpx, 92, 408); x.fillStyle = C.cyan; x.fillRect(410, y - 3, 10, 6); }
  txt(x, selAlt, 444, 80, C.cyan, M(17));
  // altitude window
  x.fillStyle = '#000'; x.fillRect(418, cy - 17, 82, 34); x.strokeStyle = C.yel; x.lineWidth = 2; x.strokeRect(418, cy - 17, 82, 34);
  txt(x, Math.round(alt / 20) * 20, 496, cy + 1, s.baro.std || true ? C.grn : C.grn, M(22), 'right');
  // baro
  const baroTxt = s.baro.std ? 'STD' : (s.baro.unitHg ? (s.baro.hpa / 33.8639).toFixed(2) : 'QNH ' + Math.round(s.baro.hpa));
  txt(x, baroTxt, 444, 430, s.baro.std ? C.cyan : C.cyan, M(16));
  // ---- vertical speed ----
  const vs = a.vs || 0;
  x.fillStyle = '#3c4048'; x.fillRect(478, 140, 30, 220);
  const vsY = v => cy - Math.sign(v) * Math.min(105, Math.sqrt(Math.abs(v) / 6000) * 105);
  for (const v of [-6000, -2000, -1000, 1000, 2000, 6000]) line(x, 478, vsY(v), 486, vsY(v), C.wht, 2);
  line(x, 512, cy, 488, vsY(vs), Math.abs(vs) > 6000 ? C.amb : C.grn, 3);
  if (Math.abs(vs) > 200) txt(x, Math.round(Math.abs(vs) / 100), 493, vs > 0 ? 128 : 372, C.grn, M(15));
  // ---- heading tape ----
  const hdg = a.hdgMag ?? 0;
  x.save(); x.beginPath(); x.rect(120, 420, 262, 40); x.clip();
  x.fillStyle = '#4a4f57'; x.fillRect(120, 420, 262, 40);
  for (let h = Math.floor(hdg - 25); h <= hdg + 25; h++) {
    if (h % 5) continue;
    const px = cx + wrap180(h - hdg) * 6.2;
    line(x, px, 420, px, h % 10 ? 426 : 430);
    if (h % 10 === 0) txt(x, String(wrap360(h) / 10 | 0).padStart(2, '0'), px, 444, C.wht, M(16));
  }
  // selected heading / course
  if (af.lat === 'HDG' || !af.ap) { const px = cx + clamp(wrap180(af.fcu.hdg - hdg), -21, 21) * 6.2; x.fillStyle = C.cyan; tri(x, px, 421, 8, 1); }
  x.restore();
  line(x, cx, 412, cx, 432, C.yel, 3);
  // ---- FMA ----
  const fm = af.fma();
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 64);
  const cols = airbus ? [8, 110, 220, 330, 420] : [10, 180, 345];
  for (let i = 1; i < cols.length; i++) line(x, cols[i] - 6, 6, cols[i] - 6, 58, C.grey, 2);
  if (airbus) {
    txt(x, fm.thr, 55, 18, C.grn, F(16), 'center'); if (fm.lvrClb) txt(x, 'LVR CLB', 55, 40, C.wht, F(14));
    if (fm.athrArmed) txt(x, 'A/THR', 470, 50, C.cyan, F(14));
    txt(x, fm.vert, 162, 18, C.grn, F(16)); txt(x, fm.vertArm, 162, 40, C.cyan, F(14));
    txt(x, fm.lat, 272, 18, C.grn, F(16)); txt(x, fm.latArm, 272, 40, C.cyan, F(14));
    txt(x, fm.cat, 372, 18, C.wht, F(14));
    txt(x, fm.ap, 466, 14, C.wht, F(14)); txt(x, fm.fd, 466, 32, C.wht, F(14)); txt(x, fm.athr && !fm.athrArmed ? fm.athr : '', 466, 50, C.wht, F(14));
  } else {
    txt(x, fm.thr || (af.athrArmed ? 'ARM' : ''), 90, 20, C.grn, F(18)); txt(x, fm.lat, 258, 20, C.grn, F(18)); txt(x, fm.latArm, 258, 44, C.wht, F(14));
    txt(x, fm.vert, 425, 20, C.grn, F(18)); txt(x, fm.vertArm, 425, 44, C.wht, F(14));
    txt(x, fm.ap ? 'CMD' : (af.fd ? 'FD' : ''), cx, 82, C.grn, F(18));
  }
  if (af.disconnectWarn > 0 && ((performance.now() / 300) | 0) % 2) txt(x, airbus ? 'AP OFF' : 'AUTOPILOT', cx, 112, C.red, F(20, 700));
  if (g.minimums && (a.ra ?? 9999) < g.minimums + 100 && !f.onGround) txt(x, 'MINIMUMS', cx, 360, (a.ra < g.minimums) ? C.amb : C.wht, F(15, 700));
  x.restore();
}
function diamond(x, px, py, r) { x.beginPath(); x.moveTo(px, py - r); x.lineTo(px + r * 0.6, py); x.lineTo(px, py + r); x.lineTo(px - r * 0.6, py); x.closePath(); x.fill(); }
function tri(x, px, py, r, dir = 0, vert = false) {
  x.beginPath();
  if (vert) { x.moveTo(px, py); x.lineTo(px - r, py - dir * r * 1.4); x.lineTo(px + r, py - dir * r * 1.4); }
  else if (dir === 1) { x.moveTo(px, py + r * 1.4); x.lineTo(px - r, py); x.lineTo(px + r, py); }
  else { x.moveTo(px, py); x.lineTo(px + r * 1.3, py - r); x.lineTo(px + r * 1.3, py + r); }
  x.closePath(); x.fill();
}

// --------------------------------------------------------------------------- ND
export function drawND(x, g, opt, S = 512) {
  const ac = g.ac, a = ac.air, af = ac.af, sys = ac.sys, s = sys.sw, T = ac.type, nav = ac.nav;
  const airbus = T.family === 'airbus';
  x.save(); x.scale(S / 512, S / 512);
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 512);
  if (!sys.dc) { x.restore(); return; }
  if (sys.irsAlign < 1) { txt(x, airbus ? 'HDG' : 'MAP', 256, 200, C.red, F(26, 700)); txt(x, 'ALIGN', 256, 240, C.amb, F(18)); x.restore(); return; }
  const range = opt.range || 20, mode = opt.mode || 'ARC';
  const up = airbus ? (a.hdg || 0) : (a.trk ?? a.hdg ?? 0); // true heading/track at the top
  const upMag = wrap360(up - (a.magvar || 0));
  const ox = 256, oy = mode === 'ARC' ? 430 : 270, R = mode === 'ARC' ? 360 : 200;
  const toXY = (lat, lon) => {
    const d = distNm(a.lat, a.lon, lat, lon), b = bearing(a.lat, a.lon, lat, lon);
    const rel = (b - up) * D2R, r = d / range * R;
    return [ox + Math.sin(rel) * r, oy - Math.cos(rel) * r, d];
  };
  x.save(); x.beginPath(); x.rect(0, 40, 512, 472); x.clip();
  // runways and airports
  for (const apt of g.world.airports.values()) {
    const d = distNm(a.lat, a.lon, apt.lat, apt.lon); if (d > range * 1.6) continue;
    for (const rw of apt.runways) {
      const [A, B] = rw.ends;
      const p = toXY(A.lat, A.lon), q = toXY(B.lat, B.lon);
      line(x, p[0], p[1], q[0], q[1], C.wht, range <= 20 ? 3 : 2);
    }
    const c = toXY(apt.lat, apt.lon);
    if (range > 20) { x.strokeStyle = C.mag; x.lineWidth = 2; x.beginPath(); x.arc(c[0], c[1], 6, 0, 7); x.stroke(); }
    txt(x, apt.icao, c[0] + 10, c[1] + 12, C.wht, F(14), 'left');
    // navaids
    if (opt.vor !== false) for (const n of apt.navaids) {
      if (!/VOR/.test(n.type)) continue;
      const p = toXY(n.lat, n.lon); if (p[2] > range * 1.4) continue;
      x.strokeStyle = C.cyan; x.lineWidth = 2; x.beginPath(); x.arc(p[0], p[1], 5, 0, 7); x.stroke();
      txt(x, n.id, p[0] + 9, p[1] - 8, C.cyan, F(13), 'left');
    }
  }
  // ILS course
  const r1 = nav.rx.nav1;
  if (r1 && r1.kind === 'ILS' && r1.end) {
    const e = r1.end, p = toXY(e.lat, e.lon);
    const back = wrap360(e.hdg + 180) * D2R, L = 14 / range * R;
    const rel = back - up * D2R;
    x.setLineDash([10, 8]); line(x, p[0], p[1], p[0] + Math.sin(rel) * L, p[1] - Math.cos(rel) * L, C.mag, 2); x.setLineDash([]);
  }
  // flight plan
  const P = nav.plan;
  if (P.legs.length) {
    x.strokeStyle = C.grn; x.lineWidth = 2; x.beginPath();
    P.legs.forEach((w, i) => { const p = toXY(w.lat, w.lon); if (i === 0) x.moveTo(p[0], p[1]); else x.lineTo(p[0], p[1]); });
    x.stroke();
    if (P.active < P.legs.length) {
      const w = P.legs[P.active], p = toXY(w.lat, w.lon);
      const pr = P.active > 0 && !P.direct ? toXY(P.legs[P.active - 1].lat, P.legs[P.active - 1].lon) : [ox, oy];
      line(x, pr[0], pr[1], p[0], p[1], airbus ? C.grn : C.mag, 3);
    }
    P.legs.forEach((w, i) => {
      const p = toXY(w.lat, w.lon); if (p[2] > range * 1.5) return;
      const col = i === P.active ? (airbus ? C.wht : C.mag) : C.grn;
      x.strokeStyle = col; x.lineWidth = 2; x.save(); x.translate(p[0], p[1]); x.rotate(Math.PI / 4); x.strokeRect(-5, -5, 10, 10); x.restore();
      txt(x, w.id, p[0] + 10, p[1] - 10, col, F(14), 'left');
    });
  }
  // traffic (TCAS)
  if (g.atc?.traffic) for (const t of g.atc.traffic.list) {
    if (!t.geo) continue;
    const p = toXY(t.geo.lat, t.geo.lon); if (p[2] > Math.min(range, 40) * 1.2) continue;
    const dAlt = (t.altFt - (a.altMsl || 0)) / 100;
    const close = p[2] < 3 && Math.abs(dAlt) < 9;
    x.fillStyle = close ? C.amb : C.wht; x.strokeStyle = x.fillStyle; x.lineWidth = 2;
    x.save(); x.translate(p[0], p[1]); x.rotate(Math.PI / 4);
    if (close) x.fillRect(-5, -5, 10, 10); else x.strokeRect(-5, -5, 10, 10);
    x.restore();
    txt(x, (dAlt >= 0 ? '+' : '-') + String(Math.abs(Math.round(dAlt))).padStart(2, '0'), p[0], p[1] + (dAlt >= 0 ? -16 : 16), x.fillStyle, F(13));
  }
  x.restore();
  // compass
  x.strokeStyle = C.wht; x.lineWidth = 2;
  x.save(); x.beginPath(); x.rect(0, 40, 512, 472); x.clip();
  if (mode === 'ARC') { x.beginPath(); x.arc(ox, oy, R, (-90 - 50) * D2R, (-90 + 50) * D2R); x.stroke(); x.setLineDash([6, 8]); x.beginPath(); x.arc(ox, oy, R / 2, (-90 - 50) * D2R, (-90 + 50) * D2R); x.stroke(); x.setLineDash([]); }
  else { x.beginPath(); x.arc(ox, oy, R, 0, 7); x.stroke(); }
  for (let h = 0; h < 360; h += 5) {
    const rel = wrap180(h - upMag); if (mode === 'ARC' && Math.abs(rel) > 50) continue;
    const an = rel * D2R, r2 = R + (h % 10 ? 8 : 14);
    line(x, ox + Math.sin(an) * R, oy - Math.cos(an) * R, ox + Math.sin(an) * r2, oy - Math.cos(an) * r2);
    if (h % 30 === 0) { const r3 = R + 28; x.save(); x.translate(ox + Math.sin(an) * r3, oy - Math.cos(an) * r3); x.rotate(an); txt(x, String(h / 10), 0, 0, C.wht, F(h % 90 ? 17 : 20)); x.restore(); }
  }
  // selected heading bug
  { const rel = wrap180(af.fcu.hdg - upMag) * D2R; x.fillStyle = airbus ? C.cyan : C.mag; x.save(); x.translate(ox + Math.sin(rel) * R, oy - Math.cos(rel) * R); x.rotate(rel); x.beginPath(); x.moveTo(0, 0); x.lineTo(-8, -14); x.lineTo(8, -14); x.closePath(); x.fill(); x.restore(); }
  // track diamond / heading pointer
  if (airbus) { const rel = wrap180((a.trk ?? up) - up) * D2R; x.strokeStyle = C.grn; x.lineWidth = 2; x.save(); x.translate(ox + Math.sin(rel) * (R - 10), oy - Math.cos(rel) * (R - 10)); x.rotate(rel + Math.PI / 4); x.strokeRect(-5, -5, 10, 10); x.restore(); }
  else { const rel = wrap180((a.hdg ?? up) - up) * D2R; x.fillStyle = C.wht; x.save(); x.translate(ox + Math.sin(rel) * R, oy - Math.cos(rel) * R); x.rotate(rel); x.beginPath(); x.moveTo(0, 0); x.lineTo(-7, 12); x.lineTo(7, 12); x.closePath(); x.fill(); x.restore(); }
  x.restore();
  line(x, ox, oy - R - 2, ox, oy - R + 24, C.yel, 4);
  // own aircraft
  x.strokeStyle = C.yel; x.lineWidth = 4;
  line(x, ox, oy - 18, ox, oy + 22, C.yel, 4); line(x, ox - 22, oy - 4, ox + 22, oy - 4, C.yel, 4); line(x, ox - 9, oy + 16, ox + 9, oy + 16, C.yel, 3);
  // header
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 40);
  txt(x, `GS ${Math.round(a.gs || 0)}  TAS ${Math.round((a.tas || 0) * 1)}`, 10, 18, C.wht, F(16), 'left');
  const w = g.world.weather; const wdir = Math.round(wrap360(w.windDir - (a.magvar || 0)) / 10) * 10, wkt = Math.round(w.windKt);
  txt(x, `${String(wdir).padStart(3, '0')}°/${wkt}`, 10, 52, C.grn, F(15), 'left');
  if (P.legs.length && nav.lnav.valid) {
    const L = nav.lnav;
    txt(x, L.wp.id, 502, 14, airbus ? C.wht : C.mag, F(16), 'right');
    txt(x, `${String(Math.round(wrap360(L.brgTo - (a.magvar || 0)))).padStart(3, '0')}°  ${L.dist.toFixed(1)} NM`, 502, 34, C.grn, F(15), 'right');
  }
  if (r1 && r1.valid) txt(x, `${r1.ident} ${r1.freq?.toFixed(2)}  CRS ${String(Math.round(r1.crsMag ?? 0)).padStart(3, '0')}`, 10, 500, C.mag, F(14), 'left');
  txt(x, `${mode} ${range}`, 502, 500, C.cyan, F(14), 'right');
  x.restore();
}

// --------------------------------------------------------------------------- engine / warning display
function dial(x, cx, cy, r, v, vmin, vmax, label, valTxt, col = C.grn, redFrom = null) {
  const a0 = 200 * D2R, a1 = 410 * D2R; // clockwise sweep
  const ang = t => a0 + (a1 - a0) * clamp(t, 0, 1);
  x.strokeStyle = C.wht; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, r, a0, a1); x.stroke();
  if (redFrom != null) { x.strokeStyle = C.red; x.lineWidth = 5; x.beginPath(); x.arc(cx, cy, r, ang((redFrom - vmin) / (vmax - vmin)), a1); x.stroke(); }
  const t = (v - vmin) / (vmax - vmin), an = ang(t);
  x.fillStyle = 'rgba(80,90,100,0.5)'; x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, r - 2, a0, an); x.closePath(); x.fill();
  line(x, cx, cy, cx + Math.cos(an) * (r + 6), cy + Math.sin(an) * (r + 6), col, 3);
  x.fillStyle = '#000'; x.fillRect(cx - 4, cy - 2, 66, 26); x.strokeStyle = C.grey; x.lineWidth = 1; x.strokeRect(cx - 4, cy - 2, 66, 26);
  txt(x, valTxt, cx + 58, cy + 11, col, M(18), 'right');
  if (label) txt(x, label, cx, cy - r - 14, C.wht, F(13));
}
export function drawEWD(x, g, S = 512) {
  const ac = g.ac, f = ac.fdm, sys = ac.sys, s = sys.sw, T = ac.type, airbus = T.family === 'airbus';
  x.save(); x.scale(S / 512, S / 512);
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 512);
  if (!sys.dc) { x.restore(); return; }
  const E = T.engine;
  f.engines.forEach((e, i) => {
    const cx = i ? 340 : 140;
    const n1Col = e.state === 'run' || e.n1 > 5 ? C.grn : C.amb;
    dial(x, cx, 92, 58, e.n1, 0, 110, null, e.n1.toFixed(1), n1Col, 104);
    dial(x, cx, 220, 44, e.egt, 0, 1100, null, Math.round(e.egt) + '', e.egt > E.egtMax ? C.red : C.grn, E.egtMax + 60);
    txt(x, e.n2.toFixed(1), cx + 36, 292, e.n2 > 1 ? C.grn : C.amb, M(18), 'right');
    txt(x, Math.round(e.ff * (airbus ? 1 : 1)), cx + 36, 322, C.grn, M(18), 'right');
    if (e.state !== 'run' && e.state !== 'off') txt(x, airbus ? (e.state === 'crank' ? 'START' : e.state === 'lightoff' ? 'START' : 'START') : 'START', cx + 2, 30, C.wht, F(13));
    if (e.reverser > 0.05) txt(x, 'REV', cx + 6, 70, e.reverser > 0.9 ? C.grn : C.amb, F(18, 700));
  });
  txt(x, 'N1', 256, 92, C.wht, F(15)); txt(x, '%', 256, 112, C.cyan, F(13));
  txt(x, 'EGT', 256, 220, C.wht, F(15)); txt(x, '°C', 256, 240, C.cyan, F(13));
  txt(x, 'N2', 256, 292, C.wht, F(15)); txt(x, 'FF', 256, 322, C.wht, F(15)); txt(x, 'KG/H', 256, 340, C.cyan, F(11));
  // thrust limit / FOB / flaps
  const fm = ac.af;
  txt(x, `FOB: ${Math.round(f.fuelTotal / 10) * 10} KG`, 18, 372, C.grn, F(16), 'left');
  // flap/slat indicator
  const cfg = T.flaps[Math.round(f.flapPos)]?.name;
  if (airbus) {
    txt(x, 'S', 290, 372, C.wht, F(14)); txt(x, 'F', 470, 372, C.wht, F(14));
    const sk = f.slatDeg / 27, fk = f.flapDeg / 40;
    line(x, 330, 370, 300 - sk * 60 + 30, 378 + sk * 14, C.grn, 4);
    line(x, 360, 370, 380 + fk * 70, 378 + fk * 18, C.grn, 4);
    x.fillStyle = C.wht; x.fillRect(332, 364, 26, 10);
    txt(x, cfg === '0' ? '' : cfg, 345, 402, C.grn, F(17));
  } else {
    txt(x, `FLAPS ${cfg}`, 380, 372, C.grn, F(16));
  }
  // memo / warnings
  line(x, 10, 420, 502, 420, C.grey, 2);
  const msgs = [...sys.masterWarning.map(m => [m, C.red]), ...sys.masterCaution.map(m => [m, C.amb])];
  const memo = sys.memo.map(m => [m, C.grn]);
  // takeoff / landing memos (Airbus style)
  if (airbus && f.onGround && f.engines.every(e => e.running) && (f.air.gs || 0) < 40) {
    const ok = v => v ? C.grn : C.cyan;
    memo.unshift(['T.O AUTO BRK MAX', ok(s.autobrake === 'MAX')], ['SIGNS ON', ok(s.signs.belts)], ['SPLRS ARM', ok(s.spoilerArm)], ['FLAPS T.O', ok(s.flapLever >= 1 && s.flapLever <= 3)]);
  }
  msgs.slice(0, 5).forEach(([m, col], i) => txt(x, m, 18, 442 + i * 18, col, F(15), 'left'));
  memo.slice(0, 5).forEach(([m, col], i) => txt(x, m, 270, 442 + i * 18, col, F(15), 'left'));
  x.restore();
}

export function drawSD(x, g, S = 512) {
  const ac = g.ac, f = ac.fdm, sys = ac.sys, s = sys.sw, T = ac.type, airbus = T.family === 'airbus';
  x.save(); x.scale(S / 512, S / 512);
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 512);
  if (!sys.dc) { x.restore(); return; }
  // page auto-selection
  const starting = f.engines.some(e => e.state !== 'run' && e.state !== 'off') || (airbus ? s.engMode !== 'NORM' : s.startSw.some(v => v === 'GRD'));
  const apu = s.apuMaster && sys.apuState !== 'avail' || sys.apuState === 'starting';
  const page = g.sdPage || (starting ? 'ENG' : apu ? 'APU' : f.onGround ? 'DOOR' : 'CRUISE');
  txt(x, page, 256, 22, C.wht, F(20, 700));
  line(x, 216, 36, 296, 36, C.wht, 2);
  if (page === 'ENG' || page === 'CRUISE') {
    f.engines.forEach((e, i) => {
      const cx = i ? 360 : 152;
      txt(x, `ENG ${i + 1}`, cx, 70, C.wht, F(16));
      txt(x, 'N2 ' + e.n2.toFixed(1) + ' %', cx, 110, e.n2 > 1 ? C.grn : C.amb, M(18));
      txt(x, 'OIL ' + Math.round(e.oil) + ' PSI', cx, 140, e.oil > 13 ? C.grn : C.amb, M(16));
      txt(x, 'IGN ' + (e.ignition ? (i ? 'B' : 'A') : '—'), cx, 170, C.grn, M(16));
      txt(x, 'START VLV ' + (e.starter ? 'OPEN' : 'CLSD'), cx, 200, e.starter ? C.grn : C.wht, F(15));
    });
    txt(x, `BLEED ${Math.round(sys.bleedPsi)} PSI`, 256, 250, sys.bleedPsi > 20 ? C.grn : C.amb, M(18));
  }
  if (page === 'APU') {
    txt(x, 'APU', 256, 80, C.wht, F(18));
    txt(x, `N ${Math.round(sys.apuN)} %`, 256, 130, C.grn, M(24));
    txt(x, `EGT ${Math.round(sys.apuEgt)} °C`, 256, 170, C.grn, M(22));
    txt(x, sys.apuState === 'avail' ? 'AVAIL' : sys.apuState === 'starting' ? 'STARTING' : sys.apuState.toUpperCase(), 256, 220, sys.apuState === 'avail' ? C.grn : C.amb, F(22, 700));
    txt(x, `BLEED ${s.apuBleed ? 'ON' : 'OFF'}  GEN ${s.apuGen ? 'ON' : 'OFF'}`, 256, 260, C.wht, F(16));
  }
  if (page === 'DOOR') {
    txt(x, s.doorsClosed ? 'DOORS CLOSED' : 'CABIN / CARGO DOORS OPEN', 256, 90, s.doorsClosed ? C.grn : C.amb, F(18));
    txt(x, s.chocks ? 'WHEEL CHOCKS IN' : '', 256, 125, C.amb, F(16));
    txt(x, `HYD ${Math.round(sys.hyd)} PSI`, 256, 165, sys.hyd > 2500 ? C.grn : C.amb, M(18));
    txt(x, `BRAKES ${s.parkBrake ? 'PARK' : 'REL'}  ${Math.round((f.brakeL || 0) * 3000)} PSI`, 256, 200, C.grn, M(16));
    txt(x, `ELEC  DC ${sys.dc ? 'ON' : 'OFF'}  AC ${sys.ac ? 'ON' : 'OFF'}`, 256, 240, sys.ac ? C.grn : C.amb, M(16));
  }
  // permanent data
  line(x, 0, 440, 512, 440, C.grey, 2);
  const a = f.air;
  txt(x, `TAT ${Math.round(a.tat ?? 15)}°C  SAT ${Math.round(a.oat ?? 15)}°C`, 12, 462, C.grn, F(15), 'left');
  txt(x, `GW ${Math.round(f.mass / 100) * 100} KG`, 500, 462, C.grn, F(15), 'right');
  txt(x, `CG ${(f.cgMac * 100).toFixed(1)} %`, 500, 486, C.grn, F(15), 'right');
  const date = new Date(g.simStart + g.simT * 1000);
  txt(x, `${String(date.getUTCHours()).padStart(2, '0')} H ${String(date.getUTCMinutes()).padStart(2, '0')} UTC`, 256, 486, C.wht, F(15));
  x.restore();
}
