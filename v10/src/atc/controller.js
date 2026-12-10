// Controller centre: STARS-style approach radar, ASDE-X surface display, a live 3-D view out of the
// real control tower cab, flight progress strips, the radio transcript and controller commands.
// In MANUAL mode the AI aircraft wait for the player's clearances.
import * as THREE from 'three';
import { stationZh } from './mandarin.js';
import { drawRadar, drawSurface } from './scope.js';
import { FT, NM, R2D, clamp } from '../geo.js';
import { freqText } from './phrase.js';

const _v = new THREE.Vector3(), _up = new THREE.Vector3(), _c = new THREE.Color();

export class Controller {
  constructor(atc) {
    this.atc = atc; this.g = atc.g;
    this.el = document.getElementById('atc-view');
    this.radarView = { rangeNm: 18, panX: 0, panY: 0 };
    this.surfView = { fit: this.fitSurface(), zoom: 1, panE: 0, panN: 0 };
    this.built = false; this.drawT = 0; this.sideT = 0; this.hitsR = []; this.hitsS = [];
  }
  fitSurface() {
    const apt = this.atc.apt; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const r of apt.runways) for (const e of r.ends) { x0 = Math.min(x0, e.pos[0]); x1 = Math.max(x1, e.pos[0]); y0 = Math.min(y0, e.pos[1]); y1 = Math.max(y1, e.pos[1]); }
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(x1 - x0, y1 - y0) * 1.08 };
  }
  build() {
    this.built = true;
    const atc = this.atc;
    this.el.innerHTML = `
      <div class="av-bar"><b>ATC 管制中心</b><span class="av-apt">${atc.apt.icao} · ${atc.stations.TWR.name} ${freqText(atc.stations.TWR.f)} · ${atc.stations.GND.name} ${freqText(atc.stations.GND.f)} · ${atc.stations.APP.name} ${freqText(atc.stations.APP.f)}</span>
        <span class="av-sp"></span>
        <button class="av-mode" title="自动：AI 管制员指挥所有 AI 飞机。人工：由你给 AI 飞机发许可（落地、起飞、进跑道、复飞、推出）。">AI 管制：自动</button>
        <button class="av-back" title="回到驾驶舱（按 1）">返回驾驶舱 ⏎1</button></div>
      <div class="av-grid">
        <div class="av-cell av-radar"><canvas></canvas><div class="av-cap">进近雷达（STARS）· 滚轮缩放 · 拖动平移 · 点目标选中</div></div>
        <div class="av-cell av-surf"><canvas></canvas><div class="av-cap">场面监视（ASDE-X）· 红=跑道占用 黄=有飞机进近</div></div>
        <div class="av-cell av-cab"><div class="av-cap">塔台窗外（真实塔台位置）· 自动跟踪选中的飞机</div></div>
        <div class="av-side">
          <div class="av-h">进程单 Flight strips</div><div class="av-strips"></div>
          <div class="av-h">选中</div><div class="av-selbox"></div>
          <div class="av-h">陆空通话（所有频率）</div><div class="av-log"></div>
        </div>
      </div>`;
    const $ = s => this.el.querySelector(s);
    this.cR = $('.av-radar canvas'); this.cS = $('.av-surf canvas'); this.cab = $('.av-cab');
    this.xR = this.cR.getContext('2d'); this.xS = this.cS.getContext('2d');
    $('.av-back').onclick = () => { if (this.g.setView) this.g.setView('cockpit'); else this.atc.closeController(); };
    const mode = $('.av-mode');
    mode.onclick = () => { const T = this.atc.traffic; T.manual = !T.manual; mode.textContent = 'AI 管制：' + (T.manual ? '人工（你来指挥）' : '自动'); mode.classList.toggle('on', T.manual); this.g.hud.toast(T.manual ? '人工模式：AI 飞机要等你的许可才会落地 / 起飞 / 进跑道。在右侧“选中”里发指令。' : '自动模式：AI 管制员接管。', 'info', 5000); this.dirty(); };
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
    this.el.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
    this.panZoom(this.cR, 'R'); this.panZoom(this.cS, 'S');
    $('.av-side').addEventListener('click', e => {
      const b = e.target.closest('[data-cmd],[data-sel]'); if (!b) return;
      if (b.dataset.sel != null) { const t = this.atc.targets()[+b.dataset.sel]; this.atc.selected = t ? (t.me ? 'me' : t.ai) : null; this.dirty(); return; }
      const a = this.atc.selected; if (!a || a === 'me') return;
      this.atc.aiClear(a, b.dataset.cmd); this.dirty();
    });
  }
  panZoom(cv, which) {
    let drag = null;
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      if (which === 'R') this.radarView.rangeNm = clamp(this.radarView.rangeNm * (e.deltaY > 0 ? 1.15 : 1 / 1.15), 2, 80);
      else this.surfView.zoom = clamp(this.surfView.zoom * (e.deltaY > 0 ? 1 / 1.2 : 1.2), 0.5, 14);
      this.drawT = 0;
    }, { passive: false });
    cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      const dpr = cv.width / cv.clientWidth;
      if (which === 'R') { this.radarView.panX += dx * dpr; this.radarView.panY += dy * dpr; }
      else { const k = Math.min(cv.width, cv.height) / this.surfView.fit.span * this.surfView.zoom; this.surfView.panE -= dx * dpr / k; this.surfView.panN += dy * dpr / k; }
      this.drawT = 0;
    });
    cv.addEventListener('pointerup', e => {
      if (drag && drag.moved < 5) {
        const r = cv.getBoundingClientRect(), dpr = cv.width / cv.clientWidth, px = (e.clientX - r.left) * dpr, py = (e.clientY - r.top) * dpr;
        const hits = which === 'R' ? this.hitsR : this.hitsS;
        let best = null; for (const h of hits) { const d = Math.hypot(h.x - px, h.y - py); if (d < h.r * dpr + 8 && (!best || d < best.d)) best = { d, h }; }
        this.atc.selected = best ? (best.h.t.me ? 'me' : best.h.t.ai) : null;
        this.dirty();
      }
      drag = null;
    });
  }
  dirty() { this.drawT = 0; this.sideT = 0; }
  open() {
    if (!this.built) this.build();
    this.el.classList.add('show'); document.body.classList.add('atc-mode');
    this.g.hud.toast('管制中心：你的飞机仍在继续飞行（停在地面或交给自动驾驶再来）。按 1 回驾驶舱。', 'info', 6000);
    this.dirty();
  }
  close() {
    this.el.classList.remove('show'); document.body.classList.remove('atc-mode');
    const cam = this.g.camera; cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
    const r = this.g.renderer; r.setScissorTest(false); r.setViewport(0, 0, innerWidth, innerHeight);
  }
  key(ev) {
    if (ev.code === 'Equal' || ev.code === 'NumpadAdd') { this.radarView.rangeNm = Math.max(2, this.radarView.rangeNm / 1.25); return true; }
    if (ev.code === 'Minus' || ev.code === 'NumpadSubtract') { this.radarView.rangeNm = Math.min(80, this.radarView.rangeNm * 1.25); return true; }
    return false;
  }
  sizeCanvas(cv) {
    const dpr = Math.min(devicePixelRatio || 1, 1.5), w = Math.max(10, Math.round(cv.clientWidth * dpr)), h = Math.max(10, Math.round(cv.clientHeight * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return [w, h];
  }

  // called from the main loop instead of the normal render
  frame() {
    const now = performance.now() / 1000;
    this.renderCab();
    if (now - this.drawT > 0.12) {
      this.drawT = now;
      const [w1, h1] = this.sizeCanvas(this.cR), [w2, h2] = this.sizeCanvas(this.cS);
      const dpr = this.cR.width / Math.max(1, this.cR.clientWidth);
      this.xR.setTransform(1, 0, 0, 1, 0, 0);
      this.hitsR = drawRadar(this.xR, w1, h1, this.atc, this.radarView) || [];
      this.xS.setTransform(1, 0, 0, 1, 0, 0);
      this.hitsS = drawSurface(this.xS, w2, h2, this.atc, this.surfView) || [];
      void dpr;
    }
    if (now - this.sideT > 0.35) { this.sideT = now; this.drawSide(); }
  }

  // 3-D view from the tower cab, rendered into the hole left by .av-cab
  renderCab() {
    const g = this.g, r = g.renderer, cam = g.camera, apt = this.atc.apt;
    const rect = this.cab.getBoundingClientRect();
    r.getClearColor(_c); const ca = r.getClearAlpha();
    r.setScissorTest(false); r.setViewport(0, 0, innerWidth, innerHeight);
    r.setClearColor(0x05090f, 1); r.clear();
    if (!apt.towerEye || rect.width < 10) { r.setClearColor(_c, ca); return; }
    const eye = apt.group.localToWorld(apt.towerEye.clone());
    let tgt = null;
    const sel = this.atc.selected;
    if (sel === 'me') tgt = g.ac.fdm.pos.clone();
    else if (sel && sel.model) tgt = sel.model.group.position.clone();
    else { const E = this.atc.rwyEnd; tgt = apt.group.localToWorld(apt.local(E.pos[0] * 0.6 + E.opp.pos[0] * 0.4, E.pos[1] * 0.6 + E.opp.pos[1] * 0.4, 3)); }
    const dist = Math.max(30, eye.distanceTo(tgt));
    const oldUp = cam.up.clone(), oldFov = cam.fov, oldAsp = cam.aspect, oldPos = cam.position.clone(), oldQ = cam.quaternion.clone();
    cam.position.copy(eye);
    cam.up.copy(_up.set(0, 1, 0).applyQuaternion(apt.group.quaternion));
    cam.lookAt(tgt);
    cam.fov = sel ? clamp(2 * Math.atan(70 / dist) * R2D, 0.8, 55) : 50;
    cam.aspect = rect.width / rect.height; cam.updateProjectionMatrix();
    const y = innerHeight - rect.bottom;
    r.setViewport(rect.left, y, rect.width, rect.height); r.setScissor(rect.left, y, rect.width, rect.height); r.setScissorTest(true);
    const ac = r.autoClear, tv = apt.towerGroup?.visible; r.autoClear = true;
    if (apt.towerGroup) apt.towerGroup.visible = false;
    r.render(g.scene, cam);
    if (apt.towerGroup) apt.towerGroup.visible = tv;
    r.autoClear = ac;
    r.setScissorTest(false); r.setViewport(0, 0, innerWidth, innerHeight); r.setClearColor(_c, ca);
    cam.up.copy(oldUp); cam.fov = oldFov; cam.aspect = oldAsp; cam.position.copy(oldPos); cam.quaternion.copy(oldQ); cam.updateProjectionMatrix();
  }

  drawSide() {
    const atc = this.atc, T = atc.traffic, tg = atc.targets();
    const order = t => (t.me ? 0 : ['final', 'flare', 'rollout', 'goaround'].includes(t.ai.phase) ? 1 : ['hold', 'lineup', 'takeoff', 'taxi-out', 'pushback', 'start'].includes(t.ai.phase) ? 2 : t.ai.phase === 'climb' ? 3 : 4);
    const idx = tg.map((t, i) => i).sort((a, b) => order(tg[a]) - order(tg[b]) || tg[a].distNm - tg[b].distNm);
    const kind = t => (t.me ? 'me' : order(t) === 1 ? 'arr' : order(t) <= 3 ? 'dep' : 'gnd');
    const strips = idx.map(i => {
      const t = tg[i], a = t.ai;
      const rw = t.me ? atc.rwyEnd.id : a?.rwy?.id || '';
      const alt = t.agl > 30 ? String(Math.round(t.altFt / 100)).padStart(3, '0') : 'GND';
      return `<div class="av-strip ${kind(t)}${t.sel ? ' sel' : ''}" data-sel="${i}"><b>${t.code}</b><span>${t.type}</span><span>${t.phaseZh}</span><span>${rw ? 'RWY ' + rw.replace(/^0/, '') : ''}</span><span>${alt}</span><span class="sq">${t.squawk}</span></div>`;
    }).join('');
    const sel = atc.selected;
    let selHtml = '<div class="av-dim">在雷达 / 场面图上点一架飞机，或点上面的进程单。</div>';
    if (sel === 'me') selHtml = `<div><b>${atc.ac.callsign}</b>（你的飞机） · ${atc.g.opts.typeKey} · ${tg.find(t => t.me)?.phaseZh || ''}</div><div class="av-dim">你的飞机由你在驾驶舱里飞。按 1 回驾驶舱。</div>`;
    else if (sel) {
      const a = sel, ph = a.phase, cmds = [];
      if (ph === 'final') { if (!a.cleared.land) cmds.push(['land', '许可着陆 cleared to land']); cmds.push(['continue', '继续进近 continue'], ['goaround', '复飞 go around']); }
      if (ph === 'hold') cmds.push(['lineup', '进跑道等待 line up and wait'], ['takeoff', '许可起飞 cleared for takeoff']);
      if (ph === 'lineup' && !a.cleared.takeoff) cmds.push(['takeoff', '许可起飞 cleared for takeoff']);
      if (ph === 'parked') cmds.push(['push', '允许推出 pushback approved']);
      const busy = a.rwy ? T.runwayBusy(a.rwy, a) : null, arr = a.rwy ? T.arrivalWithin(a.rwy, 4 * NM) : null;
      const warn = (ph === 'hold' || ph === 'lineup') && (busy || (arr && arr !== a)) ? `<div class="av-warn">⚠ 跑道 ${a.rwy.id} ${busy ? '上有 ' + busy : ''}${arr && arr.call && arr !== a ? ' 五边有 ' + arr.call : ''}——现在放行会造成冲突</div>` : ph === 'final' && busy ? `<div class="av-warn">⚠ 跑道上有 ${busy}</div>` : '';
      selHtml = `<div><b>${a.call}</b> · ${a.type} · ${a.code} · 应答机 ${a.squawk}</div><div class="av-dim">${tg.find(t => t.ai === a)?.phaseZh || ''} · 跑道 ${a.rwy?.id || '—'} · 高度 ${Math.round(a.alt / FT / 100) * 100} ft · 地速 ${Math.round(a.spd / 0.5144)} kt</div>${warn}
        <div class="av-cmds">${cmds.map(([c, l]) => `<button data-cmd="${c}">${l}</button>`).join('') || '<span class="av-dim">这个阶段没有需要你下的指令。</span>'}</div>
        ${T.manual ? '' : '<div class="av-dim">现在是“自动”模式：AI 管制员也会发许可。切到“人工”就完全由你指挥。</div>'}`;
    }
    const log = atc.log.slice(-16).map(m => {
      const who = m.who === 'me' ? atc.radio.zh(atc.cs[0])[0] : m.who === 'ai' ? (m.call ? atc.radio.zh(m.call)[0] : '') : m.who === 'sys' ? '' : stationZh(m.station);
      const cls = m.who === 'me' ? 'me' : m.who === 'ai' ? 'ai' : m.who === 'sys' ? 'sys' : 'atc';
      return `<div class="av-m ${cls}">${who ? `<b>${who}</b> ` : ''}${m.zhTx?.[0] || m.en || ''}${m.zhTx && m.en ? `<small>${m.en}</small>` : ''}${m.f ? `<i>${freqText(m.f)}</i>` : ''}${m.zh && m.who !== 'ai' ? `<em>${m.zh}</em>` : ''}</div>`;
    }).join('');
    const $ = s => this.el.querySelector(s);
    if (this._strips !== strips) { this._strips = strips; $('.av-strips').innerHTML = strips; }
    if (this._sel !== selHtml) { this._sel = selHtml; $('.av-selbox').innerHTML = selHtml; }
    if (this._log !== log) { this._log = log; const L = $('.av-log'); L.innerHTML = log; L.scrollTop = L.scrollHeight; }
  }
}
