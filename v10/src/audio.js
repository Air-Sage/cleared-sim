// Cockpit sound, synthesised with Web Audio (no recordings): engine rumble / fan / whine per engine,
// slipstream, ground roll, master warning / caution chimes, stall warning, autopilot-disconnect alert,
// and the synthetic voice callouts (GPWS radio-altitude calls, minimums, retard, sink rate, pull up,
// too low gear / flaps, bank angle, glideslope; pilot-monitoring "V1 / rotate / positive rate"), spoken in Mandarin.
import { clamp } from './geo.js';
import { CALLOUT_ZH, pickZhVoices } from './atc/mandarin.js';

export class Sound {
  constructor(game) {
    this.g = game;
    this.on = localStorage.getItem('cleared.sound') !== '0';
    this.ctx = null; this.called = new Set(); this.cool = {}; this.prevRa = null; this.prevWarn = ''; this.prevCaut = ''; this.warnT = 0; this.crcN = 0;
    this.prevAp = false; this.toCalls = new Set();
    const kick = () => this.start();
    addEventListener('pointerdown', kick); addEventListener('keydown', kick);
    this.pickVoice();
    if (window.speechSynthesis) speechSynthesis.addEventListener?.('voiceschanged', () => this.pickVoice());
    this.start();
  }
  // the warning computer gets the male voice pitched down, the pilot monitoring the other voice
  pickVoice() {
    const v = pickZhVoices();
    this.voice = v.pilot; this.pmVoice = v.atc || v.pilot;
  }
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    let a; try { a = this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    this.master = a.createGain(); this.master.gain.value = this.on ? 0.8 : 0; this.master.connect(a.destination);
    const len = a.sampleRate * 2, buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    let b = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.35 + b * 2.2; }
    const noise = () => { const s = a.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 1.9); return s; };
    const chain = (src, ...nodes) => { let n = src; for (const x of nodes) { n.connect(x); n = x; } return n; };
    this.eng = this.g.ac.fdm.engines.map((e, i) => {
      const pan = a.createStereoPanner ? a.createStereoPanner() : a.createGain(); if (pan.pan) pan.pan.value = i ? 0.4 : -0.4; pan.connect(this.master);
      const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 150; const rg = a.createGain(); rg.gain.value = 0; chain(noise(), lp, rg, pan);
      const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800; bp.Q.value = 0.8; const fg = a.createGain(); fg.gain.value = 0; chain(noise(), bp, fg, pan);
      const o = a.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 200; const of = a.createBiquadFilter(); of.type = 'bandpass'; of.Q.value = 6; of.frequency.value = 2400; const og = a.createGain(); og.gain.value = 0; chain(o, of, og, pan); o.start();
      return { lp, rg, bp, fg, o, of, og };
    });
    this.windF = a.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.Q.value = 0.6; this.windG = a.createGain(); this.windG.gain.value = 0; chain(noise(), this.windF, this.windG, this.master);
    const rf = a.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 85; this.rollG = a.createGain(); this.rollG.gain.value = 0; chain(noise(), rf, this.rollG, this.master);
    // stick shaker: 26 Hz amplitude-modulated low rattle
    const sh = a.createOscillator(); sh.type = 'square'; sh.frequency.value = 26; const shf = a.createBiquadFilter(); shf.type = 'lowpass'; shf.frequency.value = 200; this.shakeG = a.createGain(); this.shakeG.gain.value = 0; chain(sh, shf, this.shakeG, this.master); sh.start();
  }
  setOn(v) {
    this.on = v; localStorage.setItem('cleared.sound', v ? '1' : '0');
    if (this.master) this.master.gain.setTargetAtTime(v ? 0.8 : 0, this.ctx.currentTime, 0.05);
    if (!v) try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }
  tone(freqs, dur, vol = 0.15, type = 'sine', when = 0) {
    const a = this.ctx; if (!a || !this.on) return;
    const t0 = a.currentTime + when;
    for (const f of freqs) {
      const o = a.createOscillator(); o.type = type; o.frequency.value = f;
      const g = a.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
      o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + dur + 0.05);
    }
  }
  chime() { this.tone([1046, 2093], 0.9, 0.09); }                                      // single chime (caution)
  detent() { this.tone([320, 960], 0.045, 0.08, 'triangle'); }                          // crisp thrust lever detent click
  touchdown(vsFpm = 180, gLoad = 1.1) {                                                 // tire chirp + main gear thump
    const a = this.ctx; if (!a || !this.on) return;
    const t0 = a.currentTime;
    const k = clamp((Math.abs(vsFpm) - 40) / 360, 0.25, 1.35);
    // rubber chirp: short swept bandpass noise burst
    const len = Math.floor(a.sampleRate * 0.24), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const u = i / len;
      d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * Math.min(1, u * 1.4)) * Math.exp(-u * 5.2);
    }
    const src = a.createBufferSource(); src.buffer = buf;
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 5.5;
    bp.frequency.setValueAtTime(1750, t0); bp.frequency.exponentialRampToValueAtTime(920, t0 + 0.22);
    const cg = a.createGain(); cg.gain.value = 0.24 * clamp(k, 0.4, 1.1);
    src.connect(bp).connect(cg).connect(this.master); src.start(t0);
    // gear strut thump: low-frequency damped sine
    const o = a.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(95, t0); o.frequency.exponentialRampToValueAtTime(34, t0 + 0.22);
    const tg = a.createGain();
    const thumpVol = clamp(0.18 + (gLoad - 1) * 0.45 + k * 0.14, 0.16, 0.55);
    tg.gain.setValueAtTime(0.001, t0); tg.gain.linearRampToValueAtTime(thumpVol, t0 + 0.015);
    tg.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.28);
    o.connect(tg).connect(this.master); o.start(t0); o.stop(t0 + 0.3);
  }
  crc() { this.tone([1318], 0.18, 0.12, 'triangle'); this.tone([1318], 0.18, 0.12, 'triangle', 0.24); } // continuous repetitive chime (warning)
  cavalry() { [784, 988, 1175, 1568, 1175, 1568].forEach((f, i) => this.tone([f], 0.16, 0.1, 'square', i * 0.11)); }
  wailer() { for (let i = 0; i < 6; i++) { this.tone([520], 0.2, 0.09, 'sawtooth', i * 0.32); this.tone([690], 0.14, 0.09, 'sawtooth', i * 0.32 + 0.16); } }
  cricket() { for (let i = 0; i < 4; i++) this.tone([4200], 0.05, 0.06, 'square', i * 0.07); }
  say(text, { pm = false, urgent = true } = {}) {
    if (!this.on || !window.speechSynthesis) return;
    try {
      if (urgent && speechSynthesis.speaking) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(CALLOUT_ZH[text] || text); u.lang = 'zh-CN'; u.rate = pm ? 1.15 : 1.25; u.pitch = pm ? 1 : 0.7; u.volume = 1;
      const v = pm ? this.pmVoice : this.voice; if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }
  once(key, cd) { const t = performance.now() / 1000; if ((this.cool[key] ?? -99) > t) return false; this.cool[key] = t + cd; return true; }

  update(dt) {
    const a = this.ctx; if (!a) return;
    const g = this.g, ac = g.ac, f = ac.fdm, air = ac.air, t = a.currentTime;
    const k = g.paused || f.crashed ? 0 : 1, inside = g.cams.mode === 'cockpit', vol = inside ? 0.5 : 1;
    f.engines.forEach((e, i) => {
      const E = this.eng[i]; if (!E) return;
      const n1 = clamp(e.n1 / 100, 0, 1.1), n2 = clamp(e.n2 / 100, 0, 1.1), rev = e.reverser || 0;
      E.rg.gain.setTargetAtTime(k * vol * (n2 > 0.08 ? 0.08 + n1 * 0.55 + rev * 0.3 : n2 * 0.5), t, 0.15);
      E.lp.frequency.setTargetAtTime(70 + n1 * 260, t, 0.2);
      E.fg.gain.setTargetAtTime(k * vol * (n1 * n1 * 0.32 + rev * 0.15), t, 0.15);
      E.bp.frequency.setTargetAtTime(350 + n1 * 1500, t, 0.25);
      E.og.gain.setTargetAtTime(k * vol * (n2 > 0.12 ? 0.006 + n2 * 0.012 : n2 * 0.04), t, 0.25);
      E.o.frequency.setTargetAtTime(40 + n2 * 150, t, 0.3); E.of.frequency.setTargetAtTime(900 + n2 * 3600, t, 0.3);
    });
    const ias = air.ias || 0;
    this.windG.gain.setTargetAtTime(k * clamp((ias - 30) / 320, 0, 1) * (inside ? 0.22 : 0.45), t, 0.25);
    this.windF.frequency.setTargetAtTime(250 + ias * 3.5, t, 0.3);
    this.rollG.gain.setTargetAtTime(k * (f.onGround ? clamp((air.gs || 0) / 70, 0, 1) * 0.7 : 0), t, 0.08);
    const shaker = !ac.sys.airbus && f.stallWarn && k;
    this.shakeG.gain.setTargetAtTime(shaker ? 0.35 : 0, t, 0.03);
    if (k) this.alerts(dt);
  }

  alerts(dt) {
    const g = this.g, ac = g.ac, f = ac.fdm, air = ac.air, sys = ac.sys, s = sys.sw, af = ac.af, airbus = sys.airbus;
    // master warning / caution
    const W = sys.masterWarning.filter(x => x !== 'STALL').join('|'), Cn = sys.masterCaution.join('|');
    if (W && W !== this.prevWarn) { this.warnT = 5; }
    this.prevWarn = W;
    if (this.warnT > 0) { this.warnT -= dt; this.crcT = (this.crcT ?? 0) - dt; if (this.crcT <= 0) { this.crcT = 0.62; this.crc(); } }
    if (Cn && Cn !== this.prevCaut && Cn.length > this.prevCaut.length) this.chime();
    this.prevCaut = Cn;
    // stall
    if (f.stallWarn && airbus && this.once('stall', 1.4)) { this.cricket(); this.say('stall'); }
    // autopilot disconnect
    if (this.prevAp && !af.ap) { if (airbus) this.cavalry(); else this.wailer(); }
    this.prevAp = af.ap;
    // take-off calls by the pilot monitoring
    const P = ac.perf || {};
    if (f.onGround && (air.gs || 0) < 30) this.toCalls.clear();
    if (f.onGround && (air.ias || 0) > 40 && f.engines.some(e => e.n1 > 70)) {
      const c80 = airbus ? 100 : 80;
      if (air.ias >= c80 && !this.toCalls.has('80')) { this.toCalls.add('80'); this.say(airbus ? 'one hundred knots' : 'eighty knots', { pm: true }); }
      if (P.v1 && air.ias >= P.v1 && !this.toCalls.has('v1')) { this.toCalls.add('v1'); this.say('V one', { pm: true }); }
      if (P.vr && air.ias >= P.vr && !this.toCalls.has('vr')) { this.toCalls.add('vr'); this.say('rotate', { pm: true }); }
    }
    if (!f.onGround && this.toCalls.has('vr') && !this.toCalls.has('pr') && (air.vs || 0) > 300 && (air.ra || 0) > 35) { this.toCalls.add('pr'); this.say('positive rate', { pm: true }); }
    // GPWS
    if (f.onGround) { this.called.clear(); this.prevRa = null; return; }
    const ra = air.ra ?? 9999, vs = air.vs ?? 0, prev = this.prevRa ?? ra;
    this.prevRa = ra;
    if (ra > 2700 || (vs > 600 && ra > 1200)) { this.called.clear(); }
    const desc = vs < -150;
    const calls = airbus ? [[2500, 'twenty five hundred'], [1000, 'one thousand'], [500, 'five hundred'], [400, 'four hundred'], [300, 'three hundred'], [200, 'two hundred'], [100, 'one hundred'], [50, 'fifty'], [40, 'forty'], [30, 'thirty'], [20, 'twenty'], [10, 'ten']]
      : [[2500, 'twenty five hundred'], [1000, 'one thousand'], [500, 'five hundred'], [100, 'one hundred'], [50, 'fifty'], [40, 'forty'], [30, 'thirty'], [20, 'twenty'], [10, 'ten']];
    const mins = g.minimums ?? 200;
    if (desc) {
      if (prev > mins + 100 && ra <= mins + 100 && !this.called.has('ab')) { this.called.add('ab'); this.say(airbus ? 'hundred above' : 'approaching minimums'); }
      if (prev > mins && ra <= mins && !this.called.has('min')) { this.called.add('min'); this.say('minimums'); return; }
      for (const [h, w] of calls) {
        if (prev > h && ra <= h && !this.called.has(h)) {
          this.called.add(h);
          if (Math.abs(h - mins) < 1 || Math.abs(h - mins - 100) < 1) break;
          this.say(w); break;
        }
      }
      if (airbus && ra < 22 && ra > 3 && ac.input.levers.some(l => l > 0.05) && this.once('retard', 1.2)) this.say('retard');
    }
    // mode 1: excessive descent rate; mode 4: unsafe terrain clearance; bank angle; glideslope
    if (ra < 2450 && ra > 30) {
      const sink = -vs;
      if (sink > 1500 + ra * 1.05 && this.once('pull', 2.2)) this.say('pull up');
      else if (sink > 1050 + ra * 0.62 && this.once('sink', 2.5)) this.say('sink rate');
    }
    if (ra < 500 && ra > 20 && f.gear < 0.9 && (air.ias || 0) < 190 && desc && this.once('gear', 3)) this.say('too low, gear');
    else if (ra < 245 && ra > 20 && f.gear > 0.9 && desc && !this.ldgFlaps() && this.once('flaps', 3)) this.say('too low, flaps');
    if (Math.abs(air.bank || 0) > 35 && this.once('bank', 3)) this.say('bank angle');
    const n1 = ac.nav?.rx?.nav1;
    if (n1 && n1.gsValid && ra < 1000 && ra > 50 && desc && n1.gsDev > 1.3 && this.once('gs', 3)) this.say('glide slope');
  }
  ldgFlaps() {
    const T = this.g.ac.type, s = this.g.ac.sys.sw, nm = T.leverPositions[s.flapLever];
    return T.family === 'airbus' ? nm === '3' || nm === 'FULL' : nm === '25' || nm === '30' || nm === '40';
  }
}
