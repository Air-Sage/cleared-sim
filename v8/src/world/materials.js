// Shared procedural textures and special materials (depth-biased overlays, airfield light points).
import * as THREE from 'three';

// Pull an overlay a tiny relative distance toward the camera: works with the logarithmic depth buffer
// (polygonOffset does not, because log depth writes gl_FragDepth).
export function biased(mat, layer) {
  const k = (layer * 0.00012).toFixed(6);
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\n  mvPosition.xyz *= (1.0 - ${k});\n  gl_Position = projectionMatrix * mvPosition;`);
  };
  mat.customProgramCacheKey = () => 'bias' + k;
  return mat;
}

export function lightMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 800 }, uNight: { value: 0 }, uVis: { value: 20000 }, uCam: { value: new THREE.Vector3() }, uBright: { value: 1 } },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 color; attribute vec4 ldir; attribute vec2 lex;
      uniform float uTime, uScale, uNight, uVis, uBright; uniform vec3 uCam;
      varying vec3 vCol; varying float vI;
      void main(){
        vec3 toCam = uCam - position; float dist = max(1.0, length(toCam)); vec3 tc = toCam / dist;
        float kind = mod(lex.y, 10.0); float size = floor(lex.y / 10.0 + 0.01) / 10.0;
        float I = 1.0; vec3 col = color;
        if (ldir.w > 0.5) { vec3 hd = normalize(vec3(tc.x, 0.0, tc.z)); I *= smoothstep(-0.1, 0.4, dot(hd, ldir.xyz)); }
        float dayK = 0.22;
        if (kind > 0.5 && kind < 1.5) { float el = degrees(asin(clamp(tc.y, -1.0, 1.0))); col = el > lex.x ? vec3(1.0, 0.97, 0.9) : vec3(1.0, 0.12, 0.08); dayK = 0.9; }
        else if (kind > 1.5 && kind < 2.5) { float ph = fract(uTime * 2.0 - lex.x); I *= smoothstep(0.10, 0.0, ph) * 2.5; dayK = 0.8; }
        else if (kind > 2.5 && kind < 3.5) { I *= step(0.0, sin(uTime * 6.0 + lex.x * 6.2832)); dayK = 0.6; }
        else if (kind > 3.5 && kind < 4.5) { float ph = fract(uTime * 0.75); col = mod(floor(uTime * 0.75), 2.0) < 1.0 ? vec3(0.4, 1.0, 0.5) : vec3(1.0); I *= smoothstep(0.75, 0.85, ph) * smoothstep(1.0, 0.92, ph) * 3.0; dayK = 0.3; }
        I *= exp(-dist * 2.4 / max(uVis, 60.0));
        I *= mix(dayK, 1.0, uNight) * uBright;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * uScale * 0.45 / max(1.0, -mv.z);
        gl_PointSize = clamp(max(px, 1.6 * size) * (0.7 + 0.6 * sqrt(I)), 0.0, 22.0);
        vCol = col; vI = I;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vCol; varying float vI;
      void main(){
        vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
        float a = (exp(-r * r * 5.0) + 0.35 * exp(-r * r * 1.2)) * vI;
        if (a < 0.008) discard;
        gl_FragColor = vec4(vCol * a * 1.5, a);
        #include <logdepthbuf_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function noise(ctx, w, h, base, amp, n = 9000, sz = 2) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = (Math.random() - 0.5) * amp;
    ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, sz * (0.5 + Math.random()), sz * (0.5 + Math.random()));
  }
}
function tex(c, repeat = true) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 8; return t;
}

export function makeTextures() {
  const T = {};
  { const [c, x] = canvas(256, 256); noise(x, 256, 256, '#8d8c88', 0.16, 14000, 2); noise2(x, 256, 0.05); T.asphalt = tex(c); }
  { const [c, x] = canvas(256, 256); noise(x, 256, 256, '#c4c1b8', 0.10, 9000, 2);
    x.strokeStyle = 'rgba(60,60,55,0.35)'; x.lineWidth = 1.2;
    for (let i = 0; i <= 5; i++) { x.beginPath(); x.moveTo(i * 51.2, 0); x.lineTo(i * 51.2, 256); x.stroke(); x.beginPath(); x.moveTo(0, i * 51.2); x.lineTo(256, i * 51.2); x.stroke(); }
    T.concrete = tex(c); }
  { const [c, x] = canvas(256, 256); x.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 600; i++) { x.fillStyle = `rgba(20,20,20,${Math.random() * 0.25})`; const w = 2 + Math.random() * 30; x.fillRect(Math.random() * 256, Math.random() * 256, w, 2 + Math.random() * 3); }
    T.rubber = tex(c); }
  { const [c, x] = canvas(128, 128); // terminal facade: glass bands
    x.fillStyle = '#c9ccce'; x.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) { x.fillStyle = '#3d5466'; x.fillRect(0, y + 6, 128, 18); x.fillStyle = '#6a8394'; x.fillRect(0, y + 6, 128, 3); for (let i = 0; i < 128; i += 16) { x.fillStyle = '#9aa3a8'; x.fillRect(i, y + 6, 2, 18); } }
    T.terminal = tex(c); }
  { const [c, x] = canvas(128, 128); x.fillStyle = '#b8bcbd'; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i += 4) { x.fillStyle = i % 8 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'; x.fillRect(i, 0, 2, 128); }
    x.fillStyle = '#8f9596'; x.fillRect(0, 100, 128, 28); T.hangar = tex(c); }
  { const [c, x] = canvas(128, 128); x.fillStyle = '#c2bdb2'; x.fillRect(0, 0, 128, 128);
    for (let y = 8; y < 128; y += 32) for (let i = 6; i < 128; i += 20) { x.fillStyle = '#4c5a66'; x.fillRect(i, y, 10, 14); }
    T.building = tex(c); }
  { const [c, x] = canvas(64, 64); for (let i = 0; i < 5; i++) { x.fillStyle = i % 2 ? '#ffffff' : '#ff6a00'; x.fillRect(0, i * 12.8, 64, 12.8); } T.sock = tex(c, false); }
  const cache = new Map();
  T.designator = id => {
    if (cache.has(id)) return cache.get(id);
    const m = id.match(/^0?(\d+)([LRC]?)$/) || [null, id, ''];
    const num = m[1], letter = m[2];
    const [c, x] = canvas(256, letter ? 512 : 256);
    x.clearRect(0, 0, c.width, c.height);
    x.fillStyle = '#f4f4f0'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = 'bold 230px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
    x.save(); x.scale(num.length > 1 ? 0.62 : 0.9, 1);
    x.fillText(num, 128 / (num.length > 1 ? 0.62 : 0.9), 128);
    x.restore();
    if (letter) { x.font = 'bold 230px Arial, sans-serif'; x.fillText(letter, 128, 384); }
    const t = tex(c, false); t.anisotropy = 16; cache.set(id, t); return t;
  };
  return T;
}
function noise2(x, s, a) {
  for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * a})`; x.beginPath(); x.arc(Math.random() * s, Math.random() * s, 10 + Math.random() * 40, 0, 7); x.fill(); }
}
