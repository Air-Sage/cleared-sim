// Start screen: a satellite globe with the game's airports, airline routes and the flights on them right now.
// Drag to spin, wheel to zoom, click an airport or an aeroplane: the globe turns to it and the side panel offers the
// flight; "start" dives the camera down to the airport before the 3-D scene loads.
// Imagery: Sentinel-2 cloudless 2020 by EOX (s2maps.eu, CC BY-NC-SA 4.0), day / night from the real sun position.
import * as THREE from 'three';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
// lat/lon -> unit vector (y = north pole, lon 0 towards +z)
export function ll2v(lat, lon, r = 1, out = new THREE.Vector3()) {
  const c = Math.cos(lat * D2R);
  return out.set(c * Math.sin(lon * D2R) * r, Math.sin(lat * D2R) * r, c * Math.cos(lon * D2R) * r);
}
const v2ll = v => ({ lat: Math.asin(clamp(v.y / v.length(), -1, 1)) * R2D, lon: Math.atan2(v.x, v.z) * R2D });
const wrap180 = a => ((a % 360) + 540) % 360 - 180;
function gcDist(a, b) { // radians
  const A = ll2v(a.lat, a.lon), B = ll2v(b.lat, b.lon);
  return Math.acos(clamp(A.dot(B), -1, 1));
}
function sunDir(date, out = new THREE.Vector3()) {
  const d = (date - Date.UTC(date.getUTCFullYear(), 0, 1)) / 864e5;
  const decl = -23.44 * Math.cos((360 / 365) * (d + 10) * D2R);
  const utcH = date.getUTCHours() + date.getUTCMinutes() / 60;
  return ll2v(decl, (12 - utcH) * 15, 1, out);
}

// airline network: [from, to] (both directions are flown)
const ROUTES = [
  // United States
  ['KJFK', 'KLAX'], ['KJFK', 'KSFO'], ['KBOS', 'KORD'], ['KATL', 'KMIA'], ['KATL', 'KLGA'], ['KDFW', 'KLAX'], ['KDEN', 'KSEA'],
  ['KORD', 'KDEN'], ['KIAH', 'KEWR'], ['KLAS', 'KSFO'], ['KPHX', 'KMSP'], ['KSAN', 'KSEA'], ['KCLT', 'KBOS'], ['KMIA', 'KDFW'],
  ['KLAX', 'KLAS'], ['KATL', 'KDEN'], ['KMSP', 'KEWR'], ['KCLT', 'KIAH'], ['KPHX', 'KORD'], ['KSFO', 'KSAN'],
  // China
  ['ZBAA', 'ZSSS'], ['ZBAA', 'ZGGG'], ['ZBAA', 'ZUUU'], ['ZBAD', 'ZSPD'], ['ZBAD', 'ZGSZ'], ['ZSPD', 'ZGGG'], ['ZSSS', 'ZGSZ'],
  ['ZSHC', 'ZGSZ'], ['ZUTF', 'ZSPD'], ['ZUCK', 'ZBAA'], ['ZPPP', 'ZSHC'], ['ZLXY', 'ZGGG'], ['ZUUU', 'ZSHC'], ['ZPPP', 'ZBAD'],
  ['ZLXY', 'ZSSS'], ['ZUCK', 'ZGSZ'], ['VHHH', 'ZSPD'], ['VHHH', 'ZBAA'], ['VHHH', 'ZUTF'],
  // across the Pacific (wide-body flights)
  ['KSFO', 'ZSPD'], ['KLAX', 'ZBAA'], ['KJFK', 'ZBAA'], ['KSEA', 'ZSPD'], ['KSFO', 'VHHH'], ['KLAX', 'ZGGG'], ['KORD', 'ZBAA'],
  ['KDFW', 'ZSPD'], ['KEWR', 'ZBAA'], ['KLAX', 'VHHH'],
];
const WIDE = ['B787-9', 'A350-900', 'B777-300ER'];

export class Globe {
  constructor(host, { airports, onAirport, onFlight, onHover }) {
    this.host = host; this.onAirport = onAirport; this.onFlight = onFlight;
    this.airports = new Map(airports.map(a => [a.icao, a]));
    const W = host.clientWidth || innerWidth, H = host.clientHeight || innerHeight;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.setSize(W, H);
    r.domElement.className = 'globe-canvas';
    host.appendChild(r.domElement);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(40, W / H, 0.001, 200);
    this.view = { lat: 33, lon: 175, alt: 2.6 };      // where the camera looks from (alt in earth radii above the surface)
    this.tgt = { ...this.view };
    this.anim = null; this.time = 0; this.spin = true; this.follow = null;
    this.sun = sunDir(new Date());
    this.buildEarth(); this.buildStars(); this.buildRoutes(); this.buildMarkers();
    this.bind();
    this.onResize = () => { const w = host.clientWidth || innerWidth, h = host.clientHeight || innerHeight; r.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); };
    addEventListener('resize', this.onResize);
    this.alive = true; this.last = performance.now();
    const loop = now => { if (!this.alive) return; requestAnimationFrame(loop); const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now; this.frame(dt); };
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------------ scene
  buildEarth() {
    const tex = new THREE.TextureLoader().load('data/globe/earth.jpg', () => { this.ready = true; });
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.wrapS = THREE.RepeatWrapping;
    this.earthMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, sun: { value: this.sun }, hi: { value: new THREE.Vector3(0, 0, 1) }, hiK: { value: 0 } },
      vertexShader: `varying vec3 vP; varying vec3 vW;
        void main() { vP = normalize(position); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 sun; uniform vec3 hi; uniform float hiK; varying vec3 vP; varying vec3 vW;
        void main() {
          vec3 n = normalize(vP);
          float lon = atan(n.x, n.z), lat = asin(clamp(n.y, -1.0, 1.0));
          // seamless longitude (Tarini): pick the u whose derivative has no jump
          float u1 = lon / 6.2831853 + 0.5, u2 = fract(u1 + 0.5) - 0.5;
          float u = fwidth(u1) < fwidth(u2) - 0.001 ? u1 : u2;
          vec2 uv = vec2(u, lat / 3.14159265 + 0.5);
          vec3 c = texture2D(map, uv).rgb;
          float d = dot(n, sun);
          float day = smoothstep(-0.12, 0.22, d);
          vec3 night = c * vec3(0.10, 0.13, 0.22);
          vec3 col = mix(night, c * (0.55 + 0.6 * max(d, 0.0)), day);
          // ocean glint
          vec3 V = normalize(cameraPosition - vW), Hh = normalize(V + sun);
          float water = smoothstep(0.08, 0.02, c.g - c.b * 0.65);
          col += water * day * pow(max(dot(n, Hh), 0.0), 60.0) * 0.35;
          // rim haze
          float rim = 1.0 - max(dot(n, V), 0.0);
          col = mix(col, vec3(0.35, 0.6, 1.0) * (0.25 + 0.75 * day), pow(rim, 3.0) * 0.55);
          // selected airport: soft glow on the ground
          float hd = acos(clamp(dot(n, hi), -1.0, 1.0)) * 6371.0; // km from the airport
          col += vec3(0.25, 0.95, 0.9) * hiK * (smoothstep(60.0, 45.0, hd) * smoothstep(30.0, 45.0, hd) * 0.7 + smoothstep(40.0, 0.0, hd) * 0.12);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), this.earthMat);
    this.scene.add(this.earth);
    // atmosphere
    const atm = new THREE.Mesh(new THREE.SphereGeometry(1.045, 96, 64), new THREE.ShaderMaterial({
      uniforms: { sun: { value: this.sun } }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vN; varying vec3 vW; void main() { vN = normalize(position); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
      fragmentShader: `uniform vec3 sun; varying vec3 vN; varying vec3 vW;
        void main() { vec3 V = normalize(cameraPosition - vW); float k = pow(clamp(1.0 + dot(V, vN) * 1.0, 0.0, 1.0), 2.2);
          float lit = 0.35 + 0.65 * smoothstep(-0.3, 0.4, dot(vN, sun));
          gl_FragColor = vec4(vec3(0.3, 0.62, 1.0) * k * lit * 1.6, k); }`,
    }));
    this.scene.add(atm);
    // graticule every 15 degrees
    const g = [];
    for (let lat = -75; lat <= 75; lat += 15) for (let lon = -180; lon < 180; lon += 3) { g.push(ll2v(lat, lon, 1.002), ll2v(lat, lon + 3, 1.002)); }
    for (let lon = -180; lon < 180; lon += 15) for (let lat = -84; lat < 84; lat += 3) { g.push(ll2v(lat, lon, 1.002), ll2v(lat + 3, lon, 1.002)); }
    this.scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(g), new THREE.LineBasicMaterial({ color: 0x6fb6ff, transparent: true, opacity: 0.07, depthWrite: false })));
  }
  buildStars() {
    const n = 2500, p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 30); p.set([v.x, v.y, v.z], i * 3); s[i] = Math.random() ** 3 * 2.5 + 0.6; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('size', new THREE.BufferAttribute(s, 1));
    this.scene.add(new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { px: { value: this.renderer.getPixelRatio() } }, transparent: true, depthWrite: false,
      vertexShader: `attribute float size; uniform float px; varying float a; void main() { a = size / 3.1; gl_PointSize = size * px; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float a; void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.85, 0.9, 1.0), smoothstep(0.5, 0.0, d) * (0.35 + 0.65 * a)); }`,
    })));
  }
  // great-circle arc lifted off the ground in the middle
  arcPoint(A, B, ang, t, out = new THREE.Vector3()) {
    const s = Math.sin(ang) || 1e-6;
    out.copy(A).multiplyScalar(Math.sin((1 - t) * ang) / s).addScaledVector(B, Math.sin(t * ang) / s);
    const lift = 1 + Math.sin(Math.PI * t) * (0.012 + ang * 0.06);
    return out.normalize().multiplyScalar(lift);
  }
  buildRoutes() {
    this.flights = [];
    const grp = this.routeGroup = new THREE.Group(); this.scene.add(grp);
    // a small airliner silhouette, nose along +y
    const sh = new THREE.Shape();
    [[0, 1], [0.12, 0.72], [0.12, 0.25], [1, -0.15], [1, -0.3], [0.12, -0.1], [0.1, -0.62], [0.42, -0.85], [0.42, -0.98], [0, -0.9],
     [-0.42, -0.98], [-0.42, -0.85], [-0.1, -0.62], [-0.12, -0.1], [-1, -0.3], [-1, -0.15], [-0.12, 0.25], [-0.12, 0.72]].forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
    const planeGeo = new THREE.ShapeGeometry(sh);
    let num = 101;
    for (const [fa, fb] of ROUTES) {
      const a = this.airports.get(fa), b = this.airports.get(fb);
      if (!a || !b) continue;
      const A = ll2v(a.lat, a.lon), B = ll2v(b.lat, b.lon), ang = Math.acos(clamp(A.dot(B), -1, 1));
      const nm = ang * 3440.1, wide = nm > 3300;
      const pts = []; for (let i = 0; i <= 96; i++) pts.push(this.arcPoint(A, B, ang, i / 96));
      const intl = (a.country || 'US') !== (b.country || 'US');
      const col = intl ? 0xffc35a : (a.country === 'CN' || a.country === 'HK') ? 0xff6b6b : 0x47d7d1;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.38, depthWrite: false }));
      grp.add(line);
      // flights both ways, staggered; one real second = 3 minutes of flying (cruise ~460 kt)
      const blockMin = nm / 460 * 60 + 25;
      for (const dir of [1, -1]) for (let k = 0; k < (wide ? 1 : 2); k++) {
        const type = wide ? WIDE[num % 3] : (num % 2 ? 'A320' : 'B738');
        const mesh = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
        mesh.renderOrder = 5;
        grp.add(mesh);
        const f = { id: num, call: 'LUMEN ' + (dir > 0 ? num : num + 1), code: 'LMN' + (dir > 0 ? num : num + 1), from: dir > 0 ? a : b, to: dir > 0 ? b : a,
          A: dir > 0 ? A : B, B: dir > 0 ? B : A, ang, nm, type, wide, mesh, line, col,
          // real-time schedule: minutes since an arbitrary epoch, so every visit shows the same traffic for the hour
          period: blockMin + 70, off: ((num * 97) % 100) / 100 * (blockMin + 70), block: blockMin };
        this.flights.push(f);
        num += 2;
      }
    }
  }
  buildMarkers() {
    const host = this.host;
    this.layer = document.createElement('div'); this.layer.className = 'globe-layer'; host.appendChild(this.layer);
    this.marks = [];
    for (const a of this.airports.values()) {
      const el = document.createElement('div');
      const cn = a.country === 'CN' || a.country === 'HK';
      el.className = 'gmark ' + (cn ? 'cn' : 'us');
      el.innerHTML = `<i></i><div class="glbl"><b>${a.icao}</b><span>${cn ? a.cityZh : cityZhUS(a)}</span></div>`;
      el.onclick = e => { e.stopPropagation(); this.selectAirport(a.icao, true); };
      el.onpointerdown = e => e.stopPropagation();
      this.layer.appendChild(el);
      this.marks.push({ a, el, v: ll2v(a.lat, a.lon, 1.0) });
    }
    this.tip = document.createElement('div'); this.tip.className = 'gtip'; host.appendChild(this.tip);
  }

  // ------------------------------------------------------------------ interaction
  bind() {
    const c = this.renderer.domElement;
    let drag = null, moved = 0;
    c.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; moved = 0; c.setPointerCapture(e.pointerId); this.spin = false; this.anim = null; });
    c.addEventListener('pointermove', e => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; moved += Math.abs(dx) + Math.abs(dy);
        const k = 0.16 * (this.view.alt + 0.08) / 1.2;
        this.tgt.lon = this.view.lon -= dx * k; this.tgt.lat = this.view.lat = clamp(this.view.lat + dy * k, -80, 80);
        this.follow = null;
        return;
      }
      const f = this.pickFlight(e.clientX, e.clientY);
      c.style.cursor = f ? 'pointer' : 'grab';
      this.hoverF = f;
      if (f) { this.tip.style.display = 'block'; this.tip.style.left = e.clientX + 14 + 'px'; this.tip.style.top = e.clientY + 12 + 'px'; this.tip.innerHTML = `<b>${f.call}</b> · ${f.type}<br>${f.from.icao} → ${f.to.icao}`; }
      else this.tip.style.display = 'none';
    });
    c.addEventListener('pointerup', e => {
      if (drag && moved < 5) { const f = this.pickFlight(e.clientX, e.clientY); if (f) this.selectFlight(f); }
      drag = null;
    });
    c.addEventListener('wheel', e => { e.preventDefault(); this.anim = null; this.tgt.alt = clamp(this.tgt.alt * (1 + Math.sign(e.deltaY) * 0.12), 0.12, 5); }, { passive: false });
  }
  screen(v) {
    const p = v.clone().project(this.cam), r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height, front: v.dot(this.cam.position) > 0 && p.z < 1 };
  }
  pickFlight(x, y) {
    let best = null, bd = 18;
    for (const f of this.flights) {
      if (!f.mesh.visible) continue;
      const s = this.screen(f.mesh.position); if (!s.front) continue;
      const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = f; }
    }
    return best;
  }
  flyTo(lat, lon, alt, ms = 1800) {
    this.spin = false;
    const from = { ...this.view }, to = { lat, lon: from.lon + wrap180(lon - from.lon), alt };
    this.anim = { from, to, t: 0, ms };
    return new Promise(res => { this.anim.done = res; });
  }
  selectAirport(icao, fly = true) {
    const a = this.airports.get(icao); if (!a) return;
    this.sel = a; this.follow = null; this.selFlight = null;
    for (const m of this.marks) m.el.classList.toggle('sel', m.a === a);
    for (const f of this.flights) f.hot = f.from === a || f.to === a;
    this.earthMat.uniforms.hi.value.copy(ll2v(a.lat, a.lon)); this.earthMat.uniforms.hiK.value = 1;
    if (fly) this.flyTo(a.lat - 6, a.lon, Math.min(this.view.alt, 0.55));
    return this.onAirport?.(a);
  }
  selectFlight(f) {
    this.selFlight = f; this.follow = f; this.sel = null;
    for (const m of this.marks) m.el.classList.toggle('sel', m.a === f.to || m.a === f.from);
    for (const g of this.flights) g.hot = g === f;
    this.earthMat.uniforms.hiK.value = 0;
    const ll = v2ll(f.mesh.position);
    this.flyTo(ll.lat - 5, ll.lon, Math.min(this.view.alt, 0.7), 1400).then(() => {});
    this.onFlight?.(f, this.flightState(f));
  }
  clearSelection() {
    this.sel = null; this.selFlight = null; this.follow = null;
    for (const m of this.marks) m.el.classList.remove('sel');
    for (const f of this.flights) f.hot = false;
    this.earthMat.uniforms.hiK.value = 0;
  }
  // dive from orbit to the airport, then resolve (the 3-D scene loads behind the fade)
  async dive(lat, lon) {
    this.follow = null; this.earthMat.uniforms.hiK.value = 0;
    await this.flyTo(lat - 2.5, lon, 0.14, 1300);
    this.onDiveLow?.();
    await this.flyTo(lat - 0.4, lon, 0.04, 1000);
  }

  // where a flight is now: { t (0..1 en route), phase, altFt, gsKt, remainMin }
  flightState(f) {
    const nowMin = Date.now() / 1000 * 3; // one real second = three minutes of flying
    const m = (nowMin + f.off) % f.period;
    if (m > f.block) return { t: m < f.block + 35 ? 1 : 0, ground: true, remainMin: 0 };
    const t = m / f.block, distFlown = t * f.nm, left = f.nm - distFlown;
    const crz = f.wide ? 37000 : f.nm > 900 ? 35000 : 29000;
    const alt = Math.min(crz, distFlown * 300, left * 310);
    return { t, ground: false, altFt: Math.max(0, Math.round(alt / 100) * 100), gsKt: Math.round(alt < 10000 ? 250 + alt / 100 : 440 + (f.wide ? 30 : 0)), remainMin: Math.round((1 - t) * f.block), distLeft: Math.round(left) };
  }

  // ------------------------------------------------------------------ frame
  frame(dt) {
    this.time += dt;
    const V = this.view, T = this.tgt;
    if (this.anim) {
      const A = this.anim; A.t += dt * 1000 / A.ms; const k = ease(Math.min(1, A.t));
      V.lat = A.from.lat + (A.to.lat - A.from.lat) * k; V.lon = A.from.lon + (A.to.lon - A.from.lon) * k;
      V.alt = Math.exp(Math.log(A.from.alt) + (Math.log(A.to.alt) - Math.log(A.from.alt)) * k);
      T.lat = V.lat; T.lon = V.lon; T.alt = V.alt;
      if (A.t >= 1) { this.anim = null; A.done?.(); }
    } else {
      if (this.spin) T.lon += dt * 2.2;
      if (this.follow && !this.follow.mesh.visible) this.follow = null;
      if (this.follow) { const ll = v2ll(this.follow.mesh.position); T.lat += (ll.lat - 5 - T.lat) * Math.min(1, dt * 2); T.lon += wrap180(ll.lon - T.lon) * Math.min(1, dt * 2); }
      const k = 1 - Math.exp(-dt * 6);
      V.lat += (T.lat - V.lat) * k; V.lon += wrap180(T.lon - V.lon) * k; V.alt += (T.alt - V.alt) * k;
    }
    // camera: above (lat, lon), looking at the centre; tilted towards the horizon when close
    const cam = this.cam, eye = ll2v(V.lat, V.lon, 1 + V.alt);
    cam.position.copy(eye);
    const tilt = clamp(1 - V.alt / 0.6, 0, 1);
    const look = ll2v(V.lat + 6 * tilt * Math.min(1, V.alt * 4), V.lon, 1 - (1 - tilt) * 0.999);
    cam.up.set(0, 1, 0); cam.lookAt(look);
    cam.near = Math.max(0.0005, V.alt * 0.2);
    const w = this.renderer.domElement.clientWidth, h = this.renderer.domElement.clientHeight, pw = this.panelW?.() || 0;
    if (pw && w > 760) cam.setViewOffset(w, h, pw / 2, 0, w, h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    // sun moves with the real clock
    sunDir(new Date(), this.sun);
    // flights
    const scale = clamp(V.alt, 0.01, 3) * 0.0075 + 0.0004;
    const _n = new THREE.Vector3(), _f = new THREE.Vector3(), _q = new THREE.Vector3();
    for (const f of this.flights) {
      const st = this.flightState(f);
      f.mesh.visible = !st.ground;
      f.line.material.opacity = f.hot ? 0.95 : this.sel || this.selFlight ? 0.12 : 0.38;
      if (st.ground) continue;
      const p = this.arcPoint(f.A, f.B, f.ang, st.t, f.mesh.position), q = this.arcPoint(f.A, f.B, f.ang, Math.min(1, st.t + 0.002), _q);
      _n.copy(p).normalize(); _f.subVectors(q, p).normalize();
      const x = new THREE.Vector3().crossVectors(_f, _n).normalize();
      f.mesh.matrixAutoUpdate = true;
      f.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, _f, _n));
      f.mesh.scale.setScalar(scale * (f.wide ? 1.25 : 1) * (f === this.hoverF || f.hot ? 1.5 : 1));
      f.mesh.material.color.setHex(f.hot ? 0x7ff7ee : f.wide ? 0xffe2a8 : 0xffffff);
    }
    // airport labels (smart placement so adjacent hubs like ZSSS/ZSPD or KJFK/KLGA/KEWR do not collide)
    const showName = V.alt < 1.4;
    const camDir = _n.copy(cam.position).normalize();
    const vis = [];
    for (const m of this.marks) {
      const facing = m.v.dot(camDir) > 0.12;
      if (!facing) { m.el.style.display = 'none'; continue; }
      const s = this.screen(m.v);
      m.el.style.display = '';
      m.el.style.transform = `translate(${s.x}px, ${s.y}px)`;
      m.el.classList.toggle('named', showName);
      const isSel = m.a === this.sel || (this.selFlight && (m.a === this.selFlight.from || m.a === this.selFlight.to));
      vis.push({ m, x: s.x, y: s.y, pri: isSel ? 0 : 1 });
    }
    vis.sort((a, b) => a.pri - b.pri || a.x - b.x);
    const placed = [];
    const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    for (const v of vis) {
      const lw = showName ? 76 : 42, lh = 16;
      const cand = [
        ['', [v.x + 8, v.y - 8, v.x + 8 + lw, v.y - 8 + lh]],
        ['lbl-l', [v.x - 8 - lw, v.y - 8, v.x - 8, v.y - 8 + lh]],
        ['lbl-t', [v.x - lw / 2, v.y - 24, v.x + lw / 2, v.y - 8]],
        ['lbl-b', [v.x - lw / 2, v.y + 8, v.x + lw / 2, v.y + 24]],
      ];
      let cls = null;
      for (const [c, box] of cand) {
        if (!placed.some(p => hit(p, box))) { placed.push(box); cls = c; break; }
      }
      const el = v.m.el;
      el.classList.remove('lbl-l', 'lbl-t', 'lbl-b', 'lbl-hide');
      if (cls == null && v.pri > 0) el.classList.add('lbl-hide');
      else if (cls) el.classList.add(cls);
    }
    if (this.selFlight) this.onTick?.(this.selFlight, this.flightState(this.selFlight));
    this.renderer.render(this.scene, cam);
  }
  dispose() {
    this.alive = false; removeEventListener('resize', this.onResize);
    this.renderer.dispose(); this.renderer.domElement.remove(); this.layer.remove(); this.tip.remove();
  }
}

const US_ZH = { KATL: '亚特兰大', KBOS: '波士顿', KCLT: '夏洛特', KDEN: '丹佛', KDFW: '达拉斯', KEWR: '纽瓦克', KIAH: '休斯敦', KJFK: '纽约', KLAS: '拉斯维加斯',
  KLAX: '洛杉矶', KLGA: '纽约', KMIA: '迈阿密', KMSP: '明尼阿波利斯', KORD: '芝加哥', KPHX: '菲尼克斯', KSAN: '圣迭戈', KSEA: '西雅图', KSFO: '旧金山' };
export function cityZhUS(a) { return a.cityZh || US_ZH[a.icao] || a.city; }
