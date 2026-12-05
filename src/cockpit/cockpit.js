// 3-D flight deck: inner shell with the real window cut-outs, main instrument panel with live displays,
// glareshield FCU / MCP, overhead and pedestal panels drawn on canvases, plus moving levers and the
// side-stick (A320) or control column (737). Every control is clickable and explains itself on hover.
import * as THREE from 'three';
import { noseShell } from '../render/airliner.js';
import { drawPFD, drawND, drawEWD, drawSD, makeCanvas } from './displays.js';
import { clamp, D2R } from '../geo.js';
import { buildControls } from './controls_def.js';

// standby instrument (ISIS): attitude, airspeed, altitude on one small screen
function drawISIS(x, ac) {
  const a = ac.air, W = 256, cx = 128, cy = 128;
  x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, W, W);
  x.save(); x.beginPath(); x.rect(46, 20, 164, 216); x.clip();
  x.translate(cx, cy); x.rotate(-(a.bank || 0) * D2R); x.translate(0, (a.pitch || 0) * 4);
  x.fillStyle = '#2b7fd4'; x.fillRect(-300, -600, 600, 600); x.fillStyle = '#7a4c22'; x.fillRect(-300, 0, 600, 600);
  x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(-300, 0); x.lineTo(300, 0); x.stroke();
  x.font = '600 13px Arial'; x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let p = -30; p <= 30; p += 5) if (p) { const w = p % 10 ? 12 : 26; x.beginPath(); x.moveTo(-w, -p * 4); x.lineTo(w, -p * 4); x.stroke(); if (!(p % 10)) { x.fillText(Math.abs(p), -w - 14, -p * 4); x.fillText(Math.abs(p), w + 14, -p * 4); } }
  x.restore();
  x.strokeStyle = '#ffd200'; x.lineWidth = 5; x.beginPath(); x.moveTo(cx - 48, cy); x.lineTo(cx - 16, cy); x.lineTo(cx - 16, cy + 10); x.moveTo(cx + 48, cy); x.lineTo(cx + 16, cy); x.lineTo(cx + 16, cy + 10); x.stroke();
  x.fillStyle = '#ffd200'; x.fillRect(cx - 4, cy - 4, 8, 8);
  x.fillStyle = '#111'; x.fillRect(0, 0, 46, W); x.fillRect(210, 0, 46, W);
  x.fillStyle = '#fff'; x.font = '700 20px Arial'; x.textAlign = 'center';
  x.fillText(Math.round(a.ias || 0), 23, cy); x.font = '700 15px Arial'; x.fillText(Math.round((a.altInd || 0) / 20) * 20, 233, cy);
  x.font = '600 11px Arial'; x.fillStyle = '#9ad'; x.fillText('KT', 23, cy + 20); x.fillText('FT', 233, cy + 20);
  x.strokeStyle = '#fff'; x.lineWidth = 1; x.strokeRect(2, cy - 14, 42, 28); x.strokeRect(212, cy - 14, 42, 28);
}

// ------------------------------------------------------------------ canvas panel
class Panel {
  // size in mm, s = px per mm; basis: center (Vector3 body), xAxis, yAxis (unit vectors; canvas x right, canvas up)
  constructor(ck, name, wMM, hMM, s, center, xAxis, yAxis, bg = '#3b4148', k = 1) {
    this.k = k; this.ck = ck; this.name = name; this.wMM = wMM; this.hMM = hMM; this.s = s; this.bg = bg;
    this.canvas = makeCanvas(Math.round(wMM * s), Math.round(hMM * s)); this.x = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.mat = new THREE.MeshStandardMaterial({ map: this.tex, emissiveMap: this.tex, emissive: new THREE.Color(0, 0, 0), roughness: 0.82, metalness: 0.0 });
    const g = new THREE.PlaneGeometry(wMM / 1000 * k, hMM / 1000 * k);
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.userData.panel = this;
    const z = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
    this.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis.clone().normalize(), yAxis.clone().normalize(), z));
    this.mesh.position.copy(center);
    this.normal = z;
    this.controls = []; this.decor = []; this.dirty = true;
  }
  add(c) { c.panel = this; this.controls.push(c); return c; }
  // point in panel mm -> body position
  at(xmm, ymm, out = new THREE.Vector3(), lift = 0) {
    const u = (xmm - this.wMM / 2) / 1000 * this.k, v = (this.hMM / 2 - ymm) / 1000 * this.k;
    const xa = new THREE.Vector3(1, 0, 0).applyQuaternion(this.mesh.quaternion), ya = new THREE.Vector3(0, 1, 0).applyQuaternion(this.mesh.quaternion);
    return out.copy(this.mesh.position).addScaledVector(xa, u).addScaledVector(ya, v).addScaledVector(this.normal, lift);
  }
  hit(uv) {
    const px = uv.x * this.wMM, py = (1 - uv.y) * this.hMM;
    this.ck.hitPos = { px, py };
    for (let i = this.controls.length - 1; i >= 0; i--) { const c = this.controls[i]; if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) return c; }
    return null;
  }
  // cheap fingerprint of everything drawn, so the big canvases are only re-rendered and re-uploaded on change
  sig() {
    let out = this.ck.hover?.panel === this ? this.ck.hover.id + '#' : '#';
    if (this.ck.hl?.size) for (const c of this.controls) if (this.ck.isHl(c)) { out += this.ck.blink ? 'H#' : 'h#'; break; }
    for (const c of this.controls) {
      if (c.sig) { out += c.sig() + '|'; continue; }
      let v = '';
      try {
        if (c.text) { const t = c.text(); v += typeof t === 'string' ? t : JSON.stringify(t); }
        if (c.index) v += c.index();
        if (c.state) { const st = c.state(); v += st ? JSON.stringify(st) : '0'; }
        if (c.on) v += c.on() ? 1 : 0;
      } catch (e) { v += 'E'; }
      out += v + '|';
    }
    return out;
  }
  redraw() {
    const x = this.x, s = this.s;
    this.lastSig = this.sig();
    x.setTransform(s, 0, 0, s, 0, 0);
    x.fillStyle = this.bg; x.fillRect(0, 0, this.wMM, this.hMM);
    // subtle panel seams so the large surfaces read as separate modules
    x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 0.6;
    for (let xx = 0; xx < this.wMM; xx += 146) { x.beginPath(); x.moveTo(xx, 0); x.lineTo(xx, this.hMM); x.stroke(); }
    for (const d of this.decor) d(x);
    for (const c of this.controls) { x.save(); c.draw(x, c); x.restore(); }
    const hv = this.ck.hover;
    if (hv && hv.panel === this) { x.strokeStyle = 'rgba(80,240,255,0.95)'; x.lineWidth = 1.6; x.strokeRect(hv.x - 1.5, hv.y - 1.5, hv.w + 3, hv.h + 3); }
    if (this.ck.hl?.size && this.ck.blink) { x.strokeStyle = 'rgba(255,196,40,0.98)'; x.lineWidth = 3; x.setLineDash([]); for (const c of this.controls) if (this.ck.isHl(c)) { x.strokeRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8); x.fillStyle = 'rgba(255,196,40,0.16)'; x.fillRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8); } }
    this.tex.needsUpdate = true; this.dirty = false;
  }
}

// ------------------------------------------------------------------ cockpit
export class Cockpit {
  constructor(game) {
    this.g = game; const ac = game.ac; this.ac = ac; this.T = ac.type;
    this.airbus = this.T.family === 'airbus';
    this.group = new THREE.Group(); this.group.name = 'cockpit';
    game.model.group.add(this.group);
    this.panels = []; this.levers = [];
    this.nd = { mode: 'ARC', range: 20 };
    this.dispT = 0; this.panelT = 0;
    this.build();
    buildControls(this);
    for (const p of this.panels) p.redraw();
    this.setupPointer();
    this.setVisible(true);
    this.bigInstr = false;
  }
  get eye() { return new THREE.Vector3(...this.T.eye); }

  // Layout by sight angles from the captain's eye: windshield frame / glareshield top ~21° down,
  // FCU 22–30°, primary displays 30–40°, pedestal 50–80° to the right, overhead 40–75° up.
  build() {
    const T = this.T, E = this.eye, G = this.group, ez = E.z, ey = E.y;
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.85 });
    const greyMat = new THREE.MeshStandardMaterial({ color: 0x3e454d, roughness: 0.9 });
    const lineMat = new THREE.MeshStandardMaterial({ color: 0x2f3439, roughness: 0.7, metalness: 0.3 });
    // inner shell with the window openings (alpha-tested), same profile as the exterior skin
    const sh = noseShell(this.ac.key, ez + 2.4);
    // interior trim colour: dark ahead of the windshield (glareshield coaming) and below the sills, grey-blue lining above
    {
      const pos = sh.geom.attributes.position, col = new Float32Array(pos.count * 3), w0 = sh.G.cockpit.ws[0];
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i), y = pos.getY(i);
        let k = 0.42;
        if (z < w0 + 0.03) k = 0.10; else if (y < ey - 0.45) k = 0.28;
        col[i * 3] = k * 0.93; col[i * 3 + 1] = k * 0.97; col[i * 3 + 2] = k;
      }
      sh.geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xb4bcc6, vertexColors: true, roughness: 0.92, side: THREE.BackSide, alphaMap: sh.mask, alphaTest: 0.5 });
    this.shell = new THREE.Mesh(sh.geom, shellMat); this.shell.scale.setScalar(0.985); this.shell.position.copy(E).multiplyScalar(1 - 0.985); G.add(this.shell);
    // floor, aft bulkhead with door
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.8).rotateX(-Math.PI / 2), darkMat); floor.position.set(0, ey - 1.30, ez + 0.4); G.add(floor);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.0), greyMat); back.position.set(0, ey - 0.1, ez + 2.0); back.rotation.y = Math.PI; G.add(back);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 1.85), darkMat); door.position.set(0.15, ey - 0.38, ez + 1.98); door.rotation.y = Math.PI; G.add(door);
    // ---- main instrument panel ----
    const tilt = 14 * D2R;
    const mpC = new THREE.Vector3(0, ey - 0.68, ez - 0.86);
    const mp = this.addPanel('main', 2360, 640, 1.0, mpC, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, Math.cos(tilt), -Math.sin(tilt)), '#353b42');
    const back1 = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.62, 0.42), darkMat); back1.position.set(0, ey - 0.74, ez - 1.17); G.add(back1);
    // knee panel below the main panel down to the floor
    const knee = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.36), greyMat); knee.position.set(0, ey - 1.13, ez - 0.74); knee.rotation.x = 0.15; G.add(knee);
    // ---- glareshield: top follows the 21° over-nose sight line ----
    const gsA = 21.5 * D2R;
    const gsLen = 0.46, gsZ0 = ez - 0.60;
    const glare = new THREE.Mesh(new THREE.BoxGeometry(2.56, 0.02, gsLen), new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.97 }));
    const gsMid = gsZ0 - gsLen / 2;
    glare.position.set(0, ey - Math.tan(gsA) * (ez - gsMid) - 0.012, gsMid); glare.rotation.x = -gsA; G.add(glare);
    // FCU / MCP face hanging under the glareshield lip
    const fcuTilt = -16 * D2R, fcuK = 0.8, fcuH = 0.112 * fcuK;
    const fcuC = new THREE.Vector3(0, ey - Math.tan(gsA) * 0.60 - 0.022 - fcuH / 2, ez - 0.60);
    this.addPanel('fcu', 1540, 112, 2.0, fcuC, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, Math.cos(fcuTilt), Math.sin(fcuTilt)), this.airbus ? '#3f464d' : '#2c3035', fcuK);
    const fcuBody = new THREE.Mesh(new THREE.BoxGeometry(2.5, fcuH, 0.04), darkMat); fcuBody.position.copy(fcuC).add(new THREE.Vector3(0, 0, -0.024)); fcuBody.rotation.x = fcuTilt; G.add(fcuBody);
    // ---- pedestal ----
    const pedTilt = 10 * D2R;
    const pedC = new THREE.Vector3(0, ey - 0.86, ez - 0.02);
    this.addPanel('pedestal', 560, 1120, 1.3, pedC, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, Math.sin(pedTilt), -Math.cos(pedTilt)));
    const pbox = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.5, 1.12), darkMat); pbox.position.copy(pedC).add(new THREE.Vector3(0, -0.26 * Math.cos(pedTilt), 0.26 * Math.sin(pedTilt))); pbox.rotation.x = pedTilt; // same tilt as the pedestal face (the aft end lower) G.add(pbox);
    // ---- overhead ----
    const ohTilt = 15 * D2R, ohK = 0.85;
    const ohC = new THREE.Vector3(0, ey + 0.47, ez + 0.08);
    this.addPanel('overhead', 1060, 820, 1.4, ohC, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, Math.sin(ohTilt), Math.cos(ohTilt)), '#3b4148', ohK);
    const ohBox = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 0.72), darkMat); ohBox.position.copy(ohC).add(new THREE.Vector3(0, 0.042, 0)); ohBox.rotation.x = -ohTilt; G.add(ohBox);
    // ---- side consoles + window sills ----
    for (const s of [-1, 1]) {
      const con = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 1.3), greyMat); con.position.set(s * 1.12, ey - 0.64, ez + 0.0); G.add(con);
      const conF = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.04), darkMat); conF.position.set(s * 1.12, ey - 0.95, ez + 0.65); G.add(conF);
    }
    // seats
    for (const s of [-1, 1]) {
      const seat = new THREE.Group(); seat.position.set(s * 0.58, ey - 0.98, ez + 0.62); // inboard armrest clear of the pedestal edge
      const cush = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.5), darkMat); seat.add(cush);
      const bk = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.78, 0.1), darkMat); bk.position.set(0, 0.44, 0.27); bk.rotation.x = -0.18; seat.add(bk);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.1), darkMat); head.position.set(0, 0.92, 0.34); head.rotation.x = -0.18; seat.add(head);
      for (const a of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.4), greyMat); arm.position.set(a * 0.24, 0.22, 0.05); seat.add(arm); }
      G.add(seat);
    }
    // ---- display units on the main panel ----
    const DU = 0.205;
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.55 });
    const mk = (name, xM, yMM) => {
      const cv = makeCanvas(512, 512);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(DU, DU), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
      const xmm = mp.wMM / 2 + xM * 1000;
      m.position.copy(mp.at(xmm, yMM, new THREE.Vector3(), 0.0095)); m.quaternion.copy(mp.mesh.quaternion); G.add(m);
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(DU + 0.032, DU + 0.032, 0.012), bezelMat);
      bezel.position.copy(mp.at(xmm, yMM, new THREE.Vector3(), 0.0)); bezel.quaternion.copy(mp.mesh.quaternion); G.add(bezel);
      return { name, cv, x: cv.getContext('2d'), tex: t, mesh: m };
    };
    const capX = T.eye[0], row = 247;
    this.du = {
      pfd: mk('PFD', capX - 0.12, row), nd: mk('ND', capX + 0.125, row),
      ewd: mk(this.airbus ? 'E/WD' : 'EICAS', 0, row), sd: mk(this.airbus ? 'SD' : 'LOWER', 0, row + 232),
      pfd2: mk('PFD2', -capX + 0.12, row), nd2: mk('ND2', -capX - 0.125, row),
    };
    {
      const cv = makeCanvas(256, 256), tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ map: tx, toneMapped: false }));
      m.position.copy(mp.at(mp.wMM / 2 - 195, 220, new THREE.Vector3(), 0.0095)); m.quaternion.copy(mp.mesh.quaternion); G.add(m);
      const bz = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.118, 0.012), bezelMat); bz.position.copy(mp.at(mp.wMM / 2 - 195, 220, new THREE.Vector3(), 0)); bz.quaternion.copy(mp.mesh.quaternion); G.add(bz);
      this.du.isis = { name: 'ISIS', cv, x: cv.getContext('2d'), tex: tx, mesh: m };
    }
    // the F/O displays show the captain's pictures
    this.du.pfd2.mesh.material.map = this.du.pfd.tex; this.du.nd2.mesh.material.map = this.du.nd.tex;
    // ---- levers / flight controls ----
    this.leverMat = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.45, metalness: 0.4 });
    this.knobMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e2, roughness: 0.6 });
    if (this.airbus) {
      for (const s of [-1, 1]) {
        const st = new THREE.Group(); st.position.set(s * 0.98, ey - 0.60, ez - 0.10);
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.13, 14), new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.65 })); grip.position.y = 0.075; grip.rotation.x = -0.25;
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.01, 10), new THREE.MeshStandardMaterial({ color: 0xc8241c, roughness: 0.5 })); btn.position.set(s * -0.012, 0.14, -0.03);
        const boot = new THREE.Mesh(new THREE.SphereGeometry(0.042, 14, 8, 0, 6.3, 0, 1.6), darkMat); st.add(boot); st.add(grip); st.add(btn);
        G.add(st); if (s < 0) this.stick = st; else this.stick2 = st;
      }
    } else {
      this.yokes = [];
      for (const s of [-1, 1]) {
        const col = new THREE.Group(); col.position.set(s * Math.abs(capX), ey - 1.22, ez - 0.44);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.66, 12), darkMat); shaft.position.y = 0.33; col.add(shaft);
        const wheel = new THREE.Group(); wheel.position.set(0, 0.68, 0.03);
        const hub = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.05), darkMat); wheel.add(hub);
        const hornMat = new THREE.MeshStandardMaterial({ color: 0x34373b, roughness: 0.55 });
        for (const h of [-1, 1]) {
          const horn = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.17, 0.045), hornMat); horn.position.set(h * 0.155, 0.035, 0); wheel.add(horn);
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.04), darkMat); bar.position.set(h * 0.085, -0.02, 0); wheel.add(bar);
        }
        col.add(wheel); G.add(col); this.yokes.push({ col, wheel });
      }
    }
    // rudder pedals (visible when looking down)
    this.pedals = [];
    for (const s of [-1, 1]) for (const p of [-1, 1]) {
      const pd = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.2, 0.02), lineMat); pd.position.set(s * 0.52 + p * 0.1, ey - 1.18, ez - 0.62); pd.rotation.x = -0.5; G.add(pd); this.pedals.push({ m: pd, p, z0: pd.position.z });
    }
    // lights: daylight fill from the windows and a flood for night
    this.flood = new THREE.PointLight(0xffe7c8, 0.0, 3.5, 1.5); this.flood.position.set(0, ey + 0.32, ez + 0.25); G.add(this.flood);
    this.daylight = new THREE.PointLight(0xdfe8ff, 0, 4, 1.2); this.daylight.position.set(0, ey + 0.1, ez - 0.35); G.add(this.daylight);
  }
  addPanel(name, w, h, s, c, xa, ya, bg, k) { const p = new Panel(this, name, w, h, s, c, xa, ya, bg, k); this.group.add(p.mesh); this.panels.push(p); this[name] = p; return p; }

  // lesson guidance: blink an amber frame around these controls ('pump*' matches every id starting with 'pump')
  highlight(ids) { this.hl = new Set(ids || []); this.hlKey = [...this.hl].join(','); for (const p of this.panels) p.dirty = true; }
  isHl(c) { if (!c.id) return false; for (const id of this.hl) if (id === c.id || (id.endsWith('*') && c.id.startsWith(id.slice(0, -1)))) return true; return false; }
  panelOf(ids) { for (const p of this.panels) for (const c of p.controls) for (const id of ids || []) if (c.id && (id === c.id || (id.endsWith('*') && c.id.startsWith(id.slice(0, -1))))) return p.name; return null; }
  // turn the pilot's head toward the first matching control (lesson "look here")
  aim(ids) {
    const m = c => c.id && (ids || []).some(id => id === c.id || (id.endsWith('*') && c.id.startsWith(id.slice(0, -1))));
    let P = null, C = null;
    for (const p of this.panels) { C = p.controls.find(m); if (C) { P = p; break; } }
    if (!C) return false;
    const t = P.at((C.x ?? 0) + (C.w ?? 0) / 2, (C.y ?? C.y0 ?? 0) + (C.h ?? 0) / 2);
    const h = this.g.cams.head;
    if (P.name === "overhead") { // slide the head sideways and tilt back instead of yawing (yaw while looking up rolls the picture)
      const base = new THREE.Vector3(...this.ac.type.eye), dxo = clamp(t.x - base.x, -0.1, 0.6), d = t.clone().sub(base); d.x -= dxo;
      const elev = Math.atan2(d.y, -d.z) / D2R; // over 90 when the switch is behind the head
      h.tdx = dxo; h.tYaw = clamp(Math.atan2(-d.x, Math.hypot(d.y, d.z)) / D2R, -25, 25); h.tPitch = clamp(elev, 40, 86); h.tFov = clamp(2 * (elev - h.tPitch + 18), 56, 80);
      return true;
    }
    const dx = P.name === "pedestal" ? 0.15 : 0;
    const eye = new THREE.Vector3(...this.ac.type.eye); eye.x += dx;
    const d = t.sub(eye), fwd = -d.z; // the aft pedestal (radios, transponder) is beside the hip: look down and back
    h.tYaw = Math.atan2(-d.x, fwd) / D2R; h.tPitch = clamp(Math.atan2(d.y, Math.hypot(d.x, fwd)) / D2R, -75, 76); h.tdx = dx;
    h.tFov = P.name === "pedestal" ? 52 : 46;
    return true;
  }
  setVisible(v) { this.group.visible = v; this.visible = v; if (!v) this.showTip(null); }

  // ------------------------------------------------------------------ pointer
  setupPointer() {
    const dom = this.g.renderer.domElement;
    this.ray = new THREE.Raycaster(); this.mouse = new THREE.Vector2();
    this.tipEl = document.getElementById('tip');
    const pick = e => {
      if (!this.visible || this.g.cams.mode !== 'cockpit') return null;
      const r = dom.getBoundingClientRect();
      this.mouse.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.ray.setFromCamera(this.mouse, this.g.camera);
      const targets = this.panels.map(p => p.mesh).concat(this.levers.map(l => l.hit));
      const hits = this.ray.intersectObjects(targets, false);
      for (const h of hits) {
        if (h.object.userData.ctrl) return h.object.userData.ctrl;
        if (h.object.userData.panel) return h.object.userData.panel.hit(h.uv);
      }
      return null;
    };
    this.pick = pick;
    dom.addEventListener('pointermove', e => {
      if (this.dragC) { this.dragC.drag((this.dragY - e.clientY)); this.touch(this.dragC); return; }
      const c = pick(e);
      if (c !== this.hover) { const old = this.hover; this.hover = c; if (old?.panel) old.panel.dirty = true; if (c?.panel) c.panel.dirty = true; }
      if (c) this.showTip(c, e.clientX, e.clientY); else this.showTip(null);
      dom.style.cursor = c ? (c.drag ? 'ns-resize' : 'pointer') : '';
    });
    dom.addEventListener('pointerdown', e => {
      const c = pick(e); if (!c) return;
      e.stopImmediatePropagation(); e.preventDefault();
      const b = e.button === 2 || e.shiftKey ? 2 : e.button;
      if (c.drag && b === 0) { this.dragC = c; this.dragY = e.clientY; this.dragMoved = false; c.dragStart?.(); dom.setPointerCapture(e.pointerId); this.dragDownC = c; this.dragDownB = b; return; }
      if (c.click) { c.click(b); this.touch(c); }
    }, true);
    const endDrag = e => {
      if (!this.dragC) return;
      const c = this.dragC; this.dragC = null;
      if (Math.abs(e.clientY - this.dragY) < 3 && c.click) { c.click(0); }
      this.touch(c);
    };
    dom.addEventListener('pointerup', endDrag, true);
    dom.addEventListener('pointercancel', endDrag, true);
    dom.addEventListener('wheel', e => {
      const c = pick(e); if (!c || !c.wheel) return;
      e.preventDefault(); e.stopImmediatePropagation();
      c.wheel(e.deltaY < 0 ? 1 : -1, e.shiftKey); this.touch(c);
    }, { capture: true, passive: false });
  }
  touch(c) { if (c.panel) c.panel.dirty = true; this.lastAction = c; this.g.lessons?.onControl?.(c.id, c); }
  showTip(c, mx, my) {
    const el = this.tipEl; if (!el) return;
    if (!c) { el.style.display = 'none'; return; }
    el.innerHTML = `<b>${c.name || c.label || ''}</b>${c.tip ? '<br>' + c.tip : ''}${c.hint ? `<br><span class="tip-hint">${c.hint}</span>` : ''}`;
    el.style.display = 'block'; el.style.left = Math.min(innerWidth - 360, mx + 16) + 'px'; el.style.top = Math.min(innerHeight - 140, my + 18) + 'px';
  }

  onKey(ev) {
    if (ev.code === 'KeyI' && this.g.cams.mode === 'cockpit') { this.toggleBig(); return true; }
    if (ev.code === 'KeyN' && !ev.shift) { const r = [10, 20, 40, 80, 160, 320]; this.nd.range = r[(r.indexOf(this.nd.range) + 1) % r.length]; this.g.hud.toast('ND 范围 ' + this.nd.range + ' NM', '', 1200); return true; }
    if (ev.code === 'KeyN' && ev.shift) { const m = ['ARC', 'ROSE']; this.nd.mode = m[(m.indexOf(this.nd.mode) + 1) % m.length]; return true; }
    return false;
  }
  toggleBig() {
    this.bigInstr = !this.bigInstr;
    let el = document.getElementById('bigdu');
    if (!el) {
      el = document.createElement('div'); el.id = 'bigdu';
      for (const k of ['pfd', 'nd', 'ewd', 'sd']) { const c = this.du[k].cv; c.className = 'bigdu-c'; el.appendChild(c); }
      document.body.appendChild(el);
    }
    el.style.display = this.bigInstr ? 'flex' : 'none';
    this.g.hud.toast(this.bigInstr ? '大号仪表：开（I 关闭）' : '大号仪表：关', '', 1200);
  }

  // managed speed (what the FMS would command) before the physics step
  preStep() {
    const af = this.ac.af, a = this.ac.air, f = this.ac.fdm, s = this.ac.sys.sw, perf = this.ac.perf;
    if (!af.fcu.spdManaged) return;
    const alt = a.altInd ?? 0;
    let v;
    if (f.onGround || af.vert === 'SRS') v = perf.v2 || 150;
    else if (s.flapLever >= 1 && alt < 12000) {
      const lv = s.flapLever;
      v = this.airbus ? [perf.greenDot, perf.sSpeed, perf.fSpeed, perf.vapp, perf.vapp][lv] : (lv >= this.T.leverPositions.length - 2 ? perf.vapp : lv >= 4 ? perf.fSpeed : perf.sSpeed);
    } else v = alt < 10000 ? 250 : 290;
    if (alt > 27000 && (a.mach ?? 0) > 0.74) { af.fcu.useMach = true; af.fcu.mach = 0.78; } else { af.fcu.useMach = false; af.fcu.spd = Math.round(v || 250); }
  }

  update(dt) {
    const ac = this.ac, inp = ac.input, s = ac.sys.sw;
    const visible = this.g.cams.mode === 'cockpit' && this.g.mode !== 'atc';
    if (visible !== this.group.visible) this.setVisible(visible);
    // lighting: panel back-lighting at night, flood from the dome switch, soft daylight fill
    const night = this.g.env3d.night ?? 0, dayK = 1 - night;
    const powered = ac.sys.dc;
    for (const p of this.panels) p.mat.emissive.setScalar(powered ? 0.04 + 0.14 * night : 0);
    const dome = s.dome === 'BRT' ? 1 : s.dome === 'DIM' ? 0.35 : 0;
    this.flood.intensity = (powered ? dome * 2.2 : 0) + 0.25 * night;
    this.daylight.intensity = 1.5 * dayK;
    for (const d of Object.values(this.du)) d.mesh.material.color.setScalar(powered ? 1 : 0.02);
    // levers and controls follow the inputs
    for (const l of this.levers) l.update?.();
    for (const st of [this.stick, this.stick2]) if (st) st.rotation.set(-inp.pitch * 0.28, 0, -inp.roll * 0.28);
    if (this.yokes) for (const y of this.yokes) { y.col.rotation.x = -inp.pitch * 0.12; y.wheel.rotation.z = -inp.roll * 1.2; }
    for (const p of this.pedals) p.m.position.z = p.z0 + p.p * (inp.yaw || 0) * 0.05;
    if (s.ident > 0) s.ident = Math.max(0, s.ident - dt);
    if (!visible && !this.bigInstr) return;
    // displays ~25 Hz, panels ~8 Hz (or at once after a click)
    this.dispT += dt; this.panelT += dt;
    if (this.dispT > 0.04) {
      this.dispT = 0;
      const g = this.g;
      if (powered) {
        drawPFD(this.du.pfd.x, g); drawND(this.du.nd.x, g, this.nd); drawEWD(this.du.ewd.x, g); drawSD(this.du.sd.x, g); drawISIS(this.du.isis.x, this.ac);
        for (const k of ['pfd', 'nd', 'ewd', 'sd', 'isis']) this.du[k].tex.needsUpdate = true;
      }
    }
    this.blink = (performance.now() % 900) < 560;
    if (this.panelT > 0.1) { this.panelT = 0; for (const p of this.panels) if (p.dirty || p.sig() !== p.lastSig) p.redraw(); }
    else for (const p of this.panels) if (p.dirty) p.redraw();
  }
}
