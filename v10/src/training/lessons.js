// Training layer: normal checklists that tick themselves from the aircraft state, a step-by-step
// lesson from cold & dark to shutdown (or from the runway / from final), an instructor who calls out
// unsafe flying, a touchdown report, the post-flight debrief with a score, and the pause-menu
// training options (weather, time of day, engine failure after V1, engine fire).
import { PRESETS } from '../atmosphere.js';
import { wrap180, NM } from '../geo.js';
import { trimDisplay } from '../aircraft/types.js';
import { freqText } from '../atc/phrase.js';
import { Sound } from '../audio.js';

const $ = s => document.querySelector(s);
const PH = ['gate', 'cleared', 'pushok', 'pushing', 'pushed', 'taxi', 'hold', 'luw', 'tkoclr', 'dephand', 'vec', 'apphand', 'apptwr', 'final', 'landed', 'clearing', 'taxiin', 'parked'];
const VIEW_OF = { main: 'panel', fcu: 'fcu', pedestal: 'pedestal', overhead: 'overhead' };
const VIEW_ZH = { panel: '仪表板', fcu: '遮光板 FCU/MCP', pedestal: '中央操纵台', overhead: '头顶板' };
const kbd = k => `<kbd>${k}</kbd>`;

// ------------------------------------------------------------------ state snapshot used by every check
function ctx(g) {
  const ac = g.ac, atc = g.atc, s = ac.sys.sw, f = ac.fdm, T = ac.type, A = ac.sys.airbus, P = ac.perf || {};
  const X = { g, ac, atc, s, f, T, A, P, sys: ac.sys, air: ac.air, af: ac.af, wx: g.world.weather, E: atc?.rwyEnd || g.rwyEnd };
  X.at = ph => !!atc && PH.indexOf(atc.ph) >= PH.indexOf(ph);
  X.lv = T.leverPositions[s.flapLever];
  X.toOk = A ? ['1', '2', '3'].includes(X.lv) : ['1', '5', '10', '15', '25'].includes(X.lv);
  X.ldgOk = A ? ['3', 'FULL'].includes(X.lv) : ['30', '40'].includes(X.lv);
  const toName = T.flaps[P.toCfg]?.name;
  X.toLever = A ? ({ '1+F': '1', 2: '2', 3: '3' }[toName] || '1') : (toName || '5');
  X.ldgLever = T.flaps[P.ldgCfg]?.name || (A ? 'FULL' : '30');
  X.trimT = ac.takeoffTrim(); X.trimOk = Math.abs(f.ih - X.trimT) < 0.6;
  const td = trimDisplay(T, X.trimT); X.trimTxt = td.text + (td.unit ? ' ' + td.unit : '');
  X.qnh = X.wx.qnhHpa ?? 1013.25;
  X.baroOk = !s.baro.std && Math.abs(s.baro.hpa - X.qnh) < 1.5;
  X.baroTxt = (X.qnh * 0.02953).toFixed(2) + ' inHg（' + Math.round(X.qnh) + ' hPa）';
  X.run = f.engines.map(e => e.running); X.allRun = X.run.every(Boolean); X.anyRun = X.run.some(Boolean);
  X.apuAvail = ac.sys.apuState === 'avail';
  X.pumpsOn = s.pumps.L && s.pumps.C && s.pumps.R; X.pumpsOff = !s.pumps.L && !s.pumps.C && !s.pumps.R;
  X.st = role => atc?.stations?.[role];
  X.onFreq = role => !!X.st(role) && Math.abs(s.com1.act - X.st(role).f) < 0.004;
  X.fq = role => (X.st(role) ? `${X.st(role).name} ${freqText(X.st(role).f)}` : '');
  X.code = atc?.code || '----';
  X.patAlt = atc?.pat?.patAlt ?? 3000;
  X.ils = X.E?.ils;
  X.ilsOk = !!X.ils && Math.abs(s.nav1.act - X.ils.freq) < 0.01 && Math.abs(wrap180(s.nav1.crs - X.ils.crsMag)) < 3;
  X.abTO = A ? 'MAX' : 'RTO'; X.abLdg = A ? ['LO', 'MED'] : ['1', '2', '3'];
  X.lev = ac.input.levers;
  X.rwy = X.E ? X.E.id : '';
  return X;
}

// ------------------------------------------------------------------ normal checklists
function checklists(X) {
  const { s, f, A, sys, atc, P } = X;
  const it = (t, v, ok, ctl = []) => ({ t, v, ok, ctl });
  const L = s.lights;
  const startItems = A ? [
    it('ENG MODE 选择钮', 'IGN / START', s.engMode === 'IGN' || X.allRun, ['engmode']),
    it('2 号发动机 MASTER', 'ON（先起动 2 发）', s.master[1], ['master1']),
    it('2 号发动机', '稳定（N2 > 58%）', X.run[1]),
    it('1 号发动机 MASTER', 'ON', s.master[0], ['master0']),
    it('1 号发动机', '稳定', X.run[0]),
    it('ENG MODE 选择钮', 'NORM', X.allRun && s.engMode === 'NORM', ['engmode']),
  ] : [
    it('2 号起动电门', 'GRD（先起动 2 发）', s.startSw[1] === 'GRD' || X.run[1], ['startsw1']),
    it('2 号起动手柄', 'N2 ≥ 25% 时 IDLE', s.startLever[1] === 'IDLE', ['startlever1']),
    it('2 号发动机', '稳定（起动电门自动回 OFF）', X.run[1]),
    it('1 号起动电门', 'GRD', s.startSw[0] === 'GRD' || X.run[0], ['startsw0']),
    it('1 号起动手柄', 'N2 ≥ 25% 时 IDLE', s.startLever[0] === 'IDLE', ['startlever0']),
    it('1 号发动机', '稳定', X.run[0]),
  ];
  return [
    { key: 'prep', name: '驾驶舱准备', items: [
      it('电瓶 BAT', 'ON', s.bat, ['bat']),
      it('外部电源 EXT PWR', 'ON（或 APU 供电）', s.extPwr || X.apuAvail, ['extpwr']),
      it('航行灯 NAV', 'ON', L.nav, ['nav']),
      it('惯导 ADIRS / IRS', 'NAV（对准 90 秒）', s.adirs, ['ir*']),
      it('APU', '起动 → AVAIL', X.apuAvail, ['apumaster', 'apustart']),
      it('APU 引气 BLEED', 'ON', s.apuBleed, ['apubleed']),
      it('燃油泵', '全部 ON', X.pumpsOn, ['pump*']),
      ...(A ? [] : [it('偏航阻尼器 YAW DAMPER', 'ON', s.yd, ['yd'])]),
      it('ATIS', '已收听', !!atc?.heardAtis, ['com1*']),
      it('高度表 BARO', X.baroTxt, X.baroOk, ['baro*']),
      it('放行许可', '已获得并复诵', X.at('cleared')),
      it('应答机编码', X.code, s.squawk === X.code, ['sq*']),
      it(A ? 'FCU 高度' : 'MCP 高度', X.patAlt + ' ft', Math.round(X.af.fcu.alt) === X.patAlt, ['alt']),
      it('飞行指引 FD', 'ON', s.fdSw !== false, ['fd*']),
      it('起飞配平', X.trimTxt, X.trimOk, ['trim']),
      it('起飞速度', `V1 ${P.v1} · VR ${P.vr} · V2 ${P.v2}`, true),
    ] },
    { key: 'bstart', name: '开车前', items: [
      it('惯导对准', '完成', sys.irsAlign >= 1, ['irsalign', 'ir*']),
      it('舱门', '关闭', s.doorsClosed, ['doors']),
      it('轮挡', '撤除', !s.chocks, ['chocks']),
      it('外部电源', '断开（APU 供电）', !s.extPwr && X.apuAvail, ['extpwr']),
      it('安全带灯', 'ON', s.signs.belts, ['belts']),
      it('防撞灯 BEACON', 'ON', L.beacon, ['beacon']),
      it('应答机模式', 'XPNDR / TA/RA（美国机场滑行就要开）', s.xpdr !== 'STBY', ['xpdrmode']),
      it('停留刹车', 'SET', s.parkBrake, ['parkbrk']),
      it('推出许可', '已获得', X.at('pushok')),
    ] },
    { key: 'start', name: '发动机启动', items: startItems },
    { key: 'astart', name: '开车后', items: [
      it('APU 引气', 'OFF', !s.apuBleed, ['apubleed']),
      it('APU', 'OFF', !s.apuMaster, ['apumaster']),
      it('地面扰流板', '预位 ARM', s.spoilerArm, ['spdbrk', 'sbarm']),
      it('襟翼', `起飞位（本机 ${X.toLever}）`, X.toOk, ['flaps']),
      it('配平', X.trimTxt, X.trimOk, ['trim']),
      it('自动刹车', X.abTO, s.autobrake === X.abTO, ['ab*', 'autobrake']),
      it('探头加温', 'ON', s.probeHeat, ['probe']),
      it('飞行操纵检查', '满行程、无卡阻', null),
      it('滑行灯', 'ON', L.taxi, ['taxi']),
      it('滑行许可', '已获得，路线已复诵', X.at('taxi')),
    ] },
    { key: 'btko', name: '起飞前', items: [
      it('起飞简令', '跑道、离场高度、中断起飞', null),
      it('襟翼 / 配平', `${X.toLever} / ${X.trimTxt}`, X.toOk && X.trimOk, ['flaps', 'trim']),
      it('塔台频率', X.fq('TWR'), X.onFreq('TWR'), ['com1*']),
      it('起飞许可', '已获得（或“对正等待”）', X.at('luw') || X.at('tkoclr')),
      it('应答机', 'TA/RA', s.xpdr === 'TA/RA', ['xpdrmode']),
      it('频闪灯 STROBE', 'ON', L.strobe === 'ON', ['strobe']),
      it('着陆灯 LAND', 'ON', L.landing, ['landing']),
      it('停留刹车', '松开', !s.parkBrake, ['parkbrk']),
    ] },
    { key: 'atko', name: '起飞后', items: [
      it('起落架', 'UP', s.gearLever === 'UP' && f.gear < 0.01, ['gear']),
      it('襟翼', A ? '0（绿点速度以上）' : 'UP（按速度带逐档收）', s.flapLever === 0, ['flaps']),
      it('地面扰流板', '解除预位', !s.spoilerArm, ['spdbrk', 'sbarm']),
      ...(A ? [it('推力手柄', 'CL（1500 ft 收到爬升档）', X.lev.every(l => Math.abs(l - 0.62) < 0.06), ['thr*'])] : []),
      it('离场频率', X.fq('DEP'), X.at('vec') || X.onFreq('DEP') || X.onFreq('APP'), ['com1*']),
      it('自动驾驶', '按需接通（P）', null),
    ] },
    { key: 'app', name: '进近', items: [
      it('ATIS / 天气', '已了解', !!atc?.heardAtis || X.at('apphand'), []),
      it('高度表', X.baroTxt, X.baroOk, ['baro*']),
      it('ILS 频率', X.ils ? freqText(X.ils.freq) : '（本跑道无 ILS）', X.ils ? Math.abs(s.nav1.act - X.ils.freq) < 0.01 : true, ['nav1knob', 'nav1xfer']),
      it('ILS 航道 CRS', X.ils ? String(Math.round(X.ils.crsMag)).padStart(3, '0') + '°' : '—', X.ils ? Math.abs(wrap180(s.nav1.crs - X.ils.crsMag)) < 3 : true, ['nav1crs']),
      it('最低标准 MINS', `DA ${X.g.minimums ?? 200} ft（RA）`, (X.g.minimums ?? 0) > 0, ['mins*']),
      ...(A ? [it('LS 按钮', 'ON（PFD 显示 ILS 刻度）', s.lsOn !== false, ['ls*'])] : []),
      it('进近速度 VAPP', `${P.vapp} kt（VREF ${P.vref}）`, true),
      it('安全带灯', 'ON', s.signs.belts, ['belts']),
      it('着陆灯', 'ON', L.landing, ['landing']),
    ] },
    { key: 'ldg', name: '着陆', items: [
      it('起落架', 'DOWN · 3 绿', f.gear > 0.99 && s.gearLever === 'DOWN', ['gear']),
      it('襟翼', `着陆位（本机 ${X.ldgLever}）`, X.ldgOk, ['flaps']),
      it('地面扰流板', '预位 ARM', s.spoilerArm, ['spdbrk', 'sbarm']),
      it('自动刹车', A ? 'LO / MED' : '2 / 3', X.abLdg.includes(s.autobrake), ['ab*', 'autobrake']),
      it('着陆许可', '已获得 “cleared to land”', !!atc?.landClr || X.at('landed')),
      it('稳定进近', '1000 ft 前完成构型', null),
    ] },
    { key: 'aldg', name: '着陆后', items: [
      it('减速板 / 扰流板', '收回、解除预位', !s.spoilerArm && s.speedbrake < 0.05, ['spdbrk', 'sbarm']),
      it('襟翼', '收上', s.flapLever === 0, ['flaps']),
      it('频闪灯', 'OFF / AUTO', L.strobe !== 'ON', ['strobe']),
      it('着陆灯', 'OFF', !L.landing, ['landing']),
      it('应答机', 'XPNDR（关 TCAS，保持高度报告）', s.xpdr === 'XPNDR', ['xpdrmode']),
      it('自动刹车', 'OFF', s.autobrake === 'OFF', ['ab*', 'autobrake']),
      it('APU', '起动（停靠前）', s.apuMaster || X.apuAvail, ['apumaster', 'apustart']),
      it('地面频率', X.fq('GND'), X.onFreq('GND') || X.at('taxiin'), ['com1*']),
    ] },
    { key: 'park', name: '停机', items: [
      it('停留刹车', 'SET', s.parkBrake, ['parkbrk']),
      it('外部电源 / APU', '供电', s.extPwr || X.apuAvail, ['extpwr', 'apumaster']),
      it('发动机', A ? 'MASTER 全部 OFF' : '起动手柄 CUTOFF', !X.anyRun, A ? ['master*'] : ['startlever*']),
      it('防撞灯', 'OFF（发动机停转后）', !L.beacon && !X.anyRun, ['beacon']),
      it('安全带灯', 'OFF', !s.signs.belts, ['belts']),
      it('燃油泵', 'OFF', X.pumpsOff, ['pump*']),
      it('应答机', 'STBY', s.xpdr === 'STBY', ['xpdrmode']),
    ] },
  ];
}

// ------------------------------------------------------------------ lesson steps
// items: [label, ok, ctl ids]; a step is done when every item is ok, or when the ATC phase has reached `past`
function lessonSteps(X) {
  const { s, f, A, P, atc } = X;
  const L = s.lights;
  const thrTO = A ? '手柄推到 FLX（或 TOGA）卡位' : 'TO/GA，N1 起飞推力';
  const look = v => `（${VIEW_ZH[v]}：按 ${kbd('V')} 切换视线，或点“看这里”）`;
  const steps = [];
  const S = (o) => steps.push(o);
  // ----- from the gate
  S({ id: 'intro', track: 'gate', manual: true, t: '冷舱起步：今天的训练航班',
    d: `你坐在 ${X.T.name || X.ac.key} 的左座（机长位），飞机完全断电。我们要像真正的航班那样：通电 → 收听 ATIS → 取放行许可 → 推出开车 → 滑行 → 起飞 → 按管制雷达引导飞一个起落航线 → ILS 进近着陆 → 滑回登机口关车。<br><br>
      操作方式：鼠标点击开关、滚轮转旋钮；${kbd('V')} 切换看哪块面板，在没有开关的地方拖动鼠标可 360° 转头（A / D 键也行）；${kbd('I')} 大号仪表；${kbd('空格')} 无线电；${kbd('C')} 检查单；${kbd('K')} 显示/隐藏本面板。黄色闪框 = 现在要操作的开关。`,
    items: [] });
  S({ id: 'power', track: 'gate', past: 'cleared', t: '接通电源', d: `先在头顶板接通电瓶，再接通地面电源车送来的外部电源。电瓶只能撑几十分钟，外部电源才能长期供电。${look('overhead')}`,
    items: [['电瓶 BAT → ON', s.bat, ['bat']], ['外部电源 EXT PWR → ON', s.extPwr || X.apuAvail, ['extpwr']]] });
  S({ id: 'irs', track: 'gate', past: 'cleared', t: '惯导对准', d: '惯性基准系统（ADIRS / IRS）要知道飞机在哪、朝哪。把每个惯导旋钮转到 NAV，它需要静止对准约 90 秒（真飞机 6–10 分钟），期间不能移动飞机。可以一边等一边做下一步。',
    items: [['惯导 IR 1/2' + (A ? '/3' : '') + ' → NAV', s.adirs, ['ir*']]] });
  S({ id: 'apu', track: 'gate', past: 'pushok', t: 'APU 与燃油泵', d: 'APU 是机尾的小型燃气涡轮，在地面提供电力和引气（起动主发动机要用引气）。先按 APU MASTER，再按 START，约 60 秒后显示 AVAIL。然后打开 APU 引气和全部燃油泵。',
    items: [['APU MASTER → ON', s.apuMaster || X.apuAvail, ['apumaster']], ['APU START，等 AVAIL', X.apuAvail, ['apustart']], ['APU 引气 BLEED → ON', s.apuBleed, ['apubleed']], ['燃油泵 → 全部 ON', X.pumpsOn, ['pump*']]] });
  S({ id: 'lights1', track: 'gate', past: 'cleared', t: '航行灯', d: '飞机通电后航行灯（左红、右绿、尾白）一直开着。天黑时把头顶板上的 DOME 顶灯开到 BRT，才看得清开关。' + (A ? '' : '737 还要接通偏航阻尼器。'),
    items: [['航行灯 NAV → ON', L.nav, ['nav']], ...(A ? [] : [['偏航阻尼器 YAW DAMPER → ON', s.yd, ['yd']]])] });
  S({ id: 'atis', track: 'gate', past: 'cleared', radio: true, t: '收听 ATIS', d: `ATIS 是机场循环广播：通波代号、在用跑道、风、能见度、高度表拨正值。按 ${kbd('空格')} 打开无线电面板，在底部“调备用频率”里点 ATIS，再点 ⇆ 换成使用频率，听完一遍。记住代号和 QNH。`,
    items: [['COM1 调到 ATIS ' + (X.st('ATIS') ? freqText(X.st('ATIS').f) : ''), X.onFreq('ATIS') || !!atc?.heardAtis, ['com1*']], ['听完 ATIS', !!atc?.heardAtis]] });
  S({ id: 'clr', track: 'gate', past: 'cleared', radio: true, t: '高度表 + 放行许可', d: `先把高度表拨到 ATIS 的 QNH（转 BARO 旋钮）。然后把 COM1 调到放行/地面频率，在无线电面板选“请求 IFR 放行”。管制员会给出 CRAFT 五要素：许可界限、航路、高度、离场频率、应答机编码——必须完整、正确地复诵，错了会被纠正。`,
    items: [['高度表 → ' + X.baroTxt, X.baroOk, ['baro*']], ['COM1 → ' + X.fq('CLD'), X.onFreq('CLD'), ['com1*']], ['请求放行并正确复诵', X.at('cleared')]] });
  S({ id: 'setup', track: 'gate', past: 'pushing', t: '按许可设置飞机', d: `把放行许可里的内容设进飞机：应答机编码（中央操纵台 TRANSPONDER 四位数字，滚轮调），${A ? 'FCU' : 'MCP'} 高度窗设放行高度，起飞配平按重心设（${kbd('T')} / ${kbd('Shift+T')} 或滚轮转配平轮）。`,
    items: [['应答机编码 → ' + X.code, s.squawk === X.code, ['sq*']], [(A ? 'FCU' : 'MCP') + ' 高度 → ' + X.patAlt, Math.round(X.af.fcu.alt) === X.patAlt, ['alt']], ['起飞配平 → ' + X.trimTxt, X.trimOk, ['trim']]] });
  S({ id: 'bstart', track: 'gate', past: 'pushing', t: '推出前准备', d: '通知关舱门、撤轮挡（地勤同时拔掉外部电源，此后靠 APU 供电），打开安全带灯和红色防撞灯——防撞灯告诉地面人员“发动机马上要转了”。美国大机场要求滑行时应答机就打开（场面雷达要看到你）。',
    items: [['惯导对准完成', X.sys.irsAlign >= 1, ['ir*']], ['舱门 DOORS → 关闭', s.doorsClosed, ['doors']], ['轮挡 CHOCKS → 撤除', !s.chocks, ['chocks']], ['安全带灯 → ON', s.signs.belts, ['belts']], ['防撞灯 BEACON → ON', L.beacon, ['beacon']], ['应答机模式 → XPNDR 或 TA/RA', s.xpdr !== 'STBY', ['xpdrmode']]] });
  S({ id: 'push', track: 'gate', past: 'pushing', radio: true, t: '请求推出', d: `COM1 调到地面 ${X.fq('GND')}，选“请求推出”。管制员会说机尾朝哪个方向（“tail east” = 推完后机尾朝东）。复诵。`,
    items: [['COM1 → ' + X.fq('GND'), X.onFreq('GND'), ['com1*']], ['请求推出并复诵', X.at('pushok')]] });
  S({ id: 'pushing', track: 'gate', past: 'pushed', radio: true, t: '推出', d: `松开停留刹车（${kbd('Shift+B')}），在无线电面板选“【地勤】开始推出”，拖车会把飞机推到滑行道上。推出过程中就可以开始起动发动机（下一步）。推完后地勤会请你设停留刹车。`,
    items: [['停留刹车 → 松开', !s.parkBrake || X.at('pushing'), ['parkbrk']], ['推出完成', X.at('pushed')]] });
  S({ id: 'start', track: 'gate', past: 'taxi', t: '起动发动机', d: A
    ? 'A320：ENG MODE 转到 IGN/START，先把 2 号 MASTER 拨到 ON，看着 N2 上升、EGT 升高、N1 稳定；2 发稳定后再起动 1 发。两台都稳定后 ENG MODE 回 NORM。'
    : '737：2 号起动电门转到 GRD（APU 引气带动起动机），N2 到 25% 时把 2 号起动手柄推到 IDLE 供油点火；N2 约 56% 时起动电门自动跳回 OFF。然后同样起动 1 发。',
    items: checklists(X)[2].items.map(i => [i.t + ' → ' + i.v, i.ok, i.ctl]) });
  S({ id: 'astart', track: 'gate', past: 'hold', t: '开车后', d: `发动机起动后：关 APU 引气和 APU，预位地面扰流板（${kbd('Shift+/')}），襟翼放到起飞位（${kbd('F')}），自动刹车设 ${X.abTO}（中断起飞时自动最大刹车），探头加温打开，开滑行灯。`,
    items: [['APU 引气 → OFF', !s.apuBleed, ['apubleed']], ['APU → OFF', !s.apuMaster, ['apumaster']], ['襟翼 → ' + X.toLever, X.toOk, ['flaps']], ['地面扰流板 → 预位', s.spoilerArm, ['spdbrk', 'sbarm']], ['自动刹车 → ' + X.abTO, s.autobrake === X.abTO, ['ab*', 'autobrake']], ['探头加温 → ON', s.probeHeat, ['probe']], ['滑行灯 → ON', L.taxi, ['taxi']]] });
  S({ id: 'taxiclr', track: 'gate', past: 'taxi', radio: true, t: '请求滑行', d: '在地面频率选“请求滑行”。滑行许可会给出：去哪条跑道、走哪些滑行道、要穿越哪条跑道、在哪里等待（hold short）。“hold short”必须复诵——这是防止跑道侵入的关键。',
    items: [['请求滑行并复诵路线', X.at('taxi')]] });
  S({ id: 'taxi', track: 'gate', past: 'hold', t: '滑行到跑道', d: `跟着地面上的绿色箭头走。松停留刹车，推力加到约 30–35% N1（${kbd('W')}）起步，动起来后收回慢车（${kbd('S')}）；${kbd('Q')} / ${kbd('E')} 转前轮，${kbd('B')} 刹车。直线不超过 30 kt，转弯 10 kt。没有许可绝不进入或穿越跑道；看到红色停止排灯要停。`,
    items: [['停留刹车 → 松开', !s.parkBrake || !f.onGround, ['parkbrk']], ['到达跑道等待点', X.at('hold')]] });
  // ----- from the runway
  S({ id: 'introRwy', track: 'runway', manual: true, t: '跑道起步：起飞与起落航线', d: `你已经对正在跑道 ${X.rwy} 上，发动机在转，检查单做到“起飞前”。接下来：向塔台报告准备好 → 起飞 → 按离场/进近管制的雷达引导飞一圈 → ILS 着陆 → 滑到登机口。<br>按 ${kbd('空格')} 打开无线电，${kbd('C')} 检查单，${kbd('K')} 隐藏本面板。` , items: [] });
  S({ id: 'btko', track: 'gate runway', past: 'dephand', radio: true, t: '起飞前', d: `COM1 调到塔台，报告“准备好起飞”。拿到“cleared for takeoff”（或“line up and wait”）并复诵后，再进跑道：应答机 TA/RA，频闪灯和着陆灯打开。`,
    items: [['COM1 → ' + X.fq('TWR'), X.onFreq('TWR') || X.at('tkoclr'), ['com1*']], ['起飞（或对正等待）许可', X.at('tkoclr') || (X.at('luw') && !!atc?.tkoAsked)], ['应答机 → TA/RA', s.xpdr === 'TA/RA', ['xpdrmode']], ['频闪灯 → ON', L.strobe === 'ON', ['strobe']], ['着陆灯 → ON', L.landing, ['landing']]] });
  S({ id: 'tko', track: 'gate runway', past: 'dephand', t: '起飞', d: `必须先拿到“cleared for takeoff”。松停留刹车，推力先到约 50% N1 等两发稳定，再 ${thrTO}（${kbd('Shift+W')} 跳卡位）。用方向舵（${kbd('Q')}/${kbd('E')}）保持中线。听到“V1”后不再中断；VR ${P.vr} kt 柔和带杆（约 3°/秒）到 15°；“positive rate”后收起落架（${kbd('G')}）。`,
    items: [['起飞许可', X.at('tkoclr')], ['起飞推力', f.engines.some(e => e.n1 > 75) || !f.onGround, ['thr*']], ['离地', !f.onGround && (X.air.ra || 0) > 20], ['正上升率 → 收起落架', s.gearLever === 'UP', ['gear']]] });
  S({ id: 'dep', track: 'gate runway', past: 'vec', radio: true, t: '离场：收襟翼、联系离场', d: `离地 700 ft 左右塔台会让你联系离场。保持跑道航向爬升到 ${X.patAlt} ft。${A ? '1500 ft 推力手柄收到 CL 卡位（“LVR CLB”），' : ''}速度增加后逐档收襟翼（${kbd('Shift+F')}）。可以按 ${kbd('P')} 接通自动驾驶${A ? '' : '，Shift+P 接通自动油门'}。`,
    items: [...(A ? [['推力手柄 → CL', X.lev.every(l => Math.abs(l - 0.62) < 0.06) || X.at('vec'), ['thr*']]] : []), ['襟翼 → 收上', s.flapLever === 0, ['flaps']], ['COM1 → ' + X.fq('DEP') + '，报到', X.at('vec'), ['com1*']]] });
  S({ id: 'vec', track: 'gate runway', past: 'apphand', t: '雷达引导：起落航线', d: `离场管制会像真实的“雷达引导”一样，用航向和高度指令把你带到三边（与跑道反向平行）、四边，再切入五边。每个指令都要复诵并立即执行：在 ${A ? 'FCU' : 'MCP'} 上转 HDG 旋钮、ALT 旋钮${A ? '后拉出（选择模式）' : '，按 HDG SEL / LVL CHG'}。不执行或偏差太大，管制员会提醒。${atc?.assigned?.hdg != null ? `<br>当前指令：航向 <b>${String(atc.assigned.hdg).padStart(3, '0')}</b>，高度 <b>${atc.assigned.alt}</b> ft。` : ''}`,
    items: [['三边（downwind）', ['dw', 'base', 'int', 'est'].includes(atc?.leg) || X.at('apphand')], ['四边（base）', ['base', 'int', 'est'].includes(atc?.leg) || X.at('apphand')]] });
  // ----- from final (also the end of the other two)
  S({ id: 'introFinal', track: 'final', manual: true, t: '五边起步：ILS 进近与着陆', d: X.g.opts?.ap ? `自动驾驶已接通并预位 APPR：它会截获航向道和下滑道，一直飞到接地（自动着陆）。副驾驶会按程序放起落架、襟翼，预位扰流板和自动刹车——注意看顺序和时机，并听 GPWS 高度报告。你负责无线电：按 ${kbd("空格")} 向塔台报告五边，拿到着陆许可。` : `你在跑道 ${X.rwy} 的五边上，正在下降。任务：做好进近准备、拿到着陆许可、稳定进近、标准拉平接地，然后脱离跑道滑到登机口。<br>${kbd('空格')} 无线电，${kbd('C')} 检查单，${kbd('K')} 隐藏本面板。`, items: [] });
  S({ id: 'appprep', track: 'gate runway final', past: 'final', t: '进近准备', d: `设好 ILS：NAV1 频率 ${X.ils ? freqText(X.ils.freq) : '—'}、航道 ${X.ils ? Math.round(X.ils.crsMag) : '—'}°（中央操纵台 NAV 调谐）。决断高 DA 用 200 ft（RA，MINS 旋钮）。进近速度 VAPP ${P.vapp} kt。高度表核对 QNH，着陆灯打开。`,
    items: [['ILS 频率/航道', X.ilsOk || !X.ils, ['nav1*']], ['MINS → DA 200', (X.g.minimums ?? 0) > 0, ['mins*']], ...(A ? [['LS 按钮 → ON', s.lsOn !== false, ['ls*']]] : []), ['高度表 → ' + X.baroTxt, X.baroOk, ['baro*']], ['着陆灯 → ON', L.landing, ['landing']]] });
  S({ id: 'loc', track: 'gate runway', past: 'apptwr', radio: true, t: '截获 ILS', d: `管制员给切入航向和“cleared ILS runway ${X.rwy} approach”后，按 ${A ? 'APPR' : 'APP'} 预位：先截获航向道（LOC，左右），再截获下滑道（G/S，上下）。手飞就让 PFD 上的两个菱形居中。建立后联系塔台。`,
    items: [['ILS 进近许可', ['int', 'est'].includes(atc?.leg) || X.at('apptwr')], [`${A ? 'APPR' : 'APP'} 预位或手动对准`, ['LOC'].includes(X.af.lat) || X.af.latArm === 'LOC' || X.at('apptwr'), A ? ['appr'] : ['app']], ['联系塔台', X.at('apptwr'), ['com1*']]] });
  S({ id: 'config', track: 'gate runway final', past: 'landed', radio: true, t: '着陆构型 + 着陆许可', d: `下滑道快截获时（约 2 点）放起落架（${kbd('G')}），然后逐档放襟翼到 ${X.ldgLever}，减速到 VAPP ${P.vapp} kt。预位地面扰流板，自动刹车 ${A ? 'LO' : '2'}。向塔台报告五边并拿到“cleared to land”——1 海里还没有许可就要复飞。`,
    items: [['起落架 → DOWN', f.gear > 0.99, ['gear']], ['襟翼 → ' + X.ldgLever, X.ldgOk, ['flaps']], ['地面扰流板 → 预位', s.spoilerArm, ['spdbrk', 'sbarm']], ['自动刹车 → ' + (A ? 'LO/MED' : '2/3'), X.abLdg.includes(s.autobrake), ['ab*', 'autobrake']], ['着陆许可', !!atc?.landClr]] });
  S({ id: 'land', track: 'gate runway final', past: 'landed', t: '稳定进近与着陆', d: `1000 ft 时必须“稳定”：构型完成、速度 VAPP ±5、下降率约 700–800 fpm、在航道上；500 ft 还不稳定就复飞。DA 前断开自动驾驶（${kbd('P')}）。约 30 ft${A ? '（听到 “RETARD”）' : ''} 收油门到慢车，带杆 2–3° 拉平，主轮先接地。瞄准点在跑道入口后约 1000 ft 的粗白条。`,
    items: [['接地', X.at('landed')]] });
  S({ id: 'rollout', track: 'gate runway final', past: 'taxiin', radio: true, t: '减速、脱离跑道', d: `接地后放下机头，按住 ${kbd('R')} 开反推、${kbd('B')} 刹车（自动刹车也在工作）。60 kt 收反推。塔台会让你从联络道脱离并联系地面，完全越过跑道边的黄色等待线后才算脱离。然后报告“clear of runway”，请求滑回登机口。`,
    items: [['速度 < 30 kt', (X.air.gs || 0) < 30 || X.at('clearing')], ['脱离跑道、联系地面', X.at('clearing')], ['请求滑回登机口', X.at('taxiin')]] });
  S({ id: 'aldg', track: 'gate runway final', past: 'parked', t: '着陆后', d: '脱离跑道后：收扰流板、收襟翼，频闪灯和着陆灯关，应答机回 XPNDR（关 TCAS），自动刹车关，起动 APU 准备停靠后供电。',
    items: [['扰流板收回', !s.spoilerArm && s.speedbrake < 0.05, ['spdbrk', 'sbarm']], ['襟翼 → 收上', s.flapLever === 0, ['flaps']], ['频闪灯 → OFF/AUTO', L.strobe !== 'ON', ['strobe']], ['着陆灯 → OFF', !L.landing, ['landing']], ['应答机 → XPNDR', s.xpdr === 'XPNDR', ['xpdrmode']], ['APU → 起动', s.apuMaster || X.apuAvail, ['apumaster', 'apustart']]] });
  S({ id: 'taxiin', track: 'gate runway final', past: 'parked', t: '滑回登机口', d: `跟着绿色箭头滑到停机位，对准停止线停住（${kbd('B')}），设停留刹车（${kbd('Shift+B')}）。穿越跑道一样需要许可。`,
    items: [['停在登机口、停留刹车 SET', X.at('parked')]] });
  S({ id: 'shutdown', track: 'gate runway final', t: '关车', d: `${A ? '把两个 ENG MASTER 拨到 OFF' : '两个起动手柄拉到 CUTOFF'}；等发动机停转后关防撞灯（告诉地勤可以靠近），关安全带灯、燃油泵，应答机 STBY。航班结束后会自动打开讲评（也可以按 ${kbd('O')}）。`,
    items: [['停留刹车 SET', s.parkBrake, ['parkbrk']], ['APU 或外部电源供电', s.extPwr || X.apuAvail, ['apumaster', 'extpwr']], ['发动机 → 关车', !X.anyRun, A ? ['master*'] : ['startlever*']], ['防撞灯 → OFF', !L.beacon && !X.anyRun, ['beacon']], ['安全带灯 → OFF', !s.signs.belts, ['belts']], ['燃油泵 → OFF', X.pumpsOff, ['pump*']], ['应答机 → STBY', s.xpdr === 'STBY', ['xpdrmode']]] });
  return steps;
}

// ------------------------------------------------------------------ failure procedures
function failureCard(F, X) {
  const { s, f, A, P, atc } = X, i = F.eng, n = i + 1;
  const cut = A ? ['ENG ' + n + ' MASTER → OFF', !s.master[i], ['master' + i]] : [n + ' 号起动手柄 → CUTOFF', s.startLever[i] === 'CUTOFF', ['startlever' + i]];
  if (F.kind === 'efato') return {
    t: `⚠️ ${n} 号发动机失效（V1 之后）`,
    d: `过了 V1 就<b>继续起飞</b>，不要中断。飞机会向失效一侧偏：蹬住另一侧方向舵（${kbd(i === 0 ? 'E' : 'Q')}）保持中线和航向。VR 抬头到约 12.5°，正上升率收轮，保持 V2（${P.v2} kt）到 V2+15 直线爬升；400 ft 以上再处理发动机（${A ? 'ECAM 程序' : 'QRH 记忆项目'}），宣布 MAYDAY 并请求返场。单发时推力保持 ${A ? 'TOGA/FLX' : '起飞推力'}，1500 ft 加速收襟翼。`,
    items: [['继续起飞、离地', !f.onGround], ['收起落架', s.gearLever === 'UP', ['gear']], ['速度 ≥ V2', (X.air.ias || 0) >= P.v2 - 3], [cut[0] + '（400 ft 以上）', cut[1], cut[2]], ['宣布 MAYDAY（无线电面板）', !!atc?.emergency], ['单发进近着陆', X.at('landed') && F.landedAfter]],
  };
  return {
    t: `🔥 ${n} 号发动机火警`,
    d: `火警铃响、灭火手柄红灯闪。记忆项目：确认是哪一台 → 该侧推力手柄收到慢车 → ${A ? 'ENG MASTER OFF' : '起动手柄 CUTOFF'} → 拉出（按下）灭火手柄 → 按 AGENT 释放灭火瓶。${f.onGround ? '在地面：停住飞机、设停留刹车，通知塔台，准备撤离。' : '在空中：宣布 MAYDAY，尽快就近着陆。'}`,
    items: [[n + ' 号推力手柄 → 慢车', X.lev[i] < 0.05, ['thr' + i]], cut, [n + ' 号灭火手柄 → 拉出', s.fireHandle[i], ['fire' + i]], ['AGENT → 释放', !f.engines[i].fire, ['agent' + i]], ['宣布 MAYDAY', !!atc?.emergency]],
  };
}

// ==================================================================
export class Lessons {
  constructor(game) {
    this.g = game;
    this.sound = game.sound = new Sound(game);
    this.ckEl = $('#checklist'); this.lsEl = $('#lesson');
    this.manual = {}; this.cur = 'prep'; this.pickT = -1e9;
    this.cool = {}; this.warnCnt = {}; this.events = []; this.landings = []; this.atcErr = {}; this.rb = { ok: 0, bad: 0 };
    this.step = 0; this.doneT = 0; this.cache = {}; this.uiT = 0;
    this.lessonOn = localStorage.getItem('cleared.lesson') !== '0';
    this.buildPanels(); this.buildPause();
    this.lastTd = game.ac.fdm.touchdown;
  }
  get X() { return ctx(this.g); }
  log(kind, zh, cls = 'warn') { this.events.push({ t: this.g.simT, kind, zh, cls }); }
  cd(k, sec) { const t = this.g.simT; if ((this.cool[k] ?? -1e9) > t) return false; this.cool[k] = t + sec; return true; }
  say(zh, cls = 'warn', ms = 6500) { this.g.hud.toast('🧑‍✈️ 教员：' + zh, cls, ms); }

  // ---------------------------------------------------------------- lifecycle
  start(kind) {
    this.kind = kind;
    const X = this.X;
    this.track = lessonSteps(X).filter(s => s.track.split(' ').includes(kind)).map(s => s.id);
    this.step = 0; this.doneT = 0;
    this.cur = { gate: 'prep', runway: 'btko', final: 'app' }[kind] || 'prep';
    this.lsEl.classList.toggle('show', this.lessonOn && !this.g.opts?.coach); // the beginner coach has its own card
    this.ckEl.classList.remove('show');
    this.refresh(true);
  }
  // every frame (also while paused): sound and the panels
  frame(rdt) {
    if (!this.g.ac) return;
    this.sound.update(rdt);
    this.uiT -= rdt; if (this.uiT <= 0) { this.uiT = 0.25; this.refresh(); }
  }
  update(dt) {
    const X = this.X, f = X.f;
    // lesson progress
    const st = this.curStep(X);
    if (st && !st.manual) {
      const done = (st.items.length && st.items.every(i => i[1])) || (st.past && X.at(st.past));
      if (done) { this.doneT += dt; if (this.doneT > 1.0) this.next(); } else this.doneT = 0;
    }
    this.failures(dt, X);
    if (this.g.opts?.ap && this.kind === "final" && !this.g.opts?.coach) this.autoCrew(dt, X);
    if (this.F?.fired && failureCard(this.F, X).items.every(i => i[1])) { this.F = null; this.g.hud.toast("故障处置完成 ✓", "good", 3500); this.refresh(true); }
    if (!f.crashed) this.instructor(dt, X);
    // touchdown
    if (f.touchdown && f.touchdown !== this.lastTd) { this.lastTd = f.touchdown; this.onTouchdown(X, f.touchdown); }
    // auto-expand compact landing summary once the aeroplane has slowed down / stopped
    if (this.pendingLandCard && f.onGround && (X.air.gs || 0) < 15) {
      const rep = this.pendingLandCard; this.pendingLandCard = null;
      this.showLandingCard(rep, { compact: false });
    }
    // end of flight
    if (X.atc?.ph === 'parked' && !X.anyRun && !this.debriefShown) { this.endT = (this.endT || 0) + dt; if (this.endT > 3) { this.debriefShown = true; this.showDebrief(); } }
  }
  curStep(X) {
    const id = this.track?.[this.step]; if (!id) return null;
    return lessonSteps(X).find(s => s.id === id);
  }
  next() {
    this.step = Math.min(this.step + 1, this.track.length); this.doneT = 0;
    this.refresh(true);
    // skip steps that are already complete (e.g. done ahead of time) after a short look
  }

  // ---------------------------------------------------------------- input / hooks
  onKey(ev) {
    switch (ev.code) {
      case 'KeyC': this.toggleChecklist(); return true;
      case 'KeyK': if (this.g.coach?.on) { this.g.coach.toggleCard(); return true; }
        this.lessonOn = !this.lsEl.classList.contains('show'); localStorage.setItem('cleared.lesson', this.lessonOn ? '1' : '0'); this.lsEl.classList.toggle('show', this.lessonOn); this.refresh(true); return true;
      case 'KeyM': this.sound.setOn(!this.sound.on); this.g.hud.toast('声音 ' + (this.sound.on ? '开' : '关'), '', 1400); this.syncPause(); return true;
      case 'KeyO': if ($('#debrief')?.classList.contains('show')) this.hideDebrief(); else this.showDebrief(); return true;
    }
    if (ev.code === 'Escape' && $('#debrief')?.classList.contains('show')) { this.hideDebrief(); return true; }
    return false;
  }
  onControl() { this.uiT = Math.min(this.uiT, 0.05); }
  onAtc(evt, data) {
    if (evt === 'readback') { if (data.ok) this.rb.ok++; else this.rb.bad++; }
    if (evt === 'error') {
      this.atcErr[data.kind] = (this.atcErr[data.kind] || 0) + 1;
      const zh = { hdg: '偏离指定航向', alt: '偏离指定高度', incursion: '跑道侵入', noLandClr: '未经许可着陆', noTkoClr: '未经许可起飞' }[data.kind] || data.kind;
      this.log('atc-' + data.kind, zh, 'bad');
    }
    if (evt === 'wrongFreq') this.log('wrongFreq', '在错误的频率上呼叫', 'warn');
    if (evt === 'goAround') {
      this.log('ga', data.pilot ? '主动复飞' : '按管制指令复飞', 'info');
      if (this.unstable) { this.unstable = false; this.goodGA = (this.goodGA || 0) + 1; this.say('不稳定就复飞——这是正确的决定。', 'good'); }
    }
    if (evt === 'landed' && this.F?.fired) this.F.landedAfter = true;
    if (evt === 'mayday') this.log('mayday', '宣布紧急状态 MAYDAY', 'info');
    this.uiT = Math.min(this.uiT, 0.05);
  }

  // ---------------------------------------------------------------- instructor
  instructor(dt, X) {
    const { f, air, s, atc, A } = X;
    const warn = (k, zh, cd = 15, cls = 'warn') => { if (this.cd(k, cd)) { this.say(zh, cls); this.warnCnt[k] = (this.warnCnt[k] || 0) + 1; this.log(k, zh.split('。')[0], cls); } };
    const en = atc?.playerEN, onRwy = en && atc.graph?.runwayAt?.(en[0], en[1], 8);
    if (f.onGround && (air.gs || 0) > 32 && !onRwy && !atc?.pushing) warn('taxi', `滑行太快了（${Math.round(air.gs)} kt）。直线滑行不超过 30 kt，转弯前减到 10 kt。按 B 刹车。`, 20);
    if (!f.onGround && Math.abs(air.bank || 0) > 35) warn('bank', '坡度超过 35°！客机正常转弯坡度约 25°，向反方向压杆改平。', 12, 'bad');
    if (!f.onGround && (air.altInd || 0) < 9900 && (air.ias || 0) > 258) warn('250', '10000 ft 以下限速 250 kt（FAR 91.117）。收油门或放减速板。', 25);
    if (f.overspeed) warn('vmo', '超速！收油门到慢车，放减速板，柔和带杆减速。', 8, 'bad');
    if (f.stallWarn && !f.onGround) warn('stall', '失速警告！推杆减小迎角，推力 TOGA，改平坡度——先恢复速度，再改出高度。', 6, 'bad');
    if (X.anyRun && !s.lights.beacon) warn('beacon', '发动机在转，防撞灯（BEACON）却是关的——地勤会以为可以靠近，非常危险。', 40);
    if (f.onGround && (air.ra ?? 0) < 6 && (air.pitch || 0) > (A ? 11 : 9.5) && (air.ias || 0) > 60) warn('tail', '俯仰太大，机尾快擦地了！抬头速率约 3°/秒，离地后再到 15°。', 10, 'bad');
    if (!f.onGround && (air.ra ?? 9999) < 400 && (air.vs || 0) < -1500) warn('sink', '下降率太大！带杆、加推力，必要时复飞。', 8, 'bad');
    // take-off configuration at the start of the roll
    if (f.onGround && (air.ias || 0) > 45 && X.lev.some(l => l > 0.75) && !this.cfgChecked) {
      this.cfgChecked = true;
      const bad = [];
      if (!X.toOk) bad.push('襟翼不在起飞位');
      if (s.parkBrake) bad.push('停留刹车没松');
      if (s.speedbrake > 0.1) bad.push('减速板是展开的');
      if (Math.abs(f.ih - X.trimT) > 1.5) bad.push('配平不在起飞范围');
      if (bad.length) { this.sound.crc(); warn('config', `起飞构型警告 CONFIG：${bad.join('、')}。真飞机会报警，这时应该中断起飞（收油门、刹车）。`, 30, 'bad'); }
      if (atc && !X.at('tkoclr')) warn('notko', '你在没有起飞许可的情况下开始起飞滑跑！停下来，联系塔台。', 30, 'bad');
    }
    if (f.onGround && (air.gs || 0) < 20) this.cfgChecked = false;
    // stabilised approach gates
    const ra = air.ra ?? 9999, pr = this.prevRa ?? ra; this.prevRa = ra;
    const onApp = !f.onGround && (air.vs || 0) < -150 && (atc?.playerFinal || ['apptwr', 'final'].includes(atc?.ph));
    if (onApp && pr > 1000 && ra <= 1000) { this.gate1000 = this.stableCheck(X); if (!this.gate1000.ok) this.say('1000 ft 还没稳定：' + this.gate1000.why.join('、') + '。500 ft 前必须稳定，否则复飞。'); }
    if (onApp && pr > 500 && ra <= 500) {
      const g5 = this.gate500 = this.stableCheck(X);
      if (!g5.ok) { this.unstable = true; warn('unstable', `不稳定进近（${g5.why.join('、')}）！标准做法：立即复飞——推力 TOGA、抬头、收起落架前先确认正上升率，报告“going around”。`, 30, 'bad'); }
    }
    if (!f.onGround && ra > 1500) { this.unstable = false; }
  }
  stableCheck(X) {
    const { f, air, P, s, ac } = X, why = [];
    if (f.gear < 0.99) why.push('起落架没放');
    if (!X.ldgOk) why.push('襟翼不在着陆位');
    if ((air.ias || 0) < P.vapp - 5) why.push('速度太小');
    if ((air.ias || 0) > P.vapp + 20) why.push('速度太大');
    if ((air.vs || 0) < -1100) why.push('下降率太大');
    const n1 = ac.nav?.rx?.nav1;
    if (n1?.gsValid && Math.abs(n1.gsDev) > 1) why.push(n1.gsDev > 0 ? '高于下滑道' : '低于下滑道'); // gsDev > 0 = above (nav.js)
    if (n1?.valid && Math.abs(n1.locDev) > 1) why.push('偏离航向道');
    if (Math.abs(air.bank || 0) > 15) why.push('坡度太大');
    void s;
    return { ok: !why.length, why, ias: Math.round(air.ias || 0), vs: Math.round(air.vs || 0) };
  }

  // "watch the autoland" start: the first officer (pilot monitoring) sets up the landing by the book
  autoCrew(dt, X) {
    const { s, f, af, A, P, T, air } = X, C = this.crew ||= { t: 0, said: {} };
    if (f.onGround || f.crashed) { if (f.onGround && X.lev.some(l => l > 0.01) && !af.athr) X.lev.fill(0); return; }
    const say = (k, zh) => { if (!C.said[k]) { C.said[k] = 1; this.g.hud.toast('🧑‍✈️ 副驾驶：' + zh, 'info', 4200); this.log('crew-' + k, '副驾驶：' + zh, 'info'); } };
    const ra = air.ra ?? 9999, n1 = X.ac.nav?.rx?.nav1;
    const gsAlive = n1?.gsValid && n1.gsDev > -1.6;
    C.t -= dt;
    if (!s.spoilerArm) { s.spoilerArm = true; say('spl', '地面扰流板预位（ARM）'); }
    if (!X.abLdg.includes(s.autobrake)) { s.autobrake = A ? 'LO' : '2'; say('ab', `自动刹车 ${s.autobrake}`); }
    if (((gsAlive && ra < 2400) || ra < 2000) && s.gearLever !== "DOWN") { s.gearLever = "DOWN"; C.t = 5; say("gear", "约 2000 ft——放起落架（GEAR DOWN），三个绿灯"); return; }
    const target = T.leverPositions.indexOf(X.ldgLever);
    if (s.gearLever === 'DOWN' && C.t <= 0 && s.flapLever < target) {
      const next = s.flapLever + (A ? 1 : (s.flapLever < 3 ? 3 - s.flapLever : 1)), vfe = T.flaps[Math.min(T.flaps.length - 1, next + (A && next >= 2 ? 1 : 0))]?.vfe ?? 999;
      if ((air.ias || 0) < vfe - 5 || ra < 1600) { s.flapLever = Math.min(target, next); C.t = 6; say('f' + s.flapLever, `襟翼 ${T.leverPositions[s.flapLever]}`); }
    }
    if (!af.fcu.spdManaged) af.fcu.spd = s.flapLever >= target ? P.vapp : Math.max(P.vapp + 15, Math.min(af.fcu.spd, 180));
    if (s.flapLever >= target && f.gear > 0.99) say('cfg', `着陆构型完成，速度 VAPP ${P.vapp} 节。着陆检查单完成。`);
    if (ra < 14 && X.lev.some(l => l > 0.01)) { X.lev.fill(0); say("ret", "听到 RETARD——推力手柄收到慢车"); }
  }

  // ---------------------------------------------------------------- touchdown report
  onTouchdown(X, td) {
    const { atc, P, T } = X;
    this.g.onTouchdownFx?.(td); // tyre chirp, smoke and jolt on every contact, bounces included
    if (!atc || this.g.simT - (this.tdT ?? -99) < 8) return; // bounces count as one landing
    this.tdT = this.g.simT;
    const apt = atc.apt, [e, n] = apt.enOf(td.geo.lat, td.geo.lon);
    let E = atc.rwyEnd;
    const r = atc.graph?.runwayAt?.(e, n, 40);
    if (r) E = r.ends.reduce((b, x) => (Math.abs(wrap180(x.hdg - X.air.hdg)) < Math.abs(wrap180(b.hdg - X.air.hdg)) ? x : b));
    const fr = atc.rwyFrame(e, n, E), alongFt = fr.along / 0.3048, off = fr.right;
    const widthM = (E.rw?.widthFt ?? 150) * 0.3048;
    const vs = -td.vs, ded = [];
    let sc = 100;
    const D = (pts, zh) => { sc -= pts; ded.push([zh, pts]); };
    if (vs < 60) D(3, '接地太轻、拉飘了（浪费跑道）');
    else if (vs > 600) D(45, '重着陆，需要结构检查');
    else if (vs > 400) D(25, '着陆偏重');
    else if (vs > 240) D(10, '着陆略重');
    if (!r && Math.abs(off) > widthM / 2) D(60, '没有落在跑道上！');
    else if (alongFt < 0) D(40, '落在跑道入口之前（短着陆）');
    else if (alongFt < 500) D(15, '接地点太靠前（离入口不足 500 ft）');
    else if (alongFt > 4000) D(25, '接地太远（长着陆，可能冲出跑道）');
    else if (alongFt > 3000) D(10, '接地偏远（超过接地区 3000 ft）');
    const ao = Math.abs(off);
    if (ao > 10) D(25, '严重偏离中线'); else if (ao > 6) D(12, '偏离中线'); else if (ao > 3) D(4, '略偏中线');
    const tail = T.family === 'airbus' ? 11 : 9;
    if (td.pitch > tail) D(20, '俯仰过大（擦尾风险）'); else if (td.pitch < 0) D(20, '前轮先接地（跳跃/损坏风险）');
    if (Math.abs(td.bank) > 6) D(20, '带坡度接地'); else if (Math.abs(td.bank) > 3) D(6, '接地时有坡度');
    const dv = (td.ias || 0) - (P.vref || 130);
    if (dv < -5) D(10, '接地速度太小'); else if (dv > 15) D(10, '接地速度太大');
    if (this.unstable) D(15, '500 ft 不稳定却继续着陆');
    if (!atc.landClr) D(30, '没有着陆许可');
    sc = Math.max(0, Math.round(sc));
    const rep = { t: this.g.simT, rwy: E.id, vs: Math.round(vs), g: td.g, pitch: td.pitch, bank: td.bank, ias: Math.round(td.ias || 0), vref: P.vref, alongFt: Math.round(alongFt), off, score: sc, ded, gate1000: this.gate1000, gate500: this.gate500, cfg: td.cfg };
    this.landings.push(rep); this.unstable = false;
    const rolling = (X.air.gs || 0) > 20;
    this.pendingLandCard = rolling ? rep : null;
    this.showLandingCard(rep, { compact: rolling });
  }
  landingRows(r) {
    const grade = r.vs < 60 ? '拉飘' : r.vs <= 240 ? '优秀' : r.vs <= 400 ? '偏重' : r.vs <= 600 ? '重着陆' : '非常重';
    return [
      ['接地率', `${r.vs} fpm · ${grade}`, r.vs > 400 ? 'bad' : r.vs > 240 ? 'warn' : 'good'],
      ['过载', `${(r.g ?? 1).toFixed(2)} g`, (r.g ?? 1) > 1.6 ? 'bad' : (r.g ?? 1) > 1.35 ? 'warn' : 'good'],
      ['接地点', `入口后 ${r.alongFt} ft（理想 1000–3000）`, r.alongFt < 0 || r.alongFt > 4000 ? 'bad' : r.alongFt < 500 || r.alongFt > 3000 ? 'warn' : 'good'],
      ['中线偏差', `${Math.abs(r.off).toFixed(1)} m ${r.off > 0 ? '偏右' : '偏左'}`, Math.abs(r.off) > 6 ? 'bad' : Math.abs(r.off) > 3 ? 'warn' : 'good'],
      ['俯仰 / 坡度', `${r.pitch.toFixed(1)}° / ${r.bank.toFixed(1)}°`, r.pitch < 0 || Math.abs(r.bank) > 3 ? 'warn' : 'good'],
      ['接地速度', `${r.ias} kt（VREF ${r.vref}）`, r.ias < r.vref - 5 || r.ias > r.vref + 15 ? 'warn' : 'good'],
      ['1000 ft 稳定', r.gate1000 ? (r.gate1000.ok ? '是' : '否：' + r.gate1000.why.join('、')) : '—', r.gate1000 && !r.gate1000.ok ? 'warn' : 'good'],
      ['500 ft 稳定', r.gate500 ? (r.gate500.ok ? '是' : '否：' + r.gate500.why.join('、')) : '—', r.gate500 && !r.gate500.ok ? 'bad' : 'good'],
    ];
  }
  showLandingCard(r, { compact = false } = {}) {
    let el = $('#landrep');
    if (!el) {
      el = document.createElement('div'); el.id = 'landrep'; document.body.appendChild(el);
      el.addEventListener('pointerdown', e => e.stopPropagation());
      el.addEventListener('wheel', e => e.stopPropagation());
    }
    const cls = r.score >= 85 ? 'good' : r.score >= 60 ? 'warn' : 'bad';
    const grade = r.vs < 60 ? '拉飘' : r.vs <= 240 ? '优秀' : r.vs <= 400 ? '偏重' : r.vs <= 600 ? '重着陆' : '非常重';
    el.classList.toggle('compact', compact);
    if (compact) {
      el.innerHTML = `<div class="lr-mini"><span class="lr-mini-sc ${cls}">${r.score}</span>
        <div class="lr-mini-t"><b>跑道 ${r.rwy} 已接地</b> · ${r.vs} fpm（${grade}） · 入口后 ${r.alongFt} ft<small>专心减速保中线，滑停后自动展开完整着陆报告</small></div>
        <button class="lr-exp">展开</button><button class="lr-close" title="关闭">×</button></div>`;
      el.querySelector('.lr-exp').onclick = () => { this.pendingLandCard = null; this.showLandingCard(r, { compact: false }); };
      el.querySelector('.lr-close').onclick = () => { this.pendingLandCard = null; el.classList.remove('show'); };
    } else {
      el.innerHTML = `<div class="lr-h"><b>着陆报告 · 跑道 ${r.rwy}</b><span class="lr-sc ${cls}">${r.score}</span></div>` +
        this.landingRows(r).map(([k, v, c]) => `<div class="lr-r ${c}"><span>${k}</span><b>${v}</b></div>`).join('') +
        (r.ded.length ? `<div class="lr-d">${r.ded.map(([z, p]) => `−${p} ${z}`).join('<br>')}</div>` : '<div class="lr-d good">完美的着陆！</div>') +
        `<div class="lr-btns"><button class="lr-db">飞行讲评（O）</button><button class="lr-close">关闭</button></div>`;
      el.querySelector('.lr-db').onclick = () => { el.classList.remove('show'); this.showDebrief(); };
      el.querySelector('.lr-close').onclick = () => el.classList.remove('show');
    }
    el.classList.add('show');
    if (compact) document.body.style.setProperty('--lrh', el.offsetHeight + 'px'); // toasts move down below the compact bar
    clearTimeout(this.lrTo);
    // the full report closes itself after a while (as before) so it does not sit over the top of the screen for the rest of the flight
    if (!compact) this.lrTo = setTimeout(() => el.classList.remove('show'), 20000);
  }

  // ---------------------------------------------------------------- failures
  setFailure(kind) {
    const f = this.g.ac.fdm, s = this.g.ac.sys.sw;
    if (kind === 'clear') {
      f.engines.forEach(e => { e.failed = false; e.fire = false; }); s.fireHandle = [false, false];
      this.F = null; this.g.hud.toast('已清除所有故障（停车的发动机需要重新起动）', 'info', 3000); this.refresh(true); return;
    }
    const eng = Math.random() < 0.5 ? 0 : 1;
    this.F = { kind, eng, fired: false, t: kind === 'fire' ? 10 : 0 };
    this.g.hud.toast(kind === 'efato' ? '故障已预设：起飞滑跑过 V1 后一台发动机会失效' : (f.engines.some(e => e.running) ? '故障已预设：10 秒后一台发动机起火' : '故障已预设：发动机起动后 10 秒会有一台起火'), 'info', 4500);
    this.refresh(true);
  }
  failures(dt, X) {
    const F = this.F; if (!F || F.fired) return;
    const { f, air } = X;
    if (F.kind === 'efato' && f.onGround && (air.ias || 0) >= (X.P.v1 || 140) + 3 && X.lev.some(l => l > 0.7)) {
      f.engines[F.eng].failed = true; F.fired = true; F.en = 'engine failure'; this.sound.chime();
      this.g.hud.toast(`⚠️ ${F.eng + 1} 号发动机失效！继续起飞`, 'bad', 7000); this.log('efato', `${F.eng + 1} 号发动机 V1 后失效`, 'bad');
    }
    if (F.kind === "fire") {
      const run = f.engines.map((e, i) => (e.running ? i : -1)).filter(i => i >= 0);
      if (!run.length) return; // the clock runs only while an engine is turning
      if (!run.includes(F.eng)) F.eng = run[0];
      F.t -= dt;
      if (F.t <= 0) { f.engines[F.eng].fire = true; F.fired = true; F.en = 'engine fire'; this.g.hud.toast(`🔥 ${F.eng + 1} 号发动机火警！`, 'bad', 7000); this.log('fire', `${F.eng + 1} 号发动机火警`, 'bad'); }
    }
    if (F.fired) { this.lsEl.classList.add('show'); this.refresh(true); }
  }
  get failure() { return this.F?.fired ? { en: this.F.en, eng: this.F.eng } : null; }

  // ---------------------------------------------------------------- panels
  buildPanels() {
    this.ckEl.innerHTML = '<div class="ck-head"><b>检查单</b><span class="ck-ac"></span><button class="ck-auto" title="跟随飞行阶段自动切换">自动</button><button class="ck-x" title="关闭（C）">×</button></div><div class="ck-tabs"></div><div class="ck-body"></div><div class="ck-foot">绿色 = 已从驾驶舱状态自动确认 · 白色 = 需要你确认后点一下 · 鼠标停在一项上，驾驶舱里对应的开关会闪</div>';
    this.lsEl.innerHTML = '<div class="ls-head"><span class="ls-track"></span><span class="ls-n"></span><button class="ls-x" title="隐藏（K）">×</button></div><div class="ls-prog"><i></i></div><div class="ls-emg"></div><div class="ls-main"></div><div class="ls-btns"><button class="ls-look">👀 看这里</button><button class="ls-radio">📻 无线电</button><button class="ls-next">跳过 ›</button></div>';
    const stop = e => e.stopPropagation();
    for (const el of [this.ckEl, this.lsEl]) { el.addEventListener('pointerdown', stop); el.addEventListener('wheel', stop); }
    this.ckEl.querySelector('.ck-x').onclick = () => this.toggleChecklist(false);
    this.ckEl.querySelector('.ck-auto').onclick = () => { this.pickT = -1e9; this.refresh(true); };
    this.ckEl.addEventListener('click', e => {
      const tab = e.target.closest('.ck-tab'); if (tab) { this.cur = tab.dataset.k; this.pickT = this.g.simT || 0.001; this.refresh(true); return; }
      const row = e.target.closest('.ck-it'); if (!row) return;
      const k = this.cur + ':' + row.dataset.i;
      if (row.classList.contains('man')) { this.manual[k] = !this.manual[k]; this.refresh(true); }
      else this.lookAt(JSON.parse(row.dataset.ctl || '[]'));
    });
    this.ckEl.addEventListener('pointerover', e => { const row = e.target.closest('.ck-it'); this.hoverCtl = row ? JSON.parse(row.dataset.ctl || '[]') : null; this.applyHighlight(); });
    this.ckEl.addEventListener('pointerleave', () => { this.hoverCtl = null; this.applyHighlight(); });
    this.lsEl.querySelector('.ls-x').onclick = () => { this.lessonOn = false; localStorage.setItem('cleared.lesson', '0'); this.lsEl.classList.remove('show'); this.applyHighlight(); };
    this.lsEl.querySelector('.ls-next').onclick = () => this.next();
    this.lsEl.querySelector('.ls-look').onclick = () => this.lookAt(this.curCtl);
    this.lsEl.querySelector('.ls-radio').onclick = () => this.g.atc?.radio?.show(true);
  }
  toggleChecklist(v = !this.ckEl.classList.contains('show')) { this.ckEl.classList.toggle('show', v); if (v) this.pickT = -1e9; this.refresh(true); }
  lookAt(ids) {
    const ck = this.g.cockpit; if (!ck || !ids?.length) return;
    const p = ck.panelOf(ids); if (!p) return;
    if (this.g.cams.mode !== 'cockpit' || this.g.atc?.controllerOnly) this.g.setView('cockpit');
    if (!ck.aim?.(ids)) this.g.cams.preset(VIEW_OF[p] || "panel");
    const order = this.g.cams.presetOrder; if (order) this.g.cams.presetIdx = Math.max(0, order.indexOf(VIEW_OF[p]));
  }
  applyHighlight() {
    const ck = this.g.cockpit; if (!ck?.highlight) return;
    const ids = this.hoverCtl?.length ? this.hoverCtl : this.g.coach?.on ? this.g.coach.hl || [] : (this.lsEl.classList.contains('show') ? this.curCtl : null) || [];
    const key = ids.join(',');
    if (key !== ck.hlKey) ck.highlight(ids);
  }
  autoList(X) {
    const ph = X.atc?.ph || 'gate', leg = X.atc?.leg;
    if (ph === 'gate') return 'prep';
    if (ph === 'cleared' || ph === 'pushok') return 'bstart';
    if ((ph === 'pushing' || ph === 'pushed') && !X.allRun) return 'start';
    if (ph === 'pushing' || ph === 'pushed' || ph === 'taxi') return 'astart';
    if (ph === 'hold' || ph === 'luw' || (ph === 'tkoclr' && X.f.onGround)) return 'btko';
    if (ph === 'tkoclr' || ph === 'dephand' || (ph === 'vec' && (leg === 'xw' || leg === 'dw'))) return 'atko';
    if (ph === 'final' || (ph === 'apptwr' && (X.atc.playerFinal?.s ?? 99 * NM) < 6 * NM)) return 'ldg';
    if (ph === 'vec' || ph === 'apphand' || ph === 'apptwr') return 'app';
    if (ph === 'landed' || ph === 'clearing' || ph === 'taxiin') return 'aldg';
    return 'park';
  }
  refresh(force) {
    if (!this.g.ac) return;
    const X = this.X;
    const set = (el, sel, html) => { const k = sel + (el === this.ckEl ? "c" : "l"); if (this.cache[k] === html) return; this.cache[k] = html; el.querySelector(sel).innerHTML = html; };
    // ---- checklist
    const lists = checklists(X);
    if (this.g.simT - this.pickT > 25) this.cur = this.autoList(X);
    const L = lists.find(l => l.key === this.cur) || lists[0];
    const okOf = (l, i, it) => (it.ok == null ? !!this.manual[l.key + ':' + i] : !!it.ok);
    if (this.ckEl.classList.contains('show')) {
      this.ckEl.querySelector('.ck-ac').textContent = X.ac.key + ' · ' + (this.g.simT - this.pickT > 25 ? '自动' : '手动');
      set(this.ckEl, '.ck-tabs', lists.map(l => { const n = l.items.filter((it, i) => okOf(l, i, it)).length; return `<button class="ck-tab${l.key === L.key ? ' on' : ''}${n === l.items.length ? ' done' : ''}" data-k="${l.key}">${l.name}<small>${n}/${l.items.length}</small></button>`; }).join(''));
      set(this.ckEl, '.ck-body', `<div class="ck-title">${L.name}</div>` + L.items.map((it, i) => {
        const ok = okOf(L, i, it), man = it.ok == null;
        return `<div class="ck-it${ok ? ' ok' : ''}${man ? ' man' : ''}" data-i="${i}" data-ctl='${JSON.stringify(it.ctl || [])}'><span class="ck-box">${ok ? '✓' : ''}</span><span class="ck-t">${it.t}</span><span class="ck-v">${it.v}</span></div>`;
      }).join('') + (L.items.every((it, i) => okOf(L, i, it)) ? `<div class="ck-done">${L.name}检查单 完成 ✓</div>` : ''));
    }
    // ---- lesson
    const st = this.curStep(X);
    const F = this.F?.fired ? failureCard(this.F, X) : null;
    let ctl = null;
    if (F) { const first = F.items.find(i => !i[1] && i[2]); ctl = first ? first[2] : null; }
    if (this.lsEl.classList.contains('show')) {
      const trackName = { gate: '从登机口到登机口', runway: '起飞与起落航线', final: 'ILS 进近与着陆' }[this.kind] || '';
      set(this.lsEl, '.ls-track', '课程 · ' + trackName);
      set(this.lsEl, '.ls-n', st ? `${this.step + 1} / ${this.track.length}` : '完成');
      this.lsEl.querySelector('.ls-prog i').style.width = (100 * Math.min(this.step, this.track.length) / Math.max(1, this.track.length)) + '%';
      const items = arr => '<ul class="ls-items">' + arr.map((i, k) => { const cur = !i[1] && arr.slice(0, k).every(j => j[1]); return `<li class="${i[1] ? 'ok' : cur ? 'cur' : ''}">${i[1] ? '✓' : cur ? '▸' : '·'} ${i[0]}</li>`; }).join('') + '</ul>';
      set(this.lsEl, '.ls-emg', F ? `<h4>${F.t}</h4><div class="ls-d">${F.d}</div>${items(F.items)}` : '');
      this.lsEl.querySelector('.ls-emg').style.display = F ? '' : 'none';
      if (st) {
        const done = st.items.length && st.items.every(i => i[1]);
        set(this.lsEl, '.ls-main', `<h4>${st.t}${done ? ' <span class="ls-ok">✓ 完成</span>' : ''}</h4><div class="ls-d">${st.d}</div>${st.items.length ? items(st.items) : ''}`);
        if (!ctl) { const first = st.items.find(i => !i[1] && i[2]?.length); ctl = first ? first[2] : null; }
        const nb = this.lsEl.querySelector('.ls-next'), lbl = st.manual ? '开始 ›' : '跳过 ›';
        if (nb.textContent !== lbl) nb.textContent = lbl;
        this.lsEl.querySelector('.ls-radio').style.display = st.radio ? '' : 'none';
      } else {
        set(this.lsEl, '.ls-main', `<h4>航班完成 🎉</h4><div class="ls-d">按 ${kbd('O')} 查看飞行讲评。想再练一次：Esc → 返回主菜单，换个机场、天气或在暂停菜单里设置故障。</div>`);
        this.lsEl.querySelector('.ls-next').style.display = 'none';
      }
      this.lsEl.querySelector('.ls-look').style.display = ctl?.length && this.g.cockpit?.panelOf(ctl) ? '' : 'none';
    }
    this.curCtl = ctl;
    this.applyHighlight();
  }

  // ---------------------------------------------------------------- pause menu: weather, time, failures
  buildPause() {
    const card = $('#pause .pcard'); if (!card || card.querySelector('.ptrain')) return;
    const div = document.createElement('div'); div.className = 'ptrain';
    div.innerHTML = `
      <div class="pt-row"><label>天气</label><select id="pt-wx"><option value="">（不变：${this.g.world.weather.source === "METAR" ? "实时 METAR" : PRESETS[this.g.opts?.wx]?.name || "当前天气"}）</option>${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('')}</select></div>
      <div class="pt-row"><label>时间</label><select id="pt-time"><option value="">（不变）</option><option value="morning">早晨</option><option value="noon">中午</option><option value="dusk">黄昏</option><option value="night">夜间</option></select></div>
      <div class="pt-row"><label>故障训练</label><span class="pt-btns"><button data-fail="efato">V1 后单发失效</button><button data-fail="fire">10 秒后发动机火警</button><button data-fail="clear">清除故障</button></span></div>
      <div class="pt-row"><label>其他</label><span class="pt-btns"><button id="pt-sound"></button><button id="pt-lesson">课程面板</button><button id="pt-debrief">飞行讲评</button></span></div>
      <div class="pt-note">本游戏用于理解真实航线运行与程序，不能替代经认证的飞行训练。</div>`;
    card.insertBefore(div, card.querySelector('#p-resume'));
    const wx = div.querySelector('#pt-wx');
    wx.onchange = () => { if (wx.value) this.setWeather(wx.value); };
    div.querySelector('#pt-time').onchange = e => { if (e.target.value) this.setTime(e.target.value); };
    div.querySelectorAll('[data-fail]').forEach(b => { b.onclick = () => this.setFailure(b.dataset.fail); });
    div.querySelector('#pt-sound').onclick = () => { this.sound.setOn(!this.sound.on); this.syncPause(); };
    div.querySelector('#pt-lesson').onclick = () => { this.lessonOn = true; localStorage.setItem('cleared.lesson', '1'); this.lsEl.classList.add('show'); this.refresh(true); };
    div.querySelector('#pt-debrief').onclick = () => this.showDebrief();
    this.syncPause();
  }
  syncPause() { const b = $('#pt-sound'); if (b) b.textContent = '声音：' + (this.sound.on ? '开（M）' : '关（M）'); }
  setWeather(k) {
    const p = PRESETS[k]; if (!p) return;
    const g = this.g, wx = g.world.weather;
    Object.assign(wx, { windDir: 270, windKt: 0, gustKt: 0, visM: 20000, clouds: [], turb: 0, precip: '', qnhHpa: 1013.25, oatSl: 15, metar: null }, p, { source: 'preset' });
    const apt = g.atc?.apt || g.nearestAirport?.();
    g.env3d?.setClouds?.(wx.clouds, apt?.elevM ?? 0);
    const atc = g.atc;
    if (atc) { atc.atisLetter = String.fromCharCode(65 + ((atc.atisLetter.charCodeAt(0) - 64) % 26)); atc.heardAtis = false; }
    g.hud.toast(`天气改为“${p.name}”。ATIS 更新为 ${atc?.atisLetter ?? ''}，记得重新收听并核对高度表。`, 'info', 5000);
  }
  setTime(kind) {
    const g = this.g, apt = g.atc?.apt || g.nearestAirport?.(), lon = apt?.lon ?? -100;
    const hours = { morning: 9.0, noon: 13.0, dusk: 17.2, night: 21.5 }[kind] ?? 12;
    const now = new Date(), d = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + (hours - lon / 15) * 3600e3;
    g.simStart = d - g.simT * 1000;
    g.hud.toast('时间改为 ' + { morning: '早晨', noon: '中午', dusk: '黄昏', night: '夜间' }[kind], 'info', 2500);
  }

  // ---------------------------------------------------------------- debrief
  score() {
    const st = this.g.atc?.summary?.() || {}, ded = [];
    const D = (n, per, zh, max = 99) => { if (n > 0) ded.push([zh + (n > 1 ? ` ×${n}` : ''), Math.min(max, n * per)]); };
    D(st.rbErr || this.rb.bad, 2, '复诵错误', 12);
    D(st.wrongFreq, 2, '在错误频率上呼叫', 10);
    D(st.hdgDev, 3, '偏离指定航向', 12);
    D(st.altDev, 3, '偏离指定高度', 12);
    D(st.offRoute, 4, '偏离滑行路线', 12);
    D(st.incursion, 15, '跑道侵入', 30);
    D(st.noLandClr, 20, '未经许可着陆', 20);
    D(this.atcErr.noTkoClr || this.warnCnt.notko, 20, '未经许可起飞', 20);
    D(st.xpdr, 2, '应答机设置不对', 6);
    D(this.warnCnt.taxi, 2, '滑行超速', 8);
    D(this.warnCnt.bank, 3, '坡度过大', 9);
    D(this.warnCnt['250'], 3, '10000 ft 以下超过 250 kt', 9);
    D(this.warnCnt.vmo, 5, '超速', 10);
    D(this.warnCnt.stall, 8, '失速警告', 16);
    D(this.warnCnt.config, 8, '起飞构型不对', 16);
    D(this.warnCnt.tail, 4, '擦尾风险', 8);
    D(this.warnCnt.beacon, 3, '发动机运转时防撞灯关', 6);
    const L = this.landings[this.landings.length - 1];
    if (L) ded.push([`着陆质量（${L.score}/100）`, Math.round((100 - L.score) * 0.35)]);
    if (this.g.ac.fdm.crashed) ded.push(['飞机损毁', 100]);
    const total = Math.max(0, 100 - ded.reduce((a, [, p]) => a + p, 0));
    return { total, ded, st };
  }
  showDebrief() {
    let el = $('#debrief');
    if (!el) {
      el = document.createElement('div'); el.id = 'debrief'; document.body.appendChild(el);
      el.addEventListener('pointerdown', e => e.stopPropagation());
      el.addEventListener('click', e => { if (e.target.closest('.db-close') || e.target === el) this.hideDebrief(); if (e.target.closest('.db-menu')) location.reload(); });
    }
    const g = this.g, X = this.X, { total, ded, st } = this.score();
    const grade = total >= 90 ? '优秀' : total >= 75 ? '良好' : total >= 60 ? '合格' : '需要加强';
    const mins = Math.round(g.simT / 60);
    const L = this.landings[this.landings.length - 1];
    const rows = arr => arr.map(([k, v, c]) => `<div class="db-r ${c || ''}"><span>${k}</span><b>${v}</b></div>`).join('');
    const tips = [];
    if (!X.atc?.heardAtis && this.kind === 'gate') tips.push('开始前先听 ATIS：天气、跑道和高度表都在里面，呼叫时报出 ATIS 代号。');
    if ((st.rbErr || this.rb.bad) > 0) tips.push('复诵要包含：跑道号、高度、航向、频率、应答机编码，以及 “hold short” 等限制。');
    if (st.hdgDev || st.altDev) tips.push('收到航向/高度指令先在 FCU/MCP 上设好再复诵，执行完再看下一条。');
    if (this.warnCnt.taxi) tips.push('滑行速度：直线 ≤ 30 kt，转弯 ≤ 10 kt，提前减速。');
    if (L && L.vs > 300) tips.push('着陆偏重：30 ft 开始收油门并柔和带杆 2–3°，保持下降率约 100–200 fpm 接地。');
    if (L && L.alongFt > 3000) tips.push('接地太远：对准 1000 ft 瞄准点，过跑道入口约 50 ft，不要拉飘。');
    if (L && Math.abs(L.off) > 3) tips.push('保持中线：短五边用方向舵修正侧风偏流，接地后继续用舵。');
    if (this.gate500 && !this.gate500.ok) tips.push('稳定进近：1000 ft 前完成构型和速度，500 ft 不稳定就复飞——复飞不是失败。');
    if (!tips.length) tips.push('很好！下次试试更难的条件：暂停菜单里换成“强侧风阵风”或“CAT II 低能见度”，或者练习 V1 后单发失效。');
    const evs = this.events.slice(-14).map(e => `<div class="db-e ${e.cls}"><span>${fmtT(e.t)}</span>${e.zh}</div>`).join('') || '<div class="db-e">（没有记录）</div>';
    $('#landrep')?.classList.remove('show');
    this.pendingLandCard = null;
    el.innerHTML = `<div class="db-card">
      <div class="db-top"><div><h2>飞行讲评</h2><small>${X.atc?.apt?.icao ?? ''} · ${X.ac.key} · ${X.ac.callsign} · 用时 ${mins} 分钟 · ${{ gate: '登机口到登机口', runway: '跑道起步', final: '五边起步' }[this.kind] || ''}</small></div>
        <div class="db-score ${total >= 75 ? "good" : total >= 60 ? "warn" : "bad"}"><div class="db-ring" style="--p:${total}"><b>${total}</b></div><span><em>${grade}</em>总分 / 100</span></div></div>
      <div class="db-body">
      <div class="db-grid">
        <section><h3>着陆</h3>${L ? rows(this.landingRows(L)) + `<div class="db-r"><span>着陆评分</span><b>${L.score} / 100</b></div>` : '<div class="db-r"><span>本次还没有着陆</span></div>'}</section>
        <section><h3>无线电与管制</h3>${rows([
          ['正确复诵', `${st.rbOk ?? this.rb.ok} 次`, 'good'], ['复诵错误', `${st.rbErr ?? this.rb.bad} 次`, (st.rbErr ?? this.rb.bad) ? 'warn' : 'good'],
          ['错误频率呼叫', `${st.wrongFreq ?? 0} 次`, st.wrongFreq ? 'warn' : 'good'], ['偏离航向 / 高度', `${st.hdgDev ?? 0} / ${st.altDev ?? 0} 次`, st.hdgDev || st.altDev ? 'warn' : 'good'],
          ['偏离滑行路线', `${st.offRoute ?? 0} 次`, st.offRoute ? 'warn' : 'good'], ['跑道侵入', `${st.incursion ?? 0} 次`, st.incursion ? 'bad' : 'good'],
          ['无许可着陆 / 起飞', `${st.noLandClr ?? 0} / ${this.atcErr.noTkoClr || this.warnCnt.notko || 0}`, st.noLandClr || this.atcErr.noTkoClr ? 'bad' : 'good'], ['复飞', `${st.goAround ?? 0} 次${this.goodGA ? '（其中 ' + this.goodGA + ' 次是不稳定后正确复飞）' : ''}`, ''],
        ])}</section>
        <section><h3>扣分明细</h3>${ded.length ? ded.map(([z, p]) => `<div class="db-r warn"><span>${z}</span><b>−${p}</b></div>`).join('') : '<div class="db-r good"><span>没有扣分</span><b>💯</b></div>'}</section>
        <section><h3>记录</h3><div class="db-evs">${evs}</div></section>
      </div>
      <h3>下次练习</h3><ul class="db-tips">${tips.map(t => `<li>${t}</li>`).join('')}</ul>
      </div>
      <div class="db-btns"><button class="db-close">继续（O / Esc）</button><button class="db-menu">返回主菜单</button></div>
    </div>`;
    el.classList.add('show');
  }
  hideDebrief() { $('#debrief')?.classList.remove('show'); }
}
const fmtT = t => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; };
