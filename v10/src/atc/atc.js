// Air traffic control for the player's flight and the AI traffic.
// The player flies a complete IFR training circuit with real US procedures and FAA phraseology (JO 7110.65):
//   ATIS → clearance delivery (CRAFT) → ground: pushback → taxi with runway crossings / hold short →
//   tower: line up / take-off → departure: radar vectors around a rectangular pattern → approach: ILS clearance →
//   tower: landing clearance → ground: taxi to the gate.
// Every clearance must be read back; wrong or missing items are corrected by the controller.
import * as THREE from 'three';
import { FT, KT, NM, D2R, clamp, wrap360, wrap180 } from '../geo.js';
import { TaxiGraph } from './taxi.js';
import { Traffic, smoothPts, standHeading } from './traffic.js';
import { Radio } from './radio.js';
import { placeZh } from './mandarin.js';
import { Controller } from './controller.js';
import { digits, freqText, sayFreq, sayHeading, hdg3, sayAlt, sayRwy, sayWind, windText as windTxt, sayCall, sayTwy, altimeter, sayAltimeter, phon, normalizeSpoken } from './phrase.js';

// ------------------------------------------------------------------ phrase building
// a "pair" is [written, spoken]; items carry their own pair in .txt
const P2 = x => (Array.isArray(x) ? x : x && x.txt ? x.txt : [x, x]);
const J = (parts, sep = ', ') => { const ps = parts.filter(Boolean).map(P2); return [ps.map(p => p[0]).join(sep), ps.map(p => p[1]).join(sep)]; };
const C = (...parts) => J(parts, '');
const tc = s => (s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/\bNorcal\b/, 'NorCal').replace(/\bSocal\b/, 'SoCal');
const rid = id => String(id || '').replace(/^0(?=\d)/, '');
const ceilTo = (v, s) => Math.ceil(v / s) * s;
const fmtAlt = ft => (ft >= 18000 ? 'FL' + Math.round(ft / 100) : Math.round(ft).toLocaleString('en-US'));
const altPair = ft => [fmtAlt(ft), sayAlt(ft)];
const hdgR = h => (Math.round(wrap360(h) / 10) * 10) || 360;
const rwyP = id => ['runway ' + rid(id), 'runway ' + sayRwy(rid(id))];
const fqP = f => [freqText(f), sayFreq(f)];
const card = h => ['north', 'east', 'south', 'west'][Math.round(wrap360(h) / 90) % 4];
const cardZh = { north: '北', east: '东', south: '南', west: '西' };
const turnDir = (from, to) => (wrap180(to - from) < 0 ? 'left' : 'right');

// readback items: k (kind), v (normalised value(s) that must appear), zh, txt (pair), wrong (pair, for distractors)
const IT = {
  rwy(id, lead = 'runway ') {
    id = rid(id);
    const m = /^(\d+)([LRC]?)$/.exec(id) || [0, id, ''];
    const w = m[2] === 'L' ? m[1] + 'R' : m[2] === 'R' ? m[1] + 'L' : m[2] === 'C' ? m[1] + 'L' : String(((+m[1] + 17) % 36) + 1);
    return { k: 'rwy', v: id.toUpperCase(), zh: '跑道 ' + id, txt: [lead + id, lead + sayRwy(id)], wrong: [lead + w, lead + sayRwy(w)] };
  },
  hdg(h, lead = 'heading ') { const w = hdgR(h + 30); return { k: 'hdg', v: hdg3(h), zh: '航向 ' + hdg3(h), txt: [lead + hdg3(h), lead.replace('heading ', '') + sayHeading(h)], wrong: [lead + hdg3(w), lead.replace('heading ', '') + sayHeading(w)] }; },
  alt(ft, lead = 'maintain ') {
    const w = ft + 1000, v = ft >= 18000 ? ['FL' + ft / 100, 'FLIGHT LEVEL ' + ft / 100] : String(ft);
    return { k: 'alt', v, zh: '高度 ' + fmtAlt(ft) + ' 英尺', txt: [lead + fmtAlt(ft), lead + sayAlt(ft)], wrong: [lead + fmtAlt(w), lead + sayAlt(w)] };
  },
  freq(f, lead = '') { const w = Math.round((f + 0.2) * 1000) / 1000; return { k: 'freq', v: freqText(f), zh: '频率 ' + freqText(f), txt: [lead + freqText(f), lead + sayFreq(f)], wrong: [lead + freqText(w), lead + sayFreq(w)] }; },
  sq(c) { const w = c.slice(0, 2) + c[3] + c[2]; const w2 = w === c ? c.slice(0, 3) + String((+c[3] + 1) % 8) : w; return { k: 'sq', v: c, zh: '应答机编码 ' + c, txt: ['squawk ' + c, 'squawk ' + digits(c)], wrong: ['squawk ' + w2, 'squawk ' + digits(w2)] }; },
  spd(k) { return { k: 'spd', v: String(k), zh: '速度 ' + k + ' 节', txt: ['speed ' + k, 'speed ' + digits(k)], wrong: ['speed ' + (k + 20), 'speed ' + digits(k + 20)] }; },
  say(k, v, zh, txt, wrong = null, critical = false) { return { k, v, zh, txt: P2(txt), wrong, critical }; },
};
// does a (normalised) readback contain the item?
function hasItem(norm, it) {
  const vals = Array.isArray(it.v) ? it.v : [it.v];
  return vals.some(v => norm.includes(' ' + String(v).toUpperCase() + ' '));
}

const PH_ZH = { gate: '登机口·待放行', cleared: '已放行', pushok: '待推出', pushing: '推出中', pushed: '推出完毕', taxi: '滑出', hold: '跑道外等待', luw: '跑道上等待', tkoclr: '起飞', dephand: '移交离场', vec: '雷达引导', apphand: '移交进近', apptwr: '五边', final: '五边·可着陆', landed: '着陆滑跑', clearing: '脱离跑道', taxiin: '滑入', parked: '已停靠' };
const AI_ZH = { parked: '停机', pushback: '推出', start: '开车', 'taxi-out': '滑出', hold: '等待', lineup: '进跑道', takeoff: '起飞', climb: '离场', final: '五边', flare: '拉平', rollout: '滑跑', 'taxi-in': '滑入', goaround: '复飞' };
const ROLE_ZH = { ATIS: 'ATIS', CLD: '放行', GND: '地面', TWR: '塔台', DEP: '离场', APP: '进近' };

export class ATC {
  constructor(game) {
    const g = this.g = game;
    this.ac = g.ac; this.s = g.ac.sys.sw;
    this.apt = g.world.airports.get(g.opts.icao);
    // Chinese airport name for the Mandarin ATIS ("肯尼迪国际机场")
    this.aptZh = this.apt.nameZh || ((placeZh(this.apt.call?.tower) || placeZh(this.apt.city) || this.apt.icao) + (/\b(INTL|INTERNATIONAL)\b/i.test(this.apt.name || '') ? '国际机场' : '机场'));
    this.graph = new TaxiGraph(this.apt);
    this.rwyEnd = g.rwyEnd;
    this.log = []; this.timers = []; this.t = 0; this.uiT = 0; this.histT = 0; this.myHist = [];
    this.stats = { rbErr: 0, wrongFreq: 0, incursion: 0, hdgDev: 0, altDev: 0, noLandClr: 0, xpdr: 0, goAround: 0, offRoute: 0, rbOk: 0 };
    this.atisLetter = 'ABCDEFGHIJKLMNOPQRSTUVW'[Math.floor(Math.random() * 23)];
    this.code = String(2 + Math.floor(Math.random() * 5)) + [0, 0, 0].map(() => Math.floor(Math.random() * 8)).join('');
    this.stations = this.buildStations();
    this.cs = [tc(this.ac.callsign), sayCall(this.ac.callsign)];
    this.playerEN = null; this.playerAgl = 0; this.playerFinal = null;
    this.assigned = { hdg: null, alt: null, t: 0, badH: 0, badA: 0, warnH: -99, warnA: -99 };
    this.crossOk = new Set();
    this.selected = null; this.pending = null; this.lastToMe = null; this.route = null; this.holdPt = null;
    this.controllerOnly = false;
    this.radio = new Radio(this);
    this.traffic = new Traffic(this);
    this.traffic.populate();
    this.ctl = new Controller(this);
    this.initPhase(g.spawnInfo?.kind || 'gate');
  }

  // ================================================================== stations / frequencies
  buildStations() {
    const apt = this.apt, F = apt.freqs || [], call = apt.call || {};
    const pick = types => { for (const t of types) { const c = F.filter(q => q.type === t); if (c.length) return (c.find(q => q.primary) || c[0]).f; } return null; };
    const twr = tc(call.tower || apt.name), app = tc(call.approach || call.tower), dep = tc(call.departure || call.approach || call.tower);
    const st = {};
    const add = (type, f, name, zh, short) => { if (f) st[type] = { type, f, name, zh, short }; };
    add('ATIS', pick(['ATIS']), twr + ' ATIS', '自动终端情报服务', 'ATIS');
    add('CLD', pick(['CLD']), twr + ' Clearance', '放行许可', 'CLR');
    add('GND', pick(['GND']) || 121.9, twr + ' Ground', '地面管制', 'GND');
    add('TWR', pick(['TWR']) || 118.7, twr + ' Tower', '塔台', 'TWR');
    add('DEP', pick(['DEP', 'APP']), dep + ' Departure', '离场管制', 'DEP');
    add('APP', pick(['APP', 'DEP']), app + ' Approach', '进近管制', 'APP');
    if (!st.CLD) st.CLD = st.GND;           // clearance delivered by ground
    if (!st.DEP) st.DEP = st.APP || st.TWR;
    if (!st.APP) st.APP = st.DEP;
    if (st.CLD !== st.GND && Math.abs(st.CLD.f - st.GND.f) < 0.004) st.CLD = st.GND;
    if (st.APP !== st.DEP && Math.abs(st.APP.f - st.DEP.f) < 0.004) st.APP = st.DEP;
    return st;
  }
  stationAt(f) { return Object.values(this.stations).find(x => Math.abs(x.f - f) < 0.004) || null; }
  onFreq(f) { return Math.abs((this.s.com1.act || 0) - f) < 0.004; }
  stationList() {
    const seen = new Set(), out = [];
    for (const k of ['ATIS', 'CLD', 'GND', 'TWR', 'DEP', 'APP']) { const x = this.stations[k]; if (x && !seen.has(x)) { seen.add(x); out.push(x); } }
    return out;
  }
  stationName(type) { return this.stations[type]?.name || ''; }
  unitName(f) { return this.stationAt(f)?.name || ''; }

  // ================================================================== weather words
  get wx() { return this.g.world.weather; }
  windMag() { return wrap360(this.wx.windDir - this.apt.magvar); }
  windPair() {
    const w = this.wx, d = this.windMag();
    if (w.windKt < 3) return ['wind calm', 'wind calm'];
    const d3 = String(Math.round(d / 10) * 10 || 360).padStart(3, '0'), gu = w.gustKt > w.windKt + 5 ? Math.round(w.gustKt) : 0;
    return [`wind ${d3} at ${Math.round(w.windKt)}${gu ? ' gusts ' + gu : ''}`, sayWind(d, w.windKt, w.gustKt)];
  }
  windZh() { const w = this.wx; return w.windKt < 3 ? '静风' : `风向 ${String(Math.round(this.windMag() / 10) * 10 || 360).padStart(3, '0')}° 风速 ${Math.round(w.windKt)} 节${w.gustKt > w.windKt + 5 ? '，阵风 ' + Math.round(w.gustKt) : ''}`; }
  windText() { const w = this.wx; return windTxt(this.windMag(), w.windKt, w.gustKt); }
  altimeterText() { return altimeter(this.wx.qnhHpa); }

  // ================================================================== pattern geometry (lazy: terrain must be loaded)
  get pat() { if (!this._pat) this._pat = this.calcPattern(); return this._pat; }
  calcPattern() {
    const E = this.rwyEnd, apt = this.apt, d = [Math.sin(E.hdg * D2R), Math.cos(E.hdg * D2R)], R = [d[1], -d[0]];
    const fieldFt = E.tdzeFt ?? E.elevFt ?? apt.elevFt;
    const terr = this.g.world.terrain;
    const maxOn = (side, a0, a1) => {
      let mx = -1e9;
      for (let a = a0; a <= a1; a += 2) for (const c of [0, 1.5, 3, 4.5, 6]) {
        const e = E.thr[0] + d[0] * a * NM + side * R[0] * c * NM, n = E.thr[1] + d[1] * a * NM + side * R[1] * c * NM;
        const geo = apt.geoOf(e, n), h = terr.elevationAt(geo.lat, geo.lon);
        if (Number.isFinite(h)) mx = Math.max(mx, h / FT);
      }
      return mx;
    };
    // pattern on the side away from the AI arrival runway, unless the terrain there is much higher
    let side = -1;
    const par = this.traffic?.arrEnd;
    if (par && par !== E) { const off = (par.thr[0] - E.thr[0]) * R[0] + (par.thr[1] - E.thr[1]) * R[1]; side = off > 0 ? -1 : 1; }
    if (maxOn(side, -16, 8) > maxOn(-side, -16, 8) + 1500) side = -side;
    const tAll = Math.max(fieldFt, maxOn(side, -16, 8)), tApp = Math.max(fieldFt, maxOn(side, -16, -4));
    const patAlt = Math.max(ceilTo(fieldFt + 2500, 1000), ceilTo(tAll + 1000, 1000));
    const appAlt = Math.min(patAlt, Math.max(ceilTo(fieldFt + 2400, 100), ceilTo(tApp + 1000, 100)));
    const Hm = wrap360(E.hdg - apt.magvar);
    return { side, patAlt, appAlt, fieldFt, Hm, xw: hdgR(Hm + 90 * side), dw: hdgR(Hm + 180), base: hdgR(Hm - 90 * side), int: hdgR(Hm - 30 * side), turn: side < 0 ? 'left' : 'right' };
  }
  // name a runway by the end that matches the current traffic flow ("cross runway 28L", not "10R")
  xName(r) { const H = this.rwyEnd.hdg; return r.ends.reduce((b, x) => (Math.abs(wrap180(x.hdg - H)) < Math.abs(wrap180(b.hdg - H)) ? x : b)).id; }
  rwyFrame(e, n, E = this.rwyEnd) {
    const d = [Math.sin(E.hdg * D2R), Math.cos(E.hdg * D2R)], dx = e - E.thr[0], dy = n - E.thr[1];
    const along = dx * d[0] + dy * d[1], right = dx * d[1] - dy * d[0];
    return { along, right };
  }

  // ================================================================== transmissions
  atcTx(role, pair, zh, opts = {}) {
    const st = typeof role === 'string' ? this.stations[role] : role;
    if (!st) return;
    const m = { who: 'atc', station: st.name, role: st.type, f: st.f, en: pair[0], say: pair[1], zh, toMe: opts.toMe !== false };
    m.cb = heard => {
      if (m.toMe) this.lastToMe = { role: st, pair, zh };
      if (heard && opts.pending && this.pending === opts.pending) opts.pending.heardOnce = true;
      if (!heard && opts.pending && this.pending === opts.pending) opts.pending.missed = true;
      opts.cb?.(heard);
      this.radio.refresh();
    };
    this.radio.tx(m);
  }
  meTx(pair, zh = '') { this.radio.tx({ who: 'me', f: this.s.com1.act, en: pair[0], say: pair[1], zh }); }
  sys(zh, toastCls = 'info') { this.radio.tx({ who: 'sys', en: '', zh }); if (toastCls) this.g.hud.toast(zh, toastCls, 5000); }
  later(sec, fn) { this.timers.push({ t: sec, fn }); }
  emit(evt, data = {}) { try { this.g.lessons?.onAtc?.(evt, data); } catch (e) { console.warn(e); } }

  // issue a clearance / instruction that needs a readback. segs: readback segments (strings, pairs, items)
  issue(role, pair, zh, segs, onOk = null) {
    const items = segs.filter(x => x && x.k);
    const ok = J([...segs, this.cs]);
    const vs = [{ en: ok[0], say: ok[1], ok: true, miss: [] }];
    const wr = items.filter(i => i.wrong);
    const a = wr.length ? wr[Math.floor(Math.random() * wr.length)] : null;
    if (a) { const p = J([...segs.map(s => (s === a ? a.wrong : s)), this.cs]); vs.push({ en: p[0], say: p[1], ok: false, miss: [a] }); }
    const b = items.find(i => i !== a && i.critical) || items.find(i => i !== a);
    if (b) { const p = J([...segs.filter(s => s !== b), this.cs]); vs.push({ en: p[0], say: p[1], ok: false, miss: [b] }); }
    for (let i = vs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [vs[i], vs[j]] = [vs[j], vs[i]]; }
    const st = this.stations[role];
    const pend = this.pending = { role, st, f: st.f, items, pair, zh, variants: vs, onOk, t: 0, heardOnce: false, missed: false, repeats: 0 };
    this.atcTx(role, pair, zh, { pending: pend });
  }
  chooseReadback(v) {
    const p = this.pending; if (!p) return;
    this.meTx([v.en, v.say]);
    if (v.ok) this.rbOk(); else this.rbWrong(v.miss);
  }
  rbOk() {
    const p = this.pending; this.pending = null; this.stats.rbOk++;
    this.emit('readback', { ok: true, items: p.items.map(i => i.k) });
    p.onOk?.();
    this.radio.refresh();
  }
  rbWrong(miss) {
    const p = this.pending; this.stats.rbErr++;
    this.emit('readback', { ok: false, items: miss.map(i => i.k) });
    const fix = J(miss.map(i => i.txt));
    p.heardOnce = false;
    this.atcTx(p.st, C(this.cs, ', negative, I say again, ', fix), '复诵有误：' + miss.map(i => i.zh).join('、') + '。请再复诵一遍。', { pending: p });
  }
  sayAgain() {
    const L = this.lastToMe; if (!L) return;
    this.meTx(C('Say again, ', this.cs), '请再说一遍');
    if (this.pending && this.pending.st === L.role) this.pending.heardOnce = false;
    this.atcTx(L.role, L.pair, L.zh, { pending: this.pending && this.pending.st === L.role ? this.pending : null });
  }

  // ================================================================== AI traffic talk (called by traffic.js)
  aiTalk(role, a, pilot, atc, atcZh = '') {
    const st = this.stations[role]; if (!st) return;
    if (pilot) this.radio.tx({ who: 'ai', call: tc(a.call), f: st.f, en: pilot[0], say: pilot[1] });
    if (atc) this.radio.tx({ who: 'aiatc', station: st.name, f: st.f, en: atc[0], say: atc[1], zh: atcZh });
  }
  aiCall(a, kind, extra) {
    const S = this.stations, cs = [tc(a.call), a.spoken], rw = a.rwy ? rwyP(a.rwy.id) : ['', ''];
    switch (kind) {
      case 'arrival': {
        const role = a.s > 9 * NM ? 'APP' : 'TWR';
        this.aiTalk(role, a, C(S[role].name, ', ', cs, ', ', role === 'APP' ? C(altPair(Math.round(a.alt / FT / 100) * 100), ', information ', [this.atisLetter, phon(this.atisLetter)]) : C('ILS ', rw)),
          role === 'APP' ? C(cs, ', ', S.APP.name, ', cleared ILS ', rw, ' approach') : C(cs, ', ', S.TWR.name, ', ', rw, ', continue'));
        break;
      }
      case 'push': this.aiTalk('GND', a, C(S.GND.name, ', ', cs, ', request pushback'), C(cs, ', push back approved')); break;
      case 'taxi': {
        const via = (extra || '').split(' ').filter(Boolean);
        this.aiTalk('GND', a, C(cs, ', ready to taxi'), C(cs, ', ', rw, ', taxi via ', via.length ? J(via.map(v => [v, sayTwy(v)])) : 'the ramp', ', hold short ', rw));
        break;
      }
      case 'ready': this.aiTalk('TWR', a, C(S.TWR.name, ', ', cs, ', holding short ', rw, ', ready for departure'), null); break;
      case 'airborne': this.aiTalk('TWR', a, null, C(cs, ', contact departure, good day')); this.aiTalk('TWR', a, C('Over to departure, ', cs), null); break;
      case 'vacated': this.aiTalk('GND', a, C(S.GND.name, ', ', cs, ', clear of ', rw, extra ? C(' at ', [extra, sayTwy(extra)]) : ''), C(cs, ', taxi to the gate')); break;
      case 'goaround': this.aiTalk('TWR', a, C(cs, ', going around'), C(cs, ', roger, fly runway heading, climb and maintain ', altPair(this.pat.patAlt))); break;
    }
  }
  aiClear(a, what, extra) {
    const cs = [tc(a.call), a.spoken], rw = a.rwy ? rwyP(a.rwy.id) : ['', ''];
    if (what === 'push') { if (a.phase === 'parked') a.t = 0; return; }
    if (what === 'goaround') { if (a.phase === 'final') { this.aiTalk('TWR', a, null, C(cs, ', go around')); this.traffic.goAround(a, '管制指令复飞'); } return; }
    a.cleared[what] = true;
    if (what === 'land') this.aiTalk('TWR', a, C('Cleared to land ', rw, ', ', cs), C(cs, ', ', rw, ', ', this.windPair(), ', cleared to land'));
    else if (what === 'takeoff') this.aiTalk('TWR', a, C('Cleared for takeoff ', rw, ', ', cs), C(cs, ', ', this.windPair(), ', ', rw, ', cleared for takeoff'));
    else if (what === 'lineup') this.aiTalk('TWR', a, C('Line up and wait ', rw, ', ', cs), C(cs, ', ', rw, ', line up and wait'));
    else if (what === 'continue') this.aiTalk('TWR', a, C(cs), C(cs, ', continue, traffic on the runway'));
    this.ctl?.dirty();
  }

  // ================================================================== player phases
  initPhase(kind) {
    const s = this.s;
    if (kind === 'gate') {
      this.ph = 'gate';
      const st = this.apt.osm.stands.find(x => x.ref === this.g.spawnInfo?.stand);
      if (st) this.homeGate = { ...st, hdg: standHeading(this.apt, st) };
    } else if (kind === 'runway') {
      this.ph = 'luw'; s.squawk = this.code;
      const r = this.graph.rwys.find(x => x.ends.includes(this.rwyEnd)); if (r) this.crossOk.add(r);
      this.later(4, () => this.sys(`你已在跑道 ${rid(this.rwyEnd.id)} 上对正。把 COM1 留在塔台 ${freqText(this.stations.TWR.f)}，按空格打开无线电，向塔台报告“准备好起飞”。`));
    } else {
      this.ph = 'apptwr'; s.squawk = this.code;
      this.later(3, () => this.sys(`你在跑道 ${rid(this.rwyEnd.id)} 的五边上。按空格打开无线电，向塔台报告五边，拿到“cleared to land”再着陆。`));
    }
  }
  setPh(ph) { if (this.ph !== ph) { this.ph = ph; this.emit('phase', { ph }); this.radio.refresh(); } }

  // requests the pilot can make now (role = the controller who handles it)
  requests() {
    const ph = this.ph, S = this.stations, cs = this.cs, R = [];
    const air = this.ac.air, altNow = Math.round((air.altInd ?? 0) / 100) * 100;
    const info = this.heardAtis ? C(', with information ', [this.atisLetter, phon(this.atisLetter)]) : '';
    const typeP = this.g.opts.typeKey === 'A320' ? ['Airbus A320', 'Airbus A three twenty'] : ['Boeing 737', 'Boeing seven three seven'];
    const add = (role, label, pair, kw, act) => R.push({ role, label: `【${ROLE_ZH[role]}】${label}`, en: pair[0], pair, kw, act });
    const gate = this.g.spawnInfo?.stand ? C(', gate ', [this.g.spawnInfo.stand, this.g.spawnInfo.stand.split('').map(c => /\d/.test(c) ? digits(c) : phon(c)).join(' ')]) : '';
    if (ph === 'gate') add('CLD', '请求 IFR 放行', C(S.CLD.name, ', ', cs, ', ', typeP, gate, info, ', request IFR clearance, local training flight'), /clearance|ifr/, () => this.doClearance());
    if (ph === 'cleared') add('GND', '请求推出', C(S.GND.name, ', ', cs, gate, ', request pushback'), /push/, () => this.doPushApproval());
    if (ph === 'pushok' && !this.push) R.push({ role: 'crew', label: '【地勤】松刹车后开始推出（内话，不占无线电）', en: 'Ground crew: brakes released, cleared to push', kw: null, act: () => this.requestPushback(), crew: true });
    if (ph === 'pushed') add('GND', '请求滑行', C(S.GND.name, ', ', cs, ', ready to taxi', info), /taxi/, () => this.doTaxiOut());
    if (ph === 'hold' || (ph === 'taxi' && this.nearHold(400))) add('TWR', '报告准备好起飞', C(S.TWR.name, ', ', cs, ', holding short ', rwyP(this.rwyEnd.id), ', ready for departure'), /ready|departure/, () => this.doReady());
    if (ph === 'luw' && !this.tkoAsked) add('TWR', '报告准备好起飞', C(S.TWR.name, ', ', cs, ', ', rwyP(this.rwyEnd.id), ', ready for departure'), /ready|departure/, () => this.doReady());
    if (ph === 'dephand') add('DEP', '向离场报到', C(S.DEP.name, ', ', cs, ', ', altPair(altNow), ' climbing ', altPair(this.pat.patAlt)), /climb|with you|checking|level|passing|\d{3,}/, () => this.doDepCheckin());
    if (ph === 'apphand') add('APP', '向进近报到', C(S.APP.name, ', ', cs, ', ', altPair(altNow), info), /with you|checking|level|\d{3,}|information/, () => this.doAppCheckin());
    if (ph === 'apptwr' && !this.landAsked) {
      const sNm = Math.max(1, Math.round((this.playerFinal?.s ?? 8 * NM) / NM));
      add('TWR', '报告五边', C(S.TWR.name, ', ', cs, ', ', this.rwyEnd.ils ? 'ILS ' : 'visual ', rwyP(this.rwyEnd.id), ', ', [sNm + ' mile final', digits(sNm) + ' mile final']), /final|ils|inbound|landing|approach/, () => this.doFinalCall());
    }
    if ((ph === 'apptwr' || ph === 'final') && !this.ac.fdm.onGround) add('TWR', '复飞', C(cs, ', going around'), /go(ing)? ?around|missed/, () => this.doGoAround(true));
    if (ph === 'clearing') add('GND', '报告脱离跑道，请求滑回登机口', C(S.GND.name, ', ', cs, ', clear of ', rwyP(this.landRwyId || this.rwyEnd.id), this.exitName ? C(' at ', [this.exitName, sayTwy(this.exitName)]) : '', ', taxi to the gate'), /clear|vacat|gate/, () => this.doTaxiIn());
    const fl = this.g.lessons?.failure;
    if (fl && !this.emergency) {
      const st = this.stationAt(this.s.com1.act), role = st && st.type !== 'ATIS' ? Object.keys(S).find(k => S[k] === st && k !== 'ATIS') : null;
      if (role) add(role, '宣布紧急状态 MAYDAY', C(['Mayday, mayday, mayday', 'Mayday mayday mayday'], ', ', st.name, ', ', cs, ', ', fl.en, this.ac.fdm.onGround ? ', stopping on the runway' : C(', request immediate return, runway ', rwyP(this.rwyEnd.id))), /mayday|emergency/, () => this.doMayday(role));
    }
    return R;
  }
  // distress call: priority, the runway is kept clear, traffic on final goes around
  doMayday(role) {
    this.emergency = true; this.emit('mayday');
    const st = this.stations[role], cs = this.cs, E = this.rwyEnd;
    if (this.ac.fdm.onGround) {
      this.atcTx(st, J([C(cs, ', roger mayday'), 'emergency vehicles are on the way', 'advise when able']), '收到 MAYDAY。能停就停住，消防救援车辆已经出动。需要撤离时告诉塔台。', { toMe: true });
    } else {
      this.atcTx(st, J([C(cs, ', roger mayday'), C('runway ', rwyP(E.id), ' is available'), this.windPair(), 'say souls on board and fuel remaining']), `收到 MAYDAY：跑道 ${rid(E.id)} 给你留着，其他飞机会让路。现实中还要报告机上人数和剩余燃油。先按程序处置，再按管制引导返场着陆。`, { toMe: true });
      for (const a of this.traffic.list) if (a.phase === 'final' && a.rwy?.rw === E.rw) this.traffic.goAround(a, '为紧急飞机让路');
    }
    this.ctl?.dirty();
  }
  options() {
    const out = [], p = this.pending;
    if (p && this.onFreq(p.f) && p.heardOnce) {
      p.variants.forEach((v, i) => out.push({ kind: 'rb', label: '复诵 ' + 'ABC'[i], en: v.en, ok: v.ok, act: () => this.chooseReadback(v) }));
    }
    if (!(p && this.onFreq(p.f) && p.heardOnce)) for (const r of this.requests()) out.push({ kind: r.crew ? 'crew' : 'req', label: r.label, en: r.en, act: () => this.sendRequest(r) });
    if (this.lastToMe && this.onFreq(this.lastToMe.role.f)) out.push({ kind: 'req', label: '请再说一遍（Say again）', en: '', act: () => this.sayAgain() });
    return out;
  }
  sendRequest(r, already = false) {
    if (r.crew) { r.act(); return; }
    if (!already) this.meTx(r.pair);
    const st = this.stationAt(this.s.com1.act), want = this.stations[r.role];
    if (!st || st.type === 'ATIS') {
      this.stats.wrongFreq++; this.emit('wrongFreq', { role: r.role });
      this.later(3.5, () => this.sys(`没有人回答——${freqText(this.s.com1.act)} ${st ? '是 ATIS 自动广播' : '上没有管制员'}。这条请求要发给${want.zh}：${freqText(want.f)}。`, 'warn'));
      return;
    }
    if (st !== want && Math.abs(st.f - want.f) > 0.004) {
      this.stats.wrongFreq++; this.emit('wrongFreq', { role: r.role });
      this.atcTx(st, C(this.cs, ', contact ', want.name, ', ', fqP(want.f)), `你叫错了单位：这件事归${want.zh}管，请联系 ${want.name} ${freqText(want.f)}。`);
      return;
    }
    r.act();
  }
  pilotFreeText(text, alts = null) {
    alts = (alts && alts.length ? alts : [text]).filter(Boolean);
    const p = this.pending;
    if (p && this.onFreq(p.f) && p.heardOnce) {
      let best = null;
      for (const t of alts) { const n = normalizeSpoken(t + ' '); const miss = p.items.filter(it => !hasItem(n, it)); if (!best || miss.length < best.miss.length) best = { t, miss }; }
      this.meTx([best.t, best.t]);
      if (!best.miss.length) this.rbOk(); else this.rbWrong(best.miss);
      return;
    }
    const low = alts.join(' | ').toLowerCase();
    this.meTx([alts[0], alts[0]]);
    if (/say again/.test(low)) { if (this.lastToMe) this.atcTx(this.lastToMe.role, this.lastToMe.pair, this.lastToMe.zh); return; }
    const r = this.requests().find(q => q.kw && q.kw.test(low));
    if (r) { this.sendRequest(r, true); return; }
    const st = this.stationAt(this.s.com1.act);
    if (st && st.type !== 'ATIS') this.atcTx(st, C(this.cs, ', say again'), '管制员没听懂你的请求。试试标准用语，例如：“request taxi”、“ready for departure”。');
  }

  // ---------------------------------------------------------------- clearance delivery
  doClearance() {
    const S = this.stations, P = this.pat, cs = this.cs, aptName = tc(this.apt.call?.tower || this.apt.name);
    const atis = this.heardAtis ? '' : C(', information ', [this.atisLetter, phon(this.atisLetter)], ' is current, altimeter ', [this.altimeterText(), digits(this.altimeterText().replace('.', ''))]);
    const alt = IT.alt(P.patAlt, 'maintain '), fq = IT.freq(S.DEP.f, 'departure frequency '), sq = IT.sq(this.code);
    const route = [`cleared to ${aptName} via radar vectors`, `cleared to ${aptName} via radar vectors`];
    this.issue('CLD', J([C(cs, ', ', S.CLD.name, atis), C('cleared to the ', aptName, ' airport via radar vectors'), alt.txt, fq.txt, sq.txt]),
      `放行许可（CRAFT 五要素）：许可界限 ${aptName} 机场（本场训练）、航路“雷达引导”、高度 ${fmtAlt(P.patAlt)} 英尺、离场频率 ${freqText(S.DEP.f)}、应答机 ${this.code}。${this.heardAtis ? '' : `你没报 ATIS 代号，管制员补充了：通波 ${this.atisLetter}，高度表 ${this.altimeterText()}。`}请完整复诵。`,
      [route, alt, fq, sq], () => {
        this.setPh('cleared');
        this.atcTx('CLD', C(cs, ', readback correct', S.CLD === S.GND ? ', advise ready to push' : C(', contact ground ', fqP(S.GND.f), ' when ready to push')), `复诵正确。准备好推出时联系地面 ${freqText(S.GND.f)}。记得把应答机编码设为 ${this.code}（中央操纵台 TRANSPONDER）。`);
        this.emit('clearance');
      });
  }

  // ---------------------------------------------------------------- pushback
  doPushApproval() {
    const [e, n] = this.playerEN, hd = this.ac.air.hdg;
    // tail turns to the side whose end point is closer to the taxiway graph (same rule as the AI)
    let best = null;
    for (const sd of [-1, 1]) {
      const p1 = [e - Math.sin(hd * D2R) * 27, n - Math.cos(hd * D2R) * 27], h2 = (hd + sd * 90) * D2R;
      const p2 = [p1[0] - Math.sin(h2) * 22, p1[1] - Math.cos(h2) * 22];
      const q = this.graph.nodes[this.graph.nearestNode(p2[0], p2[1])], dd = Math.hypot(q[0] - p2[0], q[1] - p2[1]);
      if (!best || dd < best.dd) best = { sd, p2, dd };
    }
    this.pushPlan = { p0: [e, n], c: [e - Math.sin(hd * D2R) * 36, n - Math.cos(hd * D2R) * 36], p2: best.p2, hd0: hd };
    const tail = card(hd + best.sd * 90 + 180);
    this.pushPlan.tail = tail;
    const it = IT.say('tail', tail.toUpperCase(), '机尾朝' + cardZh[tail], ['tail ' + tail, 'tail ' + tail], ['tail ' + card(hd - best.sd * 90 + 180), 'tail ' + card(hd - best.sd * 90 + 180)], true);
    this.issue('GND', C(this.cs, ', push back approved, tail ', tail), `推出许可：推出后机尾朝${cardZh[tail]}。复诵后松开停留刹车，通知地勤开始推出。`, ['Push back approved', it], () => {
      this.setPh('pushok');
      this.sys('推出已批准：松开停留刹车（Shift+B），然后点头顶板 PUSHBACK 或无线电面板里的【地勤】按钮。推出途中可以启动发动机。', '');
    });
  }
  requestPushback() {
    const s = this.s;
    if (this.push) return;
    if (this.ph !== 'pushok') {
      this.sys(this.ph === 'gate' || this.ph === 'cleared' ? '地勤：“机长，我们还没有推出许可。先向地面管制请求推出（push back）。”' : '地勤：“现在不需要推出。”', 'warn');
      return;
    }
    if (!s.lights.beacon) this.sys('地勤提醒：防撞灯（BEACON）没开。按规定推出和开车前要打开它，警告地面人员。', 'warn');
    if (s.parkBrake) { this.pushWait = true; this.sys('地勤：“Cockpit, ground. 请松开停留刹车（Shift+B），松开后我们就开始推。”', 'warn'); return; }
    this.startPush();
  }
  startPush() {
    const s = this.s, f = this.ac.fdm, pp = this.pushPlan;
    this.pushWait = false;
    s.chocks = false; s.extPwr = false; s.doorsClosed = true;
    const pts = [pp.p0]; for (let k = 1; k <= 16; k++) { const t = k / 16, u = 1 - t; pts.push([u * u * pp.p0[0] + 2 * u * t * pp.c[0] + t * t * pp.p2[0], u * u * pp.p0[1] + 2 * u * t * pp.c[1] + t * t * pp.p2[1]]); }
    let len = 0; const cum = [0]; for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(len); }
    this.push = { pts, cum, len, s: 0, v: 0, hdg: pp.hd0, h: Math.max(1, this.ac.air.hAgl ?? 3), pitch: this.ac.air.pitch ?? 0 };
    this.setPh('pushing');
    this.sys('地勤：“松刹车确认，开始推出。”（推出时可以在头顶板启动发动机）', '');
    this.emit('pushStart');
  }
  pushAt(sv) {
    const P = this.push; sv = clamp(sv, 0, P.len);
    let i = 1; while (i < P.cum.length - 1 && P.cum[i] < sv) i++;
    const t = (sv - P.cum[i - 1]) / Math.max(1e-6, P.cum[i] - P.cum[i - 1]);
    return [P.pts[i - 1][0] + (P.pts[i][0] - P.pts[i - 1][0]) * t, P.pts[i - 1][1] + (P.pts[i][1] - P.pts[i - 1][1]) * t];
  }
  stepPush(dt) {
    const P = this.push, s = this.s, f = this.ac.fdm, world = this.g.world, apt = this.apt;
    const braking = s.parkBrake || (this.ac.input.brakeL || 0) > 0.3 || (this.ac.input.brakeR || 0) > 0.3;
    P.v += clamp((braking ? 0 : 1.35) - P.v, -0.8 * dt, 0.35 * dt);
    P.s = Math.min(P.len, P.s + P.v * dt);
    const here = this.pushAt(P.s), back = this.pushAt(P.s + 6);
    if (Math.hypot(back[0] - here[0], back[1] - here[1]) > 0.5) {
      const tailDir = Math.atan2(back[0] - here[0], back[1] - here[1]) / D2R;
      P.hdg = wrap360(P.hdg + clamp(wrap180(tailDir + 180 - P.hdg), -7 * dt, 7 * dt));
    }
    const geo = apt.geoOf(here[0], here[1]), ground = world.terrain.elevationAt(geo.lat, geo.lon);
    world.frame.toLocal(geo.lat, geo.lon, ground + P.h, f.pos);
    world.frame.upAt(f.pos, f.up);
    f.setAttitude(P.hdg, P.pitch, 0);
    f.vel.set(0, 0, -1).applyQuaternion(f.q).projectOnPlane(f.up).multiplyScalar(-P.v);
    f.w.set(0, 0, 0);
    if (P.s >= P.len - 0.05) {
      f.vel.set(0, 0, 0); this.push = null;
      this.setPh('pushed');
      this.sys('地勤：“推出完毕，请设停留刹车。拔掉拖把和耳机线，左边见。”——完成发动机启动、襟翼设置后向地面请求滑行。', '');
      this.emit('pushDone');
    }
  }
  get pushing() { return !!this.push; }

  // ---------------------------------------------------------------- taxi out
  noseEN() { const [e, n] = this.playerEN, h = this.ac.air.hdg * D2R, L = this.g.opts.typeKey === 'A320' ? 16 : 17; return [e + Math.sin(h) * L, n + Math.cos(h) * L]; }
  nearHold(m) { if (!this.holdPt || !this.playerEN) return false; const q = this.noseEN(); return Math.hypot(q[0] - this.holdPt.p[0], q[1] - this.holdPt.p[1]) < m; }
  planRoute(fromEN, toNode, avoidRwy) {
    const G = this.graph;
    const st = G.nearestNode(fromEN[0], fromEN[1], i => G.onlyTaxiNode(i));
    return G.route(st, toNode, { avoidRwy });
  }
  doTaxiOut(reroute = false) {
    const G = this.graph, E = this.rwyEnd, cs = this.cs;
    const hold = G.holdFor(E, this.playerEN);
    const r = hold && this.planRoute(this.playerEN, hold.node, hold.rwy);
    if (!r) {
      this.holdPt = null; this.route = null;
      this.issue('GND', C(cs, ', ', rwyP(E.id), ', taxi via the parallel taxiway, hold short ', rwyP(E.id)), `滑到跑道 ${rid(E.id)}，在跑道外等待。（这个机场的滑行道数据不完整，没有自动路线。）`, [IT.rwy(E.id), IT.say('hold', 'HOLD SHORT', '跑道外等待', C('hold short ', rwyP(E.id)), null, true)], () => this.setPh('taxi'));
      return;
    }
    this.holdPt = hold; this.route = { pts: [this.playerEN, ...r.pts], names: r.names, crossings: r.crossings, kind: 'out' };
    this.setRibbon(this.route.pts);
    const via = r.names.length ? J(r.names.map(v => [v, sayTwy(v)])) : ['the ramp', 'the ramp'];
    const crossIt = r.crossings.map(x => IT.say('cross', rid(this.xName(x)).toUpperCase(), '穿越跑道 ' + rid(this.xName(x)), C('cross ', rwyP(this.xName(x))), null, true));
    const holdIt = IT.say('hold', 'HOLD SHORT', '在跑道 ' + rid(E.id) + ' 外等待', C('hold short ', rwyP(E.id)), null, true);
    const rwyIt = IT.rwy(E.id);
    const pre = reroute ? C(cs, ', new routing, ') : C(cs, ', ');
    this.issue('GND', J([C(pre, rwyP(E.id)), C('taxi via ', via), ...crossIt.map(x => x.txt), holdIt.txt]),
      `${reroute ? '你偏离了滑行路线，重新给你路线：' : ''}去跑道 ${rid(E.id)}，经 ${r.names.join(' → ') || '机坪'} 滑行${r.crossings.length ? '，许可穿越跑道 ' + r.crossings.map(x => rid(this.xName(x))).join('、') : ''}，在跑道 ${rid(E.id)} 外等待。“hold short” 必须复诵。地面上有绿色引导线。`,
      [rwyIt, C('taxi via ', via), ...crossIt, holdIt], () => {
        for (const x of r.crossings) this.crossOk.add(x);
        this.setPh('taxi'); this.offT = 0;
        this.emit('taxi', { names: r.names, crossings: r.crossings.length, reroute });
      });
  }
  routeCheck(dt) {
    if (!this.route || this.pending) return;
    const [e, n] = this.playerEN, tr = this.graph.track(this.route.pts, e, n);
    const moving = (this.ac.air.gs || 0) > 3;
    this.offT = tr.d > 55 && moving ? (this.offT || 0) + dt : 0;
    if (this.offT > 8 && this.t - (this.offWarnT || -99) > 45) {
      this.offWarnT = this.t; this.offT = 0; this.stats.offRoute++;
      this.emit('offRoute');
      if (this.route.kind === 'out') this.doTaxiOut(true); else this.doTaxiIn(true);
    }
  }

  // ---------------------------------------------------------------- tower: departure
  aiOnRunway(E) {
    for (const a of this.traffic.list) {
      if (a.rwy?.rw !== E.rw) continue;
      if (['lineup', 'flare', 'rollout'].includes(a.phase)) return a;
      if (a.phase === 'takeoff' && a.alt - this.apt.elevM < 150) return a;
    }
    return null;
  }
  aiArrival(E, distM) { return this.traffic.list.find(a => a.phase === 'final' && a.rwy?.rw === E.rw && a.s < distM) || null; }
  doReady() {
    this.tkoAsked = true;
    if (this.ph === 'taxi') this.setPh('hold');
    if (this.s.xpdr === 'STBY') { this.stats.xpdr++; this.sys('提醒：应答机还在 STBY。进跑道前应把应答机放到 TA/RA（中央操纵台），否则雷达看不到你的高度。', 'warn'); }
    this.towerDecide(true);
  }
  towerDecide(answer) {
    const E = this.rwyEnd, cs = this.cs, twr = this.stations.TWR;
    const busy = this.aiOnRunway(E), arr = this.aiArrival(E, 5 * NM);
    const onRwy = this.ph === 'luw';
    if (!busy && !arr) {
      this.twrWait = false;
      this.issue('TWR', J([cs, this.windPair(), rwyP(E.id), 'cleared for takeoff']), `${this.windZh()}，跑道 ${rid(E.id)}，可以起飞。复诵“cleared for takeoff”和跑道号。`,
        [IT.rwy(E.id), IT.say('tko', ['TAKEOFF', 'TAKE OFF'], '可以起飞', 'cleared for takeoff', ['line up and wait', 'line up and wait'], true)], () => { this.setPh('tkoclr'); this.emit('takeoffClr'); });
      const r = this.graph.rwys.find(x => x.ends.includes(E)); if (r) this.crossOk.add(r);
      return;
    }
    if (busy && !arr && !onRwy) {
      this.twrWait = true;
      this.issue('TWR', J([cs, rwyP(E.id), 'line up and wait']), `跑道 ${rid(E.id)} 上有飞机（${tc(busy.call)}）正在起飞/脱离：你先进跑道对正等待，不能起飞。`,
        [IT.rwy(E.id), IT.say('luw', 'LINE UP', '进跑道等待', 'line up and wait', ['cleared for takeoff', 'cleared for takeoff'], true)], () => {
          const r = this.graph.rwys.find(x => x.ends.includes(E)); if (r) this.crossOk.add(r);
          this.setPh('luw');
        });
      return;
    }
    this.twrWait = true;
    if (!answer) return;
    const nm = arr ? Math.max(1, Math.round(arr.s / NM)) : 0;
    if (onRwy) this.issue('TWR', J([cs, 'hold position', arr ? C('traffic ', [nm + ' mile final', digits(nm) + ' mile final']) : 'traffic on the runway']), '原地等待（hold position）：' + (arr ? `有飞机在 ${nm} 海里五边上。` : '跑道上有飞机。') + '塔台会主动叫你起飞。',
      [IT.say('hp', 'HOLD POSITION', '原地等待', 'hold position', null, true)], null);
    else this.issue('TWR', J([cs, C('hold short ', rwyP(E.id)), arr ? C('traffic ', [nm + ' mile final', digits(nm) + ' mile final'], ', ', arr.type === 'A320' ? 'an Airbus' : 'a Boeing seven thirty seven') : 'traffic on the runway']), `在跑道 ${rid(E.id)} 外继续等待：${arr ? `有一架 ${arr.type} 在 ${nm} 海里五边上要落地` : '跑道上有飞机'}。等它过去，塔台会主动叫你。`,
      [IT.say('hold', 'HOLD SHORT', '跑道外等待', C('hold short ', rwyP(E.id)), null, true)], null);
  }

  // ---------------------------------------------------------------- departure / approach control
  doDepCheckin() {
    const P = this.pat, cs = this.cs, S = this.stations, s = this.s;
    this.vecRole = 'DEP';
    if (s.xpdr === 'STBY' || s.squawk !== this.code) {
      this.stats.xpdr++; this.wantIdent = true;
      this.issue('DEP', J([C(cs, ', ', S.DEP.name), 'not receiving your transponder', C('reset transponder, squawk ', [this.code, digits(this.code)], ' and ident')]),
        `离场管制雷达上看不到你的应答机：把应答机设为 ${this.code}、模式 TA/RA，然后按一下 IDENT。`, [IT.sq(this.code), IT.say('ident', 'IDENT', '按 IDENT', 'ident')], null);
      this.later(25, () => { if (this.wantIdent && s.xpdr !== 'STBY' && s.squawk === this.code) this.onIdent(); });
      return;
    }
    this.radarContact();
  }
  radarContact() {
    const P = this.pat, cs = this.cs, S = this.stations;
    this.wantIdent = false;
    const hd = IT.hdg(P.xw, `turn ${P.turn} heading `), al = IT.alt(P.patAlt, 'climb and maintain ');
    this.leg = 'xw'; this.setPh('vec');
    this.assign(P.xw, P.patAlt);
    this.issue(this.vecRole, J([C(cs, ', ', this.stations[this.vecRole].name, ', radar contact'), al.txt, hd.txt]),
      `雷达识别（radar contact）。爬升并保持 ${fmtAlt(P.patAlt)} 英尺，${P.turn === 'left' ? '左' : '右'}转航向 ${hdg3(P.xw)}——这是本场训练的“侧风边”。用 FCU/MCP 的 HDG 和 ALT 旋钮，或手飞。`,
      [al, hd], () => this.emit('radarContact'));
    void S;
  }
  doAppCheckin() {
    const P = this.pat, cs = this.cs, E = this.rwyEnd;
    this.vecRole = 'APP'; this.setPh('vec');
    const al = IT.alt(P.appAlt, 'descend and maintain ');
    this.assign(this.assigned.hdg, P.appAlt);
    this.issue('APP', J([C(cs, ', ', this.stations.APP.name), C('expect ', E.ils ? 'ILS ' : 'visual ', rwyP(E.id), ' approach'), al.txt]),
      `进近管制：预计跑道 ${rid(E.id)} ${E.ils ? 'ILS' : '目视'}进近，下降并保持 ${fmtAlt(P.appAlt)} 英尺。现在可以做进近简令：调好 ILS 频率 ${E.ils ? E.ils.freq.toFixed(2) : ''}、航道 ${E.ils ? E.ils.crsMag : ''}°。`, [al], null);
  }
  assign(hdg, alt) {
    const A = this.assigned;
    if (hdg != null && hdg !== A.hdg) { A.hdg = hdg; A.tH = 0; A.badH = 0; }
    if (alt != null && alt !== A.alt) { A.alt = alt; A.tA = 0; A.badA = 0; A.reached = false; A.dir = Math.sign(alt - (this.ac.air.altInd ?? alt)); }
  }
  vectorLegs() {
    const P = this.pat, E = this.rwyEnd, cs = this.cs, role = this.vecRole || 'DEP';
    if (this.pending && this.pending.role === role) return;
    const [e, n] = this.playerEN, fr = this.rwyFrame(e, n), c = fr.right * P.side, a = fr.along;
    const S = this.stations, same = S.APP === S.DEP || Math.abs(S.APP.f - S.DEP.f) < 0.004;
    if (this.leg === 'xw' && c > 3.5 * NM) {
      this.leg = 'dw';
      const hd = IT.hdg(P.dw, `turn ${P.turn} heading `);
      if (same || role === 'APP') {
        const al = IT.alt(P.appAlt, 'descend and maintain ');
        this.assign(P.dw, P.appAlt);
        this.issue(role, J([cs, hd.txt, al.txt, C('expect ', E.ils ? 'ILS ' : 'visual ', rwyP(E.id))]), `${P.turn === 'left' ? '左' : '右'}转航向 ${hdg3(P.dw)}（三边/下风边），下降到 ${fmtAlt(P.appAlt)} 英尺，预计跑道 ${rid(E.id)} 进近。开始进近简令、调 ILS。`, [hd, al], null);
      } else {
        this.assign(P.dw, null);
        this.issue(role, J([cs, hd.txt]), `${P.turn === 'left' ? '左' : '右'}转航向 ${hdg3(P.dw)}——三边（下风边）。`, [hd], () => {
          this.later(15, () => {
            if (this.ph !== 'vec') return;
            this.setPh('apphand');
            this.issue('DEP', J([cs, C('contact ', S.APP.name, ' ', fqP(S.APP.f))]), `移交：联系进近 ${S.APP.name} ${freqText(S.APP.f)}，报到时报高度。`, [IT.freq(S.APP.f)], null);
          });
        });
      }
      return;
    }
    if (this.leg === 'dw' && a < -14 * NM) {
      this.leg = 'base';
      const hd = IT.hdg(P.base, `turn ${P.turn} heading `), sp = IT.spd(180);
      this.assign(P.base, null);
      this.issue(role, J([cs, hd.txt, C('reduce speed to ', ['180', digits(180)])]), `${P.turn === 'left' ? '左' : '右'}转航向 ${hdg3(P.base)}（四边/基线边），减速到 180 节。放襟翼 1–2。`, [hd, sp], null);
      return;
    }
    if (this.leg === 'base' && c < 2.2 * NM) {
      this.leg = 'int';
      const hd = IT.hdg(P.int, `turn ${turnDir(P.base, P.int)} heading `), al = IT.alt(P.appAlt, 'maintain ');
      const app = IT.say('app', E.ils ? 'ILS' : 'VISUAL', E.ils ? '可以 ILS 进近' : '可以目视进近', C('cleared ', E.ils ? 'ILS ' : 'visual approach ', rwyP(E.id), E.ils ? ' approach' : ''), null, true);
      this.assign(P.int, P.appAlt);
      const fNm = Math.max(4, Math.round(-a / NM));
      this.issue(role, J([C(cs, ', ', [fNm + ' miles from the runway', digits(fNm) + ' miles from the runway']), hd.txt, C(al.txt, ' until established on the localizer'), app.txt]),
        `切入：航向 ${hdg3(P.int)}（30° 切入角），保持 ${fmtAlt(P.appAlt)} 英尺直到截获航向道，许可 ${E.ils ? 'ILS' : '目视'}进近跑道 ${rid(E.id)}。按 APPR（空客）或 APP（波音）预位，让自动驾驶截获航向道和下滑道。`,
        [hd, al, app], () => this.emit('approachClr'));
      return;
    }
    if (this.leg === 'int') {
      const est = Math.abs(fr.right) < 0.3 * NM && Math.abs(wrap180(this.ac.air.hdg - E.hdg)) < 20;
      if (est || a > -7 * NM) {
        this.leg = 'est'; this.setPh('apptwr');
        this.issue(role, J([cs, C('contact ', S.TWR.name, ' ', fqP(S.TWR.f))]), `已建立航向道：联系塔台 ${freqText(S.TWR.f)}。`, [IT.freq(S.TWR.f)], null);
      }
    }
  }

  // ---------------------------------------------------------------- tower: arrival
  doFinalCall() {
    this.landAsked = true;
    this.landDecide(true);
  }
  landDecide(answer) {
    const E = this.rwyEnd, cs = this.cs, twr = this.stations.TWR;
    const busy = this.aiOnRunway(E);
    const depLined = this.traffic.list.find(a => a.rwy?.rw === E.rw && (a.phase === 'lineup' || (a.phase === 'takeoff' && a.alt - this.apt.elevM < 30)));
    if (!busy && !depLined) {
      this.landWait = false;
      this.issue('TWR', J([C(cs, ', ', twr.name), rwyP(E.id), this.windPair(), 'cleared to land']), `跑道 ${rid(E.id)}，${this.windZh()}，可以着陆。复诵“cleared to land”和跑道号。`,
        [IT.rwy(E.id), IT.say('land', 'LAND', '可以着陆', 'cleared to land', ['continue', 'continue'], true)], () => { this.landClr = true; this.setPh('final'); this.emit('landClr'); });
      return;
    }
    this.landWait = true;
    if (answer) this.atcTx('TWR', J([C(cs, ', ', twr.name), rwyP(E.id), 'continue', C('traffic ', busy ? 'on the runway' : 'departing')]), `继续进近（continue）——还不能落地：跑道上有飞机。塔台会给你着陆许可；到 1 海里还没有许可就要复飞。`);
  }
  doGoAround(pilotCalled) {
    const P = this.pat, E = this.rwyEnd, cs = this.cs, S = this.stations;
    this.stats.goAround++; this.landClr = false; this.landAsked = false; this.landWait = false; this.minRa = 1e9;
    this.emit('goAround', { pilot: pilotCalled });
    const al = IT.alt(P.patAlt, 'climb and maintain '), fq = IT.freq(S.DEP.f, 'contact departure ');
    this.assign(P.Hm, P.patAlt);
    this.setPh('dephand'); this.leg = null; this.depAskT = this.t;
    this.issue('TWR', J([cs, pilotCalled ? 'roger' : 'go around', 'fly runway heading', al.txt, fq.txt]), `复飞：保持跑道航向，爬升到 ${fmtAlt(P.patAlt)} 英尺，联系离场 ${freqText(S.DEP.f)}，他们会重新引导你再进近一次。`, [IT.say('rh', 'RUNWAY HEADING', '保持跑道航向', 'runway heading'), al, fq], null);
  }

  // ---------------------------------------------------------------- after landing
  doTaxiIn(reroute = false) {
    const G = this.graph, cs = this.cs, s = this.s;
    if (G.runwayAt(this.playerEN[0], this.playerEN[1], 25)) { this.atcTx('GND', C(cs, ', report clear of the runway'), '你还在跑道上（或没有越过等待线）。完全脱离后再报告。'); return; }
    if (!this.homeGate) { const gt = this.traffic.freeGate(); if (gt) this.homeGate = gt; }
    const gt = this.homeGate;
    if (!gt) { this.atcTx('GND', C(cs, ', taxi to the ramp, monitor ground'), '滑到机坪，自行找停机位。'); this.setPh('taxiin'); return; }
    const back = 9, stand = [gt.p[0] - Math.sin(gt.hdg * D2R) * back, gt.p[1] - Math.cos(gt.hdg * D2R) * back];
    const tgt = G.nearestNode(gt.p[0], gt.p[1], i => G.onlyTaxiNode(i));
    const r = this.planRoute(this.playerEN, tgt, null);
    this.standPt = stand;
    const gateP = [gt.ref || '', (gt.ref || '').split('').map(ch => (/\d/.test(ch) ? digits(ch) : phon(ch))).join(' ')];
    if (!r) { this.atcTx('GND', C(cs, ', taxi to gate ', gateP), `滑到登机口 ${gt.ref}。`); this.setPh('taxiin'); return; }
    this.route = { pts: [this.playerEN, ...r.pts, stand], names: r.names, crossings: r.crossings, kind: 'in' };
    this.setRibbon(this.route.pts);
    const via = r.names.length ? J(r.names.map(v => [v, sayTwy(v)])) : ['the ramp', 'the ramp'];
    const crossIt = r.crossings.map(x => IT.say('cross', rid(this.xName(x)).toUpperCase(), '穿越跑道 ' + rid(this.xName(x)), C('cross ', rwyP(this.xName(x))), null, true));
    this.issue('GND', J([C(cs, reroute ? ', new routing' : '', ', taxi to gate ', gateP), C('via ', via), ...crossIt.map(x => x.txt)]),
      `滑回登机口 ${gt.ref}，经 ${r.names.join(' → ') || '机坪'}${r.crossings.length ? '，许可穿越跑道 ' + r.crossings.map(x => rid(this.xName(x))).join('、') : ''}。跟着绿色引导线走，进位后设停留刹车。`,
      [C('taxi to gate ', gateP), C('via ', via), ...crossIt], () => { for (const x of r.crossings) this.crossOk.add(x); this.setPh('taxiin'); this.offT = 0; });
  }

  // ---------------------------------------------------------------- cockpit hooks
  onTune(com, f) {
    if (com !== 'com1') return;
    const st = this.stationAt(f);
    if (st && st.type === 'ATIS') this.playAtis();
    this.radio.refresh();
  }
  onIdent() {
    if (!this.wantIdent) return;
    if (this.s.xpdr === 'STBY' || this.s.squawk !== this.code) return;
    this.wantIdent = false;
    if (this.pending && this.pending.role === 'DEP' && this.pending.items.some(i => i.k === 'sq')) this.pending = null;
    this.radarContact();
  }
  playAtis() {
    const st = this.stations.ATIS, w = this.wx, apt = this.apt, E = this.rwyEnd;
    if (!st) return;
    const L = this.atisLetter, Lw = phon(L);
    const now = new Date(this.g.simStart + this.g.simT * 1000), hh = String(now.getUTCHours()).padStart(2, '0');
    const name = tc(apt.name).replace(/\bIntl\b/, 'International').replace(/\bArpt\b/, 'Airport');
    const vSM = w.visM / 1609.34;
    const vis = vSM >= 1 ? [String(Math.min(10, Math.round(vSM))), digits(Math.min(10, Math.round(vSM)))] : vSM >= 0.7 ? ['3/4', 'three quarters'] : vSM >= 0.4 ? ['1/2', 'one half'] : ['1/4', 'one quarter'];
    let ceil = false;
    const sky = (w.clouds || []).slice(0, 3).map(c => {
      const a = altPair(Math.round(c.baseFt / 100) * 100);
      if (c.cover === 'FEW') return C('few clouds at ', a);
      if (c.cover === 'SCT') return C(a, ' scattered');
      if (!ceil) { ceil = true; return C('ceiling ', a, c.cover === 'OVC' ? ' overcast' : ' broken'); }
      return C(a, c.cover === 'OVC' ? ' overcast' : ' broken');
    });
    const rwList = ends => { const ids = [...new Set(ends.filter(Boolean).map(x => rid(x.id)))]; return [(ids.length > 1 ? 'runways ' : 'runway ') + ids.join(' and '), (ids.length > 1 ? 'runways ' : 'runway ') + ids.map(sayRwy).join(' and ')]; };
    const arrP = rwList(this.activeArrivalEnds()), depP = rwList([E, this.traffic.depEnd]);
    const tC = Math.round(w.oatSl ?? 15);
    const temp = [String(tC), (tC < 0 ? 'minus ' : '') + digits(Math.abs(tC))];
    const pair = J([C(name, ' information ', [L, Lw]), C([hh + '56 Zulu', digits(hh + '56') + ' zulu']), this.windPair(), C('visibility ', vis),
      sky.length ? J(sky) : 'sky clear', C('temperature ', temp), C('altimeter ', [this.altimeterText(), digits(this.altimeterText().replace('.', ''))]),
      C(E.ils ? 'ILS ' : 'visual approach ', arrP, E.ils ? ' approach in use' : ' in use'), C('departing ', depP),
      C('advise on initial contact you have information ', [L, Lw])], '. ');
    pair[0] = pair[0].replace(/(^|\. )([a-z])/g, (m, a, b) => a + b.toUpperCase()) + '.';
    const zh = `通波 ${L}（${Lw}）：${this.windZh()}，能见度 ${vis[0]} 英里，${(w.clouds || []).length ? (w.clouds || []).map(c => ({ FEW: '少云', SCT: '疏云', BKN: '多云', OVC: '阴天' }[c.cover] || c.cover) + ' ' + c.baseFt + ' 英尺').join('，') : '晴空'}，气温 ${tC}°C，高度表 ${this.altimeterText()} inHg（${Math.round(w.qnhHpa)} hPa），进近使用 ${arrP[0].replace(/runways? /, '跑道 ')}，起飞使用 ${depP[0].replace(/runways? /, '跑道 ')}。联系管制时说“with information ${Lw}”。`;
    this.atcTx(st, pair, zh, { toMe: false, cb: heard => { if (heard) { this.heardAtis = true; this.emit('atis'); } } });
  }

  // ================================================================== per-frame
  update(dt) {
    const ac = this.ac, air = ac.air, f = ac.fdm;
    if (air.lat == null) return;
    this.t += dt;
    const [e, n] = this.apt.enOf(air.lat, air.lon);
    this.playerEN = [e, n]; this.playerAgl = air.hAgl ?? 0;
    // final approach state (for AI spacing and tower decisions)
    const fr = this.rwyFrame(e, n), E = this.rwyEnd;
    this.playerFinal = (!f.onGround || ['final', 'apptwr', 'landed'].includes(this.ph)) && -fr.along > -E.rw.lenFt * FT && -fr.along < 18 * NM && Math.abs(fr.right) < 1.5 * NM && Math.abs(wrap180(air.hdg - E.hdg)) < 50 && (air.ra ?? 0) < 6000
      ? { end: E, s: -fr.along } : null;
    this.traffic.update(dt);
    if (this.push) this.stepPush(dt);
    this.histT -= dt;
    if (this.histT < 0) { this.histT = 0.5; this.myHist.unshift([e, n]); if (this.myHist.length > 8) this.myHist.pop(); }
    for (const tm of [...this.timers]) { tm.t -= dt; if (tm.t <= 0) { this.timers.splice(this.timers.indexOf(tm), 1); tm.fn(); } }
    // a clearance the pilot missed (not on the frequency): the controller tries again once the pilot tunes in
    const p = this.pending;
    if (p) {
      p.t += dt;
      if (p.missed && !p.heardOnce && this.onFreq(p.f) && p.t > 6 && p.repeats < 3 && !this.radio.busy) { p.repeats++; p.missed = false; this.atcTx(p.st, p.pair, p.zh, { pending: p }); }
      if (p.heardOnce && p.t > 40 && !p.nagged) { p.nagged = true; this.g.hud.toast('管制员在等你复诵：按空格打开无线电，选出正确的复诵。', 'warn', 5000); }
    }
    this.phaseUpdate(dt, e, n);
    this.monitor(dt, e, n);
    this.uiT -= dt; if (this.uiT < 0) { this.uiT = 0.4; this.radio.refresh(); }
  }
  phaseUpdate(dt, e, n) {
    const ac = this.ac, air = ac.air, f = ac.fdm, s = this.s, E = this.rwyEnd, cs = this.cs, S = this.stations;
    const raFt = air.ra ?? 0;
    switch (this.ph) {
      case 'pushok': if (this.pushWait && !s.parkBrake) this.startPush(); break;
      case 'taxi':
        if (this.holdPt && this.nearHold(80) && !this.toldTwr) {
          this.toldTwr = true; this.setPh('hold');
          this.issue('GND', J([cs, C('contact ', S.TWR.name, ' ', fqP(S.TWR.f))]), `快到跑道了：在等待线前停住，联系塔台 ${freqText(S.TWR.f)}。`, [IT.freq(S.TWR.f)], null);
        }
        this.routeCheck(dt);
        break;
      case 'hold': case 'luw':
        if (this.twrWait && !this.pending && this.onFreq(S.TWR.f)) { this.twrT = (this.twrT || 0) - dt; if (this.twrT < 0) { this.twrT = 3; this.towerDecide(false); } }
        if (this.ph === 'luw' && !f.onGround) this.setPh('tkoclr'); // took off without a clearance: handled in monitor
        break;
      case 'tkoclr':
        if (!f.onGround && raFt > 700 && !this.toldDep) {
          this.toldDep = true; this.setPh('dephand'); this.depAskT = this.t;
          this.assign(this.pat.Hm, this.pat.patAlt);
          this.issue('TWR', J([cs, C('contact ', S.DEP.name, ' ', fqP(S.DEP.f))]), `离地了：联系离场 ${S.DEP.name} ${freqText(S.DEP.f)}。保持跑道航向，继续爬升到放行高度 ${fmtAlt(this.pat.patAlt)}。`, [IT.freq(S.DEP.f)], null);
          this.emit('airborne');
        }
        break;
      case 'dephand':
        if (this.t - (this.depAskT || 0) > 50 && !this.depNag && this.onFreq(S.TWR.f) && !this.pending) {
          this.depNag = true;
          this.issue('TWR', J([cs, C('contact departure ', fqP(S.DEP.f))]), `你还在塔台频率上：赶快联系离场 ${freqText(S.DEP.f)}。`, [IT.freq(S.DEP.f)], null);
        }
        break;
      case 'vec': this.vectorLegs(); break;
      case 'apptwr': case 'final': {
        const pf = this.playerFinal;
        if (!f.onGround) this.minRa = Math.min(this.minRa ?? 1e9, raFt);
        // tower clears the player proactively if they are on the frequency but have not called
        if (this.ph === 'apptwr' && !this.landAsked && pf && pf.s < 4 * NM && this.onFreq(S.TWR.f) && !this.pending) { this.landAsked = true; this.landDecide(false); }
        if (this.landWait && !this.pending && this.onFreq(S.TWR.f)) { this.lwT = (this.lwT || 0) - dt; if (this.lwT < 0) { this.lwT = 3; this.landDecide(false); } }
        // go around instruction: no landing clearance at 1 nm
        if (!this.landClr && pf && pf.s < 1 * NM && pf.s > 0 && raFt < 700 && !this.toldGA) {
          this.toldGA = true;
          this.atcTx('TWR', J([cs, 'go around', 'fly runway heading', C('climb and maintain ', altPair(this.pat.patAlt))]), '复飞！你还没有着陆许可（或者跑道被占用）。推力 TOGA，抬头，正上升率后收起落架。');
        }
        // pilot-initiated go-around detection
        if (!f.onGround && (this.minRa ?? 1e9) < 900 && raFt > this.minRa + 350 && (air.vs ?? 0) > 500) { this.toldGA = false; this.doGoAround(true); break; }
        if (f.onGround && (this.wasAir || this.ph === 'final')) {
          this.landRwyId = this.graph.runwayAt(e, n, 10)?.ends.find(x => Math.abs(wrap180(x.hdg - air.hdg)) < 60)?.id || E.id;
          if (!this.landClr) {
            this.stats.noLandClr++;
            this.atcTx('TWR', J([cs, 'you landed without a clearance', 'possible pilot deviation', C('advise you call the tower')]), '你在没有着陆许可的情况下着陆了——这是严重的“飞行员偏差”（pilot deviation），现实中会被调查。', { toMe: true });
            this.emit('error', { kind: 'noLandClr' });
          }
          this.setPh('landed'); this.emit('landed', { cleared: !!this.landClr });
        }
        break;
      }
      case 'landed':
        if ((air.gs || 0) < 60 && !this.toldExit) {
          this.toldExit = true;
          const side = this.exitSide(e, n);
          this.issue('TWR', J([cs, `turn ${side} next available taxiway`, C('contact ground ', fqP(S.GND.f))]), `${side === 'left' ? '左' : '右'}转从下一个联络道脱离跑道，然后联系地面 ${freqText(S.GND.f)}。脱离后关闭频闪灯和着陆灯、收襟翼。`, [IT.say('exit', side.toUpperCase(), side === 'left' ? '左转脱离' : '右转脱离', `turn ${side}`), IT.freq(S.GND.f)], () => this.setPh('clearing'));
        }
        break;
      case 'clearing': {
        const nn = this.graph.nearestNode(e, n);
        if (nn >= 0 && !this.graph.runwayAt(e, n, 20)) { const w = this.graph.adj[nn][0]; const nm = w ? this.graph.name(w.wi) : ''; if (nm && nm.length <= 4) this.exitName = nm; }
        break;
      }
      case 'taxiin':
        this.routeCheck(dt);
        if (this.standPt && Math.hypot(e - this.standPt[0], n - this.standPt[1]) < 7 && (air.gs || 0) < 1 && s.parkBrake && !this.parkedDone) {
          this.parkedDone = true; this.setPh('parked'); this.setRibbon(null); this.route = null;
          this.sys('已停靠登机口。关车：发动机主电门 OFF，等转速下降后关防撞灯（BEACON），接外部电源。', '');
          this.emit('parked', { stats: { ...this.stats } });
        }
        break;
    }
    this.wasAir = !f.onGround && raFt > 30;
  }
  exitSide(e, n) {
    // turn off toward the side with the terminal (where the gate is)
    const fr = this.rwyFrame(e, n, this.apt.ends.get(this.landRwyId) || this.rwyEnd);
    const gt = this.homeGate || this.traffic.gates[0];
    if (!gt) return 'right';
    const g2 = this.rwyFrame(gt.p[0], gt.p[1], this.apt.ends.get(this.landRwyId) || this.rwyEnd);
    return g2.right - fr.right > 0 ? 'right' : 'left';
  }

  // heading / altitude deviations, runway incursions, take-off without clearance
  monitor(dt, e, n) {
    const ac = this.ac, air = ac.air, f = ac.fdm, cs = this.cs, A = this.assigned;
    const vecOn = (this.ph === 'vec' || this.ph === 'apphand' || this.ph === 'dephand') && !f.onGround;
    if (vecOn && A.hdg != null && !(this.leg === 'int' && Math.abs(this.rwyFrame(e, n).right) < 1.2 * NM) && this.leg !== 'est') {
      A.tH = (A.tH || 0) + dt;
      const dh = Math.abs(wrap180((air.hdgMag ?? 0) - A.hdg));
      A.badH = A.tH > 40 && dh > 20 ? (A.badH || 0) + dt : 0;
      if (A.badH > 12 && this.t - A.warnH > 60 && !this.pending) {
        A.warnH = this.t; this.stats.hdgDev++; this.emit('error', { kind: 'hdg' });
        const role = this.ph === 'dephand' ? 'TWR' : this.vecRole || 'DEP';
        this.atcTx(role, J([cs, 'check heading', C('fly heading ', [hdg3(A.hdg), sayHeading(A.hdg).replace('heading ', '')])]), `检查航向！管制指定的是 ${hdg3(A.hdg)}，你现在是 ${hdg3(air.hdgMag ?? 0)}。`);
      }
    }
    if (vecOn && A.alt != null && this.leg !== 'est') {
      const diff = (air.altInd ?? 0) - A.alt;
      if (Math.abs(diff) < 200) A.reached = true;
      const bust = A.reached ? Math.abs(diff) > 300 : (A.dir > 0 ? diff > 300 : A.dir < 0 ? diff < -300 : false);
      A.badA = bust ? (A.badA || 0) + dt : 0;
      if (A.badA > 6 && this.t - A.warnA > 60 && !this.pending) {
        A.warnA = this.t; this.stats.altDev++; this.emit('error', { kind: 'alt' });
        this.atcTx(this.vecRole || 'DEP', J([cs, 'check altitude', C('maintain ', altPair(A.alt))]), `检查高度！指定高度 ${fmtAlt(A.alt)} 英尺，你现在 ${fmtAlt(Math.round((air.altInd ?? 0) / 100) * 100)}。`);
      }
    }
    // runway incursion: on a runway without a crossing / line-up / take-off / landing clearance
    if (f.onGround && !['apptwr', 'final', 'landed', 'clearing', 'tkoclr'].includes(this.ph)) {
      const r = this.graph.runwayAt(e, n, 2);
      if (r && !this.crossOk.has(r) && r !== this.incRwy) {
        this.incRwy = r; this.stats.incursion++; this.emit('error', { kind: 'incursion' });
        this.atcTx('TWR', J([cs, 'stop', C('you have entered ', rwyP(this.xName(r)), ' without a clearance')]), `停下！你没有许可就进入了跑道 ${rid(this.xName(r))}——这是“跑道入侵”，航空安全的头号隐患。看到黄色双实线（等待线）必须停，拿到许可才能过。`);
        for (const a of this.traffic.list) if (a.phase === 'final' && a.rwy?.rw === r.ends[0].rw && a.s < 4 * NM) this.aiClear(a, 'goaround');
      }
      if (!r) this.incRwy = null;
    }
    if (this.ph === 'clearing' || this.ph === 'taxiin') {
      const r = this.graph.runwayAt(e, n, 2); if (!r) { /* off the landing runway */ }
    }
    // take-off roll without clearance
    if (f.onGround && (air.ias || 0) > 60 && ['hold', 'luw', 'taxi'].includes(this.ph) && !this.tkoWarned) {
      this.tkoWarned = true; this.emit('error', { kind: 'noTkoClr' });
      this.atcTx('TWR', J([cs, 'stop', 'stop', 'you are not cleared for takeoff']), '中断起飞！你没有起飞许可。');
    }
  }

  // ================================================================== taxi guidance line (3-D ribbon with chevrons)
  setRibbon(pts) {
    if (this.ribbon) { this.ribbon.parent?.remove(this.ribbon); this.ribbon.geometry.dispose(); this.ribbon = null; }
    if (!pts || pts.length < 2) return;
    const apt = this.apt, P = smoothPts(pts), w = 0.75, pos = [], uv = [], idx = [];
    let acc = 0;
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const L = apt.local(P[i][0] - dy * w, P[i][1] + dx * w, 0.3), R = apt.local(P[i][0] + dy * w, P[i][1] - dx * w, 0.3);
      if (i) acc += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      pos.push(L.x, L.y, L.z, R.x, R.y, R.z); uv.push(0, acc / 5, 1, acc / 5);
      if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    if (!this.ribbonMat) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d');
      x.fillStyle = 'rgba(60,255,140,0.55)'; x.fillRect(0, 0, 64, 64);
      x.strokeStyle = 'rgba(230,255,240,1)'; x.lineWidth = 9; x.lineJoin = 'round';
      x.beginPath(); x.moveTo(10, 46); x.lineTo(32, 20); x.lineTo(54, 46); x.stroke();
      const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
      this.ribbonMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    }
    const m = new THREE.Mesh(geo, this.ribbonMat); m.renderOrder = 3; m.frustumCulled = false;
    apt.group.add(m); this.ribbon = m;
  }

  // ================================================================== radar / controller data
  targets() {
    const out = [], ac = this.ac, air = ac.air, s = this.s;
    if (this.playerEN) {
      const [e, n] = this.playerEN;
      out.push({ me: true, sel: this.selected === 'me', e, n, hdg: air.hdg ?? 0, agl: this.playerAgl, distNm: Math.hypot(e, n) / NM, altFt: air.altMsl ?? 0, vs: air.vs ?? 0, gsKt: air.gs ?? 0,
        code: ac.callsignCode || 'LMN217', call: ac.callsign, type: this.g.opts.typeKey, squawk: s.xpdr === 'STBY' ? 'STBY' : s.squawk, hist: this.myHist, phaseZh: PH_ZH[this.ph] || this.ph, ident: s.ident > 0 });
    }
    for (const a of this.traffic.list) {
      out.push({ ai: a, me: false, sel: this.selected === a, e: a.e, n: a.n, hdg: a.hdg, agl: a.alt - this.traffic.ground(a), distNm: Math.hypot(a.e, a.n) / NM, altFt: a.alt / FT, vs: a.vs / (FT / 60), gsKt: a.spd / KT,
        code: a.code, call: a.call, type: a.type, squawk: a.squawk, hist: a.hist, phaseZh: AI_ZH[a.phase] || a.phase });
    }
    return out;
  }
  activeArrivalEnds() { const L = [this.rwyEnd]; if (this.traffic.arrEnd && this.traffic.arrEnd !== this.rwyEnd) L.push(this.traffic.arrEnd); return L; }
  runwayState(r) {
    for (const a of this.traffic.list) {
      if (a.rwy?.rw !== r) continue;
      if (['lineup', 'flare', 'rollout'].includes(a.phase) || (a.phase === 'takeoff' && a.alt - this.apt.elevM < 150)) return 'occupied';
    }
    if (this.playerEN && this.playerAgl < 40) { const gr = this.graph.runwayAt(this.playerEN[0], this.playerEN[1], 5); if (gr && gr.ends[0].rw === r) return 'occupied'; }
    for (const a of this.traffic.list) if (a.phase === 'final' && a.rwy?.rw === r && a.s < 4 * NM) return 'arrival';
    if (this.playerFinal && this.playerFinal.end.rw === r && this.playerFinal.s < 4 * NM && this.playerFinal.s > 0) return 'arrival';
    return '';
  }

  // hint for the radio panel: what to do now
  hint() {
    const S = this.stations, E = this.rwyEnd, p = this.pending, A = this.assigned;
    const tune = st => (this.onFreq(st.f) ? '' : `先把 COM1 调到 <b>${st.short} ${freqText(st.f)}</b>（点下面的频率按钮放进备用，再按 ⇆）。`);
    if (p && !p.heardOnce && p.missed) return `⚠ ${p.st.zh}在呼叫你，但你不在 ${freqText(p.f)} 上。${tune(p.st)}`;
    if (p && p.heardOnce) return this.onFreq(p.f) ? '管制员给了你指令：选出<b>完全正确</b>的复诵（会用普通话念出来），或者直接输入 / 说出英文复诵。' : `回到 ${freqText(p.f)} 复诵管制指令。`;
    switch (this.ph) {
      case 'gate': return !this.heardAtis ? `第 1 步：收听 ATIS 机场情报。${tune(S.ATIS)}` : `第 2 步：向放行许可申请 IFR 放行。${tune(S.CLD)}`;
      case 'cleared': return `第 3 步：应答机设 <b>${this.code}</b>，完成推出前检查（舱门关、防撞灯开），然后向地面请求推出。${tune(S.GND)}`;
      case 'pushok': return '推出已批准：松开停留刹车（Shift+B），点头顶板 <b>PUSHBACK</b> 或下方【地勤】按钮。推出途中可以启动发动机。';
      case 'pushing': return '正在推出……可以启动发动机（头顶板 APU 引气 → 发动机主电门）。推出完成后设停留刹车。';
      case 'pushed': return `第 4 步：发动机启动、襟翼设好起飞位后，向地面请求滑行。${tune(S.GND)}`;
      case 'taxi': return `沿地面<b style="color:#5f8">绿色箭头</b>滑行（直线 ≤ 20 节，转弯 ≤ 10 节）。${this.route?.crossings?.length ? '可以穿越跑道 ' + this.route.crossings.map(x => rid(this.xName(x))).join('、') + '。' : ''}在跑道 ${rid(E.id)} 的黄色等待线前停住。`;
      case 'hold': return `在等待线前停住。${tune(S.TWR)}向塔台报告准备好起飞。进跑道前：应答机 TA/RA，频闪灯、着陆灯打开。`;
      case 'luw': return this.tkoAsked ? '在跑道上对正等待（不能起飞），等塔台说“可以起飞”（cleared for takeoff）。' : `你在跑道上。${tune(S.TWR)}向塔台报告准备好起飞。`;
      case 'tkoclr': return '可以起飞：推力到起飞位，保持中线，到 VR 柔和抬头约 15°。正上升率后收起落架。';
      case 'dephand': return `${tune(S.DEP)}然后向离场报到（报当前高度和爬升高度）。`;
      case 'vec': return `雷达引导中：航向 <b>${A.hdg != null ? hdg3(A.hdg) : '—'}</b>，高度 <b>${A.alt != null ? fmtAlt(A.alt) : '—'}</b>。${{ xw: '侧风边，等待转三边。', dw: '三边：做进近简令、调 ILS。', base: '四边：减速 180，放襟翼。', int: '切入航向道：预位 APPR/APP。', est: '' }[this.leg] || ''}`;
      case 'apphand': return `${tune(S.APP)}然后向进近报到。`;
      case 'apptwr': return `${tune(S.TWR)}向塔台报告五边。听到“可以落地”（cleared to land）才能落地。`;
      case 'final': return '已获着陆许可。保持航向道/下滑道；起落架放下、襟翼全放、减速板预位。';
      case 'landed': return '减速到滑行速度，准备从联络道脱离跑道。';
      case 'clearing': return `完全脱离跑道（越过黄色等待线）后，${tune(S.GND)}报告脱离并请求滑回登机口。`;
      case 'taxiin': return `沿绿色箭头滑回登机口 ${this.homeGate?.ref || ''}，进位后设停留刹车。`;
      case 'parked': return '已停靠。关车并查看讲评。';
    }
    return '';
  }

  // ================================================================== main-loop hooks
  onKey(ev) {
    if ((ev.code === 'Space' || ev.code === 'Enter' || ev.code === 'NumpadEnter') && !this.radio.open && !ev.shift && !ev.ctrl) { this.radio.show(true); return true; }
    if (ev.code === 'Space' && this.radio.open && !ev.shift) { this.radio.show(false); return true; }
    if (this.radio.key(ev)) return true;
    if (this.g.mode === 'atc' && this.ctl.key(ev)) return true;
    return false;
  }
  render(dt) {
    this.traffic.render(dt);
    if (this.ribbon) this.ribbon.visible = ['taxi', 'hold', 'taxiin', 'clearing'].includes(this.ph);
  }
  rebase() { /* everything is stored in airport coordinates */ }
  openController() { this.controllerOnly = true; this.g.mode = 'atc'; this.ctl.open(); this.radio.refresh(); }
  closeController() { if (!this.controllerOnly) return; this.controllerOnly = false; if (this.g.mode === 'atc') this.g.mode = 'fly'; this.ctl.close(); }
  drawController() { this.ctl.frame(); }
  phaseZh() { return PH_ZH[this.ph] || ""; }
  summary() { return { ...this.stats }; }
}
