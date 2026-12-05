// Camera modes: cockpit (pilot's eye, free 360-degree head look), chase orbit, control tower, fly-by.
// In the cockpit, dragging anywhere that is not a control (left or right button) turns the head all the way
// round; A / D turn it with the keyboard, X glances back at the cockpit door, Z looks ahead again. When the
// head turns past the shoulder the eye leans in towards the aisle, the way a pilot twists in the seat.
import * as THREE from 'three';
import { clamp, D2R } from '../geo.js';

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
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('pointerdown', e => {
      // (a press on a cockpit control never gets here: the cockpit's capture listener stops it)
      if (e.button <= 2) { this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY; dom.setPointerCapture(e.pointerId); if (this.mode === 'cockpit') dom.style.cursor = 'grabbing'; }
    });
    dom.addEventListener('pointerup', e => { if (this.dragging && this.mode === 'cockpit') dom.style.cursor = ''; this.dragging = false; try { dom.releasePointerCapture(e.pointerId); } catch {} });
    dom.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY; this.lastX = e.clientX; this.lastY = e.clientY;
      if (this.mode === 'cockpit') {
        const k = this.head.fov / 900;
        this.head.tYaw -= dx * k * 2.2; // no stop: all the way round
        this.head.tPitch = clamp(this.head.tPitch - dy * k * 2.2, -80, 85);
      } else { this.orbit.az -= dx * 0.3; this.orbit.el = clamp(this.orbit.el + dy * 0.25, -20, 85); }
    });
    dom.addEventListener('wheel', e => {
      e.preventDefault();
      if (this.mode === 'cockpit') this.head.tFov = clamp(this.head.tFov * (1 + Math.sign(e.deltaY) * 0.08), 22, 105);
      else if (this.mode === 'tower') this.towerFov = clamp(this.towerFov * (1 + Math.sign(e.deltaY) * 0.1), 1.5, 70);
      else this.orbit.tDist = clamp(this.orbit.tDist * (1 + Math.sign(e.deltaY) * 0.1), 18, 2500);
    }, { passive: false });
  }
  setMode(m) { this.mode = m; if (m === 'flyby') this.fly = null; }
  preset(name) {
    const p = HEAD_PRESETS[name]; if (!p) return;
    this.head.tYaw = p.yaw; this.head.tPitch = p.pitch; this.head.tFov = p.fov; this.head.tdx = p.dx || 0;
    return p.name;
  }
  // X: glance back at the door (again: look ahead); Z: look ahead
  glanceBack() { const back = Math.abs(wrap(this.head.tYaw)) > 120; return this.preset(back ? 'forward' : 'back'); }
  nextPreset() { this.presetIdx = (this.presetIdx + 1) % this.presetOrder.length; return this.preset(this.presetOrder[this.presetIdx]); }

  // ctx: { fdm, eye (Vector3 body), up (world), towerEye (world Vector3 or null), shake }
  update(dt, ctx) {
    const cam = this.cam, f = ctx.fdm, up = ctx.up;
    const h = this.head, kk = 1 - Math.exp(-dt * 10);
    if (this.mode === 'cockpit' && ctx.look) h.tYaw += ctx.look * 100 * dt; // A / D held
    // take the short way round to a new target, and keep the numbers small
    h.tYaw = h.yaw + wrap(h.tYaw - h.yaw);
    if (Math.abs(h.yaw) > 360) { const k = Math.round(h.yaw / 360) * 360; h.yaw -= k; h.tYaw -= k; }
    h.yaw += (h.tYaw - h.yaw) * kk; h.pitch += (h.tPitch - h.pitch) * kk; h.fov += (h.tFov - h.fov) * kk; h.dx += (h.tdx - h.dx) * kk;
    this.orbit.dist += (this.orbit.tDist - this.orbit.dist) * kk;
    cam.up.set(0, 1, 0);
    if (this.mode === 'cockpit') {
      // lean in towards the aisle (and a little forward) when looking back over a shoulder
      const yw = wrap(h.yaw), lean = smooth(95, 165, Math.abs(yw)), inward = -Math.sign(ctx.eye.x || -1);
      const over = Math.sign(yw) === Math.sign(ctx.eye.x) ? 1 : 0.55; // over the inboard shoulder: lean more
      _v.copy(ctx.eye); _v.x += h.dx + inward * 0.30 * lean * over; _v.z -= 0.12 * lean; _v.y += 0.03 * lean;
      if (ctx.shake) _v.add(ctx.shake);
      _v.applyQuaternion(f.q).add(f.pos);
      cam.position.copy(_v);
      _e.set(h.pitch * D2R, h.yaw * D2R, 0, 'YXZ');
      cam.quaternion.copy(f.q).multiply(_q.setFromEuler(_e));
      cam.fov = h.fov; cam.near = 0.05;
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
