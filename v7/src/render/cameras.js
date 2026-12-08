// Camera modes: cockpit (pilot's eye, free 360-degree head look), chase orbit, control tower, fly-by.
// In the cockpit, dragging anywhere that is not a control (left or right button) turns the head all the way
// round; A / D turn it with the keyboard, X glances back at the cockpit door, Z looks ahead again. When the
// head turns past the shoulder the eye leans in towards the aisle, the way a pilot twists in the seat.
// J gets up out of the seat and walks round the flight deck (W A S D, bumping into walls, seats and pedestal);
// J again sits down in the nearer seat, so you can also fly from the first officer's side.
// The exterior view (6) frames the whole aeroplane from a point fixed to it, with set shots on V.
import * as THREE from 'three';
import { clamp, D2R } from '../geo.js';
import { AIRLINER_GEO } from './airliner.js';

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const wrap = a => ((a % 360) + 540) % 360 - 180;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const HEAD_PRESETS = {
  forward: { yaw: 0, pitch: -6, fov: 62, name: '前方' },
  panel: { yaw: -10, pitch: -27, fov: 60, name: '主仪表板' },
  overhead: { yaw: -4, pitch: 64, fov: 72, name: '顶板', dx: 0.36 },
  pedestal: { yaw: -42, pitch: -58, fov: 66, name: '中央操纵台' },
  fcu: { yaw: 0, pitch: -22, fov: 42, name: '遮光板 FCU/MCP', dx: 0.52 },
  left: { yaw: 85, pitch: -4, fov: 70, name: '左侧窗' },
  right: { yaw: -60, pitch: -8, fov: 70, name: '右侧（副驾驶一侧）' },
  back: { yaw: -165, pitch: -12, fov: 78, name: '后方（驾驶舱门）' },
};

// exterior set shots: az from the nose (+ = right side), el above the wings, k = distance in airframe sizes,
// at: what the camera centres on ('c' whole aeroplane, 'nose', 'eng', 'tail', 'gear')
export const EXT_PRESETS = [
  { name: '左前方 3/4', az: -38, el: 9, k: 1.0, at: 'c' },
  { name: '正前方', az: 0, el: 3, k: 0.95, at: 'c' },
  { name: '左侧', az: -90, el: 2, k: 1.0, at: 'c' },
  { name: '左后方', az: -145, el: 10, k: 1.0, at: 'c' },
  { name: '正后方', az: 180, el: 5, k: 0.95, at: 'c' },
  { name: '俯视', az: -25, el: 72, k: 1.1, at: 'c' },
  { name: '机腹（仰视）', az: -35, el: -28, k: 0.9, at: 'c' },
  { name: '机头与驾驶舱', az: -32, el: 6, k: 0.24, at: 'nose' },
  { name: '左发动机与机翼', az: -62, el: 4, k: 0.3, at: 'eng' },
  { name: '尾翼', az: -128, el: 12, k: 0.38, at: 'tail' },
  { name: '起落架', az: -55, el: -6, k: 0.26, at: 'gear' },
  { name: '右前方 3/4', az: 38, el: 9, k: 1.0, at: 'c' },
];
const _p = new THREE.Vector3(), _c = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3();

export class Cameras {
  constructor(camera, dom) {
    this.cam = camera; this.dom = dom;
    this.mode = 'cockpit';
    this.head = { yaw: 0, pitch: -6, fov: 62, dx: 0, tYaw: 0, tPitch: -6, tFov: 62, tdx: 0 };
    this.orbit = { az: 200, el: 12, dist: 70, tDist: 70 };
    this.towerFov = 30;
    this.fly = null;
    this.dragging = false; this.lastX = 0; this.lastY = 0;
    this.presetOrder = ['forward', 'panel', 'overhead', 'pedestal', 'fcu', 'left', 'back', 'right'];
    this.presetIdx = 0;
    this.seat = -1;          // -1 captain (left), +1 first officer (right)
    this.walk = null;        // { x, z, y, bob } in body metres while standing up
    this.cabin = null;       // set by the cockpit: { fy, zb, ez, ey, wallX(z,y), ceilY(x,z) }
    this.eyeS = null; this.trans = 0; // smoothed eye (body) while standing up / sitting down
    this.ext = { az: -38, el: 9, k: 1, tAz: -38, tEl: 9, tK: 1, at: 'c', c: new THREE.Vector3(), tc: null, idx: 0 };
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('pointerdown', e => {
      // (a press on a cockpit control never gets here: the cockpit's capture listener stops it)
      if (e.button <= 2) { this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY; dom.setPointerCapture(e.pointerId); if (this.mode === 'cockpit') dom.style.cursor = 'grabbing'; }
    });
    dom.addEventListener('pointerup', e => { if (this.dragging && this.mode === 'cockpit') dom.style.cursor = ''; this.dragging = false; try { dom.releasePointerCapture(e.pointerId); } catch {} });
    dom.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY; this.lastX = e.clientX; this.lastY = e.clientY;
      if (this.mode === 'outside') { const E = this.ext; E.tAz -= dx * 0.3; E.tEl = clamp(E.tEl + dy * 0.25, -80, 85); }
      else if (this.mode === 'cockpit') {
        const k = this.head.fov / 900;
        this.head.tYaw -= dx * k * 2.2; // no stop: all the way round
        this.head.tPitch = clamp(this.head.tPitch - dy * k * 2.2, -80, 85);
      } else { this.orbit.az -= dx * 0.3; this.orbit.el = clamp(this.orbit.el + dy * 0.25, -20, 85); }
    });
    dom.addEventListener('wheel', e => {
      e.preventDefault();
      if (this.mode === 'cockpit') this.head.tFov = clamp(this.head.tFov * (1 + Math.sign(e.deltaY) * 0.08), 22, 105);
      else if (this.mode === 'outside') this.ext.tK = clamp(this.ext.tK * (1 + Math.sign(e.deltaY) * 0.1), 0.12, 12);
      else if (this.mode === 'tower') this.towerFov = clamp(this.towerFov * (1 + Math.sign(e.deltaY) * 0.1), 1.5, 70);
      else this.orbit.tDist = clamp(this.orbit.tDist * (1 + Math.sign(e.deltaY) * 0.1), 18, 2500);
    }, { passive: false });
  }
  setMode(m) { this.mode = m; if (m === 'flyby') this.fly = null; if (m !== 'cockpit' && this.walk) { this.walk = null; this.eyeS = null; } }
  // ---- exterior shots
  extPreset(i) {
    const E = this.ext, P = EXT_PRESETS[((i % EXT_PRESETS.length) + EXT_PRESETS.length) % EXT_PRESETS.length];
    E.idx = EXT_PRESETS.indexOf(P);
    // short way round in azimuth
    E.tAz = E.az + wrap(P.az - E.az); E.tEl = P.el; E.tK = P.k; E.at = P.at;
    return P.name;
  }
  nextExt() { return this.extPreset(this.ext.idx + 1); }
  extTarget(key, at, out) {
    const G = AIRLINER_GEO[key];
    if (at === 'nose') return out.set(0, 0.4, G.zTip + 3.2);
    if (at === 'eng') return out.set(-G.eng.x, G.eng.y + 0.3, G.eng.z + 1.2);
    if (at === 'tail') return out.set(0, G.fin.top * 0.55, G.zTip + G.len - 4.5);
    if (at === 'gear') return out.set(-1.5, -2.2, G.wing.zLE0 + 5.0);
    return out.set(0, 0.8, G.zTip + G.len / 2);
  }
  extSize(key) { const G = AIRLINER_GEO[key]; return Math.max(G.len, 2 * (G.wing.tipX + 0.5)); }
  // ---- standing up and walking round the flight deck
  seatEye(base, out = new THREE.Vector3()) { out.copy(base); out.x = this.seat * Math.abs(base.x); return out; }
  toggleWalk(base) {
    const C = this.cabin; if (!C) return null;
    if (!this.walk) {
      const sx = this.seat * Math.abs(base.x);
      this.eyeS = this.seatEye(base); this.trans = 1;
      this.walk = { x: sx * 0.72, z: C.ez + 0.66, y: base.y, bob: 0 };
      this.collide(this.walk);
      this.head.tdx = 0; this.head.tPitch = clamp(this.head.tPitch, -40, 30); this.head.tFov = 70;
      return 'stand';
    }
    this.seat = this.walk.x > 0.05 ? 1 : -1;
    this.walk = null; this.trans = 1;
    this.head.tYaw = 0; this.head.tPitch = -6; this.head.tFov = 62; this.head.tdx = 0;
    return this.seat > 0 ? 'fo' : 'capt';
  }
  // keep a standing person (radius r) inside the room and out of the furniture
  collide(w) {
    const C = this.cabin, r = 0.2, ez = C.ez, zb = C.zb;
    const boxes = [
      [-0.31, 0.31, ez - 0.80, ez + 0.58],   // centre pedestal
      [-0.87, -0.33, ez - 0.30, ez + 0.42],  // captain's seat
      [0.33, 0.87, ez - 0.30, ez + 0.42],    // first officer's seat
      [-9, -0.86, ez - 0.90, ez + 0.90],     // side consoles
      [0.86, 9, ez - 0.90, ez + 0.90],
      [-0.98, -0.50, zb - 0.46, zb + 1],     // observer seat, unfolded against the aft wall
    ];
    for (let it = 0; it < 3; it++) {
      w.z = clamp(w.z, ez - 0.55, zb - r);
      const yWall = w.z > ez + 0.95 ? C.ey + 0.12 : C.fy + 1.0; // coat stowage / breaker panels stand off the wall aft
      const half = C.wallX(w.z, yWall) - (w.z > ez + 0.95 ? 0.05 : 0.02) - r;
      w.x = clamp(w.x, -half, half);
      for (const [x0, x1, z0, z1] of boxes) {
        const cx = clamp(w.x, x0, x1), cz = clamp(w.z, z0, z1), dx = w.x - cx, dz = w.z - cz, d = Math.hypot(dx, dz);
        if (d >= r) continue;
        if (d > 1e-6) { w.x = cx + dx / d * r; w.z = cz + dz / d * r; }
        else { // centre inside the box: out the nearest side
          const o = [[w.x - x0, -1, 0], [x1 - w.x, 1, 0], [w.z - z0, 0, -1], [z1 - w.z, 0, 1]].sort((a, b) => a[0] - b[0])[0];
          w.x += o[1] * (o[0] + r); w.z += o[2] * (o[0] + r);
        }
      }
    }
  }

  preset(name) {
    const p = HEAD_PRESETS[name]; if (!p) return;
    this.head.tYaw = p.yaw; this.head.tPitch = p.pitch; this.head.tFov = p.fov; this.head.tdx = (p.dx || 0) * -this.seat; // towards the middle from either seat
    return p.name;
  }
  // X: glance back at the door (again: look ahead); Z: look ahead
  glanceBack() { const back = Math.abs(wrap(this.head.tYaw)) > 120; return this.preset(back ? 'forward' : 'back'); }
  nextPreset() { this.presetIdx = (this.presetIdx + 1) % this.presetOrder.length; return this.preset(this.presetOrder[this.presetIdx]); }

  // ctx: { fdm, eye (Vector3 body), up (world), towerEye (world Vector3 or null), shake }
  update(dt, ctx) {
    const cam = this.cam, f = ctx.fdm, up = ctx.up;
    const h = this.head, kk = 1 - Math.exp(-dt * 10);
    if (this.mode === 'cockpit' && ctx.look && !this.walk) h.tYaw += ctx.look * 100 * dt; // A / D held
    // take the short way round to a new target, and keep the numbers small
    h.tYaw = h.yaw + wrap(h.tYaw - h.yaw);
    if (Math.abs(h.yaw) > 360) { const k = Math.round(h.yaw / 360) * 360; h.yaw -= k; h.tYaw -= k; }
    h.yaw += (h.tYaw - h.yaw) * kk; h.pitch += (h.tPitch - h.pitch) * kk; h.fov += (h.tFov - h.fov) * kk; h.dx += (h.tdx - h.dx) * kk;
    this.orbit.dist += (this.orbit.tDist - this.orbit.dist) * kk;
    cam.up.set(0, 1, 0);
    if (this.mode === 'cockpit') {
      const eye = this.seatEye(ctx.eye, _p);
      if (this.walk) {
        const w = this.walk, C = this.cabin, mv = ctx.walk || { f: 0, s: 0, run: 0 };
        const yr = h.yaw * D2R, sp = (mv.run ? 1.9 : 1.1) * dt;
        const len = Math.hypot(mv.f, mv.s) || 1;
        w.x += ((-Math.sin(yr)) * mv.f + Math.cos(yr) * mv.s) / len * sp;
        w.z += ((-Math.cos(yr)) * mv.f - Math.sin(yr) * mv.s) / len * sp;
        this.collide(w);
        const moving = mv.f || mv.s; w.bob += moving ? dt * (mv.run ? 11 : 8) : 0;
        // stand about 1.66 m tall, ducking under the overhead panel and the curved ceiling near the walls
        const stand = Math.min(C.fy + 1.66, C.ceilY(w.x, w.z) - 0.11, C.ceilY(w.x + 0.1 * Math.sign(w.x), w.z) - 0.08);
        w.y += (stand - w.y) * (1 - Math.exp(-dt * 6));
        _v.set(w.x, w.y + (moving ? Math.sin(w.bob) * 0.012 : 0), w.z);
      } else {
        // lean in towards the aisle (and a little forward) when looking back over a shoulder
        const yw = wrap(h.yaw), lean = smooth(95, 165, Math.abs(yw)), inward = -Math.sign(eye.x || -1);
        const over = Math.sign(yw) === Math.sign(eye.x) ? 1 : 0.55; // over the inboard shoulder: lean more
        _v.copy(eye); _v.x += h.dx + inward * 0.30 * lean * over; _v.z -= 0.12 * lean; _v.y += 0.03 * lean;
      }
      // getting up / sitting down: glide between the seat and the standing eye for a second
      if (this.trans > 0 && this.eyeS) {
        this.trans = Math.max(0, this.trans - dt);
        this.eyeS.lerp(_v, 1 - Math.exp(-dt * 7));
        if (this.trans > 0) _v.copy(this.eyeS);
      }
      if (!this.trans) (this.eyeS ??= new THREE.Vector3()).copy(_v);
      if (ctx.shake) _v.add(ctx.shake);
      _v.applyQuaternion(f.q).add(f.pos);
      cam.position.copy(_v);
      _e.set(h.pitch * D2R, h.yaw * D2R, 0, 'YXZ');
      cam.quaternion.copy(f.q).multiply(_q.setFromEuler(_e));
      cam.fov = h.fov; cam.near = 0.05;
    } else if (this.mode === 'outside') {
      const E = this.ext, key = ctx.key;
      E.az += (E.tAz - E.az) * kk * 0.5; E.el += (E.tEl - E.el) * kk * 0.5; E.k += (E.tK - E.k) * kk * 0.5;
      if (ctx.spin) { E.tAz += ctx.spin * 40 * dt; }
      this.extTarget(key, E.at, _c);
      if (!E.tc) E.tc = _c.clone(); else E.tc.lerp(_c, kk * 0.5);
      const fov = 38, size = this.extSize(key);
      const dist = size * 0.62 / Math.tan(fov * D2R / 2) * E.k;
      const az = E.az * D2R, el = E.el * D2R;
      _p.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(E.tc).applyQuaternion(f.q).add(f.pos);
      _c.copy(E.tc).applyQuaternion(f.q).add(f.pos);
      // never under the ground
      if (ctx.groundAt) { const g = ctx.groundAt(_p); if (g != null) { const min = g + 1.2, hNow = _p.dot(up); if (hNow < min) _p.addScaledVector(up, min - hNow); } }
      cam.position.copy(_p);
      // looking (nearly) straight down: keep the nose at the top of the picture
      const fwd = _f.set(0, 0, -1).applyQuaternion(f.q);
      _r.subVectors(_c, _p).normalize();
      cam.up.copy(Math.abs(_r.dot(up)) > 0.94 ? fwd : up);
      cam.lookAt(_c);
      cam.fov = fov; cam.near = 0.3;
    } else if (this.mode === 'chase') {
      const fw = _v.set(0, 0, -1).applyQuaternion(f.q); fw.addScaledVector(up, -fw.dot(up));
      const hdg = Math.atan2(fw.x, -fw.z);
      const az = hdg + this.orbit.az * D2R, el = this.orbit.el * D2R, d = this.orbit.dist;
      const off = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(d);
      cam.position.copy(f.pos).add(off);
      cam.up.copy(up); cam.lookAt(f.pos.x, f.pos.y + 2, f.pos.z);
      cam.fov = 50; cam.near = 0.5;
    } else if (this.mode === 'tower' && ctx.towerEye) {
      cam.position.copy(ctx.towerEye);
      cam.up.copy(up); cam.lookAt(f.pos);
      const dist = cam.position.distanceTo(f.pos);
      cam.fov = clamp(this.towerFov * clamp(1200 / Math.max(50, dist), 0.04, 3), 0.8, 75);
      cam.near = 1;
    } else { // fly-by
      const v = f.vel.length();
      const fw = v > 5 ? f.vel.clone().normalize() : new THREE.Vector3(0, 0, -1).applyQuaternion(f.q);
      if (!this.fly || this.fly.distanceTo(f.pos) > 1400 || (v > 5 && this.fly.clone().sub(f.pos).dot(fw) < -260)) {
        const side = new THREE.Vector3().crossVectors(fw, up).normalize();
        this.fly = f.pos.clone().addScaledVector(fw, Math.max(250, v * 9)).addScaledVector(side, 35 + Math.random() * 30).addScaledVector(up, 6 + (ctx.agl > 50 ? -15 : 2));
        if (ctx.groundAt) { const g = ctx.groundAt(this.fly); if (g != null) { const min = g + 3; const hNow = this.fly.dot(up); if (hNow < min) this.fly.addScaledVector(up, min - hNow); } }
      }
      cam.position.copy(this.fly); cam.up.copy(up); cam.lookAt(f.pos);
      cam.fov = clamp(2 * Math.atan(30 / Math.max(30, this.fly.distanceTo(f.pos))) / D2R * 1.4, 4, 60); cam.near = 0.5;
    }
    cam.updateProjectionMatrix();
  }
  rebase(old, nf) {
    if (this.fly) { const e = old.localToEcef(this.fly); nf.ecefToLocal(e, this.fly); }
  }
}
