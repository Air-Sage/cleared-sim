// Cleared — airline flight simulator at real US airports. Game bootstrap and main loop.
import * as THREE from 'three';
import { Frame, FT, KT, NM, D2R, R2D, clamp, wrap360, wrap180, distNm, bearing, destination, smooth } from './geo.js';
import { Weather, PRESETS, parseMetar } from './atmosphere.js';
import { Aircraft } from './aircraft/aircraft.js';
import { A320_LEVER } from './aircraft/controls.js';
import { Terrain } from './world/terrain.js';
import { Airport } from './world/airport.js';
import { makeTextures } from './world/materials.js';
import { Environment } from './world/sky.js';
import { AirlinerModel } from './render/airliner.js';
import { Cameras } from './render/cameras.js';
import { Input } from './input.js';
import { KeyBar } from './ui/keybar.js';
import { Hud } from './ui/hud.js';
import { cityZhUS } from './ui/globe.js';

const $ = s => document.querySelector(s);
export const game = window.game = {};

// ------------------------------------------------------------------ renderer & scene
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.6;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('#view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 4e6);
scene.add(camera);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); game.cockpit?.resize?.(); });

const env3d = new Environment(scene, renderer);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
let envSky = null, envT = 99;
const tex = makeTextures();

Object.assign(game, { renderer, scene, camera, env3d, tex, THREE });

// ------------------------------------------------------------------ world
class World {
  constructor() {
    this.frame = new Frame(40, -100);
    this.airports = new Map(); // icao -> Airport
    this.index = null;
    this.terrain = new Terrain(scene, this.frame, renderer);
    this.weather = new Weather();
    this.loading = new Map();
    this.surfGrid = new Map();
    this.env = {
      frame: this.frame, weather: this.weather,
      groundElev: (lat, lon) => this.terrain.elevationAt(lat, lon),
      surfaceAt: (lat, lon) => this.surfaceAt(lat, lon),
      magvarAt: (lat, lon) => this.magvarAt(lat, lon),
    };
  }
  async loadIndex() { this.index = await (await fetch('data/index.json')).json(); this.centers = await (await fetch('data/centers.json')).json(); return this.index; }
  async loadAirport(icao) {
    if (this.airports.has(icao)) return this.airports.get(icao);
    if (this.loading.has(icao)) return this.loading.get(icao);
    const p = (async () => {
      const data = await (await fetch(`data/airports/${icao}.json`)).json();
      const apt = new Airport(data);
      apt.build(tex);
      scene.add(apt.group);
      apt.place(this.frame);
      this.indexSurface(apt);
      this.airports.set(icao, apt);
      this.terrain.setAirports([...this.airports.values()]);
      return apt;
    })();
    this.loading.set(icao, p);
    return p;
  }
  nearbyIcaos(lat, lon, nm) { return this.index.airports.filter(a => distNm(lat, lon, a.lat, a.lon) < nm).map(a => a.icao); }
  // paved-surface lookup grid (runways + OSM taxiways/aprons)
  indexSurface(apt) {
    const cell = 80, grid = new Map();
    const addSeg = (a, b, half) => {
      const minE = Math.min(a[0], b[0]) - half, maxE = Math.max(a[0], b[0]) + half, minN = Math.min(a[1], b[1]) - half, maxN = Math.max(a[1], b[1]) + half;
      for (let i = Math.floor(minE / cell); i <= Math.floor(maxE / cell); i++) for (let j = Math.floor(minN / cell); j <= Math.floor(maxN / cell); j++) {
        const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([a, b, half]);
      }
    };
    for (const rw of apt.runways) { const [A, B] = rw.ends; addSeg(A.pos, B.pos, rw.widFt * FT / 2 + 8); }
    const os = apt.osm;
    for (const [a, b, wi] of os.edges) { const w = os.ways[wi]; addSeg(os.nodes[a], os.nodes[b], (w[2] || 23) / 2 + 6); }
    apt.surfGrid = grid; apt.surfCell = cell;
    apt.apronPolys = os.aprons;
  }
  surfaceAt(lat, lon) {
    const wet = this.weather.precip ? 1 : 0;
    for (const apt of this.airports.values()) {
      if (Math.abs(lat - apt.lat) > 0.08 || Math.abs(lon - apt.lon) > 0.1) continue;
      const v = apt.frame.toLocal(lat, lon, 0, _sv); const e = v.x, n = -v.z;
      const list = apt.surfGrid.get(Math.floor(e / apt.surfCell) + ',' + Math.floor(n / apt.surfCell));
      if (list) for (const [a, b, half] of list) {
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
        const t = clamp(((e - a[0]) * dx + (n - a[1]) * dy) / l2, 0, 1);
        if (Math.hypot(e - a[0] - dx * t, n - a[1] - dy * t) < half) return { mu: wet ? 0.5 : 0.8, roll: 0.012, paved: true };
      }
      for (const poly of apt.apronPolys) if (inPoly(poly, e, n)) return { mu: wet ? 0.5 : 0.8, roll: 0.012, paved: true };
      return { mu: 0.45, roll: 0.06, paved: false };
    }
    return { mu: 0.45, roll: 0.06, paved: false };
  }
  magvarAt(lat, lon) {
    let best = null, bd = 1e9;
    for (const a of this.airports.values()) { const d = Math.abs(a.lat - lat) + Math.abs(a.lon - lon); if (d < bd) { bd = d; best = a; } }
    if (best) return best.magvar;
    const near = this.index?.airports.reduce((b, a) => (!b || Math.abs(a.lat - lat) + Math.abs(a.lon - lon) < Math.abs(b.lat - lat) + Math.abs(b.lon - lon) ? a : b), null);
    return near?.magvar ?? 0;
  }
  rebase(lat, lon, movers) {
    const old = this.frame, nf = new Frame(lat, lon);
    const qRel = nf.quatFrom(old.lat, old.lon);
    for (const m of movers) m(old, nf, qRel);
    this.frame = nf; this.env.frame = nf;
    this.terrain.rebase(nf);
    for (const a of this.airports.values()) a.place(nf);
  }
}
const _sv = new THREE.Vector3();
function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c;
  }
  return c;
}

const world = game.world = new World();
const input = game.input = new Input(renderer.domElement);
input.walking = () => !!game.cams?.walk;
const cams = game.cams = new Cameras(camera, renderer.domElement);
const hud = game.hud = new Hud();
game.mode = 'menu';
game.rate = 1; game.paused = false;
game.shake = new THREE.Vector3();
const tdShake = { t: 0, amp: 0, phase: 0 };
game.onTouchdownFx = td => {
  const vs = Math.abs(td?.vs || 180), gLoad = td?.g || 1.1;
  game.lessons?.sound?.touchdown?.(vs, gLoad);
  tdShake.t = 0.55; tdShake.phase = 0;
  tdShake.amp = clamp(0.018 + Math.max(0, vs - 70) * 0.00014 + Math.max(0, gLoad - 1) * 0.055, 0.016, 0.095);
  const f = game.ac?.fdm;
  if (f && game.model) game.model.spawnTouchdownSmoke(scene, f.pos, f.q, f.up, clamp(vs / 220, 0.6, 1.5));
};

// ------------------------------------------------------------------ spawning
function bestRunwayEnd(apt, wx) {
  let best = null;
  for (const rw of apt.runways) for (const e of rw.ends) {
    if (rw.lenFt < 6500) continue;
    const head = Math.cos((wx.windDir - e.hdg) * D2R) * wx.windKt;
    const score = head * 2 + (e.ils ? 6 : 0) + rw.lenFt / 2000;
    if (!best || score > best.score) best = { e, score };
  }
  return best?.e || apt.runways[0].ends[0];
}

function placeAt(ac, apt, e, n, hdgTrue, aglM, speedKt, pitch = 0) {
  const f = ac.fdm;
  const g = apt.frame.toGeo(apt.local(e, n, 0));
  const ground = apt.planeAt(e, n);
  world.frame.toLocal(g.lat, g.lon, ground + aglM, f.pos);
  f.flapPos = f.flapPos ?? 0;
  world.frame.upAt(f.pos, f.up);
  f.setAttitude(hdgTrue, pitch, 0);
  // setAttitude aligns to the frame's up at the origin; re-align to the local up
  const tas = speedKt * KT;
  const fw = new THREE.Vector3(0, 0, -1).applyQuaternion(f.q);
  f.vel.copy(fw).multiplyScalar(tas);
  f.w.set(0, 0, 0);
}

function spawn(ac, apt, kind, rwEnd) {
  const f = ac.fdm, T = ac.type, s = ac.sys.sw;
  const E = rwEnd;
  const dir = [Math.sin(E.hdg * D2R), Math.cos(E.hdg * D2R)];
  ac.computePerf();
  if (kind === 'gate') {
    const st = pickStand(apt);
    const hdg = st.hdg;
    const back = 9; // CG behind the stop mark
    const pe = st.p[0] - Math.sin(hdg * D2R) * back, pn = st.p[1] - Math.cos(hdg * D2R) * back;
    ac.sys.setColdDark();
    f.gear = 1; f.flapPos = 0; s.flapLever = 0;
    placeAt(ac, apt, pe, pn, hdg, -T.gear.left[1] - 0.25, 0);
    f.ih = ac.takeoffTrim();
    ac.input.levers = [0, 0];
    game.spawnInfo = { kind, stand: st.ref, apt: apt.icao };
  } else if (kind === 'runway') {
    ac.sys.setReady('runway');
    const pe = E.pos[0] + dir[0] * 30, pn = E.pos[1] + dir[1] * 30;
    placeAt(ac, apt, pe, pn, E.hdg, -T.gear.left[1] - 0.25, 0);
    f.gear = 1; s.flapLever = T.family === 'airbus' ? 1 : 3; f.flapPos = T.family === 'airbus' ? 2 : 3;
    f.ih = ac.takeoffTrim(); s.parkBrake = true;
    ac.input.levers = [0, 0];
    game.spawnInfo = { kind, rwy: E.id, apt: apt.icao };
  } else { // final approach
    const distNmV = kind === 'final' ? 10 : 6;
    const dM = distNmV * NM;
    const thr = E.thr;
    const pe = thr[0] - dir[0] * dM, pn = thr[1] - dir[1] * dM;
    const agl = Math.tan(3 * D2R) * dM + 15;
    ac.sys.setReady('air');
    const cfg = T.family === 'airbus' ? { lever: 2, pos: 3 } : { lever: 5, pos: 5 };
    s.flapLever = cfg.lever; f.flapPos = cfg.pos; s.gearLever = 'UP'; f.gear = 0;
    const spd = 170;
    const aglHere = agl + (apt.planeAt(thr[0], thr[1]) - apt.planeAt(pe, pn));
    const trim = ac.trimLevel(spd, apt.planeAt(pe, pn) + aglHere, cfg.pos);
    placeAt(ac, apt, pe, pn, E.hdg, aglHere, 0, trim.alphaDeg);
    f.vel.copy(new THREE.Vector3(0, 0, -1).applyQuaternion(f.q)).projectOnPlane(f.up).normalize().multiplyScalar(trim.tas);
    f.ih = trim.ih;
    ac.input.levers = T.family === 'airbus' ? [A320_LEVER.CL, A320_LEVER.CL] : [0.55, 0.55];
    if (E.ils) { s.nav1.act = E.ils.freq; s.nav1.crs = E.ils.crsMag; s.nav2.act = E.ils.freq; s.nav2.crs = E.ils.crsMag; }
    s.baro.hpa = Math.round(world.weather.qnhHpa);
    // let the autopilot settle the trim for a few seconds, then hand over
    const af = ac.af;
    af.fcu.spd = spd; af.fcu.alt = Math.round((agl / FT + apt.elevFt) / 100) * 100; af.fcu.hdg = Math.round(wrap360(E.hdg - apt.magvar));
    ac.step(1 / 60, world.env);
    af.engageAP(); af.athr = true; af.thr = 'SPEED'; af.vert = 'ALT'; af.capturedAlt = ac.air.altInd; af.lat = 'HDG';
    for (let i = 0; i < 720; i++) ac.step(1 / 60, world.env);
    if (!game.opts.ap) { af.disconnectAP(''); af.disconnectWarn = 0; ac.transferTrim(); if (T.family !== 'airbus') { af.athr = false; af.thr = ''; } } else if (E.ils) af.pushAppr();
    game.spawnInfo = { kind, rwy: E.id, apt: apt.icao };
  }
  s.baro.hpa = Math.round(world.weather.qnhHpa);
  s.com1.act = (apt.freqs.find(q => q.type === (kind === 'gate' ? 'CLD' : kind === 'runway' ? 'TWR' : 'TWR') && q.primary !== false) || apt.freqs.find(q => q.type === 'TWR') || { f: 118.0 }).f;
  const atis = apt.freqs.find(q => q.type === 'ATIS'); s.com1.stby = atis ? atis.f : 121.5;
  ac.step(1 / 60, world.env);
}

function pickStand(apt) {
  const os = apt.osm;
  const stands = os.stands.filter(s => s.kind === 'gate' && s.ref);
  const list = stands.length ? stands : os.stands;
  const want = game.opts.stand && list.find(s => s.ref === game.opts.stand);
  const open = list.filter(s => !s.blocked);
  const st = want || (open.length ? open : list)[Math.floor(Math.random() * (open.length || list.length))];
  // stop point and heading worked out from the parking position when the airport loaded (world/stands.js)
  if (st.hdg != null) return { ...st };
  // otherwise: nose points away from the nearest taxilane centreline
  let best = null;
  for (const [a, b, wi] of os.edges) {
    const A = os.nodes[a], B = os.nodes[b];
    const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
    const t = clamp(((st.p[0] - A[0]) * dx + (st.p[1] - A[1]) * dy) / l2, 0, 1);
    const p = [A[0] + dx * t, A[1] + dy * t], d = Math.hypot(st.p[0] - p[0], st.p[1] - p[1]);
    if (d > 12 && (!best || d < best.d)) best = { d, p };
  }
  const hdg = best ? wrap360(Math.atan2(st.p[0] - best.p[0], st.p[1] - best.p[1]) * R2D) : 0;
  return { ...st, hdg };
}

// ------------------------------------------------------------------ menu
function timePreset(kind, lon) {
  const now = new Date();
  if (kind === 'now') return now;
  const hours = { morning: 9.0, noon: 13.0, dusk: 17.2, night: 21.5 }[kind] ?? 12;
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  // local mean solar time -> UTC
  d.setTime(d.getTime() + ((hours - lon / 15) * 3600e3));
  return d;
}
async function fetchMetar(icao) {
  try {
    const r = await fetch(`https://api.weather.gov/stations/${icao}/observations/latest`, { headers: { Accept: 'application/geo+json' } });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return j.properties?.rawMessage || null;
  } catch (e) { return null; }
}
function applyWeather(wx, w) {
  Object.assign(wx, { windDir: 270, windKt: 0, gustKt: 0, visM: 20000, clouds: [], turb: 0, precip: '', qnhHpa: 1013.25, oatSl: 15, metar: null }, w);
}

async function buildMenu() {
  const idx = await world.loadIndex();
  const isCN = a => a.country === 'CN' || a.country === 'HK';
  const label = a => isCN(a) ? `${a.icao} · ${a.cityZh} — ${a.nameZh}` : `${a.icao} · ${cityZhUS(a)} — ${titleCase(a.name.split('/')[0])}`;
  const sel = $('#m-apt');
  const groups = [['中国', idx.airports.filter(isCN)], ['美国', idx.airports.filter(a => !isCN(a))]];
  sel.innerHTML = groups.map(([g, l]) => `<optgroup label="${g}">${l.map(a => `<option value="${a.icao}">${label(a)}</option>`).join('')}</optgroup>`).join('');
  $('#m-list').innerHTML = groups.map(([g, l]) => `<section><h3>${g}<small>${l.length}</small></h3><div class="alist">${l.map(a => `<button class="${isCN(a) ? 'cn' : 'us'}" data-icao="${a.icao}" data-q="${[a.icao, a.faa, a.cityZh, a.nameZh, isCN(a) ? '' : cityZhUS(a), a.name, a.city].filter(Boolean).join(' ').toLowerCase()}"><b>${a.icao}</b>${isCN(a) ? a.nameZh.replace('国际机场', '') : cityZhUS(a)}</button>`).join('')}</div></section>`).join('')
    + '<div class="m-none" style="display:none">没有找到这个机场。试试四字代码（如 KSFO）或城市名。</div>';
  // search box above the list: filters by code or city; Enter opens the first match
  const mq = $('#m-q');
  mq.oninput = () => {
    const t = mq.value.trim().toLowerCase(); let n = 0;
    for (const sec of $('#m-list').querySelectorAll('section')) {
      let k = 0;
      for (const b of sec.querySelectorAll('button')) { const hit = !t || b.dataset.q.includes(t); b.style.display = hit ? '' : 'none'; k += hit; }
      sec.style.display = k ? '' : 'none'; n += k; sec.querySelector('h3 small').textContent = t ? `${k} 个匹配` : sec.querySelectorAll('button').length;
    }
    $('#m-list .m-none').style.display = n ? 'none' : '';
  };
  mq.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Enter') { const b = [...$('#m-list').querySelectorAll('button')].find(x => x.style.display !== 'none'); if (b) game.globe?.selectAirport(b.dataset.icao); }
    if (e.key === 'Escape') { mq.value = ''; mq.oninput(); mq.blur(); }
  };
  sel.value = localStorage.getItem('cleared.apt') || 'KSFO';
  const wsel = $('#m-wx');
  wsel.innerHTML = `<option value="live">实时天气（METAR）</option>` + Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('');
  const updateRwys = async () => {
    const icao = sel.value; localStorage.setItem('cleared.apt', icao);
    const data = await (await fetch(`data/airports/${icao}.json`)).json();
    game.menuData = data;
    $('#m-rwy').innerHTML = `<option value="auto">自动（按风向选择）</option>` + data.runways.flatMap(r => r.ends.map(e => `<option value="${e.id}">${e.id} · ${r.lenFt} ft${e.ils ? ' · ILS ' + e.ils.freq.toFixed(2) : ''}</option>`)).join('');
    const stands = data.osm.stands.filter(s => s.kind === 'gate' && s.ref).map(s => s.ref).filter((v, i, l) => l.indexOf(v) === i).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    $('#m-stand').innerHTML = `<option value="">随机登机口</option>` + stands.map(s => `<option>${s}</option>`).join('');
    const src = data.country && data.country !== 'US' ? 'OpenStreetMap + OurAirports（ILS 频率为游戏设定）' : `FAA NASR ${data.airac} + OpenStreetMap`;
    $('#m-info').innerHTML = `${data.nameZh || data.name} · 标高 ${Math.round(data.elevFt)} ft · 磁差 ${Math.abs(data.magvar)}°${data.magvar >= 0 ? 'E' : 'W'} · 塔台呼号 “${titleCase(data.call.tower)} Tower” · 数据 ${src}`;
    return data;
  };
  const scen = $('#m-scen');
  // first-time players start on lesson 1; after that the last choice is remembered
  const savedScen = localStorage.getItem('cleared.scen');
  scen.value = savedScen && [...scen.options].some(o => o.value === savedScen) ? savedScen : 'coach-takeoff';
  const COACH_NOTE = {
    'coach-takeoff': '<b>第 1 课 · 起飞</b>：飞机已经停在跑道上对准了中线。每一步教练都会先<b>圈出要操作的地方</b>，底部亮出<b>要按的键</b>，你照着做就行；不会的话点<b>「演示这一步」</b>或<b>「全自动演示」</b>，它先指给你看、再替你做。',
    'coach-land': '<b>第 2 课 · 着陆</b>：从 10 海里外、3000 英尺开始，自动驾驶先帮你对准跑道；你来放起落架、放襟翼、和塔台通话，最后 600 英尺接手飞到落地停稳。同样可以随时点「演示这一步」。',
  };
  // tiles (aircraft, lesson / free flight, time) set the hidden selects the game reads; the summary line repeats the choice
  const TYPE_ZH = { A320: 'Airbus A320', B738: 'Boeing 737-800' };
  const SCEN_ZH = { 'coach-takeoff': '新手教学 第 1 课 · 起飞', 'coach-land': '新手教学 第 2 课 · 着陆', gate: '登机口冷舱', runway: '跑道对正', final: '10 海里五边', short: '6 海里五边' };
  const syncTiles = () => {
    const mark = (box, v) => $(box).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    mark('#t-type', $('#m-type').value); mark('#t-coach', scen.value); mark('#t-free', scen.value); mark('#t-time', $('#m-time').value);
    const wx = $('#m-wx'), tm = $('#m-time'), opt = s => s.options[s.selectedIndex]?.text || '';
    $('#m-sum').innerHTML = `本次：<b>${game.flight ? game.flight.call + ' → ' + sel.value : sel.value}</b> · ${TYPE_ZH[$('#m-type').value]} · <b>${SCEN_ZH[scen.value] || ''}</b> · ${opt(tm)} · ${opt(wx)}`;
  };
  const tile = (box, fn) => { $(box).onclick = e => { const b = e.target.closest('button[data-v]'); if (b) fn(b.dataset.v); }; };
  tile('#t-type', v => { $('#m-type').value = v; syncTiles(); });
  tile('#t-coach', v => { scen.value = v; syncScen(); $('#m-start').classList.add('glow'); });
  tile('#t-free', v => { scen.value = v; syncScen(); $('#m-start').classList.remove('glow'); });
  tile('#t-time', v => { $('#m-time').value = v; syncTiles(); });
  for (const id of ['#m-wx', '#m-type', '#m-time', '#m-rwy']) $(id).addEventListener('change', syncTiles);
  const syncScen = () => {
    const c = scen.value.startsWith('coach-');
    $('#m-stand-row').style.display = scen.value === 'gate' ? '' : 'none';
    $('#m-ap-row').style.display = scen.value === 'final' ? '' : 'none';
    $('#m-coach-note').innerHTML = COACH_NOTE[scen.value] || '';
    $('#m-coach-note').style.display = c ? '' : 'none';
    // lessons fly in calm air: lock the weather box while one is picked, give the choice back afterwards
    const w = $('#m-wx'), wh = $('#m-wx-hint');
    if (c && !w.disabled) { w.dataset.was = w.value; w.value = 'calm'; w.disabled = true; w.title = '新手教学固定用晴朗无风'; }
    else if (!c && w.disabled) { w.disabled = false; w.value = w.dataset.was || 'live'; w.title = ''; }
    if (wh) wh.textContent = c ? '（新手教学固定晴朗无风）' : '';
    syncTiles();
  };
  scen.onchange = syncScen; syncScen();

  // ---- the globe
  const { Globe } = await import('./ui/globe.js');
  const globe = game.globe = new Globe($('#globe'), { airports: idx.airports });
  globe.panelW = () => $('#panel').offsetWidth + 22;
  const showForm = on => { $('#m-welcome').style.display = on ? 'none' : ''; $('#m-form').style.display = on ? '' : 'none'; if (!on) $('#m-head').innerHTML = ''; };
  const airportHead = async a => {
    const data = await updateRwys();
    const gates = idx.airports.find(x => x.icao === a.icao)?.stands ?? 0;
    const lt = new Date(Date.now() + (a.lon / 15) * 3600e3), lts = `${String(lt.getUTCHours()).padStart(2, '0')}:${String(lt.getUTCMinutes()).padStart(2, '0')}`;
    $('#m-head').innerHTML = `<div class="ahead ${isCN(a) ? 'cn' : 'us'}"><div class="code">${a.icao}<small>${data.faa || ''}</small></div>
      <div class="nm">${isCN(a) ? a.nameZh : cityZhUS(a) + ' · ' + titleCase(a.name)}</div><div class="en">${titleCase(data.name)}</div>
      <div class="stats"><div><b>${data.runways.length}</b>跑道</div><div><b>${gates}</b>登机口</div><div><b>${Math.round(data.elevFt)}</b>标高 ft</div><div><b>${lts}</b>当地时间</div></div></div>`;
  };
  globe.onAirport = async a => {
    game.flight = null;
    if (sel.value !== a.icao) sel.value = a.icao;
    $('#m-start').textContent = '开始飞行';
    showForm(true); await airportHead(a); syncTiles();
  };
  const flightHead = (f, st) => {
    const p = Math.round((st.t || 0) * 100);
    const zh = a => isCN(a) ? a.cityZh : cityZhUS(a);
    return `<div class="fcard"><div class="ahead us"><div class="code" style="color:#fff">${f.call}<small>${f.type}</small></div></div>
      <div class="route" style="--p:${p}%"><b>${f.from.icao}</b><span></span><b>${f.to.icao}</b></div>
      <div class="cities"><span>${zh(f.from)}</span><span>${zh(f.to)}</span></div>
      <div class="ahead"><div class="stats"><div><b>${st.ground ? '—' : (st.altFt >= 18000 ? 'FL' + Math.round(st.altFt / 100) : st.altFt)}</b>高度</div><div><b>${st.ground ? 0 : st.gsKt}</b>地速 kt</div><div><b>${st.distLeft ?? 0}</b>剩余 NM</div><div><b>${st.remainMin ?? 0}</b>剩余 分钟</div></div></div>
      <div class="note">${f.wide ? `这是 ${f.type} 宽体机航班。本游戏驾驶 A320 / 737：接管后用你选的机型飞到 ${f.to.icao} 的最后进近。` : `接管后从 ${f.to.icao} 10 海里五边开始，用这架飞机的呼号和塔台通话。`}</div></div>`;
  };
  globe.onFlight = async (f, st) => {
    game.flight = f;
    sel.value = f.to.icao; await updateRwys();
    if (!f.wide) $('#m-type').value = f.type;
    scen.value = 'final'; syncScen();
    $('#m-start').textContent = `接管 ${f.call}`;
    showForm(true); $('#m-head').innerHTML = flightHead(f, st);
  };
  let tickT = 0;
  globe.onTick = (f, st) => { if (game.flight === f && (tickT = (tickT + 1) % 30) === 0) $('#m-head').innerHTML = flightHead(f, st); };
  sel.onchange = () => globe.selectAirport(sel.value);
  $('#m-list').onclick = e => { const b = e.target.closest('button[data-icao]'); if (b) globe.selectAirport(b.dataset.icao); };
  $('#m-back').onclick = () => { globe.clearSelection(); game.flight = null; showForm(false); globe.flyTo(globe.view.lat, globe.view.lon, 2.2); };
  const REGION = { all: [33, 175, 2.6], us: [38, -97, 1.15], cn: [31, 110, 1.0] };
  $('#g-chips').onclick = e => { const b = e.target.closest('button'); if (!b) return; for (const x of $('#g-chips').children) x.classList.toggle('on', x === b); globe.clearSelection(); showForm(false); globe.flyTo(...REGION[b.dataset.r]); };
  $('#m-start').onclick = async () => {
    const a = idx.airports.find(x => x.icao === sel.value);
    $('#m-start').disabled = true;
    $('#panel').style.opacity = 0; $('#panel').style.transform = 'translateX(40px)';
    globe.onDiveLow = () => $('#dive-fade').classList.add('on');
    await globe.dive(a.lat, a.lon);
    await new Promise(r => setTimeout(r, 150));
    globe.dispose(); game.globe = null;
    startGame().catch(err => { console.error(err); $('#loading-msg').textContent = '启动失败：' + err.message; });
  };
  // "first time?" button: lesson 1 at the last airport used (Beijing Capital for a brand-new player)
  $('#m-newbie').onclick = async () => {
    const icao = localStorage.getItem('cleared.apt') ? sel.value : 'ZBAA';
    await globe.selectAirport(icao);
    scen.value = 'coach-takeoff'; syncScen();
    $('#m-start').classList.add('glow');
  };
  // deep link ?apt=ZBAA opens that airport; ?coach=takeoff|land[&type=B738][&auto=1] also starts that lesson
  const qs = new URLSearchParams(location.search), q = qs.get('apt'), qc = qs.get('coach');
  const qa = q && idx.airports.some(a => a.icao === q.toUpperCase()) ? q.toUpperCase() : qc ? sel.value : null;
  if (qa) {
    await globe.selectAirport(qa);
    if (qc === 'takeoff' || qc === 'land') {
      scen.value = 'coach-' + qc; syncScen();
      if (['A320', 'B738'].includes(qs.get('type'))) $('#m-type').value = qs.get('type');
      $('#m-start').click();
    }
  }
}
const titleCase = s => (s || '').toLowerCase().replace(/(^|[\s\-/(])\w/g, c => c.toUpperCase());
// shown while the terrain loads: one thing worth knowing
const LOAD_TIPS = [
  '屏幕顶部的工具栏可以直接点：无线电、检查单、课程、视角……每个按钮上都写着它的快捷键。',
  '忘了哪个键？按 H 打开全部按键表。屏幕最下面一排是“现在用得上”的键。',
  '在驾驶舱里按住鼠标拖动没有开关的地方，可以 360° 转头看。',
  '和管制员说话：按空格打开无线电，Tab 换一个回答，Enter 发送。',
  '起飞时速度到 VR（抬轮速度）再柔和拉杆，机头大约每秒抬 3°。',
  '落地前要放起落架（G）和襟翼（F），听到“可以落地 cleared to land”才能着陆。',
  '10000 英尺以下限速 250 节——这是真实的空管规定，教员会盯着。',
  '进近不稳定就复飞。复飞不是失败，是正确的决定。',
  '按 2 切到外部视角：底部仪表条左边是速度、右边是高度，和真飞机仪表的位置一样；品红色数字是自动驾驶的目标值。',
  '检查单里每一行都能点：点一下，镜头就转到那个开关。',
  '长距离巡航嫌慢？Ctrl+2 或 Ctrl+4 让时间快一点，Ctrl+1 恢复。',
];

// ------------------------------------------------------------------ start
async function startGame() {
  const icao = $('#m-apt').value, typeKey = $('#m-type').value, scen = $('#m-scen').value;
  localStorage.setItem('cleared.scen', scen);
  // beginner lessons: ① take-off from the runway, ② landing from a 10 NM final with the autopilot on
  const coach = scen.startsWith('coach-') ? scen.slice(6) : null;
  const kind = coach ? (coach === 'land' ? 'final' : 'runway') : scen;
  game.opts = { icao, typeKey, kind, coach, rwy: $('#m-rwy').value, stand: $('#m-stand').value, ap: coach ? coach === 'land' : $('#m-ap').checked, time: $('#m-time').value, wx: $('#m-wx').value, callsign: game.flight?.call };
  if (coach && game.opts.wx === 'live') game.opts.wx = 'calm'; // learn in calm air first
  $('#menu').style.display = 'none'; $('#loading').style.display = 'flex';
  $('#loading-tip').innerHTML = '<b>小贴士</b>' + LOAD_TIPS[Math.floor(Math.random() * LOAD_TIPS.length)];
  const setMsg = t => { $('#loading-msg').textContent = t; };
  const info = world.index.airports.find(a => a.icao === icao);
  // weather
  setMsg('获取天气…');
  const wx = world.weather;
  if (game.opts.wx === 'live' && info.country && info.country !== 'US') {
    // the NWS service only covers the US, and the global METAR service does not allow browser requests
    applyWeather(wx, PRESETS.breezy); wx.source = 'preset'; hud.toast('这个机场没有浏览器能直接读取的实时 METAR，使用预设天气“轻风少云”', 'warn', 6000);
  } else if (game.opts.wx === 'live') {
    const raw = await fetchMetar(icao);
    const m = parseMetar(raw);
    if (m) { applyWeather(wx, m); wx.source = 'METAR'; hud.toast(`实时天气 ${raw}`, 'info', 9000); }
    else { applyWeather(wx, PRESETS.breezy); wx.source = 'preset'; hud.toast('实时天气获取失败，使用“轻风少云”', 'warn'); }
  } else { applyWeather(wx, PRESETS[game.opts.wx]); wx.source = 'preset'; }
  wx.refElevM = info.elevFt * FT;
  // world origin at the airport
  world.rebase(info.lat, info.lon, []);
  setMsg('加载机场数据（FAA NASR + OpenStreetMap）…');
  const apt = await world.loadAirport(icao);
  for (const n of world.nearbyIcaos(info.lat, info.lon, 130)) if (n !== icao) world.loadAirport(n);
  env3d.setClouds(wx.clouds, apt.elevM);
  // aircraft
  const ac = game.ac = new Aircraft(typeKey, world);
  ac.callsign = game.opts.callsign || 'LUMEN 217'; ac.callsignCode = 'LMN' + ac.callsign.split(' ')[1];
  const model = game.model = new AirlinerModel(typeKey, ac.type, 'LUMEN', typeKey === 'A320' ? 'N320LM' : 'N738LM', { player: true });
  scene.add(model.group);
  const f = ac.fdm;
  f.payload = 13500; f.fuel = typeKey === 'A320' ? { L: 3400, C: 1800, R: 3400 } : { L: 3200, C: 2200, R: 3200 }; f.cgMac = 0.27;
  game.simStart = timePreset(game.opts.time, info.lon).getTime(); game.simT = 0;
  let E = game.opts.rwy === 'auto' ? bestRunwayEnd(apt, wx) : apt.ends.get(game.opts.rwy);
  if (coach === 'land' && !E.ils) E = [...apt.ends.values()].find(x => x.ils) || E; // the landing lesson flies the ILS
  game.rwyEnd = E;
  spawn(ac, apt, kind, E);
  cams.setMode('cockpit'); cams.preset('forward'); lookHint();
  // optional modules
  try { const m = await import('./cockpit/cockpit.js'); game.cockpit = new m.Cockpit(game); cams.cabin = { ...game.cockpit.cabin, wallX: game.cockpit.wallX, ceilY: game.cockpit.ceilY }; } catch (e) { console.warn('cockpit', e); }
  try { const m = await import('./atc/atc.js'); game.atc = new m.ATC(game); } catch (e) { console.warn('atc', e); }
  try { const m = await import('./training/lessons.js'); game.lessons = new m.Lessons(game); } catch (e) { console.warn('lessons', e); }
  // wait for terrain + imagery around the field
  setMsg('加载地形与卫星影像（USGS / AWS Terrain）…');
  const t0 = performance.now();
  await new Promise(res => {
    const tick = () => {
      updateCamera(0.016); world.terrain.update(camera.position, world.frame.toGeo(camera.position));
      const geo = f.geo || world.frame.toGeo(f.pos);
      const ok = world.terrain.readyAround(geo.lat, geo.lon) && world.terrain.pending < 12;
      $('#loading-bar').style.width = Math.min(100, (performance.now() - t0) / 120) + '%';
      if (ok || performance.now() - t0 > 14000) res(); else setTimeout(tick, 100);
    };
    tick();
  });
  $('#loading').style.display = 'none';
  game.mode = 'fly';
  if (!coach) hud.toast(kind === 'gate' ? `已在 ${apt.icao} 登机口 ${game.spawnInfo.stand} · 冷舱（全部关闭）。按 C 打开检查单，从“驾驶舱准备”开始。` : kind === 'runway' ? `已在 ${apt.icao} 跑道 ${E.id} 对正。松停留刹车（Shift+B），推力手柄到 ${typeKey === 'A320' ? 'FLX/TOGA' : '起飞推力'}。` : `五边进近 ${apt.icao} 跑道 ${E.id}${E.ils ? '，ILS ' + E.ils.freq.toFixed(2) : ''}。`, 'info', 9000);
  game.lessons?.start?.(kind);
  if (coach) { const m = await import('./training/coach.js'); game.coach = new m.Coach(game, coach); }
}

// ------------------------------------------------------------------ main loop
function updateCamera(dt) {
  const ac = game.ac; if (!ac) return;
  const apt = nearestAirport();
  let towerEye = null;
  if (apt?.towerEye) towerEye = apt.group.localToWorld(apt.towerEye.clone());
  for (const a of world.airports.values()) if (a.towerGroup) a.towerGroup.visible = cams.mode !== 'tower';
  cams.update(dt, {
    fdm: ac.fdm, eye: new THREE.Vector3(...ac.type.eye), up: ac.fdm.up, towerEye, agl: ac.air.hAgl ?? 0,
    groundAt: v => { const g = world.frame.toGeo(v); return world.terrain.elevationAt(g.lat, g.lon) + (v.dot(ac.fdm.up) - g.h); },
    shake: game.shake,
    look: game.paused ? 0 : (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0),
    key: ac.key,
    walk: cams.walk && !game.paused ? {
      f: (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0),
      s: (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0),
      run: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
    } : null,
  });
}
function nearestAirport() {
  const ac = game.ac; if (!ac) return null;
  const a = ac.air; let best = null, bd = 1e9;
  for (const apt of world.airports.values()) { const d = distNm(a.lat ?? apt.lat, a.lon ?? apt.lon, apt.lat, apt.lon); if (d < bd) { bd = d; best = apt; } }
  return best;
}
game.nearestAirport = nearestAirport;

function handleKeys() {
  const ac = game.ac, s = ac.sys.sw, T = ac.type, af = ac.af;
  const evs = input.take().concat(input.gamepadEdges());
  for (const ev of evs) {
    keybar.flash(ev.code);
    if (ev.code === 'KeyH') { keybar.toggleHelp(); continue; }
    if (ev.code === 'Escape' && keybar.helpOpen) { keybar.toggleHelp(false); continue; }
    if (game.cockpit?.onKey?.(ev)) continue;
    if (game.atc?.onKey?.(ev)) continue;
    if (game.lessons?.onKey?.(ev)) continue;
    switch (ev.code) {
      case 'Escape': togglePause(); break;
      case 'Digit1': if (ev.ctrl) { game.rate = 1; hud.toast('模拟速度 1×'); } else setView('cockpit'); break;
      case 'Digit2': if (ev.ctrl) { game.rate = 2; hud.toast('模拟速度 2×'); } else setView('chase'); break;
      case 'Digit3': setView('tower'); break;
      case 'Digit4': if (ev.ctrl) { game.rate = 4; hud.toast('模拟速度 4×'); } else setView('flyby'); break;
      case 'Digit5': setView('atc'); break;
      case 'Digit6': if (cams.mode === 'outside') hud.toast('外观：' + cams.nextExt(), '', 1500); else setView('outside'); break;
      case 'KeyJ': toggleWalk(); break;
      case 'KeyV': if (cams.mode === 'cockpit') hud.toast('视线：' + cams.nextPreset(), '', 1500); else if (cams.mode === 'outside') hud.toast('外观：' + cams.nextExt(), '', 1500); break;
      case 'KeyX': if (cams.mode === 'cockpit') hud.toast('视线：' + cams.glanceBack(), '', 1200); break;
      case 'KeyZ': if (cams.mode === 'cockpit') hud.toast('视线：' + cams.preset('forward'), '', 1200); break;
      case 'KeyY': input.mouseYoke = !input.mouseYoke; hud.toast(input.mouseYoke ? '鼠标操纵杆：开（屏幕中心 = 中立）' : '鼠标操纵杆：关', '', 2500); break;
      case 'KeyG': s.gearLever = s.gearLever === 'DOWN' ? 'UP' : 'DOWN'; hud.toast('起落架手柄 ' + (s.gearLever === 'DOWN' ? '放下 DOWN' : '收上 UP'), '', 1800); break;
      case 'KeyF': {
        const n = T.leverPositions.length - 1;
        s.flapLever = clamp(s.flapLever + (ev.shift ? -1 : 1), 0, n);
        hud.toast('襟翼手柄 ' + T.leverPositions[s.flapLever], '', 1500); break;
      }
      case 'BracketRight': s.flapLever = clamp(s.flapLever + 1, 0, T.leverPositions.length - 1); hud.toast('襟翼手柄 ' + T.leverPositions[s.flapLever], '', 1500); break;
      case 'BracketLeft': s.flapLever = clamp(s.flapLever - 1, 0, T.leverPositions.length - 1); hud.toast('襟翼手柄 ' + T.leverPositions[s.flapLever], '', 1500); break;
      case 'KeyB': if (ev.shift) { s.parkBrake = !s.parkBrake; hud.toast('停留刹车 ' + (s.parkBrake ? 'SET' : 'RELEASED'), '', 1800); } break;
      case 'Period': if (ev.ctrl) { s.parkBrake = !s.parkBrake; hud.toast('停留刹车 ' + (s.parkBrake ? 'SET' : 'RELEASED'), '', 1800); } break;
      case 'Slash':
        if (ev.shift) { s.spoilerArm = !s.spoilerArm; s.speedbrake = 0; hud.toast(s.spoilerArm ? '地面扰流板 预位 ARMED' : '地面扰流板 解除预位', '', 1800); }
        else { s.spoilerArm = false; s.speedbrake = s.speedbrake > 0.1 ? 0 : 1; hud.toast('减速板 ' + (s.speedbrake ? '展开' : '收回'), '', 1500); }
        break;
      case 'KeyP':
        if (ev.shift) { af.toggleAthr(); hud.toast((T.family === 'airbus' ? 'A/THR ' : 'A/T ') + (af.athr ? '接通' : '断开'), '', 1800); }
        else if (af.ap) { af.disconnectAP('驾驶员断开自动驾驶'); } else { af.engageAP(); hud.toast(T.family === 'airbus' ? 'AP1 接通' : 'CMD A 接通', '', 1800); }
        break;
      case 'KeyW': if (ev.shift && !cams.walk) { const r = input.leverStep(ac, 1); if (r?.changed) { game.lessons?.sound?.detent?.(); hud.toast('推力卡位 · ' + r.label, '', 1400); } } break;
      case 'KeyS': if (ev.shift && !cams.walk) { const r = input.leverStep(ac, -1); if (r?.changed) { game.lessons?.sound?.detent?.(); hud.toast('推力卡位 · ' + r.label, '', 1400); } } break;
      case 'KeyL': s.lights.landing = !s.lights.landing; hud.toast('着陆灯 ' + (s.lights.landing ? 'ON' : 'OFF'), '', 1200); break;
    }
  }
}
game.setView = v => setView(v);
function setView(v) {
  if (v === 'atc') { game.atc?.openController?.(); return; }
  game.atc?.closeController?.();
  cams.setMode(v);
  const names = { cockpit: '驾驶舱（第一人称）', chase: '外部追踪（第三人称）', tower: '塔台视角', flyby: '飞越视角', outside: '外观（整架飞机）' };
  if (v === 'outside') { const n = cams.extPreset(cams.ext.idx); hud.toast(`视角：外观 · ${n}　—　V / 6 换机位，拖动环绕，滚轮远近`, '', 3200); }
  else hud.toast('视角：' + names[v], '', 1400);
  game.cockpit?.setVisible?.(v === 'cockpit');
  game.model.group.visible = true;
  if (v === 'cockpit') lookHint();
}
// J: get up and walk round the flight deck / sit back down in the nearer seat
function toggleWalk() {
  if (game.mode === 'atc') return;
  if (cams.mode !== 'cockpit') setView('cockpit');
  const r = cams.toggleWalk(new THREE.Vector3(...game.ac.type.eye));
  if (!r) return;
  game.walking = !!cams.walk;
  const ac = game.ac;
  if (r === 'stand') {
    hud.toast('起身离座：W / S 前后走，A / D 横移，按住 Shift 快走，拖动鼠标环顾；开关照样能点。按 J 坐回最近的座位。', 'info', 6000);
    if (!ac.fdm.onGround && !ac.af.ap) hud.toast('注意：自动驾驶没有接通，离开座位时飞机无人操纵（按 P 接通）', 'warn', 6000);
  } else hud.toast(r === 'fo' ? '坐到右座（副驾驶位）' : '坐回左座（机长位）', '', 1800);
}
// once per page: how to look round the flight deck
function lookHint() {
  if (game.lookHinted) return; game.lookHinted = true;
  setTimeout(() => hud.toast('环顾驾驶舱：在没有开关的地方按住鼠标拖动（左键或右键都行），可以 360° 转头；A / D 键转头，X 回头看驾驶舱门，Z 看回前方，滚轮缩放。', 'info', 9000), 2500);
}
function togglePause() {
  game.paused = !game.paused;
  $('#pause').classList.toggle('show', game.paused);
}
$('#p-resume').onclick = togglePause;
$('#p-menu').onclick = () => location.reload();

let last = performance.now(), fpsT = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.min(0.1, (now - last) / 1000); last = now;
  fpsT += rdt; fpsN++; if (fpsT > 1) { game.fps = fpsN / fpsT; fpsT = 0; fpsN = 0; }
  keybar.update(); keybar.lights(game.coach?.lit?.size ? new Set([...input.allDown(), ...game.coach.lit]) : input.allDown());
  if (game.mode === 'menu' || !game.ac) { renderIdle(rdt); return; }
  const ac = game.ac, f = ac.fdm;
  const dt = game.paused || game.coach?.holdSim ? 0 : rdt * game.rate;
  handleKeys();
  if (dt > 0) {
    input.update(dt, ac);
    if (input.detentHit) { input.detentHit = false; game.lessons?.sound?.detent?.(); }
    game.cockpit?.preStep?.(dt);
    const sub = Math.ceil(dt / 0.034);
    for (let i = 0; i < sub; i++) ac.step(dt / sub, world.env);
    game.simT += dt;
    game.atc?.update?.(dt);
    game.lessons?.update?.(dt);
    game.coach?.update?.(dt);
    if (f.crashed && !game.crashShown) { game.crashShown = true; hud.toast('💥 ' + f.crashed + ' — 按 Esc 重新开始', 'bad', 15000); }
  }
  // cockpit camera shake: touchdown impact jolt + subtle high-speed runway rumble
  game.shake.set(0, 0, 0);
  if (!game.paused && !game.coach?.holdSim) {
    if (tdShake.t > 0) {
      tdShake.t = Math.max(0, tdShake.t - rdt); tdShake.phase += rdt * 42;
      const env = (tdShake.t / 0.55) ** 1.6 * tdShake.amp;
      game.shake.y -= Math.sin(tdShake.phase) * env;
      game.shake.x += Math.cos(tdShake.phase * 0.73) * env * 0.4;
    }
    const gs = ac.air.gs || 0;
    if (f.onGround && gs > 35 && !f.crashed) {
      const k = clamp((gs - 35) / 110, 0, 1) * 0.0045;
      const t = now * 0.045;
      game.shake.y += (Math.sin(t) * 0.6 + Math.sin(t * 2.3) * 0.4) * k;
      game.shake.x += Math.cos(t * 1.4) * k * 0.45;
    }
  }
  game.lessons?.frame?.(rdt);
  game.coach?.frame?.(rdt);
  // floating origin
  if (f.pos.lengthSq() > 25000 * 25000) {
    const g = world.frame.toGeo(f.pos);
    world.rebase(g.lat, g.lon, [
      (old, nf, qRel) => { const e = old.localToEcef(f.pos); nf.ecefToLocal(e, f.pos); f.vel.applyQuaternion(qRel); f.q.premultiply(qRel); f.up.applyQuaternion(qRel); },
      (old, nf) => cams.rebase(old, nf),
      (old, nf, qRel) => game.atc?.rebase?.(old, nf, qRel),
      (old, nf, qRel) => game.model?.rebaseSmoke?.(old, nf, qRel),
    ]);
  }
  // model
  const m = game.model;
  m.group.position.copy(f.pos); m.group.quaternion.copy(f.q);
  const night = env3d.night;
  m.update({ elev: f.elev, ail: f.ail, rud: f.rud, ih: f.ih, flapDeg: f.flapDeg, slatDeg: f.slatDeg, spoilL: f.spoilL, spoilR: f.spoilR, gear: f.gear, strokes: f.strokes,
    steer: f.steer ?? 0, gs: (ac.air.gs || 0) * KT, onGround: f.onGround, n1: f.engines.map(e => e.n1), rev: f.engines.map(e => e.reverser), lights: ac.sys.sw.lights, night },
  rdt, renderer.domElement.height / (2 * Math.tan(camera.fov * D2R / 2)) / renderer.getPixelRatio());
  updateCamera(rdt);
  const camGeo = world.frame.toGeo(camera.position);
  world.terrain.update(camera.position, camGeo);
  const date = new Date(game.simStart + game.simT * 1000);
  const groundM = world.terrain.elevationAt(camGeo.lat, camGeo.lon);
  const envOut = env3d.update(camera.position, camGeo, f.up, world.weather, date, rdt, groundM, f.pos);
  updateEnvMap(rdt);
  // airfield lights
  const scale = renderer.domElement.height / (2 * Math.tan(camera.fov * D2R / 2)) / renderer.getPixelRatio();
  for (const apt of world.airports.values()) {
    const u = apt.lightMat.uniforms;
    u.uTime.value = performance.now() / 1000; u.uNight.value = envOut.night; u.uVis.value = Math.min(world.weather.visM, envOut.inCloud > 0.5 ? 60 : 1e9); u.uScale.value = scale;
    apt.group.worldToLocal(u.uCam.value.copy(camera.position));
    u.uBright.value = 1;
    for (const s of apt.socks || []) { const w = world.weather; s.rotation.y = -(w.windDir + 180) * D2R; s.rotation.x = -(1 - clamp(w.windKt / 15, 0, 1)) * 1.2; }
  }
  game.cockpit?.update?.(rdt);
  hud.update(rdt, game);
  game.atc?.render?.(rdt);
  if (game.mode === 'atc' && game.atc?.controllerOnly) { game.atc.drawController(); return; }
  renderer.render(scene, camera);
}
function updateEnvMap(dt) {
  envT += dt;
  if (envT < 6) return; envT = 0;
  if (!envSky) { envSky = new env3d.sky.constructor(); envSky.scale.setScalar(100); envScene.add(envSky); envScene.add(new THREE.HemisphereLight(0x8899aa, 0x443322, 0.3)); }
  const u = env3d.sky.material.uniforms, v = envSky.material.uniforms;
  for (const k of ['sunPosition', 'turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) { if (v[k].value?.copy) v[k].value.copy(u[k].value); else v[k].value = u[k].value; }
  const old = scene.environment;
  scene.environment = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
  scene.environmentIntensity = 0.25 + 0.5 * (1 - env3d.night);
  old?.dispose?.();
}
function renderIdle(dt) {
  // slow orbit of the field on the menu
  renderer.setClearColor(0x0b1220); renderer.clear();
}

// keys along the bottom of the screen (and the full list, H)
const keybar = game.keybar = new KeyBar(game);
buildMenu();
requestAnimationFrame(frame);
