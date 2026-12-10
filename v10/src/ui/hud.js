// Screen overlays:
// - top toolbar: callsign / place / phase, one button per panel (radio, checklist, lesson, views, debrief, keys,
//   pause), each showing its key, so new players can click and regulars learn the key. Buttons send the same key
//   event the keyboard would, so they behave exactly like the keys.
// - instrument dock in outside views: speed on the left and altitude on the right (as on a real PFD), flight
//   modes and a heading tape in the middle, configuration chips (flaps, gear, brakes, trim, N1) underneath.
// - toasts under the toolbar, with a colour stripe for the kind (info / warn / bad / good).
import { trimDisplay } from '../aircraft/types.js';

const $ = s => document.querySelector(s);
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  radio: svg('<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.6"/>'),
  check: svg('<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="M3.6 6.6l1.6 1.6 2.6-2.8M3.6 12.1l1.6 1.6 2.6-2.8M3.6 17.6l1.6 1.6 2.6-2.8"/>'),
  lesson: svg('<path d="M2.5 9.2 12 4.5l9.5 4.7L12 14z"/><path d="M6.5 11.4v4.8c2.6 2.4 8.4 2.4 11 0v-4.8M21.5 9.2v5"/>'),
  view: svg('<rect x="2.5" y="6.5" width="13.5" height="11" rx="2.2"/><path d="M16 10.6l5.5-3v8.8l-5.5-3z"/>'),
  debrief: svg('<rect x="4.5" y="4" width="15" height="17" rx="2.2"/><path d="M9 3.5h6v3H9zM8.5 15.5l2.2-2.6 2 1.6 3-3.6"/>'),
  keys: svg('<rect x="2" y="6" width="20" height="12.5" rx="2.4"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6.5 14.5h11"/>'),
  pause: svg('<path d="M9 6.5v11M15 6.5v11"/>'),
};
const TOOLS = [
  // id, label, key cap, key code (null: opens a menu)
  ['radio', '无线电', '空格', 'Space'],
  ['check', '检查单', 'C', 'KeyC'],
  ['lesson', '课程', 'K', 'KeyK'],
  ['view', '视角', '1–6', null],
  ['debrief', '讲评', 'O', 'KeyO'],
  ['keys', '按键', 'H', 'KeyH'],
  ['pause', '暂停', 'Esc', 'Escape'],
];
const VIEWS = [['cockpit', '驾驶舱', '1'], ['chase', '外部追踪', '2'], ['tower', '塔台', '3'], ['flyby', '飞越', '4'], ['atc', '管制中心', '5'], ['outside', '外观', '6']];

export class Hud {
  constructor() {
    this.el = $('#hud'); this.toastEl = $('#toasts'); this.bar = $('#topbar');
    this.t = 0; this.tbT = 0; this.visible = true; this.iasHist = [];
    this.buildDock(); this.buildBar();
  }
  toast(text, kind = '', ms = 4200) {
    const d = document.createElement('div'); d.className = 'toast ' + kind; d.innerHTML = `<i></i><span>${text}</span>`;
    this.toastEl.appendChild(d);
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 600); }, ms);
    while (this.toastEl.children.length > 5) this.toastEl.firstChild.remove();
  }

  // ------------------------------------------------------------------------------------- top toolbar
  buildBar() {
    const b = this.bar; if (!b) return;
    b.innerHTML = `<div class="tb-id"><b class="tb-call"></b><span class="tb-where"></span><span class="tb-ph"></span></div>
      <div class="tb-tools">${TOOLS.map(([id, lbl, cap]) => `<button class="tb-b" data-t="${id}" title="${lbl}（${cap}）">${ICON[id]}<span class="tb-l">${lbl}</span><kbd>${cap}</kbd></button>`).join('')}</div>
      <span class="tb-rate"></span>
      <div class="tb-pop">${VIEWS.map(([v, lbl, k]) => `<button data-v="${v}"><span>${lbl}</span><kbd>${k}</kbd></button>`).join('')}</div>`;
    const stop = e => e.stopPropagation();
    b.addEventListener('pointerdown', stop); b.addEventListener('wheel', stop);
    const pop = b.querySelector('.tb-pop');
    b.addEventListener('click', e => {
      const g = this.g; if (!g?.input) return;
      const v = e.target.closest('[data-v]');
      if (v) { pop.classList.remove('show'); g.input.pressed.push({ code: 'Digit' + (VIEWS.findIndex(x => x[0] === v.dataset.v) + 1) }); return; }
      const t = e.target.closest('.tb-b'); if (!t) return;
      const tool = TOOLS.find(x => x[0] === t.dataset.t);
      if (!tool[3]) { pop.classList.toggle('show'); pop.style.left = (t.offsetLeft + t.offsetWidth / 2) + 'px'; return; }
      pop.classList.remove('show');
      g.input.pressed.push({ code: tool[3] });
    });
    addEventListener('pointerdown', e => { if (!e.target.closest?.('#topbar')) pop.classList.remove('show'); });
    this.tb = Object.fromEntries([...b.querySelectorAll('.tb-b')].map(x => [x.dataset.t, x]));
    this.tbCall = b.querySelector('.tb-call'); this.tbWhere = b.querySelector('.tb-where'); this.tbPh = b.querySelector('.tb-ph'); this.tbRate = b.querySelector('.tb-rate');
    this.pop = pop;
  }
  updateBar(g) {
    const b = this.bar; if (!b) return;
    const on = !!g.ac && g.mode !== 'menu';
    b.classList.toggle('show', on);
    if (!on) return;
    const atc = g.atc, ac = g.ac;
    const txt = (el, s) => { if (el.textContent !== s) el.textContent = s; };
    txt(this.tbCall, ac.callsignCode || ac.key || '');
    txt(this.tbWhere, [atc?.apt?.icao, atc?.rwyEnd?.id].filter(Boolean).join(' · '));
    txt(this.tbPh, atc?.phaseZh?.() || '');
    txt(this.tbRate, g.paused ? '已暂停' : g.coach?.holdSim ? '阅读保持' : g.rate !== 1 ? `${g.rate}× 速度` : '');
    this.tbRate.className = 'tb-rate' + (g.paused || g.coach?.holdSim ? ' paused' : g.rate !== 1 ? ' fast' : '');
    const act = {
      radio: !!atc?.radio?.open, check: !!$('#checklist')?.classList.contains('show'),
      lesson: g.coach?.on ? !g.coach.card?.classList.contains('min') : !!$('#lesson')?.classList.contains('show'),
      view: this.pop.classList.contains('show'), debrief: !!$('#debrief')?.classList.contains('show'),
      keys: !!g.keybar?.helpOpen, pause: !!g.paused,
    };
    for (const [k, el] of Object.entries(this.tb)) if (el._on !== act[k]) { el._on = act[k]; el.classList.toggle('on', act[k]); }
    const cur = g.mode === 'atc' ? 'atc' : g.cams?.mode;
    if (cur !== this.viewCur) { this.viewCur = cur; this.pop.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === cur)); }
  }

  // --------------------------------------------------------------------------- instrument dock
  buildDock() {
    this.el.innerHTML = `<div class="hd-main">
        <div class="hd-big spd"><span class="hd-l">空速 IAS</span><div class="hd-n"><b class="hd-v"></b><i class="hd-tr"></i><span class="hd-u">kt</span></div><small class="hd-sub"></small></div>
        <div class="hd-mid"><div class="hd-fma"></div><div class="hd-hdg"><canvas></canvas><b class="hd-hv"></b></div><small class="hd-att"></small></div>
        <div class="hd-big alt"><span class="hd-l">高度 ALT</span><div class="hd-n"><b class="hd-v"></b><span class="hd-u">ft</span></div><small class="hd-sub"></small></div>
      </div><div class="hd-cfg"></div>`;
    const q = s => this.el.querySelector(s);
    this.d = { spd: q('.spd .hd-v'), tr: q('.spd .hd-tr'), spdSub: q('.spd .hd-sub'), alt: q('.alt .hd-v'), altSub: q('.alt .hd-sub'), fma: q('.hd-fma'), hv: q('.hd-hv'), att: q('.hd-att'), cfg: q('.hd-cfg'), cv: q('.hd-hdg canvas') };
    this.cache = {};
  }
  set(k, html) { if (this.cache[k] === html) return; this.cache[k] = html; this.d[k].innerHTML = html; }
  update(dt, g) {
    this.g = g;
    this.tbT -= dt; if (this.tbT <= 0) { this.tbT = 0.2; this.updateBar(g); }
    this.t += dt; if (this.t < 0.1) return; const step = this.t; this.t = 0;
    const ac = g.ac; if (!ac) { this.setLift(0); return; }
    const a = ac.air, f = ac.fdm, s = ac.sys.sw, af = ac.af;
    const ext = g.cams.mode !== 'cockpit' && g.mode !== 'atc';
    this.el.style.display = ext && this.visible ? '' : 'none';
    // speed trend over the last ~2 s (kt/s), for the arrow beside the speed
    const ias = a.ias ?? 0;
    this.iasHist.push([g.simT, ias]); while (this.iasHist.length > 2 && g.simT - this.iasHist[0][0] > 2) this.iasHist.shift();
    const h0 = this.iasHist[0], trend = g.simT - h0[0] > 0.3 ? (ias - h0[1]) / (g.simT - h0[0]) : 0;
    if (!ext || !this.visible) { this.setLift(0); return; }
    void step;
    this.placeDock();
    const T = ac.type, A = T.family === 'airbus', fma = af.fma ? af.fma() : {};
    // speed (left)
    this.set('spd', ias.toFixed(0));
    this.set('tr', trend > 0.6 ? '▲' : trend < -0.6 ? '▼' : '');
    const spdT = af.athr || af.thr ? Math.round(af.fcu?.spd ?? 0) : 0;
    this.set('spdSub', `GS ${Math.round(a.gs ?? 0)}${spdT ? `<i class="sep"> · </i><em class="tgt">目标 ${spdT}</em>` : ''}`);
    // altitude (right)
    this.set('alt', Math.round(a.altInd ?? 0).toLocaleString('en-US'));
    const vs = Math.round(a.vs ?? 0), ra = a.ra ?? 9999;
    const vsTxt = Math.abs(vs) < 50 ? '平飞' : `${vs > 0 ? '↑' : '↓'} ${Math.abs(vs)}`;
    const altT = af.ap || af.vert ? af.fcu?.alt : null;
    this.set('altSub', `V/S <b class="${vs < -1500 && ra < 2500 ? 'amb' : ''}">${vsTxt}</b>${ra < 2500 ? ` · RA ${Math.round(ra)}` : altT ? `<i class="sep"> · </i><em class="tgt">目标 ${altT}</em>` : ''}`);
    // flight modes
    const chip = (t, c) => t ? `<span class="${c}">${t}</span>` : '';
    this.set('fma', [chip(fma.thr, 'act'), chip(fma.vert, 'act') + chip(fma.vertArm, 'arm'), chip(fma.lat !== fma.vert ? fma.lat : '', 'act') + chip(fma.latArm, 'arm'), chip(fma.ap, 'eng') + chip(fma.athr && !fma.athrArmed ? fma.athr : '', 'eng')].filter(Boolean).join('') || '<span class="off">手动飞行 · 无自动模式</span>');
    // heading tape
    const hdg = a.hdgMag ?? 0, sel = af.lat === 'HDG' || af.lat === 'HDG SEL' ? af.fcu?.hdg : null;
    this.drawHdg(hdg, sel);
    this.set('hv', String(Math.round(hdg) % 360).padStart(3, '0') + '°');
    this.set('att', `俯仰 ${(a.pitch ?? 0).toFixed(1)}° · 坡度 ${Math.abs(a.bank ?? 0).toFixed(0)}°${Math.abs(a.bank ?? 0) >= 1 ? (a.bank > 0 ? ' 右' : ' 左') : ''}`);
    // configuration chips
    const cfg = T.flaps[Math.round(f.flapPos)]?.name ?? '';
    const lever = T.leverPositions?.[s.flapLever];
    const gear = f.gear > 0.99 ? ['放下', 'grn'] : f.gear < 0.01 ? ['收上', ''] : ['收放中', 'amb'];
    const n1 = f.engines.map(e => e.n1.toFixed(0)).join(' / ');
    const lev = ac.input.levers.map(l => l < 0 ? 'REV' : (l * 100).toFixed(0)).join('/');
    const tr = trimDisplay(T, f.ih);
    const brake = s.parkBrake ? ['停留', 'amb'] : (ac.input.brakeL > 0.1 ? ['踩下', 'cyan'] : ['松开', '']);
    const c = (k, v, cls = '') => `<span class="hc ${cls}"><i>${k}</i><b>${v}</b></span>`;
    this.set('cfg', c('襟翼', lever && lever !== cfg ? `${cfg}→${lever}` : cfg || '0', s.flapLever > 0 ? 'cyan' : '')
      + c('起落架', gear[0], gear[1])
      + c('刹车', brake[0], brake[1])
      + (s.speedbrake > 0.1 ? c('减速板', '展开', 'amb') : s.spoilerArm ? c('扰流板', '预位', 'cyan') : '')
      + c('配平', tr.text)
      + c('N1 %', n1) + c(A ? '推力手柄' : '油门', lev)
      + (g.rate !== 1 ? c('速度', g.rate + '×', 'amb') : ''));
  }
  // keep the dock in the free space between the left column (checklist / lesson / coach) and the radio panel
  // when they reach down to its height. If there is no room beside them (small windows), centre the dock and
  // lift the left column and the radio above it instead. While lifted, every open panel counts as reaching
  // down, so the choice does not flip back and forth.
  placeDock() {
    const top = innerHeight - this.el.offsetHeight - 60, dl = $('#dockL'), rd = $('#radio');
    const lifted = !!this.lift;
    let L = 14, R = innerWidth - 14;
    for (const c of dl?.children || []) {
      if (!c.offsetParent) continue;
      const r = c.getBoundingClientRect();
      // the lesson / coach cards sit at the bottom of the column; the checklist hangs from the top
      const reach = lifted || c.id !== 'checklist' || r.top + c.scrollHeight > top;
      if (reach) L = Math.max(L, r.right + 12);
    }
    if (rd?.classList.contains('show')) { const r = rd.getBoundingClientRect(); if (lifted || r.bottom > top) R = Math.min(R, r.left - 12); }
    let w = Math.min(720, R - L), c = (L + R) / 2;
    const fit = w >= 440;
    if (!fit) { w = Math.min(720, innerWidth - 28); c = innerWidth / 2; }
    this.el.classList.toggle('narrow', w < 600); // compact layout so the altitude column is never cut off
    const k = Math.round(c) + ',' + Math.round(w);
    if (k !== this.placeK) { this.placeK = k; this.el.style.left = Math.round(c) + 'px'; this.el.style.width = Math.round(w) + 'px'; }
    this.setLift(fit ? 0 : innerHeight - this.el.getBoundingClientRect().top + 10);
  }
  setLift(px) {
    px = Math.round(px);
    if (px === (this.lift || 0)) return;
    this.lift = px;
    const dl = $('#dockL'), rd = $('#radio');
    if (dl) { dl.style.bottom = px ? px + 'px' : ''; dl.classList.toggle('lift', !!px); }
    if (rd) rd.style.maxHeight = px ? Math.max(160, innerHeight - px - 58) + 'px' : '';
  }
  drawHdg(hdg, sel) {
    const cv = this.d.cv, dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth || 300, H = cv.clientHeight || 34;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const ppd = W / 70, base = H - 2;
    x.lineWidth = 1; x.font = '600 10.5px "SF Mono", Menlo, monospace'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    const CARD = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    for (let d = Math.ceil((hdg - 36) / 5) * 5; d <= hdg + 36; d += 5) {
      const px = W / 2 + (d - hdg) * ppd, v = ((d % 360) + 360) % 360, major = v % 10 === 0;
      const fade = 1 - Math.min(1, Math.abs(px - W / 2) / (W / 2)) ** 2;
      x.strokeStyle = `rgba(220,232,245,${0.25 + 0.6 * fade})`; x.fillStyle = `rgba(232,241,251,${0.2 + 0.8 * fade})`;
      x.beginPath(); x.moveTo(px, base); x.lineTo(px, base - (major ? 8 : 4)); x.stroke();
      if (v % 30 === 0) { x.fillStyle = CARD[v] ? `rgba(63,208,224,${0.3 + 0.7 * fade})` : x.fillStyle; x.fillText(CARD[v] || String(v).padStart(3, '0'), px, base - 11); }
    }
    if (sel != null) { // selected heading bug (magenta, as on the ND)
      let dd = ((sel - hdg + 540) % 360) - 180; dd = Math.max(-35, Math.min(35, dd));
      const px = W / 2 + dd * ppd;
      x.fillStyle = '#ff6fd8'; x.beginPath(); x.moveTo(px - 5, base); x.lineTo(px + 5, base); x.lineTo(px, base - 7); x.closePath(); x.fill();
    }
  }
}
