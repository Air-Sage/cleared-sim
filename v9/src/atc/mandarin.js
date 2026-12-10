// Mandarin radio: every transmission is built in standard FAA English (atc.js) and turned into Mandarin here,
// read the way Chinese civil-aviation radiotelephony reads numbers: digit by digit with 洞 幺 两 三 四 五 六 拐 八 九,
// runways "三幺左", headings "两拐洞", frequencies "幺幺八点拐", altitudes "三千英尺" / "高度层 两四洞".
// toMandarin(en) returns [display, speech]: the display keeps Arabic numerals (跑道 31L, 118.7),
// the speech has the radio words for the voice. No imports, so it also runs in plain Node (tools/mandarintest.mjs).

const DZ = ['洞', '幺', '两', '三', '四', '五', '六', '拐', '八', '九'];
// counting words for the voice (GPWS calls, distances, temperatures)
const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export const dz = s => String(s).replace(/[0-9.]/g, c => (c === '.' ? '点' : DZ[+c]));
export function count(n) {
  n = Math.round(Math.abs(n));
  if (n < 10) return CN[n];
  if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 1000) { const h = Math.floor(n / 100), r = n % 100; return (h === 2 ? '两' : CN[h]) + '百' + (r ? (r < 10 ? '零' : '') + (r < 20 && r >= 10 ? '一' + count(r) : count(r)) : ''); }
  if (n < 10000) { const t = Math.floor(n / 1000), r = n % 1000; return (t === 2 ? '两' : CN[t]) + '千' + (r ? (r < 100 ? '零' : '') + count(r) : ''); }
  const w = Math.floor(n / 10000), r = n % 10000; return count(w) + '万' + (r ? (r < 1000 ? '零' : '') + count(r) : '');
}

// radio call names of the towers / approach units, and the (fictional) airlines
const CALL_ZH = {
  ATLANTA: '亚特兰大', BOSTON: '波士顿', CHARLOTTE: '夏洛特', DENVER: '丹佛', DFW: '达拉斯沃斯堡', 'LONE STAR': '孤星', NEWARK: '纽瓦克',
  HOUSTON: '休斯敦', KENNEDY: '肯尼迪', 'NEW YORK': '纽约', 'LAS VEGAS': '拉斯维加斯', 'LOS ANGELES': '洛杉矶', SOCAL: '南加州',
  LAGUARDIA: '拉瓜迪亚', MIAMI: '迈阿密', MINNEAPOLIS: '明尼阿波利斯', 'O HARE': '奥黑尔', CHICAGO: '芝加哥', PHOENIX: '菲尼克斯',
  LINDBERGH: '林德伯格', SEATTLE: '西雅图', 'SAN FRANCISCO': '旧金山', NORCAL: '北加州', 'HONG KONG': '香港', BEIJING: '北京',
  DAXING: '大兴', BAIYUN: '白云', GUANGZHOU: '广州', SHENZHEN: '深圳', ZHUHAI: '珠海', XIANYANG: '咸阳', "XI'AN": '西安',
  KUNMING: '昆明', HANGZHOU: '杭州', PUDONG: '浦东', SHANGHAI: '上海', HONGQIAO: '虹桥', JIANGBEI: '江北', CHONGQING: '重庆',
  TIANFU: '天府', CHENGDU: '成都', SHUANGLIU: '双流',
};
const ROLE_ZH = { GROUND: '地面', TOWER: '塔台', CLEARANCE: '放行', DEPARTURE: '离场', APPROACH: '进近', ATIS: '通播' };
const AIRLINE_ZH = { LUMEN: '流明', BAYLINE: '湾线', PINEWOOD: '松林', 'SUN MESA': '日台', SUNMESA: '日台' };
const CARD_ZH = { north: '北', east: '东', south: '南', west: '西' };
const esc = s => s.replace(/[.*+?^${}()|[\]\\']/g, m => (m === "'" ? "'" : '\\' + m));
const byLen = o => Object.keys(o).sort((a, b) => b.length - a.length).map(esc).join('|');
const RE_STATION = new RegExp(`\\b(${byLen(CALL_ZH)})\\s+(Ground|Tower|Clearance|Departure|Approach|ATIS)\\b`, 'gi');
const RE_CALLSIGN = new RegExp(`\\b(${byLen(AIRLINE_ZH)})\\s+(\\d+[A-Z]?)\\b`, 'gi');
export const placeZh = name => CALL_ZH[String(name || '').toUpperCase().replace(/\s+/g, ' ').trim()] || null;
export const stationZh = name => String(name || '').replace(RE_STATION, (m, a, r) => CALL_ZH[a.toUpperCase().replace(/\s+/g, ' ')] + ROLE_ZH[r.toUpperCase()]);

// ---- number pairs [display, speech]
const rwyS = id => { const m = /^(\d{1,2})([LRC]?)$/i.exec(id); if (!m) return id; return dz(m[1].padStart(2, '0')) + ({ L: '左', R: '右', C: '中' }[m[2].toUpperCase()] || ''); };
const RW = id => [id.toUpperCase(), rwyS(id)];
const HD = h => [h, dz(h)];
const FQ = f => [f, dz(f)];
const DG = s => [s, dz(s)];
// "3,000" -> 三千英尺, "FL240" -> 高度层 两四洞
function ALT(s) {
  s = String(s).replace(/,/g, '');
  const fl = /^FL(\d{2,3})$/i.exec(s);
  if (fl) return ['高度层 ' + fl[1], '高度层 ' + dz(fl[1])];
  const ft = Math.round(+s / 100) * 100;
  const th = Math.floor(ft / 1000), hu = Math.round((ft % 1000) / 100);
  let sp = '';
  if (th >= 10) sp += DZ[Math.floor(th / 10)] + '万' + (th % 10 ? DZ[th % 10] + '千' : '');
  else if (th) sp += DZ[th] + '千';
  if (hu) sp += DZ[hu] + (th ? '' : '百');
  return [ft + ' 英尺', (sp || '洞') + '英尺'];
}
// taxiway / gate names: letters stay letters, digits are read the radio way ("F1" -> F幺, "B19" -> B幺九)
const NAME = s => [s, String(s).replace(/\d+/g, d => dz(d))];
const names = list => { const ps = list.map(NAME); return [ps.map(p => p[0]).join('、'), ps.map(p => p[1]).join('、')]; };
const lstRw = s => { const ids = s.split(/\s+and\s+/i).map(x => x.trim()); const ps = ids.map(RW); return [ps.map(p => p[0]).join(' 和 '), ps.map(p => p[1]).join('和')]; };
// join parts: strings are the same in both, pairs differ
const P = (...xs) => { let a = '', b = ''; for (const x of xs) { if (x == null) continue; if (Array.isArray(x)) { a += x[0]; b += x[1]; } else { a += x; b += x; } } return [a, b]; };
const NUM = n => [String(n), count(+n)];
const ALTRE = '(FL\\d{2,3}|\\d{1,3}(?:,\\d{3})*)';
const RWRE = '(\\d{1,2}[LRC]?)';
const FQRE = '(\\d{3}\\.\\d{1,3})';

// segment rules, tried in order on each comma-separated part (case-insensitive, whole segment)
const R = (re, fn) => [new RegExp('^' + re + '$', 'i'), fn];
const RULES = [
  R('§([CS])(\\d+)§', null), // a lone callsign / station (handled below)
  R('runways? (\\d{1,2}[LRC]?(?: and \\d{1,2}[LRC]?)*)', m => P('跑道 ', lstRw(m[1]))),
  R('runway ' + RWRE + ' is available', m => P('跑道 ', RW(m[1]), ' 可用')),
  R('taxi via the ramp', () => P('经机坪滑行')),
  R('taxi via the parallel taxiway', () => P('经平行滑行道滑行')),
  R('taxi via (.+)', m => P('经 ', names(m[1].split(/,\s*/)), ' 滑行')),
  R('via (.+)', m => P('经 ', names(m[1].split(/,\s*/)))),
  R('hold short runway ' + RWRE, m => P('跑道 ', RW(m[1]), ' 外等待')),
  R('holding short runway ' + RWRE, m => P('跑道 ', RW(m[1]), ' 外等待')),
  R('cross runway ' + RWRE, m => P('穿越跑道 ', RW(m[1]))),
  R('cleared for takeoff', () => P('可以起飞')),
  R('cleared for takeoff runway ' + RWRE, m => P('跑道 ', RW(m[1]), ' 可以起飞')),
  R('line up and wait', () => P('进跑道等待')),
  R('line up and wait runway ' + RWRE, m => P('跑道 ', RW(m[1]), ' 进跑道等待')),
  R('cleared to land', () => P('可以落地')),
  R('cleared to land runway ' + RWRE, m => P('跑道 ', RW(m[1]), ' 可以落地')),
  R('wind calm', () => P('静风')),
  R('wind (\\d{3}) at (\\d+)(?: gusts (\\d+))?', m => P('地面风 ', [m[1] + '°', dz(m[1])], '，', [m[2] + ' 节', dz(m[2]) + '节'], m[3] ? P('，阵风 ', [m[3] + ' 节', dz(m[3]) + '节']) : '')),
  R('maintain ' + ALTRE + ' until established on the localizer', m => P('建立航向道之前保持 ', ALT(m[1]))),
  R('climb and maintain ' + ALTRE, m => P('上升到 ', ALT(m[1]), ' 保持')),
  R('descend and maintain ' + ALTRE, m => P('下降到 ', ALT(m[1]), ' 保持')),
  R('maintain ' + ALTRE, m => P('保持 ', ALT(m[1]))),
  R(ALTRE + ' climbing ' + ALTRE, m => P('高度 ', ALT(m[1]), '，上升到 ', ALT(m[2]))),
  R(ALTRE, m => P('高度 ', ALT(m[1]))),
  R('turn (left|right) heading (\\d{3})', m => P(m[1].toLowerCase() === 'left' ? '左转' : '右转', '航向 ', HD(m[2]))),
  R('fly heading (\\d{3})', m => P('飞航向 ', HD(m[1]))),
  R('heading (\\d{3})', m => P('航向 ', HD(m[1]))),
  R('fly runway heading', () => P('保持跑道方向')),
  R('runway heading', () => P('保持跑道方向')),
  R('departure frequency ' + FQRE, m => P('离场频率 ', FQ(m[1]))),
  R('squawk (\\d{4}) and ident', m => P('应答机 ', DG(m[1]), '，识别')),
  R('squawk (\\d{4})', m => P('应答机 ', DG(m[1]))),
  R('reset transponder', () => P('重新设置应答机')),
  R('ident', () => P('识别')),
  R('contact ground ' + FQRE + ' when ready to push', m => P('准备推出时联系地面 ', FQ(m[1]))),
  R('contact ground ' + FQRE, m => P('联系地面 ', FQ(m[1]))),
  R('contact departure ' + FQRE, m => P('联系离场 ', FQ(m[1]))),
  R('contact departure', () => P('联系离场')),
  R('contact (§S\\d+§) ' + FQRE, m => P('联系', m[1], ' ', FQ(m[2]))),
  R('contact (§S\\d+§)', m => P('联系', m[1])),
  R('over to departure', () => P('联系离场')),
  R('good day', () => P('再见')),
  R('readback correct', () => P('复诵正确')),
  R('advise ready to push', () => P('准备好推出时报告')),
  R('cleared to the (.+?) airport via radar vectors', m => P('可以经雷达引导飞往', placeZh(m[1]) || m[1], '机场')),
  R('cleared to (.+?) via radar vectors', m => P('可以经雷达引导飞往', placeZh(m[1]) || m[1])),
  R(FQRE, m => FQ(m[1])),
  R('information ([A-Z]) is current', m => P('通播 ', m[1].toUpperCase(), ' 有效')),
  R('altimeter (\\d\\d\\.\\d\\d)', m => P('高度表 ', DG(m[1]))),
  R('push back approved', () => P('可以推出')),
  R('tail (north|east|south|west)', m => P('机尾朝', CARD_ZH[m[1].toLowerCase()])),
  R('negative', () => P('不对')),
  R('I say again', () => P('我重复一遍')),
  R('say again', () => P('请再说一遍')),
  R('roger', () => P('收到')),
  R('roger mayday', () => P('收到遇险呼叫')),
  R('mayday', () => ['MAYDAY', '梅代']),
  R('emergency vehicles are on the way', () => P('救援车辆已经出动')),
  R('advise when able', () => P('方便时报告')),
  R('say souls on board and fuel remaining', () => P('报告机上人数和剩余油量')),
  R('hold position', () => P('原地等待')),
  R('traffic on the runway', () => P('跑道上有飞机')),
  R('traffic (\\d+) mile final', m => P('五边 ', NUM(m[1]), ' 海里有飞机')),
  R('traffic departing', () => P('有飞机正在起飞')),
  R('an Airbus', () => P('是一架空客')),
  R('a Boeing seven thirty seven', () => ['是一架波音 737', '是一架波音七三七']),
  R('Airbus A320', () => ['空客 A320', '空客A三二零']),
  R('Boeing 737', () => ['波音 737', '波音七三七']),
  R('not receiving your transponder', () => P('没有收到你的应答机信号')),
  R('radar contact', () => P('雷达看到')),
  R('expect ILS runway ' + RWRE + '(?: approach)?', m => P('预计 ILS 进近，跑道 ', RW(m[1]))),
  R('expect visual runway ' + RWRE + '(?: approach)?', m => P('预计目视进近，跑道 ', RW(m[1]))),
  R('reduce speed to (\\d+)', m => P('减速到 ', [m[1] + ' 节', dz(m[1]) + '节'])),
  R('(?:maintain )?speed (\\d+)(?: knots)?', m => P('速度 ', [m[1] + ' 节', dz(m[1]) + '节'])),
  R('increase speed to (\\d+)', m => P('加速到 ', [m[1] + ' 节', dz(m[1]) + '节'])),
  R('(\\d+) miles from the runway', m => P('距跑道 ', NUM(m[1]), ' 海里')),
  R('cleared ILS runway ' + RWRE + ' approach', m => P('可以 ILS 进近，跑道 ', RW(m[1]))),
  R('cleared visual approach runway ' + RWRE, m => P('可以目视进近，跑道 ', RW(m[1]))),
  R('ILS runway ' + RWRE, m => P('ILS 进近，跑道 ', RW(m[1]))),
  R('visual runway ' + RWRE, m => P('目视进近，跑道 ', RW(m[1]))),
  R('(\\d+) mile final', m => P('五边 ', NUM(m[1]), ' 海里')),
  R('continue', () => P('继续进近')),
  R('go around', () => P('复飞')),
  R('going around', () => P('复飞')),
  R('report clear of the runway', () => P('脱离跑道后报告')),
  R('taxi to the ramp', () => P('滑到机坪')),
  R('monitor ground', () => P('守听地面')),
  R('new routing', () => P('新的滑行路线')),
  R('taxi to gate (\\S+)', m => P('滑到 ', NAME(m[1]), ' 号登机口')),
  R('taxi to the gate', () => P('滑回登机口')),
  R('check heading', () => P('检查航向')),
  R('check altitude', () => P('检查高度')),
  R('stop', () => P('立即停止')),
  R('you have entered runway ' + RWRE + ' without a clearance', m => P('你未经许可进入了跑道 ', RW(m[1]))),
  R('you are not cleared for takeoff', () => P('你没有起飞许可')),
  R('you landed without a clearance', () => P('你没有落地许可就落地了')),
  R('possible pilot deviation', () => P('可能构成飞行员偏差')),
  R('advise you call the tower', () => P('落地后请打电话给塔台')),
  R('turn (left|right) next available taxiway', m => P(m[1].toLowerCase() === 'left' ? '左转' : '右转', '从下一个可用联络道脱离')),
  R('turn (left|right)', m => P(m[1].toLowerCase() === 'left' ? '左转' : '右转')),
  R('gate (\\S+)', m => P(NAME(m[1]), ' 号登机口')),
  R('with information ([A-Z])', m => P('已收到通播 ', m[1].toUpperCase())),
  R('information ([A-Z])', m => P('通播 ', m[1].toUpperCase())),
  R('request IFR clearance', () => P('请求 IFR 放行')),
  R('local training flight', () => P('本场训练飞行')),
  R('request pushback', () => P('请求推出')),
  R('ready to taxi', () => P('准备好滑行')),
  R('ready for departure', () => P('准备好起飞')),
  R('clear of runway ' + RWRE + '(?: at (\\S+))?', m => P('已脱离跑道 ', RW(m[1]), m[2] ? P('，在 ', NAME(m[2])) : '')),
  R('engine fire', () => P('发动机火警')),
  R('engine failure', () => P('发动机失效')),
  R('stopping on the runway', () => P('在跑道上停住')),
  R('request immediate return', () => P('请求立即返场')),
  // ATIS
  R('(\\d{4}) Zulu', m => P('世界协调时 ', DG(m[1]))),
  R('visibility (\\d+)', m => P('能见度 ', NUM(m[1]), ' 英里')),
  R('visibility (\\d)/(\\d)', m => ['能见度 ' + m[1] + '/' + m[2] + ' 英里', '能见度' + count(+m[2]) + '分之' + count(+m[1]) + '英里']),
  R('few clouds at ' + ALTRE, m => P('少云 ', ALT(m[1]))),
  R(ALTRE + ' scattered', m => P('疏云 ', ALT(m[1]))),
  R('ceiling ' + ALTRE + ' (overcast|broken)', m => P('云底高 ', ALT(m[1]), m[2].toLowerCase() === 'overcast' ? '，阴天' : '，多云')),
  R(ALTRE + ' (overcast|broken)', m => P(m[2].toLowerCase() === 'overcast' ? '阴天 ' : '多云 ', ALT(m[1]))),
  R('sky clear', () => P('晴空')),
  R('temperature (-?\\d+)', m => ['气温 ' + m[1] + '°C', '气温' + (+m[1] < 0 ? '零下' : '') + count(+m[1]) + '度']),
  R('ILS runways? (.+?) approach in use', m => P('使用 ILS 进近，跑道 ', lstRw(m[1]))),
  R('visual approach runways? (.+?) in use', m => P('使用目视进近，跑道 ', lstRw(m[1]))),
  R('departing runways? (.+)', m => P('离场跑道 ', lstRw(m[1]))),
  R('advise on initial contact you have information ([A-Z])', m => P('首次联系时报告已收到通播 ', m[1].toUpperCase())),
  R('(.+?) information ([A-Z])', m => P(atisName(m[1]), ' 通播 ', m[2].toUpperCase())),
];
let ATIS_NAME = null;
function atisName(s) {
  if (ATIS_NAME) return ATIS_NAME;
  const k = String(s).toUpperCase().replace(/\s+(INTERNATIONAL|INTL|AIRPORT|ARPT)\b.*$/, '').trim();
  return (placeZh(k) || s) + '机场';
}

// en: the written English transmission; opts.aptZh: the airport's Chinese name for the ATIS
export function toMandarin(en, opts = {}) {
  if (!en) return ['', ''];
  ATIS_NAME = opts.aptZh || null;
  const tab = [];
  let s = String(en).trim().replace(/\.$/, '');
  s = s.replace(RE_STATION, (m, a, r) => { const z = CALL_ZH[a.toUpperCase().replace(/\s+/g, ' ')] + ROLE_ZH[r.toUpperCase()]; tab.push([z, z]); return `§S${tab.length - 1}§`; });
  s = s.replace(RE_CALLSIGN, (m, a, n) => { const z = AIRLINE_ZH[a.toUpperCase().replace(/\s+/g, ' ')]; tab.push([z + ' ' + n, z + dz(n)]); return `§C${tab.length - 1}§`; });
  const unk = [];
  const sentences = s.split(/\.\s+/).map(sen => {
    // merge the taxiway names of "taxi via A, B, C" back into one segment
    const raw = sen.split(/,\s+/), segs = [];
    for (const x of raw) {
      if (segs.length && /^(?:taxi via|via) /i.test(segs[segs.length - 1]) && /^(?:[A-Z]{1,3}\d{0,2}|\d{1,2}[A-Z]{1,2})$/.test(x)) segs[segs.length - 1] += ', ' + x;
      else segs.push(x);
    }
    const out = [];
    for (const seg of segs) {
      const t = seg.trim(); if (!t) continue;
      let hit = null;
      if (/^§[CS]\d+§$/.test(t)) hit = [t, t];
      else for (const [re, fn] of RULES) { if (!fn) continue; const m = re.exec(t); if (m) { hit = fn(m); break; } }
      if (!hit) { unk.push(t); hit = [t, t]; }
      out.push(hit);
    }
    return [out.map(p => p[0]).join('，'), out.map(p => p[1]).join('，')];
  });
  let disp = sentences.map(p => p[0]).join('。'), say = sentences.map(p => p[1]).join('。');
  const fill = (str, k) => str.replace(/§[CS](\d+)§/g, (m, i) => tab[+i][k]);
  disp = fill(disp, 0); say = fill(say, 1);
  const r = [disp, say]; r.unknown = unk;
  return r;
}

// GPWS / pilot-monitoring callouts in Mandarin
export const CALLOUT_ZH = {
  'twenty five hundred': '两千五', 'one thousand': '一千', 'five hundred': '五百', 'four hundred': '四百', 'three hundred': '三百',
  'two hundred': '两百', 'one hundred': '一百', fifty: '五十', forty: '四十', thirty: '三十', twenty: '二十', ten: '十',
  'hundred above': '决断高以上一百', 'approaching minimums': '接近决断高', minimums: '决断高', retard: '收油门',
  'pull up': '拉起，拉起', 'sink rate': '下降率过大', 'too low, gear': '太低，起落架', 'too low, flaps': '太低，襟翼',
  'bank angle': '坡度过大', 'glide slope': '下滑道', stall: '失速', 'one hundred knots': '一百节', 'eighty knots': '八十节',
  'V one': 'V一', rotate: '抬轮', 'positive rate': '正上升率',
};

// Mandarin voices: controller (female if there is one) and pilot (male if there is one)
export function pickZhVoices() {
  const vs = typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices() : [];
  const cn = vs.filter(v => /^(zh[-_](CN|Hans)|cmn)/i.test(v.lang) || /普通话|Mandarin/i.test(v.name));
  const any = cn.length ? cn : vs.filter(v => /^zh/i.test(v.lang));
  const find = names => names.map(n => any.find(v => v.name.includes(n))).find(Boolean);
  const atc = find(['Tingting', '婷婷', 'Google 普通话', 'Xiaoxiao', 'Flo', 'Sandy', 'Shelley', 'Lili']) || any[0] || null;
  const pilot = find(['Reed', 'Eddy', 'Li-mu', 'Yunxi', 'Yunyang', 'Kangkang', 'Rocko', 'Grandpa'].filter(n => !atc || !atc.name.includes(n))) || any.find(v => v !== atc) || atc;
  return { atc, pilot, has: !!any.length };
}
