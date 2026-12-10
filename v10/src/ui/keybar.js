// Key bar along the bottom of the screen: the keys that matter right now (start screen, pilot seat, walking
// round the flight deck, outside / chase / tower / fly-by views, controller centre, radio open, paused).
// Keys light up while they are held. The full list (H, or the button at the right end) opens as a sheet
// that rises from the bottom, above the bar.
import { KEY_GROUPS } from '../input.js';

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Numpad8', 'Numpad2', 'Numpad4', 'Numpad6'];
// [keys, label, key codes that light it up]
const K = {
  pitch: [['↑', '↓'], '俯仰', ['ArrowUp', 'ArrowDown', 'Numpad8', 'Numpad2']],
  roll: [['←', '→'], '横滚', ['ArrowLeft', 'ArrowRight', 'Numpad4', 'Numpad6']],
  stick: [['↑↓←→'], '操纵', ARROWS],
  rud: [['Q', 'E'], '方向舵', ['KeyQ', 'KeyE']],
  thr: [['W', 'S'], '推力', ['KeyW', 'KeyS']],
  flaps: [['F'], '襟翼', ['KeyF']],
  gear: [['G'], '起落架', ['KeyG']],
  brake: [['B'], '刹车', ['KeyB']],
  park: [['Shift', 'B'], '停留刹车', []],
  ap: [['P'], '自动驾驶', ['KeyP']],
  radio: [['空格'], '无线电', ['Space']],
  check: [['C'], '检查单', ['KeyC']],
  lesson: [['K'], '课程', ['KeyK']],
  look: [['拖动'], '转头', []],
  lookAD: [['A', 'D'], '转头', ['KeyA', 'KeyD']],
  back: [['X'], '回头', ['KeyX']],
  walk: [['J'], '起身走动', ['KeyJ']],
  sit: [['J'], '坐回座位', ['KeyJ']],
  views: [['1', '–', '6'], '视角', ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6']],
  cockpit: [['1'], '回驾驶舱', ['Digit1']],
  chase: [['2'], '外部追踪', ['Digit2']],
  outside: [['6'], '外观', ['Digit6']],
  wsWalk: [['W', 'S'], '前后走', ['KeyW', 'KeyS']],
  adWalk: [['A', 'D'], '横移', ['KeyA', 'KeyD']],
  run: [['Shift'], '快走', ['ShiftLeft', 'ShiftRight']],
  lookWalk: [['拖动'], '环顾', []],
  click: [['点击'], '开关', []],
  orbit: [['拖动'], '环绕', []],
  zoom: [['滚轮'], '远近', []],
  zoomT: [['滚轮'], '缩放', []],
  extNext: [['V'], '换机位', ['KeyV', 'Digit6']],
  tab: [['Tab'], '换回答', ['Tab']],
  enter: [['Enter'], '发送', ['Enter', 'NumpadEnter']],
  radioClose: [['空格'], '关闭无线电', ['Space']],
  pick: [['点击'], '选中飞机', []],
  range: [['+', '−'], '雷达范围', ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract']],
  resume: [['Esc'], '继续', ['Escape']],
  pause: [['Esc'], '暂停', ['Escape']],
};
const SETS = {
  menu: ['pitch', 'roll', 'rud', 'thr', 'flaps', 'gear', 'brake', 'ap', 'radio', 'views', 'walk', 'check', 'lesson'],
  cockpit: ['pitch', 'roll', 'rud', 'thr', 'flaps', 'gear', 'brake', 'ap', 'radio', 'look', 'walk', 'views', 'check', 'lesson', 'lookAD', 'back', 'pause'],
  walk: ['wsWalk', 'adWalk', 'run', 'lookWalk', 'click', 'sit', 'radio', 'views', 'check', 'pause'],
  outside: ['orbit', 'zoom', 'extNext', 'stick', 'thr', 'gear', 'flaps', 'radio', 'cockpit', 'chase', 'pause'],
  chase: ['orbit', 'zoom', 'stick', 'thr', 'flaps', 'gear', 'brake', 'ap', 'radio', 'cockpit', 'outside', 'pause'],
  tower: ['zoomT', 'stick', 'thr', 'flaps', 'gear', 'ap', 'radio', 'cockpit', 'chase', 'pause'],
  flyby: ['stick', 'thr', 'flaps', 'gear', 'ap', 'radio', 'cockpit', 'chase', 'pause'],
  atc: ['pick', 'range', 'radio', 'cockpit', 'pause'],
  paused: ['resume'],
};
const TITLE = { menu: '开始飞行后', cockpit: '驾驶座', walk: '走动中', outside: '外观', chase: '外部追踪', tower: '塔台视角', flyby: '飞越视角', atc: '管制中心', paused: '已暂停' };

export class KeyBar {
  constructor(game) {
    this.g = game;
    this.bar = document.getElementById('keybar');
    this.sheet = document.getElementById('help');
    this.cur = ''; this.items = [];
    this.sheet.innerHTML = `<div class="kh-head"><b>全部按键</b><span>按 H 或点右下角收起</span><button class="kh-x" title="收起（H）">×</button></div>
      <div class="kh-grid">${KEY_GROUPS.map(([t, l]) => `<section><h4>${t}</h4>${l.map(([k, v]) => `<div class="kh-r"><span class="kh-k">${k}</span><span>${v}</span></div>`).join('')}</section>`).join('')}</div>`;
    this.sheet.querySelector('.kh-x').onclick = () => this.toggleHelp(false);
    this.bar.addEventListener('click', e => { if (e.target.closest('.kb-all')) this.toggleHelp(); });
    this.bar.addEventListener('pointerdown', e => e.stopPropagation());
    this.sheet.addEventListener('pointerdown', e => e.stopPropagation());
    this.sheet.addEventListener('wheel', e => e.stopPropagation());
    addEventListener('resize', () => this.fit());
    // on the start screen the game loop does not read keys yet: H still opens the list
    addEventListener('keydown', e => {
      if (this.context() !== 'menu' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.code === 'KeyH') this.toggleHelp(); else if (e.code === 'Escape' && this.helpOpen) this.toggleHelp(false);
    });
    this.update(true);
  }
  context() {
    const g = this.g;
    if (!g.ac || g.mode === 'menu') return 'menu';
    if (g.paused) return 'paused';
    if (g.mode === 'atc' || g.atc?.controllerOnly) return 'atc';
    const m = g.cams?.walk ? 'walk' : g.cams?.mode || 'cockpit';
    return (g.atc?.radio?.open ? 'radio+' : '') + (SETS[m] ? m : 'cockpit');
  }
  toggleHelp(v = !this.sheet.classList.contains('show')) { this.sheet.classList.toggle('show', v); this.bar.querySelector('.kb-all')?.classList.toggle('on', v); }
  get helpOpen() { return this.sheet.classList.contains('show'); }
  // the beginner coach puts the key of the current step first, pulsing: {keys: [['Shift', 'B']], label, codes}
  setCue(cue) {
    const k = cue ? JSON.stringify([cue.keys, cue.label, cue.join]) : '';
    if (k === this.cueKey) return;
    this.cueKey = k; this.cue = cue; this.update(true);
  }
  update(force = false) {
    const c = this.context();
    if (c !== this.cur || force) {
      this.cur = c;
      const radio = c.startsWith('radio+'), base = c.replace('radio+', '');
      const ids = (radio ? ['tab', 'enter', 'radioClose'] : []).concat(SETS[base].filter(id => !(radio && id === 'radio')));
      this.items = ids.map(id => K[id]);
      const cue = this.cue && base !== 'menu' && base !== 'paused' ? this.cue : null;
      if (cue) this.items.unshift([cue.keys.map(ks => ks.join('+')), cue.label, cue.codes || [], 'cue']);
      const caps = (keys, cueItem) => keys.map((k, j) => (k === '–' ? '<i>–</i>' : cueItem ? (j ? `<i>${this.cue?.join || '或'}</i>` : '') + k.split('+').map(x => `<kbd>${x}</kbd>`).join('<i>+</i>') : `<kbd>${k}</kbd>`)).join('');
      this.bar.innerHTML = `<span class="kb-t">${radio ? '无线电' : TITLE[base]}</span><div class="kb-row">${this.items.map(([keys, label, , kind], i) =>
        `<span class="kb-i${kind === 'cue' ? ' kb-cue' : ''}" data-i="${i}">${kind === 'cue' ? '<b>现在按</b>' : ''}${caps(keys, kind === 'cue')}<em>${label}</em></span>`).join('')}</div>
        <button class="kb-all${this.helpOpen ? ' on' : ''}" title="全部按键（H）"><kbd>H</kbd><em>全部按键</em></button>`;
      this.els = [...this.bar.querySelectorAll('.kb-i')];
      this.fit();
    }
  }
  // drop the least important keys (from the end) until the row fits on one line
  fit() {
    const row = this.bar.querySelector('.kb-row'); if (!row) return;
    for (const e of this.els) e.style.display = '';
    for (let i = this.els.length - 1; i > 2 && row.scrollWidth > row.clientWidth + 1; i--) this.els[i].style.display = 'none';
  }
  // light up the keys that are held down
  lights(down) {
    if (!this.els) return;
    this.items.forEach(([, , codes], i) => {
      const on = codes.some(c => down.has(c));
      if (on !== !!this.els[i]._on) { this.els[i]._on = on; this.els[i].classList.toggle('on', on); }
    });
  }
  flash(code) {
    this.items.forEach(([, , codes], i) => {
      if (!codes.includes(code)) return;
      const e = this.els[i]; e.classList.remove('hit'); void e.offsetWidth; e.classList.add('hit');
    });
  }
}
