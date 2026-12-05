// Screen overlays: external-view flight data strip, toasts, help, pause.
import { trimDisplay } from '../aircraft/types.js';

const $ = s => document.querySelector(s);

export class Hud {
  constructor() {
    this.el = $('#hud'); this.toastEl = $('#toasts');
    this.t = 0; this.visible = true;
  }
  toast(text, kind = '', ms = 4200) {
    const d = document.createElement('div'); d.className = 'toast ' + kind; d.innerHTML = text;
    this.toastEl.appendChild(d);
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 600); }, ms);
    while (this.toastEl.children.length > 5) this.toastEl.firstChild.remove();
  }
  update(dt, g) {
    this.t += dt; if (this.t < 0.1) return; this.t = 0;
    const ac = g.ac, a = ac.air, f = ac.fdm, s = ac.sys.sw, af = ac.af;
    const ext = g.cams.mode !== 'cockpit' && g.mode !== 'atc';
    this.el.style.display = ext && this.visible ? '' : 'none';
    if (!ext) return;
    const T = ac.type, cfg = T.flaps[Math.round(f.flapPos)]?.name ?? '';
    const n1 = f.engines.map(e => e.n1.toFixed(0)).join(' / ');
    const fma = af.fma ? af.fma() : null;
    const lev = ac.input.levers.map(l => l < 0 ? 'REV' : (l * 100).toFixed(0)).join('/');
    const tr = trimDisplay(T, f.ih);
    this.el.innerHTML = `
      <div class="cell big"><b>${(a.ias ?? 0).toFixed(0)}</b><span>IAS kt</span></div>
      <div class="cell"><b>${(a.gs ?? 0).toFixed(0)}</b><span>GS kt</span></div>
      <div class="cell big"><b>${Math.round(a.altInd ?? 0)}</b><span>ALT ft</span></div>
      <div class="cell"><b>${Math.round(a.vs ?? 0)}</b><span>V/S fpm</span></div>
      <div class="cell"><b>${Math.round(a.ra ?? 0)}</b><span>RA ft</span></div>
      <div class="cell"><b>${String(Math.round(a.hdgMag ?? 0)).padStart(3, '0')}°</b><span>HDG</span></div>
      <div class="cell"><b>${(a.pitch ?? 0).toFixed(1)}° / ${(a.bank ?? 0).toFixed(0)}°</b><span>PITCH / BANK</span></div>
      <div class="cell"><b>${n1}</b><span>N1 % · 手柄 ${lev}</span></div>
      <div class="cell"><b>${cfg}</b><span>FLAPS</span></div>
      <div class="cell"><b class="${f.gear > 0.99 ? 'grn' : f.gear < 0.01 ? '' : 'amb'}">${f.gear > 0.99 ? 'DOWN' : f.gear < 0.01 ? 'UP' : 'TRANSIT'}</b><span>GEAR</span></div>
      <div class="cell"><b>${tr.text}</b><span>TRIM</span></div>
      <div class="cell"><b class="${s.parkBrake ? 'amb' : ''}">${s.parkBrake ? 'PARK' : (ac.input.brakeL > 0.1 ? 'ON' : '—')}</b><span>BRAKE</span></div>
      <div class="cell wide"><b class="fma">${fma ? [fma.thr, fma.vert, fma.lat, fma.ap].filter(Boolean).join(' · ') : ''}</b><span>FMA</span></div>`;
  }
}
