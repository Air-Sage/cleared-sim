// Every clickable control of the flight deck, per panel, with what it does in Chinese.
// Panels are drawn on canvases in millimetres; (x, y) is the control's top-left corner on its panel.
import * as THREE from 'three';
import { draw, COL } from './kit.js';
import { clamp, wrap360 } from '../geo.js';
import { A320_LEVER } from '../aircraft/controls.js';

const fmtFreq = f => f.toFixed(f * 1000 % 10 ? 3 : 2);

export function buildControls(ck) {
  const { BLUE, GREEN, AMBER, WHITE, RED } = COL;
  const g = ck.g, ac = ck.ac, s = ac.sys.sw, af = ac.af, T = ac.type, f = ac.fdm, inp = ac.input, A = ck.airbus;
  const toast = (t, k = '', ms = 1400) => g.hud.toast(t, k, ms);
  ck.altStep = 100;
  g.minimums = g.minimums ?? 200;
  s.lsOn = s.lsOn ?? true;
  s.fireHandle = s.fireHandle ?? [false, false];
  s.dome = s.dome ?? 'OFF';

  // ---------- generic builders ----------
  const add = (P, c) => P.add(Object.assign({ w: 30, h: 18 }, c));
  // Airbus push-button: on() -> pressed-in state; lights: onTxt/offTxt
  const pb = (P, o) => add(P, {
    draw: draw.pb, hint: '左键：按下 / 松开',
    state: () => {
      const on = o.on(), fault = o.fault?.();
      const st = {};
      if (fault) st.top = ['FAULT', AMBER];
      if (o.avail?.()) st.top = [o.availTxt || 'AVAIL', GREEN];
      if (o.lightsOn) { if (on) st.bot = [o.lightsOn, o.onCol || BLUE]; }
      else if (!on) st.bot = [o.offTxt || 'OFF', WHITE];
      if (o.bar && on) st.bar = GREEN;
      return st;
    },
    click: () => o.toggle(),
    ...o,
  });
  // selector / toggle with named positions; get() returns index, set(i)
  const sel = (P, o) => add(P, {
    draw: draw.sel, w: o.w || 44, h: o.h || 40, style: o.style || 'rot', positions: o.positions,
    index: () => o.get(),
    hint: o.positions.length === 2 ? '左键：切换' : '左键：下一档 · 右键：上一档 · 滚轮：转动',
    click: btn => { const n = o.positions.length; if (n === 2) o.set(1 - o.get()); else o.set(clamp(o.get() + (btn === 2 ? -1 : 1), 0, n - 1)); },
    wheel: d => o.set(clamp(o.get() + (o.style === 'toggle' ? -d : d), 0, o.positions.length - 1)),
    ...o,
  });
  const knob = (P, o) => add(P, { draw: draw.knob, airbus: A, w: o.w || 70, h: o.h || 74, hint: o.hint || '滚轮：调值（Shift 大步）· 左键：按入 · 右键：拉出', ...o });
  const btn = (P, o) => add(P, { draw: draw.btn, w: o.w || 34, h: o.h || 20, hint: '左键：按压', ...o });
  const lamp = (P, o) => add(P, { draw: draw.lamp, ...o });
  const screen = (P, o) => add(P, { draw: draw.screen, ...o });
  const group = (P, t, x, y, w, h) => P.decor.push(x2 => draw.group(x2, t, x, y, w, h));
  const text = (P, t, x, y, size = 7, col = WHITE) => P.decor.push(x2 => draw.label(x2, t, x, y, size, col));

  // ---------- 3-D levers on a panel ----------
  // stops: [{n: name, v: value, a: angle deg (+ = forward)}]; strip hotspot from y0..y1 on the panel
  const lever3d = (P, o) => {
    const { x, y0, y1, yPiv, R = 0.2, lift = 0.07, stops, getV, setV, knobGeo } = o;
    const piv = new THREE.Group(); piv.position.copy(P.at(x, yPiv, new THREE.Vector3(), -lift)); piv.quaternion.copy(P.mesh.quaternion);
    const rot = new THREE.Group(); piv.add(rot);
    const len = R + lift;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(o.armW || 0.014, 0.012, len), ck.leverMat); arm.position.z = len / 2; rot.add(arm);
    const kn = knobGeo ? knobGeo() : new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.03), ck.knobMat);
    kn.position.z = len; rot.add(kn);
    ck.group.add(piv);
    const vToA = v => { for (let i = 0; i < stops.length - 1; i++) { const a = stops[i], b = stops[i + 1]; if (v <= b.v || i === stops.length - 2) return a.a + (b.a - a.a) * clamp((v - a.v) / (b.v - a.v), 0, 1); } return stops[0].a; };
    const aToV = an => { for (let i = 0; i < stops.length - 1; i++) { const a = stops[i], b = stops[i + 1]; if (an <= b.a || i === stops.length - 2) return a.v + (b.v - a.v) * clamp((an - a.a) / (b.a - a.a), 0, 1); } return stops[0].v; };
    // canvas y (mm) where the knob sits for an angle, as seen straight down the panel normal
    const yOf = an => yPiv - Math.sin(an * Math.PI / 180) * len * 1000;
    const c = add(P, {
      draw: draw.handle, x: x - 16, y: Math.min(y0, y1), w: 32, h: Math.abs(y1 - y0),
      marks: stops.filter(s2 => s2.n).map(s2 => [s2.n, (yOf(s2.a) - Math.min(y0, y1)) / Math.abs(y1 - y0)]),
      hint: o.hint || '拖动 / 滚轮：移动手柄 · 点击刻度：直接放到该位置',
      wheel: d => { setV(o.discrete ? clamp(Math.round(getV()) + (o.wheelSign || 1) * d, stops[0].v, stops[stops.length - 1].v) : clamp(getV() + d * (o.wheelStep || 0.04), stops[0].v, stops[stops.length - 1].v)); },
      click: btn2 => {
        if (btn2 === 2 && o.rightClick) { o.rightClick(); return; }
        const py = ck.hitPos ? ck.hitPos.py : (y0 + y1) / 2;
        const an = Math.asin(clamp((yPiv - py) / (len * 1000), -1, 1)) * 180 / Math.PI;
        let v = aToV(an);
        if (o.discrete) v = Math.round(v);
        else for (const s2 of stops) if (s2.n && Math.abs(vToA(s2.v) - an) < 4) v = s2.v;
        setV(v);
      },
      drag: dy => { // dy: pixels dragged upward on screen (= lever forward)
        const an = vToA(c._dragV0) + dy * 0.25;
        let v = aToV(an); if (o.discrete) v = Math.round(v); else for (const s2 of stops) if (s2.n && Math.abs(s2.a - an) < 1.2) v = s2.v;
        setV(v);
      },
      dragStart: () => { c._dragV0 = getV(); },
      id: o.id, name: o.name, tip: o.tip, // so lessons can find, highlight and aim at the lever
      ...o.ctl,
    });
    kn.userData.ctrl = c; ck.levers.push({ hit: kn, update: () => { rot.rotation.x = -vToA(getV()) * Math.PI / 180; } });
    return c;
  };

  // =====================================================================================
  // GLARESHIELD: FCU (A320) / MCP (737) + EFIS control panels
  // =====================================================================================
  const F = ck.fcu, FH = F.hMM;
  const KY = 22, KH = FH - KY - 8;
  // master warning / caution (both sides)
  for (const side of [0, 1]) {
    const x0 = side ? F.wMM - 40 : 6;
    lamp(F, { id: 'mw' + side, name: '主警告灯 MASTER WARN', label: 'MASTER WARN', lsize: 4.6, x: x0, y: 16, w: 34, h: 26,
      tip: '红色主警告：有需要立即处置的情况（如发动机火警、失速）。按压可熄灭灯和警告音。', state: () => (ac.sys.masterWarning.length && Math.floor(performance.now() / 400) % 2 ? [1, RED] : null),
      click: () => { ck.warnAck = ac.sys.masterWarning.join(); } });
    lamp(F, { id: 'mc' + side, name: '主告诫灯 MASTER CAUT', label: 'MASTER CAUT', lsize: 4.6, x: x0, y: 50, w: 34, h: 26,
      tip: '琥珀色主告诫：系统异常，需要注意并按 ECAM / EICAS 处理。按压可熄灭。', state: () => (ac.sys.masterCaution.length && ck.cautAck !== ac.sys.masterCaution.join() ? [1, AMBER] : null),
      click: () => { ck.cautAck = ac.sys.masterCaution.join(); } });
  }
  // EFIS control panels (left and right share the same settings)
  const efis = (x0, side) => {
    group(F, side ? 'EFIS 2' : 'EFIS 1', x0, 8, 340, FH - 14);
    const baroTxt = () => s.baro.std ? 'STD' : s.baro.unitHg ? (s.baro.hpa * 0.02953).toFixed(2) : Math.round(s.baro.hpa) + '';
    knob(F, { id: 'baro' + side, name: '气压基准旋钮 BARO', label: 'BARO', x: x0 + 8, y: KY, w: 70, h: KH, text: baroTxt,
      tip: '设置高度表气压基准。离场前和进近时调到塔台/ATIS 给出的 QNH；过渡高度（美国 18000 ft）以上选标准气压 STD（29.92 inHg / 1013 hPa）。',
      hint: '滚轮：调气压 · 左键：STD 开/关 · 右键：inHg / hPa',
      wheel: (d, sh) => { if (s.baro.std) return; s.baro.hpa = clamp(s.baro.hpa + d * (s.baro.unitHg ? 0.3386 * (sh ? 10 : 1) : sh ? 10 : 1), 940, 1060); if (s.baro.unitHg) s.baro.hpa = Math.round(s.baro.hpa * 0.02953 * 100) / 100 / 0.02953; },
      click: b => { if (b === 2) s.baro.unitHg = !s.baro.unitHg; else { s.baro.std = !s.baro.std; toast(s.baro.std ? '气压基准：STD' : '气压基准：QNH ' + baroTxt()); } } });
    if (A) {
      pb(F, { id: 'fd' + side, name: '飞行指引 FD', label: 'FD', x: x0 + 92, y: KY + 6, w: 28, h: 20, lightsOn: '▬', onCol: GREEN, tip: '飞行指引仪：在 PFD 上显示绿色指引杆，告诉你该怎么带杆来跟随自动飞行模式。', on: () => af.fd, toggle: () => { af.fd = !af.fd; } });
      pb(F, { id: 'ls' + side, name: '着陆系统显示 LS', label: 'LS', x: x0 + 128, y: KY + 6, w: 28, h: 20, lightsOn: '▬', onCol: GREEN, tip: '在 PFD 上显示 ILS 航向道/下滑道偏离刻度。ILS 进近时必须打开。', on: () => s.lsOn, toggle: () => { s.lsOn = !s.lsOn; } });
    } else {
      knob(F, { id: 'mins' + side, name: '最低标准 MINS', label: 'MINS', x: x0 + 86, y: KY, w: 70, h: KH, text: () => 'RA ' + g.minimums,
        tip: '决断高度（无线电高度）。进近到这个高度时必须看见跑道，否则复飞。CAT I ILS 一般为 200 ft。', wheel: (d, sh) => { g.minimums = clamp(g.minimums + d * (sh ? 100 : 10), 0, 1000); }, click: () => {} });
    }
    const modes = ['LS', 'VOR', 'NAV', 'ARC', 'PLAN'];
    const modesB = ['APP', 'VOR', 'MAP', 'PLN'];
    const ml = A ? modes : modesB;
    sel(F, { id: 'ndmode' + side, name: '导航显示模式 ND MODE', label: 'MODE', x: x0 + 168, y: KY + 4, w: 74, h: KH - 4, positions: ml,
      tip: '导航显示器的显示方式：ARC/MAP 为前方扇形地图；LS/APP、VOR 为罗盘玫瑰并显示 ILS/VOR 偏离；PLAN 为北向上的航路图。',
      get: () => { const m = ck.nd.mode, v = ck.nd.view || (m === 'ARC' ? (A ? 'ARC' : 'MAP') : (A ? 'NAV' : 'MAP')); return Math.max(0, ml.indexOf(v)); },
      set: i => { const v = ml[i]; ck.nd.view = v; ck.nd.mode = (v === 'ARC' || v === 'MAP') ? 'ARC' : 'ROSE'; ck.nd.vor = v === 'VOR' || v === 'LS' || v === 'APP'; ck.nd.plan = v === 'PLAN' || v === 'PLN'; } });
    const rng = [10, 20, 40, 80, 160, 320];
    sel(F, { id: 'ndrng' + side, name: '导航显示范围 RANGE', label: 'RANGE NM', x: x0 + 252, y: KY + 4, w: 74, h: KH - 4, positions: rng.map(String),
      tip: '导航显示器的地图范围（海里）。滑行和进近用 10/20，巡航用 80–320。', get: () => Math.max(0, rng.indexOf(ck.nd.range)), set: i => { ck.nd.range = rng[i]; } });
  };
  efis(50, 0); efis(F.wMM - 50 - 340, 1);

  const fx0 = 410;
  if (A) {
    group(F, 'FCU 飞行控制组件', fx0, 8, 720, FH - 14);
    knob(F, { id: 'spd', name: '速度旋钮 SPD/MACH', label: af.fcu.useMach ? 'MACH' : 'SPD', x: fx0 + 10, y: KY, w: 78, h: KH,
      text: () => af.fcu.spdManaged ? '---' : af.fcu.useMach ? af.fcu.mach.toFixed(2) : Math.round(af.fcu.spd) + '', dot: () => af.fcu.spdManaged,
      tip: '目标速度。按入 = 管理速度（由飞行管理计算机按阶段给速度，窗口显示 --- 和圆点）；拉出 = 选择速度（用旋钮设的值）。',
      wheel: (d, sh) => { if (af.fcu.spdManaged) { af.fcu.spdManaged = false; } if (af.fcu.useMach) af.fcu.mach = clamp(af.fcu.mach + d * (sh ? 0.05 : 0.01), 0.3, 0.82); else af.fcu.spd = clamp(Math.round(af.fcu.spd) + d * (sh ? 10 : 1), 100, 399); },
      click: b => { if (b === 2) { af.fcu.spdManaged = false; af.fcu.spd = Math.round(ac.air.ias || af.fcu.spd); toast('选择速度 ' + af.fcu.spd); } else { af.fcu.spdManaged = true; toast('管理速度'); } } });
    pb(F, { id: 'loc', name: '航向道 LOC', label: 'LOC', x: fx0 + 98, y: KY + 8, w: 30, h: 20, lightsOn: '▬', onCol: GREEN, tip: '预位只截获 ILS 航向道（左右引导），不截获下滑道。', on: () => af.latArm === 'LOC' || af.lat === 'LOC', toggle: () => af.pushLoc() });
    knob(F, { id: 'hdg', name: '航向旋钮 HDG', label: 'HDG', x: fx0 + 138, y: KY, w: 78, h: KH,
      text: () => af.lat === 'NAV' || af.latArm === 'NAV' ? '---' : String(Math.round(af.fcu.hdg) % 360 || 360).padStart(3, '0'), dot: () => af.lat === 'NAV' || af.latArm === 'NAV',
      tip: '目标航向（磁）。转动旋钮预选，拉出 = 选择航向模式 HDG（管制员给“fly heading…”时用）；按入 = 管理导航 NAV（沿飞行计划航路飞）。',
      wheel: (d, sh) => { af.fcu.hdg = wrap360(Math.round(af.fcu.hdg) + d * (sh ? 10 : 1)); },
      click: b => { if (b === 2) { af.pushHdg(); toast('HDG ' + Math.round(af.fcu.hdg)); } else af.pushNav(); } });
    pb(F, { id: 'ap1', name: '自动驾驶 AP1', label: 'AP1', x: fx0 + 228, y: KY + 2, w: 34, h: 22, lightsOn: '▬', onCol: GREEN, tip: '接通/断开 1 号自动驾驶。离地 100 ft 以上才能接通。正常断开用侧杆上的红色按钮（键盘 P）。',
      on: () => af.ap, toggle: () => { if (af.ap) af.disconnectAP('AP OFF'); else af.engageAP(); } });
    pb(F, { id: 'ap2', name: '自动驾驶 AP2', label: 'AP2', x: fx0 + 270, y: KY + 2, w: 34, h: 22, lightsOn: '▬', onCol: GREEN, tip: '2 号自动驾驶（本模拟中与 AP1 相同）。', on: () => false, toggle: () => { if (af.ap) af.disconnectAP('AP OFF'); else af.engageAP(); } });
    pb(F, { id: 'athr', name: '自动推力 A/THR', label: 'A/THR', x: fx0 + 249, y: KY + 36, w: 34, h: 22, lightsOn: '▬', onCol: GREEN, tip: 'A320 自动推力：手柄放在 CL 卡位时自动调节推力保持目标速度。起飞后到减推力高度把手柄收到 CL 即激活。',
      on: () => af.athr || af.athrArmed, toggle: () => af.toggleAthr() });
    knob(F, { id: 'alt', name: '高度旋钮 ALT', label: 'ALT', x: fx0 + 318, y: KY, w: 96, h: KH, text: () => String(Math.round(af.fcu.alt)).padStart(5, '0'),
      tip: '目标高度（管制许可的高度）。拉出 = 开放爬升/下降 OP CLB/OP DES（推力固定、用俯仰保持速度）；按入 = 管理爬升（本模拟简化为同样效果）。到达目标高度自动改平。',
      wheel: (d, sh) => { af.fcu.alt = clamp(Math.round(af.fcu.alt / ck.altStep) * ck.altStep + d * (sh ? 1000 : ck.altStep), 100, 41000); },
      click: () => { if (f.onGround) { toast('先起飞再选择爬升模式'); return; } af.pullAlt(); toast(af.vert === 'OP CLB' ? '开放爬升 OP CLB' : '开放下降 OP DES'); } });
    sel(F, { id: 'altstep', name: '高度步长 100/1000', label: 'STEP', x: fx0 + 420, y: KY + 4, w: 40, h: 40, positions: ['100', '1000'], tip: '高度旋钮每格改变 100 或 1000 ft。', get: () => ck.altStep === 1000 ? 1 : 0, set: i => { ck.altStep = i ? 1000 : 100; } });
    pb(F, { id: 'appr', name: '进近 APPR', label: 'APPR', x: fx0 + 470, y: KY + 8, w: 34, h: 22, lightsOn: '▬', onCol: GREEN, tip: '预位 ILS 进近：同时截获航向道和下滑道，可自动着陆。在 ATC 许可 ILS 进近后按压。',
      on: () => af.vertArm === 'G/S' || af.vert === 'G/S' || af.vert === 'FLARE', toggle: () => af.pushAppr() });
    knob(F, { id: 'vs', name: '升降速度旋钮 V/S', label: 'V/S', x: fx0 + 516, y: KY, w: 84, h: KH, text: () => af.vert === 'V/S' ? (af.fcu.vs >= 0 ? '+' : '−') + String(Math.abs(Math.round(af.fcu.vs / 100))).padStart(2, '0') + 'oo' : '-----',
      tip: '升降速度（英尺/分）。拉出 = 以当前升降率接通 V/S 模式，转动调整；按入 = 立即改平（V/S 0）。', hint: '滚轮：±100 fpm · 右键：拉出接通 · 左键：按入改平',
      wheel: (d, sh) => { if (af.vert !== 'V/S') af.pushVs(); af.fcu.vs = clamp(af.fcu.vs + d * (sh ? 500 : 100), -6000, 6000); },
      click: b => { if (b === 2) { af.pushVs(); } else { af.vert = 'V/S'; af.fcu.vs = 0; } } });
    pb(F, { id: 'exped', name: '快速 EXPED', label: 'EXPED', x: fx0 + 612, y: KY + 8, w: 34, h: 22, lightsOn: '▬', onCol: GREEN, tip: '快速爬升/下降（本模拟不使用）。', on: () => false, toggle: () => toast('EXPED 在本模拟中不使用') });
    screen(F, { id: 'fcuinfo', name: 'FCU 状态', x: fx0 + 652, y: KY + 2, w: 60, h: 34, tsize: 6, text: () => [[af.fcu.useMach ? 'MACH' : 'SPD', '#ffb347'], ['HDG ' + (af.lat || '--'), '#ffb347']], tip: '当前速度显示单位与横向模式。' });
  } else {
    // Boeing MCP
    group(F, 'MCP 模式控制板', fx0, 8, 720, FH - 14);
    const crs = (id, x, side) => knob(F, { id, name: (side ? '副驾驶' : '机长') + '航道旋钮 COURSE', label: 'COURSE', x, y: KY, w: 52, h: KH, text: () => String(Math.round(s.nav1.crs) % 360 || 360).padStart(3, '0'),
      tip: '设置 VOR/ILS 的航道（跑道的最终进近航向）。ILS 进近前设成跑道航向。', hint: '滚轮：±1°（Shift ±10°）', wheel: (d, sh) => { s.nav1.crs = wrap360(Math.round(s.nav1.crs) + d * (sh ? 10 : 1)); }, click: () => {} });
    crs('crs1', fx0 + 6, 0);
    sel(F, { id: 'fdsw', name: '飞行指引开关 F/D', label: 'F/D', style: 'toggle', x: fx0 + 62, y: KY + 2, w: 30, h: KH - 4, positions: ['ON', 'OFF'], tip: '飞行指引仪：在 PFD 上显示品红色指引杆。', get: () => (af.fd ? 0 : 1), set: i => { af.fd = i === 0; } });
    sel(F, { id: 'atarm', name: '自动油门预位 A/T ARM', label: 'A/T', style: 'toggle', x: fx0 + 94, y: KY + 2, w: 30, h: KH - 4, positions: ['ARM', 'OFF'], tip: '自动油门预位电门。起飞前放到 ARM；关掉会断开自动油门。',
      get: () => (af.atArmSw === false ? 1 : 0), set: i => { af.atArmSw = i === 0; if (!af.atArmSw) { af.athr = false; af.thr = ''; af.athrArmed = false; } else af.athrArmed = true; } });
    btn(F, { id: 'n1', label: 'N1', x: fx0 + 128, y: KY + 30, tip: 'N1 模式：自动油门保持爬升推力（用于爬升）。', on: () => af.athr && (af.thr === 'THR CLB' || af.thr === 'N1'), click: () => { if (af.atArmSw === false) return toast('先把 A/T 电门放到 ARM'); af.athr = true; af.thr = 'THR CLB'; } });
    btn(F, { id: 'speed', label: 'SPEED', x: fx0 + 166, y: KY + 30, tip: 'SPEED 模式：自动油门保持 IAS/MACH 窗口的速度。', on: () => af.athr && (af.thr === 'SPEED' || af.thr === 'MACH'), click: () => { if (af.atArmSw === false) return toast('先把 A/T 电门放到 ARM'); af.athr = true; af.thr = 'SPEED'; } });
    knob(F, { id: 'spd', name: '速度窗 IAS/MACH', label: 'IAS/MACH', x: fx0 + 204, y: KY, w: 66, h: KH, text: () => af.fcu.useMach ? af.fcu.mach.toFixed(3).slice(1) : Math.round(af.fcu.spd) + '',
      tip: '目标速度。自动油门 SPEED 模式或 LVL CHG 爬升/下降时保持这个速度。', hint: '滚轮：±1 kt（Shift ±10）',
      wheel: (d, sh) => { af.fcu.spdManaged = false; if (af.fcu.useMach) af.fcu.mach = clamp(af.fcu.mach + d * (sh ? 0.05 : 0.01), 0.3, 0.82); else af.fcu.spd = clamp(Math.round(af.fcu.spd) + d * (sh ? 10 : 1), 100, 399); }, click: () => { af.fcu.useMach = !af.fcu.useMach; } });
    btn(F, { id: 'lvlchg', label: 'LVL CHG', x: fx0 + 276, y: KY + 30, w: 38, tip: '高度层改变：油门给爬升（或慢车）推力，用俯仰保持速度，飞到高度窗的高度后改平。最常用的爬升/下降方式。', on: () => af.vert === 'OP CLB' || af.vert === 'OP DES', click: () => { if (f.onGround) return toast('先起飞'); af.pullAlt(); } });
    knob(F, { id: 'hdg', name: '航向窗 HEADING', label: 'HEADING', x: fx0 + 320, y: KY, w: 66, h: KH, text: () => String(Math.round(af.fcu.hdg) % 360 || 360).padStart(3, '0'),
      tip: '目标航向（磁）。按 HDG SEL 后飞机转向这个航向。', hint: '滚轮：±1°（Shift ±10°）', wheel: (d, sh) => { af.fcu.hdg = wrap360(Math.round(af.fcu.hdg) + d * (sh ? 10 : 1)); }, click: () => af.pushHdg() });
    btn(F, { id: 'hdgsel', label: 'HDG SEL', x: fx0 + 392, y: KY + 4, w: 38, tip: '航向选择：按航向窗的航向飞。', on: () => af.lat === 'HDG', click: () => af.pushHdg() });
    btn(F, { id: 'lnav', label: 'LNAV', x: fx0 + 392, y: KY + 30, w: 38, tip: '水平导航：沿飞行管理计算机里的航路飞。', on: () => af.lat === 'NAV' || af.latArm === 'NAV', click: () => af.pushNav() });
    btn(F, { id: 'vorloc', label: 'VOR/LOC', x: fx0 + 436, y: KY + 4, w: 38, tip: '截获 VOR 径向线或 ILS 航向道（只有左右引导）。', on: () => af.lat === 'LOC' || af.latArm === 'LOC', click: () => af.pushLoc() });
    btn(F, { id: 'app', label: 'APP', x: fx0 + 436, y: KY + 30, w: 38, tip: '进近模式：预位截获 ILS 航向道和下滑道。', on: () => af.vertArm === 'G/S' || af.vert === 'G/S' || af.vert === 'FLARE', click: () => af.pushAppr() });
    knob(F, { id: 'alt', name: '高度窗 ALTITUDE', label: 'ALTITUDE', x: fx0 + 480, y: KY, w: 76, h: KH, text: () => String(Math.round(af.fcu.alt)),
      tip: '目标高度——永远设成管制员许可的高度。', hint: '滚轮：±100 ft（Shift ±1000）', wheel: (d, sh) => { af.fcu.alt = clamp(Math.round(af.fcu.alt / 100) * 100 + d * (sh ? 1000 : 100), 0, 41000); }, click: () => {} });
    btn(F, { id: 'althold', label: 'ALT HLD', x: fx0 + 562, y: KY + 30, w: 38, tip: '高度保持：保持当前高度。', on: () => af.vert === 'ALT' || af.vert === 'ALT*', click: () => af.pushAlt() });
    knob(F, { id: 'vs', name: '升降速度 V/S', label: 'VERT SPEED', x: fx0 + 606, y: KY, w: 60, h: KH, text: () => af.vert === 'V/S' ? (af.fcu.vs > 0 ? '+' : '') + Math.round(af.fcu.vs) : '',
      tip: '升降速度模式：以窗口的英尺/分爬升或下降。', hint: '滚轮：±100 fpm · 左键：V/S 模式', wheel: (d, sh) => { if (af.vert !== 'V/S') af.pushVs(); af.fcu.vs = clamp(af.fcu.vs + d * (sh ? 500 : 100), -6000, 6000); }, click: () => af.pushVs() });
    btn(F, { id: 'cmda', label: 'CMD A', x: fx0 + 672, y: KY + 4, w: 40, tip: '接通 A 自动驾驶（离地 100 ft 以上）。再按断开；正常断开用驾驶盘上的按钮（键盘 P）。', on: () => af.ap, click: () => { if (af.ap) af.disconnectAP('AUTOPILOT OFF'); else af.engageAP(); } });
    btn(F, { id: 'cmdb', label: 'CMD B', x: fx0 + 672, y: KY + 30, w: 40, tip: 'B 自动驾驶（本模拟与 A 相同）。', on: () => false, click: () => { if (af.ap) af.disconnectAP('AUTOPILOT OFF'); else af.engageAP(); } });
  }

  // =====================================================================================
  // MAIN PANEL (below the displays): gear, autobrake, standby instruments, clock
  // =====================================================================================
  const M = ck.main, mc = M.wMM / 2;
  const gx = mc + 300;
  group(M, 'L/G 起落架', gx - 30, 372, 140, 258);
  lever3d(M, { id: 'gear', name: '起落架手柄 GEAR', label: '', x: gx, y0: 400, y1: 600, yPiv: 500, R: 0.08, lift: 0.02, armW: 0.012,
    stops: [{ n: 'DOWN', v: 0, a: -55 }, { n: 'UP', v: 1, a: 55 }], discrete: true,
    knobGeo: () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 16).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5 })); return m; },
    getV: () => (s.gearLever === 'UP' ? 1 : 0), setV: v => { const nv = v > 0.5 ? 'UP' : 'DOWN'; if (nv !== s.gearLever) { s.gearLever = nv; toast('起落架手柄 ' + (nv === 'UP' ? '收上 UP' : '放下 DOWN')); } },
    ctl: { name: '起落架手柄 GEAR', tip: '轮子形状的手柄。起飞后确认正爬升率（"positive rate"）再收起落架；进近时约 2000 ft 以下、速度合适时放下。', hint: '点击：收 / 放' } });
  const gearLt = (k, i, xx) => lamp(M, { id: 'gl' + k, name: '起落架指示灯', label: k, lsize: 5, x: xx, y: 385, w: 26, h: 16,
    tip: '绿色 = 该起落架放下并锁好；红色 = 正在收放（未锁定）；不亮 = 收上锁好。', state: () => { const gp = f.gear; return gp > 0.99 ? [1, '#35e06a'] : gp > 0.01 ? [1, '#ff4b3a'] : null; } });
  gearLt('L', 0, gx + 26); gearLt('N', 1, gx + 54); gearLt('R', 2, gx + 82);
  // autobrake
  if (A) {
    group(M, 'AUTO BRK 自动刹车', gx + 130, 372, 150, 80);
    ['LO', 'MED', 'MAX'].forEach((m, i) => pb(M, { id: 'ab' + m, name: '自动刹车 ' + m, label: m, x: gx + 140 + i * 46, y: 392, w: 36, h: 26, lightsOn: 'ON', onCol: GREEN, availTxt: 'DECEL',
      tip: m === 'MAX' ? '起飞时选 MAX：中断起飞时自动最大刹车。' : '着陆前选择：接地后扰流板打开时自动按设定减速度刹车。干跑道一般用 LO。',
      on: () => s.autobrake === m, avail: () => s.autobrake === m && ac.laws.autoBrakeActive, toggle: () => { s.autobrake = s.autobrake === m ? 'OFF' : m; } }));
  } else {
    sel(M, { id: 'autobrake', name: '自动刹车选择 AUTO BRAKE', label: 'AUTO BRAKE', x: gx + 150, y: 385, w: 90, h: 70, positions: ['RTO', 'OFF', '1', '2', '3', 'MAX'],
      tip: 'RTO 用于起飞（中断起飞时自动最大刹车）；着陆前选 1–3（越大减速越猛），湿跑道或短跑道用 3 或 MAX。',
      get: () => Math.max(0, ['RTO', 'OFF', '1', '2', '3', 'MAX'].indexOf(s.autobrake)), set: i => { s.autobrake = ['RTO', 'OFF', '1', '2', '3', 'MAX'][i]; } });
  }
  // brake / park brake indicator + chrono
  screen(M, { id: 'brkind', name: '刹车压力 / 停留刹车', label: 'BRAKES', x: gx + 150, y: 482, w: 100, h: 40, tsize: 7,
    text: () => [[s.parkBrake ? 'PARK BRK SET' : 'PARK BRK OFF', s.parkBrake ? '#ff6b4a' : '#7ee08a'], ['ACCU ' + (ac.sys.hyd > 1500 ? '3000' : '1000') + ' PSI', '#ffb347']], tip: '停留刹车状态和刹车蓄压器压力。' });
  const cx0 = mc - 980;
  screen(M, { id: 'clock', name: '时钟 CLOCK', label: 'UTC', x: cx0, y: 360, w: 90, h: 34, tsize: 11, text: () => { const d = new Date(g.simStart + g.simT * 1000); return [[d.toISOString().slice(11, 19), '#9cf']]; }, tip: '协调世界时 UTC——航空通信和飞行计划都用 UTC。' });
  // standby attitude (ISIS)
  add(M, { id: 'isis', name: '备用仪表 ISIS', x: mc - 250, y: 165, w: 110, h: 110, draw: () => {}, sig: () => '', tip: '综合备用仪表：主显示器失效时用它飞（姿态、空速、高度）。' });
  text(M, ck.T.name.toUpperCase(), mc - 980 + 45, 610, 9, '#9aa3ad');

  // =====================================================================================
  // PEDESTAL (canvas top = forward)
  // =====================================================================================
  const P = ck.pedestal, pc = P.wMM / 2;
  // --- MCDU-style information screens (read-only) ---
  const perf = () => ac.perf;
  screen(P, { id: 'mcdu1', name: '飞行管理计算机 MCDU / FMC', x: 8, y: 14, w: 176, h: 150, tsize: 8,
    text: () => { const p = perf(), pl = ac.nav.plan; const L = ac.nav.lnav; return [
      [(A ? 'PERF TAKE OFF' : 'TAKEOFF REF'), '#fff'],
      ['V1 ' + (p.v1 ?? '---') + '  VR ' + (p.vr ?? '---') + '  V2 ' + (p.v2 ?? '---'), '#4fe3ff'],
      ['FLAPS ' + (T.leverPositions[p.toCfg != null ? (A ? (p.toCfg >= 3 ? 2 : 1) : p.toCfg) : 1] || '-') + '  THS ' + ac.takeoffTrim().toFixed(1), '#4fe3ff'],
      ['VAPP ' + (p.vapp ?? '---') + '  VREF ' + (p.vref ?? '---'), '#7ee08a'],
      ['GW ' + (f.mass / 1000).toFixed(1) + 't  CG ' + (f.cgMac * 100).toFixed(1) + '%', '#fff'],
      [pl.name || '无飞行计划', '#ffb347'],
      [L.valid && L.wp ? 'TO ' + L.wp.id + '  ' + Math.round(L.dist) + ' NM' : '', '#e055ff'],
    ]; }, tip: '飞行管理计算机：显示起飞/进近速度（V1、VR、V2、VAPP）、重量重心和航路。这些速度按当前重量由飞行模型算出。' });
  const sdPages = A ? ['ENG', 'APU', 'DOOR', 'CRUISE'] : ['ENG', 'APU', 'DOOR', 'CRUISE'];
  group(P, A ? 'ECAM 控制' : 'DSPL 选择', 198, 22, 164, 132);
  sdPages.forEach((pg, i) => pb(P, { id: 'sd' + pg, name: '系统页面 ' + pg, label: pg, lsize: 5.4, x: 210 + (i % 2) * 74, y: 40 + Math.floor(i / 2) * 44, w: 66, h: 22, lightsOn: '▬', onCol: WHITE,
    tip: '在下中央显示器显示 ' + ({ ENG: '发动机', APU: 'APU 辅助动力装置', DOOR: '舱门', CRUISE: '巡航概况' })[pg] + ' 页面。再按一次回到自动。', on: () => g.sdPage === pg, toggle: () => { g.sdPage = g.sdPage === pg ? null : pg; } }));
  screen(P, { id: 'mcdu2', name: '飞行管理计算机 MCDU 2', x: P.wMM - 184, y: 14, w: 176, h: 150, tsize: 8,
    text: () => { const n1 = ac.nav.rx.nav1; return [
      ['RAD NAV', '#fff'],
      ['NAV1 ' + fmtFreq(s.nav1.act) + (n1 && n1.ident ? ' ' + n1.ident : ''), '#4fe3ff'],
      ['CRS ' + String(Math.round(s.nav1.crs)).padStart(3, '0') + (n1 && n1.rwy ? '  RWY ' + n1.rwy : ''), '#4fe3ff'],
      ['COM1 ' + fmtFreq(s.com1.act), '#7ee08a'],
      ['SQUAWK ' + s.squawk + ' ' + s.xpdr, '#fff'],
      ['XPDR ' + (s.xpdr === 'STBY' ? 'STBY' : 'ON'), '#ffb347'],
    ]; }, tip: '无线电导航页：当前调谐的 ILS/VOR 频率、航道、通信频率和应答机。' });
  // --- thrust levers ---
  const tq = 230;
  group(P, '推力手柄 THRUST', pc - 112, tq - 22, 224, 330);
  const tlStops = A ? [{ n: 'REV', v: -1, a: -40 }, { n: 'IDLE', v: 0, a: -22 }, { n: 'CL', v: A320_LEVER.CL, a: 10 }, { n: 'FLX MCT', v: A320_LEVER.FLX, a: 22 }, { n: 'TOGA', v: 1, a: 36 }]
    : [{ n: 'REV', v: -1, a: -40 }, { n: 'IDLE', v: 0, a: -22 }, { n: '', v: 0.5, a: 7 }, { n: 'FULL', v: 1, a: 36 }];
  for (const i of [0, 1]) {
    lever3d(P, { id: 'thr' + i, x: pc - 40 + i * 80, y0: tq, y1: tq + 290, yPiv: tq + 160, R: 0.2, lift: 0.06, stops: tlStops,
      knobGeo: () => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 0.032), new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.45 })); return m; },
      getV: () => inp.levers[i], setV: v => { inp.levers[i] = v; inp.revLatch = v < -0.02; if (A) for (const d of [A320_LEVER.CL, A320_LEVER.FLX]) if (Math.abs(v - d) < 0.015) inp.levers[i] = d; },
      ctl: { name: (i ? '右' : '左') + '发推力手柄 THRUST LEVER ' + (i + 1),
        tip: A ? 'A320 推力手柄有卡位：IDLE 慢车、CL 爬升（自动推力工作位）、FLX/MCT 灵活起飞推力、TOGA 最大起飞/复飞推力。拉过慢车 = 反推（仅地面）。' : '737 推力手柄连续可调。起飞按 TO/GA 后自动油门推到起飞 N1。着陆后拉起反推手柄（拉到 REV）。',
        hint: '拖动 / 滚轮：移动 · 点击刻度：直接到该位置 · 键盘 W/S' } });
  }
  // both-levers grip (moves both together)
  add(P, { id: 'thrboth', name: '双发推力手柄（同时）', x: pc - 14, y: tq + 4, w: 28, h: 282, draw: () => {}, sig: () => '', tip: '两根推力手柄一起移动。', hint: '拖动 / 滚轮：一起移动两根手柄',
    wheel: d => { for (const i of [0, 1]) inp.levers[i] = clamp(inp.levers[i] + d * 0.04, -1, 1); },
    dragStart: () => { ck._both0 = [...inp.levers]; }, drag: dy => { for (const i of [0, 1]) inp.levers[i] = clamp(ck._both0[i] + dy * 0.004, -1, 1); } });
  if (!A) btn(P, { id: 'toga', label: 'TO/GA', x: pc - 22, y: tq - 14, w: 44, h: 16, tip: '起飞/复飞电门（在推力手柄上）。起飞时手柄推到约 40% N1 稳定后按压，自动油门推到起飞推力；进近中按压 = 复飞。', on: () => af.vert === 'SRS', click: () => { af.toga(); toast('TO/GA'); } });
  // speed brake (left) and flaps (right)
  lever3d(P, { id: 'spdbrk', x: pc - 165, y0: tq - 4, y1: tq + 220, yPiv: tq + 105, R: 0.15, lift: 0.05, armW: 0.01,
    stops: [{ n: 'RET', v: 0, a: 32 }, { n: '1/2', v: 0.5, a: 5 }, { n: 'FULL', v: 1, a: -24 }],
    knobGeo: () => new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.02, 0.022), new THREE.MeshStandardMaterial({ color: 0xcfcfcf, roughness: 0.5 })),
    getV: () => (s.spoilerArm ? -0.0 : s.speedbrake), setV: v => { s.spoilerArm = false; s.speedbrake = clamp(v, 0, 1); },
    rightClick: () => { s.spoilerArm = !s.spoilerArm; s.speedbrake = 0; toast(s.spoilerArm ? '地面扰流板 预位 ARMED' : '地面扰流板 解除预位'); },
    ctl: { name: '减速板手柄 SPEED BRAKE', tip: '空中拉出减速板增加阻力下降/减速；起飞和着陆前右键"预位 ARM"（拉起手柄）：接地后自动全展开地面扰流板。', hint: '拖动/滚轮：放出 · 右键：预位 ARM / 解除' } });
  screen(P, { id: 'sbarm', name: '减速板预位', x: pc - 196, y: tq + 228, w: 62, h: 16, tsize: 6, text: () => [[s.spoilerArm ? 'ARMED' : '', '#7ee08a']], tip: '地面扰流板预位状态。' });
  const nF = T.leverPositions.length - 1;
  lever3d(P, { id: 'flaps', x: pc + 165, y0: tq - 4, y1: tq + 240, yPiv: tq + 110, R: 0.15, lift: 0.05, armW: 0.012, discrete: true,
    stops: T.leverPositions.map((n, i) => ({ n, v: i, a: 34 - i * (64 / nF) })),
    knobGeo: () => new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.03), new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.55 })),
    getV: () => s.flapLever, setV: v => { const nv = clamp(Math.round(v), 0, nF); if (nv !== s.flapLever) { s.flapLever = nv; toast('襟翼手柄 ' + T.leverPositions[nv]); } },
    ctl: { name: '襟翼手柄 FLAPS', tip: '放襟翼可以在低速时产生更多升力。每一档都有最大速度限制（VFE），超过会损坏襟翼。起飞用 ' + (A ? '1+F 或 2' : '5') + '，着陆用 ' + (A ? '3 或 FULL' : '30 或 40') + '。', hint: '拖动 / 滚轮 / 点击刻度 · 键盘 F / Shift+F' } });
  // pitch trim wheels
  add(P, { id: 'trim', name: '水平安定面配平轮 PITCH TRIM', x: pc - 112, y: tq + 40, w: 22, h: 200, sig: () => (f.ih || 0).toFixed(2), tip: A ? 'A320 飞行中自动配平；起飞前在地面把配平轮转到 MCDU 给的起飞配平值（绿区）。' : '737 手动配平：拉杆/推杆后用配平把杆力配平为零。起飞前设到起飞配平（绿区）。键盘 T / Shift+T。',
    hint: '滚轮：配平 抬头 / 低头',
    draw: (x, c) => {
      x.fillStyle = '#16181b'; x.fillRect(c.x, c.y, c.w, c.h);
      for (let k = 0; k < 14; k++) { const yy = c.y + ((k * 14 + (f.ih || 0) * 30) % c.h + c.h) % c.h; x.fillStyle = '#3a3e44'; x.fillRect(c.x + 2, yy, c.w - 4, 4); }
      const lim = T.controls.ih, fr = ((f.ih || 0) - lim[0]) / (lim[1] - lim[0]);
      const td = ac.takeoffTrim(), ft = (td - lim[0]) / (lim[1] - lim[0]);
      x.fillStyle = '#1e5f2a'; x.fillRect(c.x - 14, c.y + c.h * (1 - ft) - 12, 10, 24);
      x.fillStyle = '#fff'; x.beginPath(); x.moveTo(c.x - 2, c.y + c.h * (1 - fr)); x.lineTo(c.x - 12, c.y + c.h * (1 - fr) - 4); x.lineTo(c.x - 12, c.y + c.h * (1 - fr) + 4); x.fill();
      draw.label(x, 'NOSE UP', c.x + c.w / 2, c.y + c.h + 6, 4.4); draw.label(x, 'DN', c.x + c.w / 2, c.y - 4, 4.4);
    },
    wheel: (d, sh) => { const lim = T.controls.ih; f.ih = clamp((f.ih || 0) + d * (sh ? 0.5 : 0.1), lim[0], lim[1]); } });
  // engine start controls
  const ey0 = 566;
  if (A) {
    group(P, 'ENG 发动机', pc - 150, ey0, 300, 100);
    for (const i of [0, 1]) sel(P, { id: 'master' + i, name: (i + 1) + ' 号发动机主电门 ENG ' + (i + 1) + ' MASTER', label: 'ENG ' + (i + 1), style: 'toggle', x: pc - 130 + i * 200, y: ey0 + 16, w: 60, h: 76, positions: ['ON', 'OFF'],
      tip: 'ENG MASTER：打开 = 给发动机供油并点火（ENG MODE 在 IGN/START 时自动起动）；关断 = 关油停车。起动顺序：APU 引气 → MODE 旋到 IGN START → 2 号 MASTER ON → 等 AVAIL → 1 号 MASTER ON。',
      get: () => (s.master[i] ? 0 : 1), set: v => { s.master[i] = v === 0; if (s.master[i] && s.engMode !== 'IGN' && !f.engines[i].running) toast('提示：ENG MODE 应在 IGN/START 位起动发动机', 'warn', 2500); } });
    sel(P, { id: 'engmode', name: '发动机模式选择 ENG MODE', label: 'MODE', x: pc - 40, y: ey0 + 18, w: 80, h: 70, positions: ['CRANK', 'NORM', 'IGN START'],
      tip: '起动发动机前旋到 IGN/START；两台发动机都稳定在慢车后旋回 NORM。', get: () => ['CRANK', 'NORM', 'IGN'].indexOf(s.engMode), set: i => { s.engMode = ['CRANK', 'NORM', 'IGN'][i]; } });
  } else {
    group(P, 'START LEVERS 起动手柄', pc - 150, ey0, 300, 100);
    for (const i of [0, 1]) sel(P, { id: 'startlever' + i, name: (i + 1) + ' 号发动机起动手柄 START LEVER', label: 'ENG ' + (i + 1), style: 'toggle', x: pc - 130 + i * 200, y: ey0 + 16, w: 60, h: 76, positions: ['IDLE', 'CUTOFF'],
      tip: '起动手柄：IDLE = 供油；CUTOFF = 关油停车。起动时先把顶板起动电门放 GRD，N2 达到 25% 后把起动手柄放 IDLE。',
      get: () => (s.startLever[i] === 'IDLE' ? 0 : 1), set: v => { s.startLever[i] = v === 0 ? 'IDLE' : 'CUTOFF'; } });
  }
  // parking brake
  sel(P, { id: 'parkbrk', name: '停留刹车 PARKING BRAKE', label: 'PARK BRK', style: 'toggle', x: A ? pc + 170 : 22, y: ey0 + 14, w: 60, h: 76, positions: ['ON', 'OFF'],
    tip: '停留刹车：停机和等待时设置；推出、滑行前松开（需地勤/管制许可）。键盘 Shift+B。', get: () => (s.parkBrake ? 0 : 1), set: i => { s.parkBrake = i === 0; toast('停留刹车 ' + (s.parkBrake ? 'SET' : 'RELEASED')); } });
  // --- radio management panel ---
  const ry = 690;
  group(P, 'RADIO 无线电（VHF1 / NAV1）', 14, ry, P.wMM - 28, 220);
  const freqWin = (id, name, label, x, getF, tip) => screen(P, { id, name, label, x, y: ry + 22, w: 110, h: 30, tsize: 13, text: () => [[fmtFreq(getF()), '#ffb347']], tip });
  freqWin('com1act', 'VHF1 使用频率 ACTIVE', 'ACTIVE', 30, () => s.com1.act, '当前在用的通信频率。和管制员通话就在这个频率上。');
  btn(P, { id: 'com1xfer', label: '⇆', x: 152, y: ry + 26, w: 30, h: 22, tip: '交换：把备用频率换到使用频率。管制员说 "contact … on 124.35" 时：先把 124.35 调到备用，再按交换。', on: () => false, click: () => { const t = s.com1.act; s.com1.act = s.com1.stby; s.com1.stby = t; g.atc?.onTune?.('com1', s.com1.act); toast('VHF1 ' + fmtFreq(s.com1.act)); } });
  freqWin('com1stby', 'VHF1 备用频率 STBY', 'STBY', 196, () => s.com1.stby, '备用频率：先在这里调好下一个频率。');
  knob(P, { id: 'com1knob', name: '频率调谐旋钮', label: 'COM', airbus: false, x: 318, y: ry + 8, w: 56, h: 60, text: () => '',
    tip: '调备用频率。滚轮 = 小数部分（25 kHz 步），Shift+滚轮 = 整数 MHz。', hint: '滚轮：小数 · Shift+滚轮：整数',
    wheel: (d, sh) => { let v = s.com1.stby; if (sh) v = clamp(v + d, 118, 136.975); else { const mhz = Math.floor(v + 1e-6), khz = Math.round((v - mhz) * 1000); v = mhz + ((khz + d * 25 + 1000) % 1000) / 1000; } s.com1.stby = Math.round(v * 1000) / 1000; }, click: () => {} });
  screen(P, { id: 'atcfreq', name: '当前管制单位', x: 384, y: ry + 22, w: 150, h: 30, tsize: 7, text: () => [[g.atc?.unitName?.(s.com1.act) || '—', '#9cf']], tip: '此频率对应的管制单位（ATIS / 放行 / 地面 / 塔台 / 进近 / 中心）。' });
  // NAV1
  freqWin('nav1act', 'NAV1 使用频率', 'NAV1', 30, () => s.nav1.act, 'ILS / VOR 导航频率。进近图上的 ILS 频率调到这里，PFD 才会显示航向道和下滑道。');
  P.controls[P.controls.length - 1].y = ry + 104;
  btn(P, { id: 'nav1xfer', label: '⇆', x: 152, y: ry + 108, w: 30, h: 22, tip: '交换 NAV1 使用/备用频率。', on: () => false, click: () => { const t = s.nav1.act; s.nav1.act = s.nav1.stby; s.nav1.stby = t; const r = ac.nav.findIls?.(s.nav1.act, ac.air.lat, ac.air.lon); if (r) s.nav1.crs = Math.round(r.end.ils.crsMag ?? r.end.hdg); toast('NAV1 ' + fmtFreq(s.nav1.act) + (r ? ' · ' + r.end.ils.id + ' 跑道 ' + r.end.id : '')); } });
  freqWin('nav1stby', 'NAV1 备用频率', 'STBY', 196, () => s.nav1.stby, '先在备用里调好 ILS 频率。');
  P.controls[P.controls.length - 1].y = ry + 104;
  knob(P, { id: 'nav1knob', name: 'NAV 调谐旋钮', label: 'NAV', airbus: false, x: 318, y: ry + 90, w: 56, h: 60, text: () => '', hint: '滚轮：0.05 MHz · Shift+滚轮：整数',
    tip: '调 NAV1 备用频率（108.00–117.95）。', wheel: (d, sh) => { let v = s.nav1.stby; v = sh ? v + d : v + d * 0.05; if (v < 108) v = 117.95; if (v > 117.951) v = 108; s.nav1.stby = Math.round(v * 100) / 100; }, click: () => {} });
  knob(P, { id: 'nav1crs', name: '航道 CRS', label: 'CRS', airbus: false, x: 384, y: ry + 90, w: 60, h: 60, text: () => String(Math.round(s.nav1.crs) % 360 || 360).padStart(3, '0'),
    tip: 'ILS / VOR 航道。设为跑道最终进近航向。', hint: '滚轮：±1°（Shift ±10°）', wheel: (d, sh) => { s.nav1.crs = wrap360(Math.round(s.nav1.crs) + d * (sh ? 10 : 1)); }, click: () => {} });
  screen(P, { id: 'navid', name: '导航台识别', x: 454, y: ry + 104, w: 86, h: 30, tsize: 7, text: () => { const n1 = ac.nav.rx.nav1; return [[n1 && n1.valid ? (n1.ident || '') + ' ' + (n1.rwy ? 'RWY ' + n1.rwy : '') : n1 ? '无信号' : '—', n1 && n1.valid ? '#7ee08a' : '#888']]; }, tip: '收到的 ILS/VOR 的识别码。显示跑道号即说明调对了。' });
  // --- transponder ---
  const xy = 930;
  group(P, 'ATC 应答机 TRANSPONDER', 14, xy, P.wMM - 28, 150);
  for (let k = 0; k < 4; k++) add(P, { id: 'sq' + k, name: '应答机编码第 ' + (k + 1) + ' 位', x: 30 + k * 40, y: xy + 24, w: 34, h: 40,
    sig: () => s.squawk[k], draw: (x, c) => { x.fillStyle = '#060708'; x.fillRect(c.x, c.y, c.w, c.h); draw.label(x, s.squawk[k], c.x + c.w / 2, c.y + c.h / 2, 22, '#ffb347'); },
    tip: '应答机编码（squawk）。放行许可里会给你 4 位编码，例如 "squawk 4521"。每位 0–7。', hint: '左键/滚轮上：+1 · 右键/滚轮下：−1',
    click: b => { const q = s.squawk.split(''); q[k] = String((+q[k] + (b === 2 ? 7 : 1)) % 8); s.squawk = q.join(''); },
    wheel: d => { const q = s.squawk.split(''); q[k] = String((+q[k] + (d > 0 ? 1 : 7)) % 8); s.squawk = q.join(''); } });
  sel(P, { id: 'xpdrmode', name: '应答机模式', label: 'MODE', x: 200, y: xy + 18, w: 120, h: 70, positions: ['STBY', 'ALT RPTG OFF', 'XPNDR', 'TA ONLY', 'TA/RA'],
    tip: '停机时 STBY；进入跑道前放 TA/RA（让管制雷达看到你的高度，并启用防撞系统 TCAS）。', get: () => Math.max(0, ['STBY', 'ALT OFF', 'XPNDR', 'TA', 'TA/RA'].indexOf(s.xpdr)), set: i => { s.xpdr = ['STBY', 'ALT OFF', 'XPNDR', 'TA', 'TA/RA'][i]; } });
  btn(P, { id: 'ident', label: 'IDENT', x: 340, y: xy + 34, w: 50, h: 24, tip: '管制员说 "squawk ident" 时按一下：雷达屏上你的标牌会闪烁。', on: () => s.ident > 0, click: () => { s.ident = 18; toast('IDENT'); g.atc?.onIdent?.(); } });
  screen(P, { id: 'xpdrsta', name: '应答机状态', x: 404, y: xy + 34, w: 130, h: 24, tsize: 7, text: () => [[s.xpdr === 'STBY' ? 'STBY — 雷达看不到' : 'REPLY ' + s.squawk, s.xpdr === 'STBY' ? '#888' : '#7ee08a']], tip: '' });

  // =====================================================================================
  // OVERHEAD (canvas top = aft)
  // =====================================================================================
  const O = ck.overhead;
  const R1 = 40, R2 = 200, R3 = 360, R4 = 520, R5 = 680;
  // --- ADIRS / IRS ---
  group(O, A ? 'ADIRS 大气数据惯性基准' : 'IRS 惯性基准', 20, R1 - 18, 260, 130);
  for (let k = 0; k < (A ? 3 : 2); k++) sel(O, { id: 'ir' + k, name: '惯导 IR ' + (k + 1), label: 'IR ' + (k + 1), x: 34 + k * 80, y: R1 + 4, w: 70, h: 64, positions: ['OFF', 'NAV', 'ATT'],
    tip: '惯性基准系统：冷舱启动时第一步就打到 NAV，需要静止对准（真实约 7–10 分钟，本模拟 90 秒）。对准前姿态、航向、导航都不可用。',
    get: () => (s.adirs ? 1 : 0), set: i => { s.adirs = i >= 1; } });
  screen(O, { id: 'irsalign', name: '对准状态', x: 34, y: R1 + 76, w: 230, h: 22, tsize: 7, text: () => [[s.adirs ? (ac.sys.irsAlign < 1 ? 'ALIGN ' + Math.round(ac.sys.irsAlign * 100) + '%  勿移动飞机' : 'NAV 对准完成') : 'OFF', s.adirs && ac.sys.irsAlign >= 1 ? '#7ee08a' : '#ffb347']], tip: '惯导对准进度。' });
  // --- fire ---
  group(O, 'FIRE 火警', 300, R1 - 18, 300, 130);
  for (const i of [0, 1]) {
    add(O, { id: 'fire' + i, name: (i + 1) + ' 号发动机灭火手柄 ENG ' + (i + 1) + ' FIRE', x: 316 + i * 170, y: R1 + 2, w: 96, h: 44,
      sig: () => f.engines[i].fire + '' + s.fireHandle[i] + (f.engines[i].fire ? Math.floor(performance.now() / 300) % 2 : ''), draw: (x, c) => { const on = f.engines[i].fire; x.fillStyle = on ? (Math.floor(performance.now() / 300) % 2 ? '#ff2a1a' : '#a01208') : '#5a1410'; x.fillRect(c.x, c.y, c.w, c.h); x.strokeStyle = '#000'; x.strokeRect(c.x, c.y, c.w, c.h); draw.label(x, 'ENG ' + (i + 1) + ' FIRE', c.x + c.w / 2, c.y + 14, 7.5, '#fff'); draw.label(x, s.fireHandle[i] ? 'PUSHED / PULLED' : '', c.x + c.w / 2, c.y + 32, 5.5, '#ffd'); },
      tip: '发动机火警时亮红灯。处置：推力手柄慢车 → ENG MASTER/起动手柄关断 → 按（拉）灭火手柄（切断燃油、引气、液压）→ 释放灭火瓶。', hint: '左键：按/拉灭火手柄',
      click: () => { s.fireHandle[i] = !s.fireHandle[i]; toast(s.fireHandle[i] ? (i + 1) + ' 号灭火手柄已拉出：燃油切断' : '灭火手柄复位'); } });
    pb(O, { id: 'agent' + i, name: '灭火瓶 AGENT ' + (i + 1), label: 'AGENT', x: 334 + i * 170, y: R1 + 66, w: 60, h: 22, lightsOn: 'DISCH', onCol: AMBER, availTxt: 'SQUIB',
      tip: '灭火瓶释放按钮。拉出灭火手柄后才可用；按下释放灭火剂。', on: () => !!(ck.agent && ck.agent[i]), avail: () => s.fireHandle[i] && !(ck.agent && ck.agent[i]),
      toggle: () => { if (!s.fireHandle[i]) return toast('先拉出灭火手柄'); ck.agent = ck.agent || [false, false]; ck.agent[i] = true; setTimeout(() => { f.engines[i].fire = false; g.hud.toast((i + 1) + ' 号发动机火已扑灭', 'good', 3000); }, 4000); } });
  }
  // --- yaw damper / 737 engine start switches or Airbus fuel ---
  group(O, A ? 'FUEL 燃油泵' : 'FUEL 燃油泵', 620, R1 - 18, 420, 130);
  const pumps = [['L', '左翼'], ['C', '中央'], ['R', '右翼']];
  pumps.forEach(([k, nm], i) => {
    if (A) pb(O, { id: 'pump' + k, name: nm + '油箱泵 ' + k + ' TK PUMP', label: k === 'C' ? 'CTR TK' : k + ' TK', x: 640 + i * 130, y: R1 + 18, w: 100, h: 34,
      tip: '燃油增压泵。冷舱启动时打开全部油泵（灯灭 = 已开）；中央油箱有油时先用中央油箱。', on: () => s.pumps[k], toggle: () => { s.pumps[k] = !s.pumps[k]; } });
    else sel(O, { id: 'pump' + k, name: nm + '燃油泵 ' + k, label: k === 'C' ? 'CTR' : k === 'L' ? 'L FWD/AFT' : 'R FWD/AFT', style: 'toggle', x: 660 + i * 130, y: R1 + 4, w: 60, h: 84, positions: ['ON', 'OFF'],
      tip: '燃油泵。起动前打开（中央油箱有油时也打开中央泵）。', get: () => (s.pumps[k] ? 0 : 1), set: v => { s.pumps[k] = v === 0; } });
  });
  // --- electrics ---
  group(O, 'ELEC 电源', 20, R2 - 18, 520, 130);
  if (A) {
    pb(O, { id: 'bat', name: '电瓶 BAT 1+2', label: 'BAT 1+2', x: 40, y: R2 + 10, w: 70, h: 34, tip: '电瓶：冷舱启动的第一个开关。没有电瓶，任何东西都不工作。', on: () => s.bat, toggle: () => { s.bat = !s.bat; } });
    pb(O, { id: 'extpwr', name: '地面电源 EXT PWR', label: 'EXT PWR', x: 130, y: R2 + 10, w: 70, h: 34, lightsOn: 'ON', onCol: BLUE, availTxt: 'AVAIL',
      tip: '地面电源车。AVAIL 绿灯亮表示地面电源可用，按下接通；推出前 APU 发电后断开。', on: () => s.extPwr, avail: () => !s.extPwr && s.extPwrAvail && f.onGround, toggle: () => { s.extPwr = !s.extPwr; } });
    pb(O, { id: 'apugen', name: 'APU 发电机', label: 'APU GEN', x: 220, y: R2 + 10, w: 70, h: 34, tip: 'APU 发电机（通常保持接通）。', on: () => s.apuGen, toggle: () => { s.apuGen = !s.apuGen; } });
    for (const i of [0, 1]) pb(O, { id: 'gen' + i, name: (i + 1) + ' 号发动机发电机', label: 'GEN ' + (i + 1), x: 320 + i * 90, y: R2 + 10, w: 70, h: 34, tip: '发动机驱动的发电机（保持接通）。', on: () => s.engGen[i], fault: () => s.engGen[i] && !f.engines[i].running && s.bat, toggle: () => { s.engGen[i] = !s.engGen[i]; } });
  } else {
    sel(O, { id: 'bat', name: '电瓶电门 BAT', label: 'BAT', style: 'toggle', x: 40, y: R2 + 2, w: 56, h: 86, positions: ['ON', 'OFF'], tip: '电瓶：冷舱启动的第一个开关（带保护盖）。', get: () => (s.bat ? 0 : 1), set: v => { s.bat = v === 0; } });
    sel(O, { id: 'extpwr', name: '地面电源 GRD PWR', label: 'GRD PWR', style: 'toggle', x: 116, y: R2 + 2, w: 56, h: 86, positions: ['ON', 'OFF'], tip: '地面电源（GRD POWER AVAILABLE 蓝灯亮时可接通）。', get: () => (s.extPwr ? 0 : 1), set: v => { s.extPwr = v === 0; } });
    sel(O, { id: 'apugen', name: 'APU 发电机', label: 'APU GEN', style: 'toggle', x: 192, y: R2 + 2, w: 56, h: 86, positions: ['ON', 'OFF'], tip: 'APU 发电机电门：APU 运转后放 ON 给两条汇流条供电。', get: () => (s.apuGen ? 0 : 1), set: v => { s.apuGen = v === 0; } });
    for (const i of [0, 1]) sel(O, { id: 'gen' + i, name: (i + 1) + ' 号发动机发电机', label: 'GEN ' + (i + 1), style: 'toggle', x: 290 + i * 80, y: R2 + 2, w: 56, h: 86, positions: ['ON', 'OFF'], tip: '发动机起动后接通对应发电机。', get: () => (s.engGen[i] ? 0 : 1), set: v => { s.engGen[i] = v === 0; } });
  }
  screen(O, { id: 'elecsta', name: '电源状态', x: 470, y: R2 + 60, w: 60, h: 40, tsize: 6.5, text: () => [[ac.sys.dc ? 'DC ✓' : 'DC ✗', ac.sys.dc ? '#7ee08a' : '#ff6b4a'], [ac.sys.ac ? 'AC ✓' : 'AC ✗', ac.sys.ac ? '#7ee08a' : '#ff6b4a']], tip: '直流 / 交流电源是否有电。' });
  // --- APU ---
  group(O, 'APU 辅助动力装置', 560, R2 - 18, 220, 130);
  if (A) {
    pb(O, { id: 'apumaster', name: 'APU 主电门 MASTER SW', label: 'MASTER SW', x: 576, y: R2 + 10, w: 84, h: 34, lightsOn: 'ON', onCol: BLUE, tip: 'APU 主电门：先按 MASTER，再按 START。APU 提供电源和起动发动机用的引气。', on: () => s.apuMaster, toggle: () => { s.apuMaster = !s.apuMaster; } });
    pb(O, { id: 'apustart', name: 'APU 起动 START', label: 'START', x: 680, y: R2 + 10, w: 84, h: 34, lightsOn: 'ON', onCol: BLUE, availTxt: 'AVAIL', tip: 'APU 起动按钮。约 1 分钟后显示绿色 AVAIL。', on: () => s.apuStart, avail: () => ac.sys.apuState === 'avail', toggle: () => { if (!s.apuMaster) return toast('先按 APU MASTER SW'); s.apuStart = true; } });
  } else {
    sel(O, { id: 'apumaster', name: 'APU 电门', label: 'APU', x: 600, y: R2 + 2, w: 120, h: 86, positions: ['OFF', 'ON', 'START'],
      tip: 'APU 电门：转到 START 后松手（弹回 ON），约 1 分钟后 APU 可用（APU GEN OFF BUS 蓝灯亮）。', get: () => (!s.apuMaster ? 0 : s.apuStart ? 2 : 1),
      set: i => { if (i === 0) { s.apuMaster = false; s.apuStart = false; } else if (i === 1) { s.apuMaster = true; } else { s.apuMaster = true; s.apuStart = true; } } });
  }
  screen(O, { id: 'apusta', name: 'APU 状态', x: 576, y: R2 + 66, w: 188, h: 22, tsize: 7, text: () => [['APU N ' + Math.round(ac.sys.apuN) + '%  EGT ' + Math.round(ac.sys.apuEgt) + '°  ' + ({ off: 'OFF', starting: 'STARTING', avail: 'AVAIL', spooldown: 'COOLING' })[ac.sys.apuState], ac.sys.apuState === 'avail' ? '#7ee08a' : '#ffb347']], tip: '' });
  // --- 737 engine start switches / Airbus nothing here ---
  if (!A) {
    group(O, 'ENGINE START 发动机起动', 800, R2 - 18, 240, 130);
    for (const i of [0, 1]) sel(O, { id: 'startsw' + i, name: (i + 1) + ' 号发动机起动电门', label: 'ENG ' + (i + 1), x: 816 + i * 112, y: R2 + 2, w: 96, h: 86, positions: ['GRD', 'OFF', 'CONT', 'FLT'],
      tip: '起动电门：GRD = 打开起动活门开始转动发动机（需要引气）；N2 到 56% 自动跳回 OFF。起飞着陆用 CONT（连续点火）。', get: () => ['GRD', 'OFF', 'CONT', 'FLT'].indexOf(s.startSw[i]), set: v => { s.startSw[i] = ['GRD', 'OFF', 'CONT', 'FLT'][v]; } });
  } else {
    group(O, '飞行控制 / 偏航', 800, R2 - 18, 240, 130);
    text(O, 'ELAC · SEC · FAC', 920, R2 + 40, 8, '#9aa3ad'); text(O, '（电传飞控：保持接通）', 920, R2 + 62, 6.5, '#9aa3ad');
  }
  // --- air / bleed ---
  group(O, 'AIR 引气 / 空调', 20, R3 - 18, 520, 130);
  for (const i of [0, 1]) {
    (A ? pb : (P2, o) => sel(P2, { ...o, style: 'toggle', w: 56, h: 86, y: R3 + 2, positions: ['ON', 'OFF'], get: () => (o.on() ? 0 : 1), set: v => { if ((v === 0) !== o.on()) o.toggle(); } }))(O, { id: 'bleed' + i, name: (i + 1) + ' 号发动机引气 ENG BLEED', label: 'ENG ' + (i + 1) + ' BLEED', x: 40 + i * 300, y: R3 + 10, w: 76, h: 34, tip: '发动机引气（正常保持接通）。', on: () => s.engBleed[i], toggle: () => { s.engBleed[i] = !s.engBleed[i]; } });
    (A ? pb : (P2, o) => sel(P2, { ...o, style: 'toggle', w: 56, h: 86, y: R3 + 2, positions: ['ON', 'OFF'], get: () => (o.on() ? 0 : 1), set: v => { if ((v === 0) !== o.on()) o.toggle(); } }))(O, { id: 'pack' + i, name: (i + 1) + ' 号空调组件 PACK', label: 'PACK ' + (i + 1), x: 140 + i * 300, y: R3 + 10, w: 76, h: 34, tip: '空调组件：起动发动机时关闭（把引气留给起动机），起动后打开。', on: () => s.packs[i], toggle: () => { s.packs[i] = !s.packs[i]; } });
  }
  (A ? pb : (P2, o) => sel(P2, { ...o, style: 'toggle', w: 56, h: 86, y: R3 + 2, positions: ['ON', 'OFF'], get: () => (o.on() ? 0 : 1), set: v => { if ((v === 0) !== o.on()) o.toggle(); } }))(O, { id: 'apubleed', name: 'APU 引气 APU BLEED', label: 'APU BLEED', x: 240, y: R3 + 10, w: 76, h: 34, lightsOn: 'ON', onCol: BLUE,
    tip: 'APU 引气：APU 可用后打开，为发动机起动提供压缩空气。发动机都起动后关闭。', on: () => s.apuBleed, toggle: () => { s.apuBleed = !s.apuBleed; } });
  screen(O, { id: 'bleedpsi', name: '引气压力', x: 220, y: R3 + 64, w: 110, h: 24, tsize: 8, text: () => [['DUCT ' + Math.round(ac.sys.bleedPsi) + ' PSI', ac.sys.bleedPsi > 20 ? '#7ee08a' : '#ffb347']], tip: '引气管道压力。起动发动机需要 20 PSI 以上。' });
  // --- anti-ice / probe heat / yaw damper ---
  group(O, 'ANTI ICE 防冰', 560, R3 - 18, 480, 130);
  (A ? pb : (P2, o) => sel(P2, { ...o, style: 'toggle', w: 56, h: 86, y: R3 + 2, positions: ['ON', 'OFF'], get: () => (o.on() ? 0 : 1), set: v => { if ((v === 0) !== o.on()) o.toggle(); } }))(O, { id: 'wai', name: '机翼防冰 WING', label: 'WING', x: 580, y: R3 + 10, w: 70, h: 34, lightsOn: 'ON', onCol: BLUE, tip: '机翼防冰：在结冰条件（可见水汽 + 温度 ≤ 10 °C）下打开。', on: () => s.antiIce, toggle: () => { s.antiIce = !s.antiIce; } });
  (A ? pb : (P2, o) => sel(P2, { ...o, style: 'toggle', w: 56, h: 86, y: R3 + 2, positions: ['ON', 'OFF'], get: () => (o.on() ? 0 : 1), set: v => { if ((v === 0) !== o.on()) o.toggle(); } }))(O, { id: 'probe', name: '探头 / 风挡加温 PROBE HEAT', label: 'PROBE/WINDOW HEAT', lsize: 5, x: 680, y: R3 + 10, w: 90, h: 34, lightsOn: 'ON', onCol: BLUE, tip: '空速管等探头加温。发动机起动后打开。', on: () => s.probeHeat, toggle: () => { s.probeHeat = !s.probeHeat; } });
  if (!A) sel(O, { id: 'yd', name: '偏航阻尼器 YAW DAMPER', label: 'YAW DAMPER', style: 'toggle', x: 840, y: R3 + 2, w: 70, h: 86, positions: ['ON', 'OFF'], tip: '偏航阻尼器：抑制荷兰滚。冷舱启动时打开，整个飞行保持接通。', get: () => (s.yd ? 0 : 1), set: v => { s.yd = v === 0; } });
  // --- exterior lights ---
  group(O, 'EXT LT 外部灯光', 20, R4 - 18, 1020, 130);
  const L = s.lights;
  const lt = (id, name, label, x, positions, get, set, tip) => sel(O, { id, name, label, style: 'toggle', x, y: R4 + 2, w: 70, h: 86, positions, get, set, tip });
  lt('strobe', '频闪灯 STROBE', 'STROBE', 40, ['ON', 'AUTO', 'OFF'], () => ['ON', 'AUTO', 'OFF'].indexOf(L.strobe), i => { L.strobe = ['ON', 'AUTO', 'OFF'][i]; }, '白色频闪灯：进入跑道时打开（AUTO = 离地后自动亮）。');
  lt('beacon', '防撞灯 BEACON', 'BEACON', 130, ['ON', 'OFF'], () => (L.beacon ? 0 : 1), i => { L.beacon = i === 0; }, '红色防撞灯：发动机起动前和推出前打开，告诉地面人员"发动机即将运转"。发动机关车后才能关。');
  lt('wing', '机翼照明 WING', 'WING', 220, ['ON', 'OFF'], () => (L.wing ? 0 : 1), i => { L.wing = i === 0; }, '照亮机翼前缘（夜间检查结冰）。');
  lt('nav', '航行灯 NAV & LOGO', A ? 'NAV & LOGO' : 'POSITION', 310, ['ON', 'OFF'], () => (L.nav ? 0 : 1), i => { L.nav = i === 0; L.logo = i === 0; }, '航行灯（左红右绿尾白）：飞机通电后一直打开。');
  lt('turnoff', '跑道脱离灯 RWY TURN OFF', 'RWY TURN OFF', 400, ['ON', 'OFF'], () => (L.turnoff ? 0 : 1), i => { L.turnoff = i === 0; }, '侧向照明：滑行转弯和脱离跑道时用。');
  lt('landing', '着陆灯 LAND', 'LAND', 490, ['ON', 'OFF', 'RETRACT'], () => (L.landing ? 0 : 1), i => { L.landing = i === 0; }, '着陆灯：进入跑道（起飞）时打开，飞越 10000 ft 后关闭；下降到 10000 ft 以下再打开。键盘 L。');
  lt('taxi', '滑行灯 NOSE / TAXI', A ? 'NOSE' : 'TAXI', 580, A ? ['T.O', 'TAXI', 'OFF'] : ['ON', 'OFF'], () => (L.taxi ? 0 : A ? 2 : 1), i => { L.taxi = A ? i < 2 : i === 0; }, '机头滑行灯：滑行时打开，停下等待时关掉以免晃到别人。');
  lt('logo', '标志灯 LOGO', 'LOGO', 670, ['ON', 'OFF'], () => (L.logo ? 0 : 1), i => { L.logo = i === 0; }, '照亮垂尾上的航空公司标志（夜间）。');
  // --- signs, dome, ground crew ---
  group(O, 'SIGNS 客舱信号', 20, R5 - 18, 300, 130);
  lt('belts', '系好安全带 SEAT BELTS', 'SEAT BELTS', 50, ['ON', 'OFF'], () => (s.signs.belts ? 0 : 1), i => { s.signs.belts = i === 0; }, '推出前打开，巡航平稳后可关，下降前再打开。'); O.controls[O.controls.length - 1].y = R5 + 2;
  lt('nosmoke', '禁止吸烟 NO SMOKING', 'NO SMOKING', 160, ['ON', 'OFF'], () => (s.signs.smoking ? 0 : 1), i => { s.signs.smoking = i === 0; }, '一直保持 ON。'); O.controls[O.controls.length - 1].y = R5 + 2;
  sel(O, { id: 'dome', name: '驾驶舱顶灯 DOME', label: 'DOME', style: 'toggle', x: 360, y: R5 + 2, w: 70, h: 86, positions: ['BRT', 'DIM', 'OFF'], tip: '驾驶舱照明（夜间用 DIM 保护夜视）。', get: () => ['BRT', 'DIM', 'OFF'].indexOf(s.dome), set: i => { s.dome = ['BRT', 'DIM', 'OFF'][i]; } });
  group(O, '地勤（模拟） GROUND CREW', 470, R5 - 18, 570, 130);
  btn(O, { id: 'doors', label: s.doorsClosed ? 'DOORS' : 'DOORS', x: 500, y: R5 + 20, w: 110, h: 34, tip: '通知乘务组/地勤关闭全部舱门（推出前必须关好）。', on: () => s.doorsClosed, click: () => { s.doorsClosed = !s.doorsClosed; toast(s.doorsClosed ? '所有舱门已关闭' : '舱门已打开'); } });
  btn(O, { id: 'chocks', label: 'CHOCKS', x: 630, y: R5 + 20, w: 110, h: 34, tip: '轮挡：推出前通知地勤撤除轮挡（同时会断开地面电源）。', on: () => s.chocks, click: () => { s.chocks = !s.chocks; if (!s.chocks) { s.extPwr = false; s.extPwrAvail = false; } else s.extPwrAvail = true; toast(s.chocks ? '轮挡已放好' : '轮挡已撤除，地面电源已断开'); } });
  btn(O, { id: 'push', label: 'PUSHBACK', x: 760, y: R5 + 20, w: 110, h: 34, tip: '呼叫推出：需先获得地面管制推出许可，松开停留刹车。', on: () => !!g.atc?.pushing, click: () => { if (g.atc?.requestPushback) g.atc.requestPushback(); else toast('推出功能由地面管制模块提供'); } });
  screen(O, { id: 'gndsta', name: '地面状态', x: 890, y: R5 + 20, w: 140, h: 34, tsize: 6.5, text: () => [[s.doorsClosed ? '舱门 关' : '舱门 开', s.doorsClosed ? '#7ee08a' : '#ffb347'], [s.chocks ? '轮挡 在位' : '轮挡 撤除', s.chocks ? '#ffb347' : '#7ee08a']], tip: '' });
}
