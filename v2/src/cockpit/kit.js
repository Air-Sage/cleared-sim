// Canvas drawing kit for cockpit panels (all units in millimetres on the panel).
import { D2R } from '../geo.js';
const BLUE = '#43b8ff', GREEN = '#34e06a', AMBER = '#ffad1f', WHITE = '#f3f3f3', RED = '#ff4038';
// ------------------------------------------------------------------ drawing kit (units: mm)
export const draw = {
  label(x, t, px, py, size = 7, col = WHITE, align = 'center') { x.fillStyle = col; x.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`; x.textAlign = align; x.textBaseline = 'middle'; x.fillText(t, px, py); },
  group(x, t, x0, y0, w, h) {
    x.strokeStyle = 'rgba(235,235,235,0.75)'; x.lineWidth = 0.8; x.strokeRect(x0, y0, w, h);
    x.fillStyle = '#3b4148'; const tw = t.length * 4.6 + 8; x.fillRect(x0 + w / 2 - tw / 2, y0 - 4, tw, 8);
    draw.label(x, t, x0 + w / 2, y0, 7.5);
  },
  // Airbus-style lit push-button
  pb(x, c) {
    const { x: px, y: py, w, h } = c;
    draw.label(x, c.label, px + w / 2, py - 5, c.lsize || 6.5);
    x.fillStyle = '#16191d'; x.fillRect(px, py, w, h);
    x.strokeStyle = '#7a8088'; x.lineWidth = 0.8; x.strokeRect(px, py, w, h);
    const st = c.state();
    if (st.top) draw.label(x, st.top[0], px + w / 2, py + h * 0.3, 6, st.top[1]);
    if (st.bot) draw.label(x, st.bot[0], px + w / 2, py + h * 0.72, 6, st.bot[1]);
    if (st.bar) { x.fillStyle = st.bar; x.fillRect(px + w * 0.2, py + h * 0.42, w * 0.6, 2.4); }
  },
  // toggle / rotary with named positions
  sel(x, c) {
    const { x: px, y: py, w, h } = c, cx = px + w / 2, cy = py + h / 2 + 2, r = Math.min(w, h) * 0.28;
    draw.label(x, c.label, cx, py - 4, c.lsize || 6.5);
    const pos = c.positions, idx = c.index();
    if (c.style === 'toggle') {
      // bat-handle toggle: up = first position
      x.fillStyle = '#20242a'; x.beginPath(); x.arc(cx, cy, r * 0.8, 0, 7); x.fill();
      const dir = pos.length === 2 ? (idx === 0 ? -1 : 1) : (idx === 0 ? -1 : idx === 1 ? 0 : 1);
      x.strokeStyle = '#d9dcdf'; x.lineWidth = 3.4; x.lineCap = 'round'; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx, cy + dir * r * 1.6 + (dir === 0 ? 0.01 : 0)); x.stroke();
      x.fillStyle = '#eef0f2'; x.beginPath(); x.arc(cx, cy + dir * r * 1.6, 2.4, 0, 7); x.fill();
      draw.label(x, pos[0], cx, py + 5, 5.2, '#cfd3d8');
      draw.label(x, pos[pos.length - 1], cx, py + h - 2, 5.2, '#cfd3d8');
      if (pos.length === 3) draw.label(x, pos[1], cx + r * 2.1, cy, 5, '#cfd3d8', 'left');
    } else {
      x.fillStyle = '#121417'; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
      x.strokeStyle = '#8c939b'; x.lineWidth = 0.8; x.stroke();
      const n = pos.length, span = Math.min(150, 45 * (n - 1));
      for (let i = 0; i < n; i++) {
        const an = (-90 - span / 2 + span * i / Math.max(1, n - 1)) * D2R;
        draw.label(x, pos[i], cx + Math.cos(an) * r * 2.0, cy + Math.sin(an) * r * 1.7, 4.8, i === idx ? '#ffffff' : '#aab0b8');
      }
      const an = (-90 - span / 2 + span * idx / Math.max(1, n - 1)) * D2R;
      x.strokeStyle = '#f0f0f0'; x.lineWidth = 2.2; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(an) * r * 0.95, cy + Math.sin(an) * r * 0.95); x.stroke();
    }
  },
  // window + knob (FCU / MCP / radios)
  knob(x, c) {
    const { x: px, y: py, w, h } = c;
    const wh = h * 0.42;
    draw.label(x, c.label, px + w / 2, py - 4, c.lsize || 6.5);
    x.fillStyle = '#050607'; x.fillRect(px, py, w, wh);
    const t = c.text();
    draw.label(x, t, px + w / 2, py + wh / 2 + 0.5, c.tsize || wh * 0.62, c.tcol || (c.airbus ? '#ff9a2e' : '#f4f4f4'));
    if (c.dot && c.dot()) { x.fillStyle = '#ff9a2e'; x.beginPath(); x.arc(px + w - 4, py + wh / 2, 1.6, 0, 7); x.fill(); }
    const kr = Math.min(w, h - wh) * 0.32, kx = px + w / 2, ky = py + wh + (h - wh) / 2 + 1;
    const gr = x.createRadialGradient(kx - kr * 0.3, ky - kr * 0.3, 1, kx, ky, kr); gr.addColorStop(0, '#9aa1a8'); gr.addColorStop(1, '#2d3238');
    x.fillStyle = gr; x.beginPath(); x.arc(kx, ky, kr, 0, 7); x.fill();
    for (let i = 0; i < 16; i++) { const an = i / 16 * 6.283; x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 0.5; x.beginPath(); x.moveTo(kx + Math.cos(an) * kr * 0.75, ky + Math.sin(an) * kr * 0.75); x.lineTo(kx + Math.cos(an) * kr, ky + Math.sin(an) * kr); x.stroke(); }
  },
  // Boeing-style mode button with light bar
  btn(x, c) {
    const { x: px, y: py, w, h } = c;
    x.fillStyle = '#d8d8d4'; x.fillRect(px, py, w, h);
    x.strokeStyle = '#555'; x.lineWidth = 0.6; x.strokeRect(px, py, w, h);
    const on = c.on ? c.on() : false;
    draw.label(x, c.label, px + w / 2, py + h * 0.62, c.lsize || 5.6, '#222');
    x.fillStyle = on ? '#3dff6a' : '#3a4a3c'; x.fillRect(px + w * 0.15, py + 2, w * 0.7, 2.6);
  },
  screen(x, c) {
    const { x: px, y: py, w, h } = c;
    if (c.label) draw.label(x, c.label, px + w / 2, py - 4, 6);
    x.fillStyle = '#060708'; x.fillRect(px, py, w, h);
    const t = c.text();
    const lines = Array.isArray(t) ? t : [t];
    lines.forEach((l, i) => draw.label(x, l[0] ?? l, px + w / 2, py + h * (i + 0.5) / lines.length, c.tsize || 8, l[1] || '#ffb347'));
  },
  lamp(x, c) {
    const { x: px, y: py, w, h } = c; const st = c.state();
    x.fillStyle = st ? st[1] : '#2a1d1a'; x.fillRect(px, py, w, h);
    x.strokeStyle = '#000'; x.lineWidth = 0.6; x.strokeRect(px, py, w, h);
    draw.label(x, c.label, px + w / 2, py + h / 2, c.lsize || 6, st ? '#111' : '#664');
  },
  handle(x, c) { // hotspot for a 3-D lever, with an engraved scale
    const { x: px, y: py, w, h } = c;
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(px + w / 2 - 3, py, 6, h);
    if (c.marks) c.marks.forEach(([t, f]) => { const yy = py + h * f; x.fillStyle = '#ddd'; x.fillRect(px + w / 2 + 4, yy - 0.4, 6, 0.8); draw.label(x, t, px + w / 2 + 12, yy, 5.2, '#e8e8e8', 'left'); });
    if (c.label) draw.label(x, c.label, px + w / 2, py + h + 6, 6);
  },
};
export const COL = { BLUE, GREEN, AMBER, WHITE, RED };

