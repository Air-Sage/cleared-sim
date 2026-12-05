// Sky, sun position from real date/time, lighting, visibility fog, cloud layers, precipitation.
import * as THREE from 'three';
import { Sky } from '../../lib/addons/Sky.js';
import { D2R, R2D, FT, clamp, smooth, lerp } from '../geo.js';

// NOAA-style solar position (good to ~0.1°)
export function sunPosition(date, lat, lon) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (gmst * 15 + lon) * D2R;
  const ha = lst - ra;
  const la = lat * D2R;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { el: el * R2D, az: (az * R2D + 360) % 360 };
}

const COVER = { FEW: 0.22, SCT: 0.42, BKN: 0.72, OVC: 1.0 };

export class Environment {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer;
    this.sky = new Sky(); this.sky.scale.setScalar(4e5); this.sky.renderOrder = -10; this.sky.frustumCulled = false;
    this.sky.material.depthWrite = false;
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
    scene.add(this.sky);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 600;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.05;
    scene.add(this.sun); scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbcd6ff, 0x5f5a4c, 0.9); scene.add(this.hemi);
    this.fog = new THREE.FogExp2(0xc8d6e6, 0.00002); scene.fog = this.fog;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.night = 0; this.clouds = []; this.inCloud = 0;
    this.cloudGroup = new THREE.Group(); scene.add(this.cloudGroup);
    this.rain = this.makeRain(); scene.add(this.rain);
    this.timeOverride = null; // Date
  }

  makeCloudLayer(cover, baseM) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uCover: { value: COVER[cover] ?? 0.4 }, uSun: { value: new THREE.Vector3() }, uOff: { value: new THREE.Vector2() }, uLight: { value: 1 }, uFogColor: { value: new THREE.Color() }, uFogD: { value: 0 }, uTime: { value: 0 }, uBelow: { value: 1 } },
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec2 vW; varying float vD;
        uniform vec2 uOff;
        void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xz + uOff; vec4 mv = viewMatrix * wp; vD = -mv.z; gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `#include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec2 vW; varying float vD;
        uniform float uCover, uLight, uFogD, uTime, uBelow; uniform vec3 uSun, uFogColor;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++){ s += a * n(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        void main(){
          vec2 p = vW / 2600.0 + vec2(uTime * 0.0006, uTime * 0.0002);
          float f = fbm(p);
          float c = smoothstep(1.0 - uCover - 0.08, 1.0 - uCover + 0.22, f);
          if (uCover > 0.95) c = 0.75 + 0.25 * smoothstep(0.2, 0.8, f);
          float edge = smoothstep(0.0, 1.0, c);
          float shade = mix(0.55, 1.0, smoothstep(0.3, 0.9, fbm(p * 2.3 + 3.0)));
          vec3 top = vec3(1.0) * (0.75 + 0.35 * uLight);
          vec3 bottom = vec3(0.62, 0.65, 0.70) * (0.5 + 0.5 * uLight) * (uCover > 0.95 ? 0.85 : 1.0);
          vec3 col = mix(top, bottom, uBelow) * shade * max(0.08, uLight);
          float fogF = 1.0 - exp(-vD * uFogD);
          col = mix(col, uFogColor, fogF * 0.85);
          float a = edge * (1.0 - smoothstep(60000.0, 110000.0, vD));
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
          #include <logdepthbuf_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(240000, 240000, 1, 1).rotateX(-Math.PI / 2), mat);
    m.frustumCulled = false; m.renderOrder = 30;
    return { mesh: m, cover, baseM, thick: cover === 'OVC' ? 450 : cover === 'BKN' ? 350 : 250 };
  }
  setClouds(list, groundM) {
    for (const c of this.clouds) { this.cloudGroup.remove(c.mesh); c.mesh.material.dispose(); }
    this.clouds = list.slice(0, 4).map(c => this.makeCloudLayer(c.cover, groundM + c.baseFt * FT));
  }
  makeRain() {
    const n = 4000, pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 80 - 20, z = (Math.random() - 0.5) * 120; pos.set([x, y, z, x, y - 1.2, z], i * 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaab4c0, transparent: true, opacity: 0.35, depthWrite: false }));
    m.frustumCulled = false; m.visible = false; return m;
  }

  // camPos: local; geo: camera geodetic; up: local up; wx: Weather; dt
  update(camPos, geo, up, wx, date, dt, groundM, focus) {
    const d = this.timeOverride || date;
    const sp = sunPosition(d, geo.lat, geo.lon);
    this.sunEl = sp.el; this.sunAz = sp.az;
    // local frame: x east, y up, z south
    const el = sp.el * D2R, az = sp.az * D2R;
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    this.sky.position.copy(camPos);
    const dayK = smooth(-6, 8, sp.el);
    this.night = 1 - smooth(-9, 3, sp.el);
    const cloudy = wx.clouds.some(c => c.cover === 'OVC') ? 0.55 : wx.clouds.some(c => c.cover === 'BKN') ? 0.8 : 1;
    const warm = 1 - smooth(2, 25, sp.el);
    this.sun.color.setRGB(1, 0.96 - warm * 0.25, 0.9 - warm * 0.45);
    this.sun.intensity = 2.8 * dayK * cloudy;
    this.hemi.intensity = 0.15 + 0.95 * dayK;
    this.hemi.color.setRGB(0.72 + 0.1 * warm, 0.82, 1.0);
    const fp = focus || camPos;
    this.sun.position.copy(fp).addScaledVector(this.sunDir, 300);
    this.sun.target.position.copy(fp);
    u.rayleigh.value = lerp(1.2, 2.4, warm);
    u.turbidity.value = wx.visM < 8000 ? 10 : 3.5;
    this.renderer.toneMappingExposure = lerp(0.18, 0.72, dayK);
    // fog: visibility near the ground, thinning with height; inside cloud -> IMC
    const camAlt = geo.h;
    let inCloud = 0;
    for (const c of this.clouds) {
      const lo = c.baseM, hi = c.baseM + c.thick;
      const k = smooth(lo - 60, lo + 40, camAlt) * (1 - smooth(hi - 40, hi + 60, camAlt));
      inCloud = Math.max(inCloud, k * (c.cover === 'OVC' || c.cover === 'BKN' ? 1 : 0.5));
      c.mesh.position.set(camPos.x, 0, camPos.z);
      // layer altitude in the local frame: sea level sits at camPos.y - camAlt under the camera
      c.mesh.position.y = camPos.y - camAlt + (camAlt < c.baseM + c.thick / 2 ? c.baseM : c.baseM + c.thick);
      const mu = c.mesh.material.uniforms;
      mu.uSun.value.copy(this.sunDir); mu.uLight.value = dayK; mu.uTime.value += dt; mu.uBelow.value = camAlt < c.baseM + c.thick / 2 ? 1 : 0;
      mu.uFogColor.value.copy(this.fog.color); mu.uFogD.value = 1 / 45000;
      mu.uOff.value.set(0, 0);
      if (!c.mesh.parent) this.cloudGroup.add(c.mesh);
    }
    this.inCloud = inCloud;
    const aglVis = wx.visM * (1 + smooth(300, 3000, camAlt - groundM) * 4);
    let dens = 3.0 / Math.max(80, aglVis);
    dens = Math.max(dens, 1 / 140000);
    dens = lerp(dens, 1 / 45, inCloud);
    // fog/haze colour tracks the sky near the horizon
    const fogDay = new THREE.Color().setRGB(0.70 + 0.1 * warm, 0.76, 0.84 - 0.08 * warm);
    if (wx.visM < 5000 || cloudy < 1) fogDay.setRGB(0.66, 0.68, 0.70);
    const fogNight = new THREE.Color(0.02, 0.025, 0.04);
    this.fog.color.copy(fogDay).lerp(fogNight, this.night);
    if (inCloud > 0) this.fog.color.lerp(new THREE.Color(0.8, 0.82, 0.85).multiplyScalar(0.2 + 0.8 * dayK), inCloud);
    this.fog.density = dens;
    // rain
    this.rain.visible = !!wx.precip && camAlt - groundM < 4000;
    if (this.rain.visible) { this.rain.position.copy(camPos); this.rain.position.y -= (performance.now() / 20) % 20; }
    return { night: this.night, dayK, inCloud };
  }
}
