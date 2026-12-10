// Beginner coach（新手教学）: two short lessons for someone who has never flown.
//   ① 起飞: from lined up on the runway to an autopilot climb and the first turn on the controller's heading.
//   ② 落地: the last 10 NM of an ILS approach, then a hand-flown flare, touchdown and stop.
// Every step first turns the pilot's head to the control and rings it on screen (and puts its key first on the
// bottom key bar), then says exactly which key, how far, and what number to watch. "▶ 演示这一步" does the step
// for you; "⏩ 全自动演示" runs the whole lesson on its own — still showing each control before working it.
// The demo presses the same keys a player would (they light up on the key bar) and flies the stick through
// input.assist until the player touches the controls.
import * as THREE from 'three';
import { clamp, wrap180, wrap360, R2D, FT, KT } from '../geo.js';
import { A320_LEVER } from '../aircraft/controls.js';
import { freqText } from '../atc/phrase.js';

const CANCEL = Symbol('cancel');
const STICK = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Numpad8', 'Numpad2', 'Numpad4', 'Numpad6', 'KeyQ', 'KeyE'];
const hdg3 = h => String(Math.round(wrap360(h)) % 360 || 360).padStart(3, '0');
const ft = v => Math.round(v).toLocaleString('en-US');
const cap = k => `<kbd>${k}</kbd>`;
const combo = ks => ks.map(cap).join('<i>+</i>');
const say = (keys, seq) => keys.map(ks => ks.join(' + ')).join(seq ? ' 然后 ' : ' 或 ');

// --------------------------------------------------------------------------------------- lesson ① take-off
function takeoffSteps(C) {
  const g = C.g, A = g.ac.type.family === 'airbus', P = g.ac.perf;
  const S = [];
  S.push({ id: 'hello', manual: true, dwell: 9, look: 'fly', t: '第 1 课：起飞',
    where: '你坐在左边的机长座位上。飞机已经停在跑道起点、对准跑道，发动机在转。',
    how: `大约 5 分钟：<b>要起飞许可 → 松刹车 → 加油门 → 拉杆抬头 → 收起落架 → 开自动驾驶 → 收襟翼 → 联系离场、转弯</b>。<br>每一步我都先把镜头转到要操作的地方（<span class="cc-y">黄框闪烁 + 圆圈</span>），再告诉你按哪个键、做到多少。屏幕最下面按键栏里<span class="cc-y">第一个闪的</span>，就是现在要按的键。`,
    why: '不会就点「▶ 演示这一步」，我做一遍给你看；想先完整看一遍，点「⏩ 全自动演示」。' });
  S.push({ id: 'pfd', manual: true, dwell: 11, look: 'pfd', label: '主飞行显示器 PFD', t: '先认识最重要的仪表：PFD',
    where: '圆圈圈住的这块屏幕，叫主飞行显示器（PFD）。',
    how: '<b>左边竖条 = 速度</b>（单位：节）<br><b>中间蓝天棕地 = 飞机的姿态</b>：机头抬起多少度、往哪边歪<br><b>右边竖条 = 高度</b>（单位：英尺）',
    why: '中间黄色的“小飞机”就是你的机头。起飞时眼睛主要看左边的速度和中间的姿态。' });
  S.push({ id: 'ready', look: 'radio', t: '用无线电告诉塔台：准备好起飞了',
    ring: () => (C.radio?.open ? C.optEl(o => /准备好起飞/.test(o.label)) : C.cueEl()), label: '选这一条',
    keys: () => (C.radio?.open ? [['Enter']] : [['空格']]), cue: () => (C.radio?.open ? '发送这句话' : '打开无线电'), codes: () => (C.radio?.open ? ['Enter'] : ['Space']),
    where: '按空格后，屏幕右边会弹出无线电面板。',
    how: () => (C.radio?.open ? '面板中间已经选中了「【塔台】报告准备好起飞」（亮框那条；没选中就按 Tab 换），按一下 <b>Enter</b> 把它说出去。' : '按一下 <b>空格</b>，打开无线电面板。'),
    done: X => !!X.atc?.tkoAsked || X.at('tkoclr'),
    why: '在跑道上，必须先得到塔台的“可以起飞”（cleared for takeoff）才能走。',
    act: async () => { await C.radioOpen(); await C.radioPick(o => /准备好起飞/.test(o.label)); } });
  S.push({ id: 'tkoclr', look: 'radio', t: '复诵塔台的起飞许可',
    ring: () => C.optEl(o => o.kind === 'rb' && o.ok) || C.radio?.el, label: () => (C.rbReady() ? '正确的复诵' : '塔台在说话，听完再复诵'),
    keys: () => (C.rbReady() ? [['Enter']] : []), cue: () => (C.rbReady() ? '发送复诵' : ''), codes: ['Enter'],
    ready: () => C.rbReady(), waitTxt: X => (X.atc?.twrWait ? '跑道上还有别的飞机，塔台让你先等。等塔台再叫你……' : '正在听塔台说话……'),
    where: '无线电面板里，塔台说完后会出现 A、B、C 三条复诵。',
    how: '三条里只有一条完全正确，我给它标了 <b class="cc-g">✓ 正确答案</b> 并已经选中。按 <b>Enter</b> 发送。',
    done: X => X.at('tkoclr'),
    why: '“复诵”就是把管制员的话原样说回去（跑道号 + cleared for takeoff），让他确认你听对了。',
    act: async () => {
      await C.radioOpen();
      while (!C.X.at('tkoclr')) {
        await C.until(X => C.rbReady() || X.at('tkoclr'), 90);
        if (C.X.at('tkoclr')) break;
        await C.radioPick(o => o.kind === 'rb' && o.ok); await C.sleep(1.5);
      }
    } });
  S.push({ id: 'park', look: ['parkbrk'], label: '停留刹车', t: '松开停留刹车（手刹）',
    keys: [['Shift', 'B']], cue: '松开停留刹车', codes: ['KeyB'],
    where: A ? '中间操纵台后部的 PARK BRK 旋钮（黄框）。' : '中间操纵台左下方的停留刹车（黄框）。',
    how: '先按住 <b>Shift</b>，再按一下 <b>B</b>。旋钮转到 OFF，屏幕上会提示“停留刹车 RELEASED”。',
    goal: X => ({ txt: X.s.parkBrake ? '停留刹车：<b class="cc-red">SET（还刹着）</b>' : '停留刹车：<b class="cc-g">已松开</b>', p: X.s.parkBrake ? 0 : 1 }),
    done: X => !X.s.parkBrake,
    why: '停留刹车就像汽车的手刹。松开以后，飞机只靠 B 键（脚刹）停住。',
    act: async () => { await C.radioClose(); await C.press('KeyB', true); } });
  S.push({ id: 'thrust', look: A ? ['thr0', 'thr1'] : ['thr0', 'thr1', 'toga'], label: '推力手柄（油门）', t: '把推力手柄推到起飞位置',
    keys: A ? [['Shift', 'W']] : [['W']], cue: A ? '推力进一个卡位' : '按住：加推力', codes: ['KeyW'],
    where: '中间操纵台最前面的两根黑色手柄，就是油门（推力手柄）。',
    how: A ? '按 <b>Shift + W</b> <b>两下</b>：第一下手柄跳到 <b>CL</b>，第二下跳到 <b>FLX</b>（起飞档）。发动机声音变大，飞机开始往前跑。'
      : '先<b>按住 W</b>，手柄推到一半左右（N1 约 40%）松手；再用鼠标<b>点一下手柄上方的 TO/GA 按钮</b>（黄框），自动油门会把推力推到起飞值。',
    goal: X => { const n1 = Math.round(X.f.engines.reduce((a, e) => a + e.n1, 0) / X.f.engines.length); return { txt: `发动机转速 N1 <b>${n1}%</b> → 起飞要 85% 以上${A ? '' : (X.af.vert === 'SRS' ? '（TO/GA ✓）' : '（还要点 TO/GA）')}`, p: n1 / 88 }; },
    done: X => (A ? X.lev.every(l => l >= A320_LEVER.FLX - 0.03) : X.af.vert === 'SRS'),
    why: 'N1 是发动机风扇转速的百分比，数字越大推力越大。起飞要用很大的推力。',
    act: async () => {
      if (A) { await C.press('KeyW', true); await C.sleep(0.9); await C.press('KeyW', true); }
      else { await C.hold('KeyW', X => X.lev[0] >= 0.42, 6); await C.sleep(1.2); await C.clickCtl('toga'); }
      C.setPilot('roll');
    } });
  S.push({ id: 'roll', look: 'fly', t: '加速：盯住跑道中线',
    doing: '我在用 Q / E 轻轻修方向，保持在中线上（看底部按键栏亮起的键），等速度涨到 VR……',
    keys: [['Q'], ['E']], cue: '方向舵 左 / 右', codes: ['KeyQ', 'KeyE'],
    where: '看窗外跑道中间那条白色虚线，让它一直在你正前方。',
    how: '飞机往左偏就<b>点一下 E</b>（往右修），往右偏就<b>点一下 Q</b>（往左修）——轻轻点，别按住不放。没偏就什么都不用做，看着左边的速度往上涨。',
    goal: X => { const ias = Math.round(X.air.ias || 0), off = C.offCenter(X); return { txt: `速度 <b>${ias}</b> 节 → ${P.vr} 节时抬头${off != null ? `　·　离中线 ${Math.abs(off).toFixed(1)} 米${Math.abs(off) > 2 ? (off > 0 ? '（偏右，点 Q）' : '（偏左，点 E）') : ''}` : ''}`, p: ias / P.vr }; },
    done: X => (X.air.ias || 0) >= P.vr - 16 || !X.f.onGround, // leave a few seconds to read the rotate step before VR
    why: '在地面上，Q / E 控制方向舵和前轮，飞机靠它走直线。',
    act: async () => { C.setPilot('roll'); await C.until(X => (X.air.ias || 0) >= P.vr - 16, 120); } });
  S.push({ id: 'rotate', look: 'fly', ring: () => ({ du: 'pfd' }), label: '看姿态：抬到 15°', doing: X => ((X.air.ias || 0) < P.vr ? `等速度到 ${P.vr} 节（现在 ${Math.round(X.air.ias || 0)}）……` : '按住 ↓：机头抬起来了，抬到 15° 左右'), t: `速度到 ${P.vr} 节：按住 ↓ 抬起机头`,
    keys: [['↓']], cue: '按住：拉杆抬头', codes: ['ArrowDown', 'Numpad2'], slow: true,
    where: '眼睛看 PFD（圆圈）中间的姿态：横线分别是 5°、10°、15°。',
    how: X => ((X.air.ias || 0) >= P.vr ? '<b class="cc-y">现在！</b>' : '') + `速度到 <b>${P.vr} 节</b>（叫 VR）时，<b>按住 ↓ 键</b>（往回拉杆），机头会慢慢抬起来。抬到大约 <b>15°</b> 就松开，保持住。别拉太猛，机尾会擦地。`,
    goal: X => (X.f.onGround && (X.air.pitch || 0) < 2
      ? { txt: `速度 <b>${Math.round(X.air.ias || 0)}</b> 节 → ${P.vr} 节时拉杆`, p: (X.air.ias || 0) / P.vr }
      : { txt: `机头抬起 <b>${(X.air.pitch || 0).toFixed(1)}°</b> → 15°　·　离地 ${Math.round(Math.max(0, X.air.ra || 0))} ft`, p: (X.air.pitch || 0) / 15 }),
    done: X => !X.f.onGround && (X.air.ra || 0) > 35,
    why: '↓ = 往回拉杆，机头向上；↑ = 往前推杆，机头向下。飞机离地靠的是机翼的升力，抬头让机翼“吃”到更多风。',
    act: async () => { C.setPilot('roll'); await C.until(X => (X.air.ias || 0) >= P.vr, 60); C.setPilot('rotate'); await C.until(X => !X.f.onGround && (X.air.ra || 0) > 35, 40); C.setPilot('climb'); } });
  S.push({ id: 'gear', look: ['gear'], peek: true, label: '起落架手柄', t: '确认在爬升：收起落架',
    keys: [['G']], cue: '收起落架', codes: ['KeyG'],
    ready: X => (X.air.vs || 0) > 300 && (X.air.ra || 0) > 30, waitTxt: '等右边的高度开始往上涨（“正上升率”）……',
    where: '仪表板中间偏右，带一个圆轮子形状把手的就是起落架手柄。',
    how: '按一下 <b>G</b>：手柄扳到 UP，轮子收进机身，大约 10 秒。机头保持在 15° 左右。',
    goal: X => ({ txt: `起落架 ${X.s.gearLever === 'UP' ? (X.f.gear > 0.01 ? '正在收起……' : '<b class="cc-g">已收起</b>') : '<b>放下</b>'}　·　上升率 ${Math.round(X.air.vs || 0)} 英尺/分`, p: X.s.gearLever === 'UP' ? 1 - X.f.gear : 0 }),
    done: X => X.s.gearLever === 'UP',
    why: '轮子露在外面阻力很大。先确认飞机真的在往上爬，再收轮子，免得掉回跑道。',
    act: async () => { await C.until(X => (X.air.vs || 0) > 300 && (X.air.ra || 0) > 30, 20); await C.press('KeyG'); } });
  S.push({ id: 'ap', look: [A ? 'ap1' : 'cmda'], peek: true, label: A ? '自动驾驶 AP1' : '自动驾驶 CMD A', t: '接通自动驾驶',
    keys: [['P']], cue: '接通自动驾驶', codes: ['KeyP'],
    ready: X => (X.air.ra || 0) > 150, waitTxt: X => `离地 100 英尺以上才能接通，再爬一会儿（现在 ${Math.round(X.air.ra || 0)} ft）……`,
    where: A ? '仪表板顶上那一排（遮光板）中间的 AP1 按钮。' : '仪表板顶上那一排（MCP）右边的 CMD A 按钮。',
    how: '按一下 <b>P</b>（或者用鼠标点那个按钮）。按钮亮绿灯、PFD 顶上出现 AP1 / CMD，就是接通了。从现在起方向键可以松开，飞机自己爬升。',
    done: X => X.af.ap,
    why: '真实航班离地几百英尺就会接通自动驾驶，飞行员把精力放在看仪表、听管制上。',
    act: async () => { await C.until(X => (X.air.ra || 0) > 400, 60); await C.press('KeyP'); } });
  if (A) S.push({ id: 'clb', look: ['thr0', 'thr1'], label: '推力手柄', t: '1500 英尺：油门收回到 CL 爬升档', ff: true,
    keys: [['S']], cue: '按住：收油门（停在 CL）', codes: ['KeyS'],
    ready: X => X.af.lvrClb || (X.air.ra || 0) > X.af.thrRedAgl, waitTxt: X => `等飞到离地 1500 英尺（现在 ${ft(X.air.ra || 0)}）。到了 PFD 会闪“LVR CLB”提醒你。`,
    where: '还是中间那两根推力手柄。',
    how: '<b>按住 S</b>，手柄往回退，到 <b>CL</b> 卡位会自己停住，这时松手。之后自动推力 A/THR 接管油门。',
    goal: X => { const l = X.lev[0], at = Math.abs(l - A320_LEVER.CL) < 0.03; return { txt: `手柄位置：<b>${at ? 'CL ✓' : l > A320_LEVER.CL ? 'FLX（起飞档）' : '低于 CL'}</b>`, p: at ? 1 : 0.3 }; },
    done: X => X.lev.every(l => Math.abs(l - A320_LEVER.CL) < 0.03),
    why: '起飞推力只用来离地。爬升用小一点的“爬升推力”，发动机更省油、更长寿。',
    act: async () => { await C.until(X => X.af.lvrClb || (X.air.ra || 0) > X.af.thrRedAgl, 120); await C.hold('KeyS', X => X.lev.every(l => Math.abs(l - A320_LEVER.CL) < 0.01), 5); } });
  S.push({ id: 'flaps', look: ['flaps'], peek: true, label: '襟翼手柄', t: '速度起来后：一档一档收襟翼',
    keys: [['Shift', 'F']], cue: '收一档襟翼', codes: ['KeyF'],
    ready: X => X.s.flapLever === 0 || (X.air.ias || 0) >= C.retractSpd(X), waitTxt: X => `等速度涨到 ${C.retractSpd(X)} 节再收下一档（现在 ${Math.round(X.air.ias || 0)}）……`,
    where: '中间操纵台右边、白色把手的襟翼手柄。',
    how: '速度够了就按 <b>Shift + F</b> 收一档。速度每涨到下一个数，就再收一档，一直收到 <b>0（UP）</b>。',
    goal: X => ({ txt: `襟翼 <b>${X.T.leverPositions[X.s.flapLever]}</b> → 0　·　速度 ${Math.round(X.air.ias || 0)} 节${X.s.flapLever > 0 ? `（收下一档要 ${C.retractSpd(X)}）` : ' <b class="cc-g">全收起 ✓</b>'}`, p: 1 - X.s.flapLever / Math.max(1, C.flap0) }),
    done: X => X.s.flapLever === 0,
    why: '襟翼是机翼后面伸出来的“延长板”，低速时多给升力。速度大了就不需要了，收起来阻力小。',
    act: async () => { while (C.X.s.flapLever > 0) { await C.until(X => (X.air.ias || 0) >= C.retractSpd(X), 120); await C.press('KeyF', true); await C.sleep(1.2); } } });
  S.push({ id: 'dep1', look: 'radio', t: '塔台叫你联系“离场”：复诵',
    ring: () => (C.radio?.open ? C.optEl(o => o.kind === 'rb' && o.ok) : C.cueEl()), label: '正确的复诵',
    keys: () => (C.radio?.open ? [['Enter']] : [['空格']]), cue: () => (C.radio?.open ? '发送复诵' : '打开无线电'), codes: () => (C.radio?.open ? ['Enter'] : ['Space']),
    ready: X => X.at('dephand'), waitTxt: '等塔台把你交给离场管制（离地 700 英尺左右）……',
    where: '无线电面板。',
    how: () => (C.radio?.open ? '选中带 <b class="cc-g">✓ 正确答案</b> 的那条复诵，按 <b>Enter</b>。' : '按 <b>空格</b> 打开无线电：塔台刚才说“联系离场 Departure”，要复诵一遍频率。'),
    done: X => X.at('vec') || (X.at('dephand') && !X.atc.pending),
    why: '飞机离开机场附近以后，归“离场管制”管。管制员换人时，你要换到他的频率。',
    act: async () => { await C.radioOpen(); await C.until(X => C.rbReady() || !X.atc.pending, 30); if (C.rbReady()) await C.radioPick(o => o.kind === 'rb' && o.ok); } });
  S.push({ id: 'dep2', look: 'radio', t: '换到离场管制的频率',
    ring: () => (C.X.onFreq('DEP') ? null : Math.abs(C.X.s.com1.stby - C.X.st('DEP')?.f) < 0.004 ? C.radio?.el.querySelector('.rd-tn.swap') : C.tuneEl('DEP')), label: () => (Math.abs(C.X.s.com1.stby - C.X.st('DEP')?.f) < 0.004 ? '再点 ⇆' : '先点这里'),
    keys: [], cue: '用鼠标点', codes: [],
    where: '无线电面板最下面一排“调备用频率”。',
    how: X => `用鼠标点 <b>DEP ${X.st('DEP') ? freqText(X.st('DEP').f) : ''}</b>，再点最右边的 <b>⇆</b>，把它换成正在用的频率（面板左上角的大数字）。`,
    done: X => X.onFreq('DEP') || X.at('vec'),
    why: '每个管制员守一个频率，就像对讲机的频道。⇆ 是把“备用”和“正在用”的频率对调。',
    act: async () => { await C.radioOpen(); if (Math.abs(C.X.s.com1.stby - C.X.st('DEP').f) > 0.004) await C.domClick(() => C.tuneEl('DEP')); await C.sleep(0.6); await C.domClick(() => C.radio.el.querySelector('.rd-tn.swap')); } });
  S.push({ id: 'dep3', look: 'radio', t: '向离场管制报到，并复诵他的指令',
    ring: () => (C.rbReady() ? C.optEl(o => o.kind === 'rb' && o.ok) : C.optEl(o => /向离场报到/.test(o.label))) || C.radio?.el, label: () => (C.rbReady() ? '正确的复诵' : '选这一条'),
    keys: [['Enter']], cue: () => (C.rbReady() ? '发送复诵' : '发送报到'), codes: ['Enter'],
    where: '无线电面板。',
    how: () => (C.rbReady() ? '离场管制回话了：给你一个高度和一个航向。选中 <b class="cc-g">✓ 正确答案</b>，按 <b>Enter</b> 复诵。' : '选中「【离场】向离场报到」，按 <b>Enter</b>：告诉他你在多高、要爬到多高。'),
    done: X => X.at('vec') && !X.atc.pending,
    why: '“报到”是告诉新的管制员：我来了，我在哪儿。他在雷达上认出你以后，就会开始给你指令。',
    act: async () => { await C.radioOpen(); if (!C.X.at('vec')) await C.radioPick(o => /向离场报到/.test(o.label)); await C.until(X => C.rbReady() || (X.at('vec') && !X.atc.pending), 30); if (C.rbReady()) await C.radioPick(o => o.kind === 'rb' && o.ok); } });
  S.push({ id: 'hdg', look: ['hdg'], label: A ? 'HDG 航向旋钮' : 'HEADING 航向窗', t: X => `用自动驾驶转弯：航向 ${X.atc?.assigned?.hdg != null ? hdg3(X.atc.assigned.hdg) : ''}`,
    keys: [['滚轮'], [A ? '右键' : '点 HDG SEL']], seq: true, cue: '鼠标：先滚轮，再' + (A ? '右键' : '点 HDG SEL'), codes: [],
    ready: X => X.atc?.assigned?.hdg != null,
    where: A ? '遮光板上的 HDG 旋钮（显示三位数的航向）。' : '遮光板 MCP 上的 HEADING 航向窗（三位数）。',
    how: X => { const h = X.atc?.assigned?.hdg != null ? hdg3(X.atc.assigned.hdg) : '—'; return A ? `把鼠标放在 HDG 旋钮上<b>滚动滚轮</b>，把数字转到 <b>${h}</b>（按住 Shift 再滚，一次跳 10°）。然后在旋钮上<b>点一下右键</b>（“拉出”），飞机就会转过去。` : `把鼠标放在 HEADING 窗上<b>滚动滚轮</b>转到 <b>${h}</b>（按住 Shift 一次 10°），再<b>点一下旁边的 HDG SEL</b> 按钮。`; },
    goal: X => { const t = X.atc?.assigned?.hdg; if (t == null) return null; const d = Math.abs(wrap180(X.af.fcu.hdg - t)); return { txt: `航向窗 <b>${hdg3(X.af.fcu.hdg)}</b> → ${hdg3(t)}　·　${X.af.lat === 'HDG' ? '<b class="cc-g">HDG 模式 ✓</b>' : '还没选 HDG 模式'}`, p: (1 - Math.min(1, d / 90)) * (X.af.lat === 'HDG' ? 1 : 0.9) }; },
    done: X => X.af.lat === 'HDG' && X.atc?.assigned?.hdg != null && Math.abs(wrap180(X.af.fcu.hdg - X.atc.assigned.hdg)) < 2,
    why: '管制员说“turn left heading 210”，就是让你把机头转到罗盘上的 210°。在自动驾驶上转旋钮，比自己压杆轻松得多。',
    act: async () => { await C.radioClose(); await C.turnTo('hdg', X => X.af.fcu.hdg, X => X.atc.assigned.hdg, true); await C.sleep(0.5); if (A) await C.clickCtl('hdg', 2); else await C.clickCtl('hdgsel'); C.lookFly(); } });
  S.push({ id: 'end', end: true, manual: true, look: 'fly', t: '第 1 课完成 🎉',
    where: '飞机现在由自动驾驶带着，按管制员给的高度和航向飞。',
    how: '你刚刚完成了一次真正的航班起飞：要许可 → 松刹车 → 加推力 → VR 抬头 → 正上升率收轮 → 自动驾驶 → 收襟翼 → 换频率、报到、按指令转弯。',
    why: '下一课教你落地：放轮子、减速、放襟翼，最后 600 英尺自己飞，拉平接地、刹停。' });
  return S;
}

// --------------------------------------------------------------------------------------- lesson ② landing
function landingSteps(C) {
  const g = C.g, T = g.ac.type, A = T.family === 'airbus', P = g.ac.perf;
  const ldgLever = T.flaps[P.ldgCfg]?.name || (A ? 'FULL' : '30'), ldgIdx = T.leverPositions.indexOf(ldgLever);
  // each flap notch has a top speed (VFE): wait until the speed is 6 kt under it
  const vfeOf = i => T.flaps.find(c => c.name === T.leverPositions[i])?.vfe ?? 999;
  const flapOk = X => (X.air.ias || 0) <= vfeOf(X.s.flapLever + 1) - 6;
  const S = [];
  S.push({ id: 'hello', manual: true, dwell: 9, look: 'fly', t: '第 2 课：落地',
    where: '飞机在跑道前方 10 海里（约 18 公里）、3000 英尺高，自动驾驶开着，正顺着无线电“下滑道”往跑道飞。',
    how: `这一课：<b>要着陆许可 → 放起落架 → 减速 → 放襟翼 → 准备刹车 → 600 英尺断开自动驾驶 → 自己飞到跑道 → 30 英尺拉平、收油门 → 反推刹车停住</b>。<br>每一步我都先转镜头、圈出位置，再告诉你按哪个键。最后几十英尺会自动放慢到 0.5 倍速，给你反应时间。`,
    why: '不会就点「▶ 演示这一步」；想先完整看一遍，点「⏩ 全自动演示」。' });
  S.push({ id: 'ils', manual: true, dwell: 11, look: 'pfd', label: 'PFD：两个菱形', t: '看懂“对准跑道”的两个菱形',
    where: '主飞行显示器 PFD（圆圈）。中间姿态球的<b>右边</b>和<b>下边</b>各有一个洋红色小菱形。',
    how: '<b>下边的菱形 = 左右</b>：在中间说明正对跑道（航向道 LOC）。<br><b>右边的菱形 = 高低</b>：在中间说明下滑角刚好（下滑道 G/S）。<br>两个菱形都在中间，飞机就正好顺着一条看不见的斜线滑向跑道。',
    why: '这条“看不见的斜线”是地面的 ILS 仪表着陆系统用无线电画出来的，雾天也能用。' });
  S.push({ id: 'call', look: 'radio', t: '告诉塔台：我在五边，要落地',
    ring: () => (C.radio?.open ? C.optEl(o => /报告五边/.test(o.label)) : C.cueEl()), label: '选这一条',
    keys: () => (C.radio?.open ? [['Enter']] : [['空格']]), cue: () => (C.radio?.open ? '发送这句话' : '打开无线电'), codes: () => (C.radio?.open ? ['Enter'] : ['Space']),
    where: '按空格后，屏幕右边会弹出无线电面板。',
    how: () => (C.radio?.open ? '选中「【塔台】报告五边」（亮框那条，没选中就按 Tab 换），按 <b>Enter</b>。' : '按一下 <b>空格</b>，打开无线电面板。'),
    done: X => !!X.atc?.landAsked || !!X.atc?.landClr,
    why: '没有塔台的“可以落地”（cleared to land），绝对不能落地——跑道上可能还有别的飞机。',
    act: async () => { await C.radioOpen(); await C.radioPick(o => /报告五边/.test(o.label)); } });
  S.push({ id: 'clr', look: 'radio', t: '复诵着陆许可',
    ring: () => C.optEl(o => o.kind === 'rb' && o.ok) || C.radio?.el, label: () => (C.rbReady() ? '正确的复诵' : '塔台在说话，听完再复诵'),
    keys: () => (C.rbReady() ? [['Enter']] : []), cue: () => (C.rbReady() ? '发送复诵' : ''), codes: ['Enter'],
    ready: () => C.rbReady(), waitTxt: X => (X.atc?.landWait ? '跑道上有飞机，塔台让你继续进近、先别落。等塔台再叫你……' : '正在听塔台说话……'),
    where: '无线电面板里，塔台说完会出现 A、B、C 三条复诵。',
    how: '选中带 <b class="cc-g">✓ 正确答案</b> 的那条（已经帮你选好了），按 <b>Enter</b>。发送后面板会自己收起。',
    done: X => !!X.atc?.landClr,
    why: '着陆许可要复诵跑道号和 “cleared to land”。',
    act: async () => { await C.radioOpen(); while (!C.X.atc.landClr) { await C.until(X => C.rbReady() || X.atc.landClr, 90); if (C.X.atc.landClr) break; await C.radioPick(o => o.kind === 'rb' && o.ok); await C.sleep(1.5); } await C.radioClose(); } });
  S.push({ id: 'gear', look: ['gear'], label: '起落架手柄', t: '放下起落架',
    keys: [['G']], cue: '放起落架', codes: ['KeyG'],
    where: '仪表板中间偏右，圆轮子形状把手的起落架手柄。',
    how: '按一下 <b>G</b>：手柄扳到 DOWN。大约 10 秒后三个绿灯亮，表示三组轮子都放好锁住了。',
    goal: X => ({ txt: `起落架 ${X.f.gear > 0.99 ? '<b class="cc-g">放好了（3 个绿灯）</b>' : X.s.gearLever === 'DOWN' ? '正在放下……' : '<b>收着</b>'}`, p: X.f.gear }),
    done: X => X.s.gearLever === 'DOWN' && X.f.gear > 0.99,
    why: '起落架放下以后阻力变大，飞机更容易减速——所以先放轮子，再把速度调小、一档一档放襟翼。',
    act: async () => { await C.radioClose(); await C.press('KeyG'); } });
  S.push({ id: 'spd', look: ['spd'], label: A ? 'SPD 速度旋钮' : 'IAS 速度窗', t: `减速到进近速度 ${P.vapp} 节`,
    keys: A ? [['左键']] : [['滚轮']], cue: A ? '鼠标：点一下速度旋钮' : '鼠标：滚轮调速度', codes: [],
    where: A ? '遮光板（仪表板顶上那排）最左边的 SPD 速度旋钮。' : '遮光板 MCP 左边的 IAS/MACH 速度窗。',
    how: A ? `用鼠标<b>左键点一下 SPD 旋钮</b>（“按入”= 管理速度）。窗口变成 ---，自动推力会按襟翼位置把速度减到 <b>${P.vapp} 节</b>。`
      : `把鼠标放在速度窗上<b>往下滚滚轮</b>，把数字调到 <b>${P.vapp}</b>（按住 Shift 滚一次跳 10）。自动油门会把速度减下来。`,
    goal: X => { const ias = Math.round(X.air.ias || 0); return { txt: `目标 ${X.af.fcu.spdManaged ? '管理速度 ✓' : Math.round(X.af.fcu.spd) + ' 节'}　·　现在速度 <b>${ias}</b> → ${P.vapp} 节`, p: clamp(1 - (ias - P.vapp) / 40, 0, 1) }; },
    done: X => X.af.fcu.spdManaged || Math.abs(X.af.fcu.spd - P.vapp) <= 3,
    why: `进近速度 VAPP = 最小着陆速度再加一点余量。太快会冲出跑道，太慢会失速。`,
    act: async () => { if (A) await C.clickCtl('spd', 0); else await C.turnTo('spd', X => X.af.fcu.spd, () => P.vapp, false); } });
  S.push({ id: 'flaps', look: ['flaps'], label: '襟翼手柄', t: `一档一档放襟翼到 ${ldgLever}`, ff: true,
    keys: [['F']], cue: '放一档襟翼', codes: ['KeyF'],
    ready: X => X.s.flapLever >= ldgIdx || flapOk(X),
    waitTxt: X => `速度还太快：等降到 ${vfeOf(X.s.flapLever + 1) - 6} 节以下再放下一档（现在 ${Math.round(X.air.ias || 0)}）……`,
    where: '中间操纵台右边、白色把手的襟翼手柄。',
    how: `按 <b>F</b> 放一档，等两三秒、速度降下来再按下一档，直到手柄到 <b>${ldgLever}</b>（着陆档）。每一档都有最大速度，卡片会提示你什么时候可以放下一档。`,
    goal: X => ({ txt: `襟翼 <b>${X.T.leverPositions[X.s.flapLever]}</b> → ${ldgLever}　·　速度 ${Math.round(X.air.ias || 0)}${X.s.flapLever < ldgIdx ? `（放下一档要低于 ${vfeOf(X.s.flapLever + 1) - 6}）` : ''}`, p: X.s.flapLever / ldgIdx }),
    done: X => X.s.flapLever >= ldgIdx,
    why: '襟翼放得越多，机翼在低速时升力越大，飞机才能慢慢地落地。但襟翼不结实，速度太快时放出来会被风吹坏。',
    act: async () => { while (C.X.s.flapLever < ldgIdx) { await C.until(flapOk, 150); await C.press('KeyF'); await C.sleep(2.2); } } });
  S.push({ id: 'brk', look: A ? ['spdbrk', 'abLO'] : ['spdbrk', 'autobrake'], label: '减速板手柄', t: '准备好落地后的刹车',
    keys: [['Shift', '/']], cue: '预位地面扰流板', codes: ['Slash'],
    where: A ? '中间操纵台左边的减速板手柄，和仪表板中间的 AUTO BRK 自动刹车按钮（LO）。' : '中间操纵台左边的减速板手柄，和仪表板上的 AUTO BRAKE 自动刹车旋钮。',
    how: A ? '① 按 <b>Shift + /</b> 预位地面扰流板（接地后机翼上的板会自动竖起来）。<br>② 用鼠标点一下 <b>LO</b> 自动刹车按钮。' : '① 按 <b>Shift + /</b> 预位地面扰流板。<br>② 用鼠标左键点 <b>AUTO BRAKE</b> 旋钮，转到 <b>2</b>。',
    goal: X => ({ txt: `扰流板 ${X.s.spoilerArm ? '<b class="cc-g">ARMED ✓</b>' : '没预位'}　·　自动刹车 <b>${X.s.autobrake}</b>${X.abLdg.includes(X.s.autobrake) ? ' ✓' : ''}`, p: (X.s.spoilerArm ? 0.5 : 0) + (X.abLdg.includes(X.s.autobrake) ? 0.5 : 0) }),
    done: X => X.s.spoilerArm && X.abLdg.includes(X.s.autobrake),
    why: '接地瞬间扰流板把机翼的升力“破坏”掉，轮子才压得实、刹得住；自动刹车会按设定的力度帮你刹。',
    act: async () => { if (!C.X.s.spoilerArm) await C.press('Slash', true); await C.sleep(0.6); if (A) await C.clickCtl('abLO');
      else { const pos = ['RTO', 'OFF', '1', '2', '3', 'MAX']; for (let k = 0; k < 6 && C.X.s.autobrake !== '2'; k++) await C.clickCtl('autobrake', pos.indexOf(C.X.s.autobrake) > 3 ? 2 : 0); } } });
  S.push({ id: 'apoff', look: [A ? 'ap1' : 'cmda'], peek: true, label: '断开自动驾驶', t: '600 英尺：断开自动驾驶，你来飞', ff: true,
    keys: [['P']], cue: '断开自动驾驶', codes: ['KeyP'],
    ready: X => (X.air.ra || 9999) < 650, waitTxt: X => `飞机正自己往下飞。等到离地 600 英尺（现在 ${ft(X.air.ra || 0)}）。嫌慢可以点「⏩ 快进」。`,
    where: '还是遮光板上的自动驾驶按钮（现在亮着绿灯）。',
    how: '按一下 <b>P</b>，会响一声“断开”提示音。自动油门还在帮你管速度，你只管方向和高低。',
    done: X => !X.af.ap,
    why: '真实航班大多由飞行员手动落地。从这里开始只剩大约 40 秒。',
    act: async () => { await C.until(X => (X.air.ra || 9999) < 620, 400); await C.press('KeyP'); C.setPilot('glide'); } });
  S.push({ id: 'glide', look: 'fly', ring: () => ({ du: 'pfd' }), label: '两个菱形保持在中间',
    doing: X => `我在轻轻扶杆，让两个菱形保持在中间（底部按键栏亮起的就是我在按的键）　·　离地 ${Math.round(X.air.ra || 0)} 英尺`, t: '对准跑道，顺着下滑道飞下去', slow: true,
    keys: [['↑'], ['↓'], ['←'], ['→']], cue: '轻点：修正方向和高低', codes: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
    where: '看窗外的跑道，再看 PFD 上的两个菱形。',
    how: A ? '空客的电传飞机：<b>不按键，它就保持现在的下降角度</b>。只有偏了才轻点：跑道往下跑（太高）点 <b>↑</b>，往上跑（太低）点 <b>↓</b>；偏左偏右点 <b>← / →</b>，点一下马上松开。' : '跑道往下跑（太高）轻点 <b>↑</b>，往上跑（太低）轻点 <b>↓</b>；偏左偏右轻点 <b>← / →</b>。737 是传统操纵，要一直轻轻扶着。',
    goal: X => C.glideGoal(X),
    done: X => (X.air.ra || 999) < 60 || X.f.onGround, urgent: true,
    why: '跑道入口那两排粗白条后面约 300 米的地方是“瞄准点”，让它在风挡上保持不动，就是在正确的下滑线上。',
    act: async () => { C.setPilot('glide'); await C.until(X => (X.air.ra || 999) < 60, 120); } });
  S.push({ id: 'flare', look: 'fly', t: '30 英尺：拉平，收油门', slow: true, urgent: true,
    doing: X => ((X.air.ra || 0) > 32 ? '盯着高度，等到 30 英尺……' : A ? '按住 ↓ 拉平；RETARD → Shift + S 收油门' : '按住 ↓ 拉平，自动油门收到慢车'),
    keys: A ? [['↓'], ['Shift', 'S']] : [['↓']], seq: A, cue: A ? '拉平 + 收油门' : '按住：轻轻拉平', codes: A ? ['ArrowDown', 'KeyS'] : ['ArrowDown'],
    where: '看跑道远端，别盯着脚下。',
    how: X => { const ra = Math.round(X.air.ra || 0); return (ra <= 32 && !X.f.onGround ? '<b class="cc-y">现在！</b>' : '') + (A ? '离地 <b>30 英尺</b>时（会听到“三十”），<b>按住 ↓ 一秒左右</b>把机头抬起 2–3°，让下降变慢；听到 “RETARD” 就按 <b>Shift + S</b> 把油门收到慢车。' : '离地 <b>30 英尺</b>时，<b>按住 ↓ 一秒左右</b>把机头抬起 2–3°，让下降变慢。737 的自动油门会在 27 英尺自己把油门收到慢车（屏幕显示 RETARD）。'); },
    goal: X => ({ txt: `离地 <b>${Math.max(0, Math.round(X.air.ra || 0))}</b> 英尺　·　下降率 ${Math.round(-(X.air.vs || 0))} 英尺/分（接地时最好 < 300）`, p: 1 - clamp((X.air.ra || 0) / 50, 0, 1) }),
    done: X => X.f.onGround,
    why: '“拉平”是把又快又陡的下降变成轻轻一放：机头稍抬、油门收掉，主轮先轻轻接地。',
    act: async () => { C.setPilot('flare'); if (A) { await C.until(X => (X.air.ra || 99) < 22, 30); await C.press('KeyS', true); } await C.until(X => X.f.onGround, 30); C.setPilot('rollout'); } });
  S.push({ id: 'rollout', look: 'fly', t: '接地了：反推 + 刹车', urgent: true,
    doing: '按住 R 反推，自动刹车在刹……',
    keys: [['R'], ['B']], cue: '按住 R 反推 / B 刹车', codes: ['KeyR', 'KeyB'],
    where: '看跑道中线，用 Q / E 保持在中间。',
    how: '<b>按住 R</b> 打开反推（发动机往前吹气帮你减速），速度降到 70 节左右松开 R。自动刹车已经在刹，想刹得更狠就<b>按住 B</b>。',
    goal: X => ({ txt: `地速 <b>${Math.round(X.air.gs || 0)}</b> 节 → 停下${X.f.engines.some(e => e.reverser > 0.5) ? '　·　反推 ✓' : ''}`, p: 1 - clamp((X.air.gs || 0) / 140, 0, 1) }),
    done: X => (X.air.gs || 0) < 30,
    why: '大飞机落地时还有 250 多公里每小时，要靠反推、扰流板、刹车一起才能在两三公里内停下。',
    act: async () => { C.setPilot('rollout'); await C.hold('KeyR', X => (X.air.gs || 0) < 70, 40); await C.hold('KeyB', X => (X.air.gs || 0) < 28, 60); } });
  S.push({ id: 'stop', look: 'fly', t: '慢慢停住',
    keys: [['B']], cue: '按住刹车', codes: ['KeyB'],
    how: '<b>按住 B</b> 直到飞机停下。',
    goal: X => ({ txt: `地速 <b>${Math.round(X.air.gs || 0)}</b> 节`, p: 1 - clamp((X.air.gs || 0) / 30, 0, 1) }),
    done: X => (X.air.gs || 0) < 2,
    act: async () => { await C.hold('KeyB', X => (X.air.gs || 0) < 1.5, 60); C.setPilot(null); } });
  S.push({ id: 'end', end: true, manual: true, look: 'fly', t: '第 2 课完成：你落地了 🎉',
    where: '上方展开的“着陆报告”给这次落地打了分：接地有多重、落在跑道哪里、偏不偏。',
    how: X => { const L = g.lessons?.landings?.slice(-1)[0]; return L ? `这次着陆 <b>${L.score} 分</b>：接地率 ${L.vs} 英尺/分（< 240 算优秀），落在跑道入口后 ${L.alongFt} 英尺（理想 1000–3000）。` : '落地完成。'; },
    why: '想更熟练：再练几次，或者在开始界面选“10 海里五边”自由飞；准备好了就试试从登机口开始的完整航班。' });
  return S;
}

// =========================================================================================================
export class Coach {
  constructor(game, which) {
    this.g = game; this.which = which; this.on = true;
    this.mode = 'follow'; this.i = 0; this.ph = 'show'; this.phT = 0; this.okT = 0; this.stuckT = 0;
    this.run = 0; this.waiters = []; this.demoing = false;
    this.pilot = null; this.iq = 0; this.ip = 0; this.lit = new Set();
    this.hl = []; this.ringT = null; this.cache = {}; this.uiT = 0;
    const ac = game.ac, atc = game.atc;
    this.flap0 = Math.max(1, ac.sys.sw.flapLever);
    if (which === 'takeoff' && atc) { // the first officer has set the clearance into the FCU / MCP
      ac.af.fcu.alt = atc.pat?.patAlt ?? ac.af.fcu.alt;
      ac.af.fcu.hdg = Math.round(wrap360(atc.rwyEnd.hdg - (atc.apt.magvar || 0)));
    }
    this.steps = which === 'land' ? landingSteps(this) : takeoffSteps(this);
    this.build();
    this.enter(0);
    if (new URLSearchParams(location.search).get('auto') === '1') this.setMode('auto');
  }
  get X() { return this.g.lessons.X; }
  get radio() { return this.g.atc?.radio; }
  get step() { return this.steps[this.i]; }
  get holdSim() { return this.on && this.which === 'land' && this.mode === 'follow' && !!this.step?.manual && !this.step?.end && !this.demoing; }
  val(v, X) { return typeof v === 'function' ? v(X) : v; }

  // ------------------------------------------------------------------------------------------- DOM
  build() {
    const el = this.card = document.getElementById('coach');
    el.innerHTML = `<div class="cc-head"><span class="cc-ttl">新手教学 · ${this.which === 'land' ? '② 落地' : '① 起飞'}</span><span class="cc-n"></span><button class="cc-min" title="收起 / 展开（K）">–</button></div>
      <div class="cc-prog"><i></i></div>
      <div class="cc-body"><div class="cc-no"></div><h3 class="cc-t"></h3><div class="cc-rows"></div><div class="cc-why"></div></div>
      <div class="cc-status"></div>
      <div class="cc-btns"><button class="cc-ok pri">明白了，下一步 ›</button><button class="cc-demo pri">▶ 演示这一步</button><button class="cc-auto">⏩ 全自动演示</button><button class="cc-ff">⏩ 快进</button><button class="cc-look" title="镜头再转过去看一次">👀 再看一次</button><button class="cc-skip" title="跳过这一步">跳过 ›</button></div>
      <div class="cc-end"></div>`;
    el.classList.add('show');
    const stop = e => e.stopPropagation();
    el.addEventListener('pointerdown', stop); el.addEventListener('wheel', stop);
    const q = s => el.querySelector(s);
    q('.cc-min').onclick = () => this.toggleCard();
    q('.cc-ok').onclick = () => this.next();
    q('.cc-demo').onclick = () => this.demo();
    q('.cc-auto').onclick = () => this.setMode(this.mode === 'auto' ? 'follow' : 'auto');
    q('.cc-look').onclick = () => { this.look(this.step); this.ph = this.ph === 'ok' ? 'ok' : 'show'; this.phT = 0; };
    q('.cc-skip').onclick = () => this.next();
    q('.cc-ff').onclick = () => { this.ffOn = !this.ffOn; this.g.rate = this.ffOn ? 4 : 1; };
    this.ptr = document.getElementById('coach-ptr');
    this.ptr.innerHTML = '<i class="cp-ring"></i><span class="cp-lbl"></span><b class="cp-arrow">➜</b>';
  }
  toggleCard(v = this.card.classList.contains('min')) { this.card.classList.toggle('min', !v); }
  set(sel, html) { if (this.cache[sel] === html) return; this.cache[sel] = html; this.card.querySelector(sel).innerHTML = html; }

  // ------------------------------------------------------------------------------------------- step flow
  enter(i) {
    const prev = this.step;
    this.cancel();
    this.i = clamp(i, 0, this.steps.length - 1);
    this.ph = 'show'; this.phT = 0; this.okT = 0; this.stuckT = 0;
    if (this.ffOn) { this.ffOn = false; this.g.rate = 1; }
    const st = this.step;
    if (prev && prev.look === 'radio' && st && st.look !== 'radio' && this.radio?.open) this.radio.show(false);
    this.look(st);
    this.cache = {}; this.uiT = 0;
    if (st.end) { this.setMode('follow', true); this.showEnd(); } else this.card.querySelector('.cc-end').innerHTML = '';
    if (this.mode === 'auto') this.demo();
  }
  next() { if (this.i < this.steps.length - 1) this.enter(this.i + 1); }
  markOk() {
    const st = this.step;
    this.ph = 'ok'; this.okT = 0;
    this.cancel(); this.hl = []; this.applyHl(); this.ringT = null;
    if (st.peek && !this.g.ac.fdm.onGround && !this.g.ac.af.ap) this.lookFly();
  }
  setMode(m, quiet) {
    if (m === this.mode) return;
    this.mode = m;
    if (m === 'auto') { if (this.ph !== 'ok') this.demo(); }
    else {
      this.cancel();
      if (!quiet && this.pilot) this.g.hud.toast('演示停了。驾驶杆还由我扶着——你一按方向键或 Q / E，就交给你。', 'info', 6000);
    }
    this.cache = {};
  }
  // where to look and what to ring for a step
  look(st) {
    if (!st) return;
    const X = this.X, lk = this.val(st.look, X);
    this.hl = Array.isArray(lk) ? lk : [];
    if (Array.isArray(lk)) { this.aimAt(lk); this.ringT = { ctl: lk }; }
    else if (lk === 'pfd') { this.aimDu('pfd'); this.ringT = { du: 'pfd' }; }
    else if (lk === 'fly') { this.lookFly(); this.ringT = null; }
    else this.ringT = null; // radio: ringed by st.ring
    this.applyHl();
  }
  applyHl() { const ck = this.g.cockpit; if (ck && ck.hlKey !== this.hl.join(',')) ck.highlight(this.hl); }
  lookFly() {
    const cams = this.g.cams;
    if (cams.mode !== 'cockpit' || cams.walk) return;
    Object.assign(cams.head, { tYaw: 0, tPitch: -10, tFov: 66, tdx: 0 });
  }
  aimDu(name) {
    const g = this.g, ck = g.cockpit, cams = g.cams, du = ck?.du?.[name]; if (!du) return;
    if (cams.mode !== 'cockpit') g.setView('cockpit');
    const eye = cams.seatEye(new THREE.Vector3(...g.ac.type.eye)), d = du.mesh.position.clone().sub(eye), fwd = -d.z;
    Object.assign(cams.head, { tYaw: Math.atan2(-d.x, fwd) * R2D, tPitch: Math.atan2(d.y, Math.hypot(d.x, fwd)) * R2D, tFov: 44, tdx: 0 });
    this.clearOfCard();
  }
  aimAt(ids) { this.g.lessons.lookAt(ids); this.clearOfCard(); }
  // keep what is ringed clear of the card: when the card reaches the middle of a narrow window, turn the head so the
  // target sits in the free part of the screen to the right of it
  clearOfCard() {
    const h = this.g.cams.head, W = innerWidth, Hh = innerHeight;
    if (!this.card || this.card.classList.contains('min') || this.g.cams.mode !== 'cockpit') return;
    const right = this.card.getBoundingClientRect().right;
    if (W / 2 - right > 210) return;
    const x = right + (W - right) * 0.5, half = Math.atan(Math.tan((h.tFov || this.g.camera.fov) * Math.PI / 360) * W / Hh);
    h.tYaw += Math.atan((x - W / 2) / (W / 2) * Math.tan(half)) * R2D;
  }

  // ------------------------------------------------------------------------------------------- per frame
  update(dt) { this.fly(dt, this.X); }
  frame(rdt) {
    if (!this.on || !this.g.ac) return;
    const X = this.X;
    if (!this.g.paused) {
      for (const w of [...this.waiters]) {
        if (w.fn ? w.fn(X) : false) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(true); continue; }
        w.t -= rdt; if (w.t <= 0) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(!w.fn); }
      }
      this.tick(rdt, X);
    }
    this.uiT -= rdt; if (this.uiT <= 0) { this.uiT = 0.12; this.render(X); }
    this.placeRing();
  }
  tick(rdt, X) {
    const st = this.step; if (!st) return;
    this.phT += rdt;
    if (this.ph === 'ok') { this.okT += rdt; if (this.okT > (st.urgent ? 0.25 : this.mode === 'auto' ? 1.4 : 1.1) && !st.end) this.next(); return; }
    if (!st.manual && st.done(X)) { this.markOk(); return; }
    if (this.ph === 'show' && !this.demoing && this.phT > 1.5) {
      this.ph = 'yours';
      if (st.peek && !X.f.onGround && !X.af.ap && this.mode !== 'auto') setTimeout(() => this.lookFly(), 1200);
    }
    const ready = !st.ready || st.ready(X);
    if (this.ph === 'yours' && ready) this.stuckT += rdt;
    // fast-forward while just waiting for the aeroplane (automatic in the demo)
    if (this.ffOn && ready) { this.ffOn = false; this.g.rate = 1; }
    else if (!ready && !this.ffOn && this.mode === 'auto' && st.ff && this.phT > 2) { this.ffOn = true; this.g.rate = 4; }
    // slow motion for the busy seconds (rotation, flare) when you fly it yourself
    const f = X.f, a = X.air, busy = st.slow && this.mode === 'follow' && !this.ffOn && (
      (this.which === 'takeoff' && f.onGround && (a.ias || 0) > X.P.vr - 12) ||
      (this.which === 'land' && !f.onGround && (a.ra ?? 999) < 110 && !X.af.ap));
    if (busy && this.g.rate !== 0.5) { this.g.rate = 0.5; this.slowOn = true; }
    else if (!busy && this.slowOn) { this.slowOn = false; if (this.g.rate === 0.5) this.g.rate = 1; }
  }

  // ------------------------------------------------------------------------------------------- demo runner
  async demo() {
    const st = this.step;
    if (!st || this.demoing || this.ph === 'ok' || st.end) return;
    this.demoing = true;
    const run = this.run;
    try {
      if (st.manual) { await this.sleep(st.dwell || 8); if (this.mode === 'auto') this.next(); return; }
      this.ph = 'show'; this.phT = 0; this.look(st);
      this.doing = '先看位置……';
      const lateLand = this.which === 'land' && (this.X.air.ra ?? 9999) < 2200 && ['call', 'clr', 'gear', 'spd', 'flaps', 'brk'].includes(st.id);
      await this.sleep(st.urgent ? 0.3 : lateLand ? 0.6 : this.mode === 'auto' ? 2.6 : 1.8); // urgent / late-approach steps act promptly
      this.ph = 'doing'; this.doing = st.doing || ''; // may be a function of the aeroplane state, shown live
      await this.until(X => !st.ready || st.ready(X), 900);
      if (st.act) await st.act(this);
      this.ph = 'wait'; this.doing = '';
    } catch (e) { if (e !== CANCEL) console.warn('coach demo', e); }
    finally { if (run === this.run) this.demoing = false; }
  }
  cancel() {
    this.run++;
    const ws = this.waiters; this.waiters = [];
    for (const w of ws) w.rej(CANCEL);
    this.demoing = false; this.doing = '';
    for (const c of this.held || []) this.g.input.virt.delete(c);
    this.held = new Set();
  }
  guard(run) { if (run !== this.run) throw CANCEL; }
  sleep(sec) { const run = this.run; return new Promise((res, rej) => this.waiters.push({ t: sec, res, rej })).then(v => { this.guard(run); return v; }); }
  until(fn, max = 1e9) { const run = this.run; return new Promise((res, rej) => this.waiters.push({ fn, t: max, res, rej })).then(v => { this.guard(run); return v; }); }
  flashKeys() { for (const k of this.card.querySelectorAll('.cc-keys kbd')) { k.classList.remove('press'); void k.offsetWidth; k.classList.add('press'); } }
  async press(code, shift = false) {
    this.doing = '按下 ' + (shift ? 'Shift + ' : '') + code.replace(/^Key|^Digit/, '').replace('Slash', '/').replace('Space', '空格');
    this.flashKeys();
    this.g.input.pressed.push({ code, shift, ctrl: false, alt: false });
    await this.sleep(0.45);
  }
  async hold(code, fn, max = 30) {
    this.doing = '按住 ' + code.replace(/^Key/, '');
    this.flashKeys();
    this.g.input.virt.add(code); this.held.add(code);
    try { await this.until(fn, max); } finally { this.g.input.virt.delete(code); this.held.delete(code); }
  }
  ctlOf(id) { for (const p of this.g.cockpit?.panels || []) { const c = p.controls.find(x => x.id === id); if (c) return c; } return null; }
  async clickCtl(id, btn = 0) {
    const c = this.ctlOf(id); if (!c) return;
    this.hl = [id]; this.applyHl(); this.ringT = { ctl: [id] }; this.aimAt([id]);
    this.doing = '用鼠标' + (btn === 2 ? '右键' : '') + '点 ' + (c.name || c.label || id).split(' ')[0];
    await this.sleep(1.0);
    c.click(btn); this.g.cockpit.touch(c);
    await this.sleep(0.5);
  }
  // wheel a knob until its value reaches the target (Shift-steps of 10 first)
  async turnTo(id, get, target, wrapDeg) {
    const c = this.ctlOf(id); if (!c) return;
    this.hl = [id]; this.applyHl(); this.ringT = { ctl: [id] }; this.aimAt([id]);
    this.doing = '用鼠标滚轮转 ' + (c.name || id).split(' ')[0];
    await this.sleep(1.0);
    for (let n = 0; n < 80; n++) {
      const X = this.X, d = wrapDeg ? wrap180(target(X) - get(X)) : target(X) - get(X);
      if (Math.abs(d) < 0.5) break;
      c.wheel(Math.sign(d), Math.abs(d) >= 10); this.g.cockpit.touch(c);
      await this.sleep(Math.abs(d) >= 10 ? 0.16 : 0.09);
    }
  }
  // ---- radio
  rbReady() { const a = this.g.atc, p = a?.pending; return !!p && a.onFreq(p.f) && p.heardOnce; }
  optIndex(pred) { const r = this.radio; if (!r?.open) return -1; r.refresh(); return (r.opts || []).findIndex(pred); }
  optEl(pred) { const i = this.optIndex(pred); return i < 0 ? null : this.radio.el.querySelector(`.rd-opt[data-i="${i}"]`); }
  tuneEl(role) { const f = this.g.atc?.stations?.[role]?.f; return [...(this.radio?.el.querySelectorAll('.rd-tn') || [])].find(b => b.dataset.f && Math.abs(+b.dataset.f - f) < 0.004) || null; }
  cueEl() { return document.querySelector('#keybar .kb-cue'); }
  async radioOpen() { if (this.radio && !this.radio.open) { await this.press('Space'); await this.until(() => this.radio.open, 3); } }
  async radioClose() { if (this.radio?.open) await this.press('Space'); }
  async radioPick(pred, max = 30) {
    await this.until(() => this.optIndex(pred) >= 0, max);
    const r = this.radio, i = this.optIndex(pred); if (i < 0) return false;
    r.sel = i; r.refresh();
    this.ringT = { el: () => r.el.querySelector(`.rd-opt[data-i="${i}"]`), label: '选中这一条' };
    this.doing = '选中这句话，按 Enter';
    await this.sleep(1.2);
    await this.press('Enter');
    await this.sleep(0.6);
    return true;
  }
  async domClick(getEl) {
    const el = getEl(); if (!el) return;
    this.ringT = { el: getEl, label: '点这里' }; this.doing = '用鼠标点 ' + el.textContent.trim();
    await this.sleep(1.0);
    el.classList.add('cc-press'); el.click(); setTimeout(() => el.classList.remove('cc-press'), 400);
    await this.sleep(0.5);
  }

  // ------------------------------------------------------------------------------------------- demo pilot
  setPilot(m) { this.pilot = m; if (!m) { this.g.input.assist = null; this.lit.clear(); } this.iq = 0; this.ip = 0; }
  fly(dt, X) {
    const inp = this.g.input, mode = this.pilot;
    if (!mode) return;
    if (STICK.some(c => inp.down.has(c))) { this.setPilot(null); this.g.hud.toast('你接管了操纵，驾驶杆交给你了。', 'info', 3000); return; }
    const { f, air: a, af } = X;
    if (af.ap && mode !== 'roll' && mode !== 'rollout') { this.setPilot(null); return; }
    if (dt <= 0) return;
    const q = f.w.x * R2D, p = -f.w.z * R2D, r = -f.w.y * R2D;
    const atc = X.atc, E = atc?.rwyEnd, theta = a.pitch || 0, gamma = a.fpa ?? theta, ra = a.ra ?? 0, ias = a.ias || 0;
    let qCmd = null, pitch = 0, roll = 0, yaw = 0;
    const n1 = X.ac.nav?.rx?.nav1, ils = n1?.valid && n1.kind === 'ILS';
    // lateral: runway centreline on the ground, runway course / localiser in the air
    if (f.onGround) {
      const off = this.offCenter(X);
      if (E && off != null) { const k = clamp(45 / Math.max(20, a.gs || 0), 0.3, 1.4); yaw = clamp((0.09 * wrap180(E.hdg - a.hdg) - 0.03 * off) * k - 0.2 * r, -1, 1); }
    } else {
      let trkT = E ? E.hdg : a.trk;
      if ((mode === 'glide' || mode === 'flare') && ils) { const k = clamp(n1.alongM / 9000, 0.25, 1.4); trkT = n1.crsTrue + clamp(-n1.offsetM / (12 * k), -20, 20); }
      const lim = mode === 'flare' ? 3 : 12;
      roll = this.rollStick(clamp(wrap180(trkT - a.trk) * 1.5, -lim, lim), a.bank || 0, p, X, dt);
      if (mode === 'flare' && ra < 25 && E) yaw = clamp(0.06 * wrap180(E.hdg - a.hdg), -0.6, 0.6);
    }
    // pitch
    if (mode === 'rotate' || mode === 'climb') {
      const thT = 15 + clamp((ias - (X.P.v2 + 10)) * 0.3, -6, 3);
      qCmd = clamp(0.8 * (thT - theta), -2, 3);
      if (f.onGround && theta > (X.A ? 9.5 : 8)) qCmd = Math.min(qCmd, 0.6);
    } else if (mode === 'glide') {
      let gT = -3;
      if (ils && n1.gsValid) {
        const ref = Math.max(12, Math.max(0, (n1.thrDistM ?? n1.alongM) + 300) * 0.024);
        gT = -(n1.gsAngle || 3) + clamp(-n1.gsErrM / ref, -2, 2);
      }
      qCmd = clamp(0.85 * (gT - gamma), -2, 2);
    } else if (mode === 'flare') {
      const V = Math.max(40, a.tas || 0) * KT, vs = -(Math.max(0, ra) / 5 + 2) * 60;
      let gT = Math.asin(clamp(vs * FT / 60 / V, -0.2, 0.1)) * R2D;
      if (ra > 45 && ils && n1.gsValid) {
        const ref = Math.max(12, Math.max(0, (n1.thrDistM ?? n1.alongM) + 300) * 0.024);
        gT = -(n1.gsAngle || 3) + clamp(-n1.gsErrM / ref, -1.5, 1.5);
      }
      qCmd = clamp((X.A ? 1.0 : 1.6) * (gT - gamma), -2, 3); // the 737 elevator answers slower than the fly-by-wire: ask harder
    } else if (mode === 'rollout') pitch = theta > 0.6 ? -0.2 : 0;
    if (qCmd != null) pitch = this.pitchStick(qCmd, q, X, dt);
    inp.assist = { pitch, roll, yaw };
    const L = this.lit; L.clear();
    if (pitch > 0.05) L.add('ArrowDown'); if (pitch < -0.05) L.add('ArrowUp');
    if (roll > 0.05) L.add('ArrowRight'); if (roll < -0.05) L.add('ArrowLeft');
    if (yaw > 0.08) L.add('KeyE'); if (yaw < -0.08) L.add('KeyQ');
  }
  // stick for a pitch-rate demand: the A320 in flight is a rate-command fly-by-wire, the rest a PI loop on the elevator
  pitchStick(qCmd, q, X, dt) {
    const law = X.ac.laws.law;
    if (X.A && (law === 'NORMAL' || law === 'FLARE')) {
      this.iq = 0;
      const s = qCmd / (law === 'FLARE' ? 6 : qCmd > 0 ? 5.5 : 6.5);
      return law === 'NORMAL' && Math.abs(s) < 0.045 ? 0 : clamp(s, -1, 1);
    }
    const e = qCmd - q, fl = this.pilot === 'flare';
    this.iq = clamp(this.iq + e * dt * (fl ? 0.16 : 0.08), -0.7, 0.7);
    return clamp((fl ? 0.2 : 0.12) * e + this.iq, -1, 1);
  }
  rollStick(phiT, phi, p, X, dt) {
    const law = X.ac.laws.law, pc = clamp(1.5 * (phiT - phi), -8, 8);
    if (X.A && (law === 'NORMAL' || law === 'FLARE')) { this.ip = 0; const s = pc / 15; return Math.abs(s) < 0.045 ? 0 : clamp(s, -1, 1); }
    const e = pc - p;
    this.ip = clamp(this.ip + e * dt * 0.03, -0.5, 0.5);
    return clamp(0.05 * e + this.ip, -1, 1);
  }
  offCenter(X) { const atc = X.atc, en = atc?.playerEN; if (!atc?.rwyEnd || !en) return null; return atc.rwyFrame(en[0], en[1], atc.rwyEnd).right; }
  retractSpd(X) {
    const lv = X.s.flapLever, P = X.P;
    if (X.A) return lv >= 2 ? P.fSpeed : P.sSpeed;
    return lv > 3 ? P.v2 + 15 : lv === 3 ? P.v2 + 30 : lv === 2 ? P.v2 + 40 : P.v2 + 55;
  }
  glideGoal(X) {
    const n1 = X.ac.nav?.rx?.nav1, ra = Math.round(X.air.ra || 0);
    if (!n1?.valid) return { txt: `离地 ${ra} 英尺`, p: null };
    const gs = n1.gsValid ? n1.gsDev : 0, lc = n1.locDev || 0;
    // gsDev > 0: above the glide path; locDev > 0: right of the course (the runway is off to the left)
    const v = Math.abs(gs) < 0.3 ? '高低 ✓' : gs > 0 ? '偏高（轻点 ↑）' : '偏低（轻点 ↓）';
    const h = Math.abs(lc) < 0.3 ? '左右 ✓' : lc > 0 ? '跑道在左边（轻点 ←）' : '跑道在右边（轻点 →）';
    return { txt: `<b>${v}</b>　·　<b>${h}</b>　·　离地 ${ra} 英尺`, p: 1 - clamp((Math.abs(gs) + Math.abs(lc)) / 2, 0, 1) };
  }

  // ------------------------------------------------------------------------------------------- card
  render(X) {
    const st = this.step, n = this.steps.length;
    if (!st) return;
    const busyView = this.g.cams?.mode === 'cockpit' && !st.manual && !st.end && st.look === 'fly';
    this.card.classList.toggle('fly-compact', busyView);
    this.set('.cc-n', `${this.i + 1} / ${n}`);
    this.card.querySelector('.cc-prog i').style.width = (100 * (this.i + (this.ph === 'ok' ? 1 : 0)) / n) + '%';
    this.set('.cc-no', st.end ? '完成' : st.manual ? '先看一看' : `第 ${this.i + 1} 步`);
    this.set('.cc-t', this.val(st.t, X) + (this.ph === 'ok' ? ' <span class="cc-done">✓</span>' : ''));
    const keys = this.val(st.keys, X) || [];
    const goal = st.goal ? st.goal(X) : null;
    const rows = [];
    if (st.where) rows.push(`<div class="cc-r where"><b>👀 看哪里</b><span>${this.val(st.where, X)}</span></div>`);
    if (st.how) rows.push(`<div class="cc-r"><b>${st.manual ? '📖 说明' : '✋ 怎么做'}</b><span>${keys.length ? `<span class="cc-keys">${keys.map(combo).join(`<i class="or">${st.seq ? '然后' : '或'}</i>`)}</span>` : ''}${this.val(st.how, X)}</span></div>`);
    if (goal) rows.push(`<div class="cc-r goal"><b>🎯 做到</b><span><em>${goal.txt}</em>${goal.p != null ? `<i class="cc-m"><i style="width:${Math.round(100 * clamp(goal.p, 0, 1))}%"></i></i>` : ''}</span></div>`);
    this.set('.cc-rows', rows.join(''));
    this.set('.cc-why', st.why ? '💡 ' + this.val(st.why, X) : '');
    // status line
    const ready = !st.ready || st.ready(X);
    let s = '';
    if (st.end) s = '';
    else if (this.ph === 'ok') s = '<b class="cc-g">✓ 做到了！</b>' + (this.i < n - 1 ? '　下一步……' : '');
    else if (st.manual) s = this.mode === 'auto' ? '📖 读一读，马上继续……' : (this.holdSim ? '📖 读完点「明白了，下一步」（阅读期间已为你保持位置，不用着急）。' : '读完点「明白了，下一步」。');
    else if (this.demoing || this.mode === 'auto') s = `🤖 <b>演示中：</b>${!ready && this.ph !== 'show' ? this.val(st.waitTxt, X) || '等飞机……' : this.val(this.doing, X) || '……'}`;
    else if (this.ph === 'show') s = st.look === 'radio'
      ? (this.radio?.open ? '👀 <b>看右边无线电面板：</b>金框圈出来的就是。' : '👀 <b>看底部按键栏：</b>先按空格打开无线电面板。')
      : '👀 <b>先看位置：</b>镜头转过去了，黄框在闪的就是。';
    else if (!ready) s = '⏳ ' + (this.val(st.waitTxt, X) || '稍等……');
    else s = `✋ <b>轮到你：</b>${keys.length ? say(keys, st.seq) : '按上面说的做'}${this.stuckT > 18 ? '　<span class="cc-y">不会？点「▶ 演示这一步」</span>' : ''}`;
    if (this.slowOn) s += '　<span class="cc-slow">慢动作 0.5×</span>';
    if (this.ffOn) s += '　<span class="cc-slow">快进 4×</span>';
    this.set('.cc-status', s);
    // buttons
    const vis = (sel, v) => { const b = this.card.querySelector(sel); if (b.style.display !== (v ? '' : 'none')) b.style.display = v ? '' : 'none'; };
    const auto = this.mode === 'auto';
    vis('.cc-ok', st.manual && !st.end && !auto);
    vis('.cc-demo', !st.manual && !auto && this.ph !== 'ok' && !this.demoing);
    vis('.cc-auto', !st.end);
    vis('.cc-ff', !st.end && !ready && (this.ffOn || !auto));
    vis('.cc-look', !st.end && (Array.isArray(this.val(st.look, X)) || st.look === 'pfd'));
    vis('.cc-skip', !st.manual && !auto && this.ph !== 'ok');
    const ab = this.card.querySelector('.cc-auto'), al = auto ? '⏸ 停止演示，我自己来' : '⏩ 全自动演示';
    if (ab.textContent !== al) ab.textContent = al;
    ab.classList.toggle('on', auto);
    const fb = this.card.querySelector('.cc-ff'), fl = this.ffOn ? '▶ 恢复正常速度' : '⏩ 快进';
    if (fb.textContent !== fl) fb.textContent = fl;
    // key bar cue + ring
    this.g.keybar?.setCue(st.end || st.manual || this.ph === 'ok' || !keys.length && !this.val(st.cue, X)
      ? null : { keys: keys.length ? keys : [['鼠标']], join: st.seq ? '然后' : '或', label: this.val(st.cue, X) || '', codes: this.val(st.codes, X) || [] });
    if (st.ring && this.ph !== 'ok') { const rt = this.val(st.ring, X); this.ringT = rt instanceof Element ? { el: () => rt } : rt; }
    this.ringLabel = this.val(this.ringT?.label, X) || this.val(st.label, X) || '';
  }
  showEnd() {
    const el = this.card.querySelector('.cc-end'), g = this.g;
    const apt = g.opts?.icao, type = g.opts?.typeKey;
    el.innerHTML = this.which === 'land'
      ? `<button class="pri" data-go="again">↻ 再练一次落地</button><button data-go="takeoff">① 起飞课</button><button data-go="menu">回主菜单</button>`
      : `<button class="pri" data-go="land">▶ 第 2 课：落地</button><button data-go="free">继续飞一圈（跟着管制）</button><button data-go="menu">回主菜单</button>`;
    el.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const go = b.dataset.go, q = (c) => `?coach=${c}&apt=${apt}&type=${type}`;
      if (go === 'land' || go === 'again') location.href = location.pathname + q('land');
      else if (go === 'takeoff') location.href = location.pathname + q('takeoff');
      else if (go === 'menu') location.href = location.pathname;
      else if (go === 'free') this.close(true);
    };
  }
  // hand over to the normal lesson panel (it skips the steps that are already done)
  close(toLessons) {
    this.cancel(); this.setPilot(null); this.on = false;
    this.card.classList.remove('show'); this.ptr.style.display = 'none';
    this.hl = []; this.g.cockpit?.highlight([]); this.g.keybar?.setCue(null);
    if (this.g.rate !== 1) this.g.rate = 1;
    const L = this.g.lessons;
    if (toLessons && L) { L.lessonOn = true; L.lsEl.classList.add('show'); L.refresh(true); }
    this.g.coach = null;
  }

  // ------------------------------------------------------------------------------------------- ring
  placeRing() {
    const el = this.ptr, R = this.ringT, st = this.step;
    const hide = () => { if (el.style.display !== 'none') el.style.display = 'none'; };
    if (!R || !st || st.end || this.ph === 'ok' || this.g.paused) return hide();
    let x, y, w = 74, h = 74, off = false, inRadio = false;
    if (R.el) {
      const t = typeof R.el === 'function' ? R.el() : R.el;
      if (!t || !t.isConnected || !t.getClientRects().length) return hide(); // (offsetParent is null for fixed panels like #radio)
      inRadio = !!t.closest?.('#radio');
      const b = t.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top + b.height / 2; w = b.width + 14; h = b.height + 12;
    } else {
      const g = this.g, ck = g.cockpit;
      if (!ck || g.cams.mode !== 'cockpit' || g.mode === 'atc') return hide();
      const p = new THREE.Vector3();
      if (R.du) { const du = ck.du?.[R.du]; if (!du) return hide(); du.mesh.getWorldPosition(p); w = h = 150; }
      else {
        let C = null, P = null;
        for (const pn of ck.panels) { C = pn.controls.find(c => c.id && R.ctl.some(id => id === c.id || (id.endsWith('*') && c.id.startsWith(id.slice(0, -1))))); if (C) { P = pn; break; } }
        if (!C) return hide();
        P.at((C.x ?? 0) + (C.w ?? 0) / 2, (C.y ?? C.y0 ?? 0) + (C.h ?? 0) / 2, p); ck.group.localToWorld(p);
      }
      const v = p.clone().project(g.camera), behind = v.z > 1;
      x = (v.x + 1) / 2 * innerWidth; y = (1 - v.y) / 2 * innerHeight;
      if (behind) { x = innerWidth - x; y = innerHeight - y; }
      off = behind || x < 30 || x > innerWidth - 30 || y < 30 || y > innerHeight - 60;
    }
    if (off) { // an arrow at the edge pointing towards it
      const cx = innerWidth / 2, cy = innerHeight / 2, dx = x - cx, dy = y - cy, k = Math.min((cx - 60) / Math.max(1, Math.abs(dx)), (cy - 80) / Math.max(1, Math.abs(dy)));
      x = cx + dx * k; y = cy + dy * k; w = h = 54;
      el.classList.add('off'); el.querySelector('.cp-arrow').style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    } else el.classList.remove('off');
    el.style.display = 'block';
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const ring = el.querySelector('.cp-ring');
    ring.style.width = Math.round(w) + 'px'; ring.style.height = Math.round(h) + 'px';
    ring.style.borderRadius = R.el ? '10px' : '50%';
    const lbl = off ? '在这边：' + this.ringLabel : this.ringLabel;
    const lb = el.querySelector('.cp-lbl'); if (lb.textContent !== lbl) lb.textContent = lbl;
    const leftSide = inRadio && !off;
    el.classList.toggle('cp-left', leftSide);
    if (leftSide) { lb.style.left = Math.round(-w / 2 - 10) + 'px'; lb.style.top = '0px'; }
    else { lb.style.left = ''; lb.style.top = Math.round(h / 2 + 8) + 'px'; }
  }
}
