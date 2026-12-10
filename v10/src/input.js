// Keyboard, mouse-yoke and gamepad / joystick input mapped onto the aircraft's pilot inputs.
import { clamp } from './geo.js';
import { A320_LEVER } from './aircraft/controls.js';

// every key, by group: shown in the sheet that rises from the bottom of the screen (H) — see ui/keybar.js
export const KEY_GROUPS = [
  ['飞行操纵', [
    ['↑ ↓ / 小键盘 8 2', '俯仰（推杆 / 拉杆）'],
    ['← → / 小键盘 4 6', '横滚'],
    ['Q / E', '方向舵 · 低速时前轮转向'],
    ['W / S', '推力手柄 加 / 减（A320 有卡位 IDLE · CL · FLX · TOGA：按住会停在卡位，松开再按继续）'],
    ['Shift+W / Shift+S', '推力进 / 退一个卡位（A320：IDLE · CL · FLX · TOGA）'],
    ['R（按住）', '反推（着陆后，手柄须在慢车）'],
    ['B（按住）/ Shift+B', '刹车 / 停留刹车'],
    ['T / Shift+T', '配平 抬头 / 低头（737 手动配平）'],
    ['Y', '鼠标操纵杆 开/关（鼠标位置 = 驾驶杆）'],
  ]],
  ['飞机系统', [
    ['F / Shift+F', '襟翼放 / 收一档'],
    ['G', '起落架手柄'],
    ['/ · Shift+/', '减速板 · 预位地面扰流板'],
    ['P · Shift+P', '自动驾驶 接通/断开 · 自动推力'],
    ['L', '着陆灯 开/关'],
    ['I', '大号仪表（PFD / ND / 发动机显示）'],
    ['N / Shift+N', 'ND 范围 / ARC 与 ROSE 模式'],
  ]],
  ['视角', [
    ['1 2 3 4 6', '驾驶舱 · 外部追踪 · 塔台 · 飞越 · 外观'],
    ['5', '地面管制中心（雷达 / 场面监视）'],
    ['V', '驾驶舱视线预设：前方 · 仪表 · 顶板 · 中央操纵台 · FCU · 左窗 · 后方 · 右侧'],
    ['拖动空白处 · 滚轮', '360° 转头环视驾驶舱 · 缩放'],
    ['A / D · X · Z', '向左 / 向右转头 · 回头看驾驶舱门 · 看回前方'],
    ['J', '起身在驾驶舱里走动（W A S D 走，Shift 快走）· 再按 J 坐回最近的座位'],
    ['6 · V', '外观：从外面看整架飞机 · 换机位（前、侧、后、俯视、机腹、机头、发动机、尾翼、起落架）'],
  ]],
  ['无线电与教学', [
    ['空格', '无线电：打开 / 关闭通话面板（全部用普通话播报）'],
    ['Tab · Enter', '无线电：换一个回答 · 发送选定的回答'],
    ['C · K', '检查单 · 课程（分步教学）'],
    ['M · O', '声音开关 · 飞行讲评'],
  ]],
  ['其他', [
    ['Ctrl+1 / 2 / 4', '模拟速度 1× / 2× / 4×'],
    ['Esc', '暂停 / 菜单'],
    ['H', '显示 / 收起这份按键表'],
  ]],
];
export const KEYS_HELP = KEY_GROUPS.flatMap(g => g[1]);

export class Input {
  constructor(dom) {
    this.dom = dom;
    this.down = new Set();
    this.pressed = [];         // edge events this frame {code, shift, ctrl}
    this.mouseYoke = false; this.mx = 0; this.my = 0;
    this.trimRepeat = 0;
    this.leverRate = 0.35;     // lever travel per second when holding W/S
    this.pitchK = 0; this.rollK = 0; this.yawK = 0;
    this.gp = null; this.hasGamepad = false;
    this.enabled = true;
    // the beginner coach's demo "holds" keys here (they act and light up like real keys) and can fly the
    // stick through `assist` ({pitch, roll, yaw}) until the player touches the controls
    this.virt = new Set(); this.assist = null;
    this.gate = [false, false]; // A320 lever held at a detent until the key is let go
    addEventListener('keydown', e => {
      if (!this.enabled || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Slash', 'Tab'].includes(e.code) || (e.ctrlKey && /Digit/.test(e.code))) e.preventDefault();
      if (!e.repeat) this.pressed.push({ code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
      this.down.add(e.code);
    });
    addEventListener('keyup', e => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('mousemove', e => { this.mx = e.clientX / innerWidth * 2 - 1; this.my = e.clientY / innerHeight * 2 - 1; });
    addEventListener('gamepadconnected', e => { this.hasGamepad = true; this.gpName = e.gamepad.id; });
  }
  take() { const p = this.pressed; this.pressed = []; return p; }
  isDown(c) { return this.down.has(c) || this.virt.has(c); }
  // real keys plus the ones the coach is holding (for the key bar lights)
  allDown() { return this.virt.size ? new Set([...this.down, ...this.virt]) : this.down; }

  // continuous controls -> ac.input; returns nothing (edge events handled by the game)
  update(dt, ac) {
    const inp = ac.input, d = this.allDown(), T = ac.type;
    const k = (a, b) => (d.has(a) || d.has(b) ? 1 : 0);
    // keyboard: rate-limited ramps toward full deflection, spring back to neutral
    const ramp = (cur, want, up, back) => { const r = want !== 0 ? up : back; return cur + clamp(want - cur, -r * dt, r * dt); };
    const wantP = k('ArrowDown', 'Numpad2') - k('ArrowUp', 'Numpad8');
    const wantR = k('ArrowRight', 'Numpad6') - k('ArrowLeft', 'Numpad4');
    const wantY = k('KeyE', 'Numpad3') - k('KeyQ', 'Numpad1');
    this.pitchK = ramp(this.pitchK, wantP * 0.75, 1.6, 3.0);
    this.rollK = ramp(this.rollK, wantR * 0.8, 2.2, 3.5);
    this.yawK = ramp(this.yawK, wantY, 1.8, 2.5);
    let pitch = this.pitchK, roll = this.rollK, yaw = this.yawK, tiller = 0;
    if (this.mouseYoke) { pitch += clamp(this.my * 1.15, -1, 1); roll += clamp(this.mx * 1.15, -1, 1); }
    if (this.assist) { pitch += this.assist.pitch || 0; roll += this.assist.roll || 0; yaw += this.assist.yaw || 0; }
    // gamepad / joystick
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = [...pads].find(p => p && p.connected);
    this.gp = gp || null;
    let gpBrake = 0, gpLever = null;
    if (gp) {
      const dz = v => (Math.abs(v) < 0.08 ? 0 : (v - Math.sign(v) * 0.08) / 0.92);
      const ax = gp.axes;
      const expo = v => Math.sign(v) * (0.35 * Math.abs(v) + 0.65 * v * v);
      roll += expo(dz(ax[0] || 0));
      pitch += expo(dz(ax[1] || 0));          // stick back = positive axis = nose up
      if (gp.mapping === 'standard') {
        yaw += dz(ax[2] || 0);
        const lt = gp.buttons[6]?.value || 0, rt = gp.buttons[7]?.value || 0;
        gpBrake = Math.max(lt, rt);
      } else {
        // HOTAS / joystick: twist = rudder, slider = throttle
        if (ax.length > 3) yaw += dz(ax[5] ?? ax[3] ?? 0);
        if (ax.length > 2 && ax[2] !== undefined) gpLever = clamp((1 - ax[2]) / 2, 0, 1);
      }
    }
    this.gpLever = gpLever; // a throttle axis owns the levers; leverStep() then does nothing
    inp.pitch = clamp(pitch, -1, 1); inp.roll = clamp(roll, -1, 1); inp.yaw = clamp(yaw, -1, 1);
    // nose-wheel tiller from the rudder keys at taxi speed (pilots use the tiller below ~20 kt)
    const gs = ac.air.gs || 0;
    inp.tiller = gs < 30 ? clamp(yaw, -1, 1) * clamp(1 - gs / 30, 0, 1) : 0;
    // brakes
    const br = d.has('KeyB') ? 1 : gpBrake;
    inp.brakeL = br; inp.brakeR = br;
    // thrust levers (reverse while R held: levers go below idle)
    const L = inp.levers;
    const rev = d.has('KeyR');
    const walking = this.walking?.(); // W / S walk while standing up, they do not move the thrust levers
    const up = (!walking && d.has('KeyW')) || d.has('PageUp') || d.has('NumpadAdd'), dn = (!walking && d.has('KeyS')) || d.has('PageDown') || d.has('NumpadSubtract');
    if (rev || up || dn) inp.revLatch = false;
    for (let i = 0; i < L.length; i++) {
      if (rev) { if (L[i] <= 0.02) L[i] = clamp(L[i] - dt * 1.2, -1, 0); else L[i] = Math.max(0, L[i] - dt * 2); continue; }
      if (L[i] < 0) { if (!inp.revLatch) L[i] = Math.min(0, L[i] + dt * 1.5); continue; }
      if (gpLever != null) { L[i] = gpLever; continue; }
      const was = L[i];
      if (up && !d.has('ShiftLeft') && !d.has('ShiftRight')) L[i] = clamp(L[i] + this.leverRate * dt, 0, 1);
      if (dn && !d.has('ShiftLeft') && !d.has('ShiftRight')) L[i] = clamp(L[i] - this.leverRate * dt, 0, 1);
      // A320 detents: a lever held with W / S stops in the CL and FLX gates; let go and press again to pass
      if (T.family === 'airbus') {
        if (!up && !dn) this.gate[i] = false;
        for (const v of [A320_LEVER.CL, A320_LEVER.FLX]) {
          const crossed = (was < v - 0.001 && L[i] >= v) || (was > v + 0.001 && L[i] <= v);
          if (crossed && !this.gate[i]) { L[i] = v; this.gate[i] = true; if (i === 0) this.detentHit = true; }
          else if (this.gate[i] && Math.abs(was - v) < 0.001) L[i] = v;
        }
        if (this.gate[i] && ![A320_LEVER.CL, A320_LEVER.FLX].some(v => Math.abs(L[i] - v) < 0.001)) this.gate[i] = false;
      }
    }
    // trim (Boeing manual electric trim; Airbus has auto-trim, the wheel still works on the ground)
    const tr = (d.has('KeyT') ? 1 : 0) * (d.has('ShiftLeft') || d.has('ShiftRight') ? -1 : 1);
    inp.trim = tr;
    if (gp && gp.mapping === 'standard') {
      if (gp.buttons[12]?.pressed) inp.trim = 1; if (gp.buttons[13]?.pressed) inp.trim = -1;
    }
  }
  // discrete lever detents: step one detent up or down (A320: IDLE <-> CL <-> FLX <-> TOGA)
  leverStep(ac, dir) {
    if (this.gpLever != null) return { changed: false }; // a hardware throttle axis sets the levers every frame
    const L = ac.input.levers;
    const airbus = ac.type.family === 'airbus';
    const stops = airbus ? [0, A320_LEVER.CL, A320_LEVER.FLX, 1] : [0, 0.25, 0.5, 0.75, 1];
    const names = airbus ? ['IDLE 慢车', 'CL 爬升', 'FLX 起飞', 'TOGA 最大'] : ['IDLE 慢车', '25%', '50%', '75%', '100% 最大'];
    const cur = Math.max(...L);
    let idx;
    if (dir > 0) {
      idx = stops.findIndex(s => s > cur + 0.015);
      if (idx < 0) idx = stops.length - 1;
    } else {
      idx = 0;
      for (let i = stops.length - 1; i >= 0; i--) { if (stops[i] < cur - 0.015) { idx = i; break; } }
    }
    const tgt = stops[idx];
    // stepping down only ever pulls levers back (a lever already below the detent, e.g. a shut-down engine, stays put)
    const changed = dir < 0 ? L.some(v => v > tgt + 0.005) : L.some(v => Math.abs(v - tgt) > 0.005);
    for (let i = 0; i < L.length; i++) L[i] = dir < 0 ? Math.min(L[i], tgt) : tgt;
    this.gate.fill(false);
    return { changed, tgt, label: names[idx] };
  }
  // gamepad buttons edge detection -> synthetic key events
  gamepadEdges() {
    const gp = this.gp; if (!gp || gp.mapping !== 'standard') return [];
    this._prev ??= [];
    const out = [];
    const map = { 0: 'KeyG', 1: 'KeyF', 2: 'ShiftF', 3: 'Space', 4: 'ShiftS', 5: 'ShiftW', 8: 'KeyC', 9: 'Escape', 14: 'Digit1', 15: 'Digit2' };
    gp.buttons.forEach((b, i) => { const was = this._prev[i]; if (b.pressed && !was && map[i]) { const c = map[i]; out.push(c.startsWith('Shift') ? { code: 'Key' + c.slice(5), shift: true } : { code: c }); } this._prev[i] = b.pressed; });
    return out;
  }
}
