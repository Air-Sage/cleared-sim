// Autopilot, flight director and autothrust (A320 FCU-style or 737 MCP-style labels).
// Outputs a pitch-rate and roll-rate demand that the control laws fly, plus a thrust demand.
import { clamp, wrap180, wrap360, D2R, R2D, G0, KT, FT, NM, lerp } from '../geo.js';
import { A320_LEVER } from './controls.js';

export class Autoflight {
  constructor(type, fdm, sys, nav) {
    this.type = type; this.f = fdm; this.sys = sys; this.nav = nav;
    this.airbus = type.family === 'airbus';
    this.fcu = { spd: 250, mach: 0.78, useMach: false, hdg: 0, alt: 5000, vs: 0, spdManaged: false };
    this.ap = false; this.fd = true; this.athr = false; this.athrArmed = false;
    this.lat = ''; this.latArm = ''; this.vert = ''; this.vertArm = ''; this.thr = '';
    this.v2 = 145; this.vapp = 140; this.thrRedAgl = 1500; this.accAgl = 1500;
    this.gInt = 0; this.thrI = 0.5; this.msgs = []; this.lvrClb = false;
    this.disconnectWarn = 0; this.out = { active: false, qCmd: null, pCmd: null, thrust: null };
    this.fdPitch = 0; this.fdRoll = 0; this.prevAp = false; this.retard = false; this.togaPressed = false;
    this.capturedAlt = null;
  }
  name(m) {
    if (this.airbus) return m;
    const map = { 'SPEED': 'MCP SPD', 'MACH': 'MCP SPD', 'THR CLB': 'N1', 'THR IDLE': 'RETARD', 'MAN TOGA': 'N1', 'THR LVR': 'ARM', 'HDG': 'HDG SEL', 'NAV': 'LNAV', 'LOC': 'VOR/LOC', 'LOC*': 'VOR/LOC',
      'ALT': 'ALT HOLD', 'ALT*': 'ALT ACQ', 'OP CLB': 'LVL CHG', 'OP DES': 'LVL CHG', 'V/S': 'V/S', 'G/S': 'G/S', 'G/S*': 'G/S', 'SRS': 'TO/GA', 'RWY': 'TO/GA', 'RWY TRK': 'TO/GA', 'FLARE': 'FLARE', 'ROLL OUT': 'ROLLOUT', 'GA TRK': 'TO/GA' };
    return map[m] ?? m;
  }
  get spdTarget() {
    if (this.fcu.useMach) {
      // convert Mach target to IAS at current conditions
      const a = this.f.air; if (!a.mach) return this.fcu.spd;
      return a.ias * this.fcu.mach / Math.max(0.1, a.mach);
    }
    return this.fcu.spd;
  }

  engageAP() {
    const a = this.f.air;
    if (this.f.onGround || (a.ra ?? 0) < 100) { this.msg('自动驾驶需在离地 100 ft 以上接通'); return false; }
    this.ap = true; this.fd = true;
    if (!this.lat) { this.lat = 'HDG'; this.fcu.hdg = Math.round(a.hdgMag ?? a.hdg); }
    if (!this.vert) {
      if (Math.abs(a.vs) < 300) { this.vert = 'ALT'; this.capturedAlt = a.altInd; } else { this.vert = 'V/S'; this.fcu.vs = Math.round(a.vs / 100) * 100; }
    }
    return true;
  }
  disconnectAP(reason) {
    if (this.ap) { this.ap = false; this.disconnectWarn = 3; this.msg(reason || 'AUTOPILOT OFF'); }
  }
  toggleAthr() {
    if (this.athr) { this.athr = false; this.thr = ''; this.msg('A/THR OFF'); return; }
    this.athr = true; if (!this.thr) this.thr = this.fcu.useMach ? 'MACH' : 'SPEED';
  }
  msg(t) { this.msgs.push({ t, at: performance.now?.() ?? 0 }); }

  // pilot FCU/MCP actions
  pushHdg() { this.lat = 'HDG'; this.latArm = ''; }
  pushNav() { if (this.nav.lnav.valid) { this.latArm = 'NAV'; if (Math.abs(this.nav.lnav.xtk) < 3 || !this.lat) { this.lat = 'NAV'; this.latArm = ''; } } else this.msg('没有有效的飞行计划航路'); }
  pushLoc() { this.latArm = this.latArm === 'LOC' ? '' : 'LOC'; }
  pushAppr() {
    if (this.vertArm === 'G/S') { this.vertArm = ''; this.latArm = ''; return; }
    this.latArm = this.lat === 'LOC' ? '' : 'LOC'; this.vertArm = 'G/S';
  }
  pushAlt() { this.vert = 'ALT'; this.capturedAlt = this.f.air.altInd; this.vertArm = this.vertArm === 'G/S' ? 'G/S' : ''; }
  pushVs() { this.vert = 'V/S'; this.fcu.vs = Math.round((this.f.air.vs || 0) / 100) * 100; }
  pullAlt() { // open climb / descent toward FCU altitude (LVL CHG)
    const a = this.f.air;
    this.vert = this.fcu.alt > a.altInd ? 'OP CLB' : 'OP DES';
    if (this.athr || this.airbus) { this.thr = this.vert === 'OP CLB' ? 'THR CLB' : 'THR IDLE'; }
  }
  toga() { this.togaPressed = true; }

  update(dt, inp) {
    const f = this.f, a = f.air, s = this.sys.sw, T = this.type;
    const onG = f.onGround;
    if (a.ias == null || a.altInd == null) { this.out.active = false; this.out.qCmd = this.out.pCmd = this.out.thrust = null; return this.out; }
    const ra = a.ra ?? 0;
    const lev = inp.levers;
    const V = Math.max(40, (a.tas || 0)) * KT;
    if (this.disconnectWarn > 0) this.disconnectWarn -= dt;

    // ---------------- takeoff / go-around engagement ----------------
    const leverToga = this.airbus ? lev.every(l => l >= A320_LEVER.FLX - 0.03) : false;
    if (onG && (leverToga || this.togaPressed) && this.vert !== 'SRS' && (a.gs || 0) < 90) {
      this.vert = 'SRS'; this.lat = 'RWY'; this.thr = this.airbus ? (lev[0] > 0.9 ? 'MAN TOGA' : 'MAN FLX') : 'N1';
      this.athrArmed = true; this.fcu.spd = this.v2; this.capturedAlt = null;
      if (!this.airbus) this.athr = true;
    }
    if (!onG && this.togaPressed && (this.vert === 'G/S' || this.vert === 'FLARE' || this.vert === 'G/S*' || this.lat === 'LOC' || ra < 2500)) {
      // go-around
      this.vert = 'SRS'; this.lat = 'GA TRK'; this.vertArm = ''; this.latArm = ''; this.thr = this.airbus ? 'MAN TOGA' : 'N1'; this.fcu.spd = Math.max(this.vapp, (a.ias || 0));
      this.msg('GO AROUND');
    }
    this.togaPressed = false;
    // A320: levers to CL after thrust-reduction altitude -> A/THR active
    if (this.airbus) {
      this.lvrClb = !onG && this.athrArmed && ra > this.thrRedAgl && lev.some(l => l > A320_LEVER.CL + 0.05);
      if (this.athrArmed && !onG && Math.abs(lev[0] - A320_LEVER.CL) < 0.04) {
        this.athr = true; this.athrArmed = false;
        if (this.vert === 'SRS') { this.vert = 'OP CLB'; this.fcu.spd = Math.max(this.fcu.spd, 250 > a.ias + 60 ? 210 : 250); this.fcu.spd = 250; }
        this.thr = this.vert === 'OP DES' ? 'THR IDLE' : 'THR CLB';
      }
      // both levers to IDLE disconnects A/THR (on the ground, and in the flare of a hand-flown landing)
      if (this.athr && lev.every(l => l < 0.02) && (onG || (!this.ap && ra < 100))) { this.athr = false; this.thr = ''; }
    } else {
      if (this.vert === 'SRS' && !onG && ra > this.thrRedAgl) { this.vert = 'OP CLB'; this.thr = 'THR CLB'; this.fcu.spd = Math.max(this.fcu.spd, 220); }
      // 737 autothrottle in a hand-flown landing: RETARD at 27 ft (gear down, landing flaps), off after touchdown
      if (this.athr && !this.ap && !onG && ra < 27 && f.gear > 0.9 && s.flapLever >= T.leverPositions.length - 2) this.retard = true;
      if (this.athr && !this.ap && onG && this.retard) { this.athr = false; this.thr = ''; this.leverTarget = null; }
    }
    if (this.vert === 'SRS' && !onG && ra > 30 && this.lat === 'RWY') this.lat = 'RWY TRK';
    if (this.lat === 'RWY TRK' && this.latArm === 'NAV' && ra > 30) { this.lat = 'NAV'; this.latArm = ''; }
    if (this.lat === 'RWY TRK' && this.rwyTrk == null) this.rwyTrk = a.trk;
    if (this.lat !== 'RWY TRK') this.rwyTrk = null;

    // ---------------- lateral guidance -> target bank ----------------
    const nav1 = this.nav.rx.nav1;
    let phiT = 0, latValid = true;
    const maxBank = this.airbus ? 25 : 25;
    const magvar = this.magvar || 0;
    const trkMagNow = wrap360(a.trk - magvar);
    // armed captures
    if (this.latArm === 'NAV' && this.nav.lnav.valid && Math.abs(this.nav.lnav.xtk) < 2 && !onG) { this.lat = 'NAV'; this.latArm = ''; }
    if (this.latArm === 'LOC' && nav1 && nav1.kind === 'ILS' && nav1.valid && Math.abs(nav1.locDev) < 1.8 && !onG) {
      const closing = Math.sign(nav1.offsetM) !== Math.sign(wrap180(a.trk - nav1.crsTrue)) || Math.abs(nav1.locDev) < 0.4;
      if (closing) { this.lat = 'LOC'; this.latArm = ''; this.msg('LOC 截获'); }
    }
    if (this.vertArm === 'G/S' && this.lat === 'LOC' && nav1?.gsValid && nav1.gsDev < 0.6 && nav1.gsDev > -1.2) { this.vert = 'G/S'; this.vertArm = ''; this.msg('G/S 截获'); }
    switch (this.lat) {
      case 'HDG': { const err = wrap180(this.fcu.hdg - (a.hdgMag ?? a.hdg)); phiT = clamp(err * 1.6, -maxBank, maxBank); break; }
      case 'RWY': phiT = 0; break;
      case 'RWY TRK': case 'GA TRK': { const t = this.rwyTrk ?? a.trk; phiT = clamp(wrap180(t - a.trk) * 1.5, -15, 15); if (this.lat === 'GA TRK' && this.rwyTrk == null) this.rwyTrk = a.trk; break; }
      case 'NAV': {
        const L = this.nav.lnav;
        if (!L.valid) { this.lat = 'HDG'; this.fcu.hdg = Math.round(a.hdgMag ?? a.hdg); break; }
        const intercept = clamp(-L.xtk * 35, -45, 45);
        const trkCmd = wrap360(L.dtk + intercept);
        phiT = clamp(wrap180(trkCmd - a.trk) * 1.7, -maxBank, maxBank);
        break;
      }
      case 'LOC': case 'ROLL OUT': {
        if (!nav1 || nav1.kind !== 'ILS' || !nav1.valid) { latValid = false; this.lat = 'HDG'; this.fcu.hdg = Math.round(a.hdgMag ?? a.hdg); break; }
        const dist = Math.max(300, nav1.alongM);
        const k = clamp(dist / 9000, 0.25, 1.4);
        const intercept = clamp(-nav1.offsetM / (12 * k), -30, 30);
        const trkCmd = wrap360(nav1.crsTrue + intercept);
        phiT = clamp(wrap180(trkCmd - a.trk) * 2.2, -maxBank, maxBank);
        if (ra < 200) phiT = clamp(phiT, -10, 10);
        break;
      }
      default: phiT = 0;
    }
    const pCmd = clamp(1.8 * (phiT - a.bank), -6, 6);
    this.fdRoll = phiT;

    // ---------------- vertical guidance -> target flight path angle ----------------
    const altInd = a.altInd ?? a.altMsl;
    const vsNow = a.vs || 0;
    let gammaT = a.fpa || 0;
    const spdT = this.spdTarget;
    // altitude capture from V/S or OP CLB/DES
    if ((this.vert === 'V/S' || this.vert === 'OP CLB' || this.vert === 'OP DES') && !onG) {
      const err = this.fcu.alt - altInd;
      const towards = Math.sign(err) === Math.sign(vsNow) || Math.abs(err) < 50;
      if (towards && Math.abs(err) < Math.max(80, Math.abs(vsNow) / 5)) { this.vert = 'ALT*'; this.capturedAlt = this.fcu.alt; }
    }
    if (this.vert === 'ALT*' && Math.abs(this.capturedAlt - altInd) < 25 && Math.abs(vsNow) < 200) { this.vert = 'ALT'; this.msg('ALT 保持'); }
    switch (this.vert) {
      case 'ALT': case 'ALT*': {
        const tgt = this.capturedAlt ?? this.fcu.alt;
        const vsCmd = clamp((tgt - altInd) * (this.vert === 'ALT*' ? 5 : 4), -2500, 2500);
        gammaT = Math.asin(clamp(vsCmd * FT / 60 / V, -0.3, 0.3)) * R2D;
        // levelling off from a climb: start the speed loop near level-flight thrust, not climb thrust (no 8 kt overshoot)
        if (this.thr === 'THR CLB' || this.thr === 'THR IDLE' || this.thr === 'N1') { if (this.thr !== 'THR IDLE') this.thrI = Math.min(this.thrI, 0.6); this.thr = this.fcu.useMach ? 'MACH' : 'SPEED'; }
        break;
      }
      case 'V/S': gammaT = Math.asin(clamp(this.fcu.vs * FT / 60 / V, -0.3, 0.3)) * R2D; if (this.thr === 'THR CLB' || this.thr === 'THR IDLE') this.thr = 'SPEED'; break;
      case 'OP CLB': case 'OP DES': case 'SRS': {
        // speed on elevator
        const target = this.vert === 'SRS' ? Math.max(this.v2 + 10, Math.min(spdT, this.v2 + 15)) : spdT;
        // speed on elevator: choose the flight path that turns the current acceleration into the wanted one
        const e = (a.ias || 0) - target;
        const accKt = (f.accLong || 0) / KT; // kt/s
        this.gInt = clamp(this.gInt + e * dt * 0.004, -2, 2);
        gammaT = (a.fpa || 0) + clamp((f.accLong || 0) / G0 * R2D + e * 0.12 + this.gInt, -1.8, 1.8);
        if (this.vert === 'OP CLB' || this.vert === 'SRS') gammaT = Math.max(gammaT, 0.8);
        if (this.vert === 'OP DES') gammaT = Math.min(gammaT, -0.8);
        if (this.vert === 'SRS') gammaT = Math.min(gammaT, 18 - (a.alpha || 4));
        break;
      }
      case 'G/S': {
        if (!nav1 || !nav1.gsValid) { if (ra > 100) { this.vert = 'V/S'; this.fcu.vs = -700; } break; }
        const gsA = nav1.gsAngle;
        const errM = nav1.gsErrM; // + above the glide path
        this.gsI = clamp((this.gsI || 0) - errM * dt * 0.0003, -0.8, 0.8);
        const corr = clamp(-errM / Math.max(12, nav1.alongM * 0.007) + this.gsI, -2.5, 2.5);
        gammaT = -gsA + corr;
        if (ra < 50 && this.ap) this.vert = 'FLARE';
        break;
      }
      case 'FLARE': {
        const vsCmd = -(Math.max(0, ra) / 5 + 2) * 60; // exponential flare, ~2-3 ft/s at touchdown
        gammaT = Math.asin(clamp(vsCmd * FT / 60 / V, -0.2, 0.1)) * R2D;
        if (ra < 30 && this.athr) this.retard = true;
        if (onG) { this.vert = 'ROLL OUT'; this.lat = 'ROLL OUT'; }
        break;
      }
      case 'ROLL OUT': gammaT = 0; break;
      default: gammaT = a.fpa || 0;
    }
    const pb = clamp(a.bank, -35, 35) * D2R;
    let qCmd = (this.vert === 'FLARE' ? 1.6 : 0.9) * (gammaT - (a.fpa || 0)) + G0 / V * Math.tan(pb) * Math.sin(pb) * R2D;
    qCmd = clamp(qCmd, -3, 3);
    // pitch attitude sanity limits
    if (a.pitch > 22) qCmd = Math.min(qCmd, (22 - a.pitch));
    if (a.pitch < -10) qCmd = Math.max(qCmd, (-10 - a.pitch));
    this.fdPitch = (a.pitch || 0) + clamp(qCmd * 2.0, -10, 10);

    // ---------------- autothrust ----------------
    let thrust = null;
    if (this.athr) {
      if (this.thr === 'SPEED' || this.thr === 'MACH') {
        const accel = (f.accLong || 0) / KT; // kt/s
        // steer on the speed about 6 s ahead, so a level-off that is still accelerating does not overshoot (250 kt limit)
        const e = spdT - (a.ias || 0) - clamp(accel, -3, 3) * 6;
        this.thrI = clamp(this.thrI + e * dt * 0.012, 0, 1);
        thrust = clamp(this.thrI + e * 0.035 - accel * 0.06, 0, 1);
      } else if (this.thr === 'THR CLB' || this.thr === 'N1') thrust = this.airbus ? 0.86 : (onG || this.vert === 'SRS' ? 1.0 : 0.88);
      else if (this.thr === 'THR IDLE') thrust = 0;
      else if (this.thr === 'MAN TOGA' || this.thr === 'MAN FLX') thrust = null;
      if (this.retard) { thrust = 0; this.thr = 'THR IDLE'; }
      if (this.thr === 'THR IDLE' && this.vert === 'OP DES') { const e = spdT - (a.ias || 0); if (e > 15) thrust = clamp(e * 0.02, 0, 0.4); }
      if (thrust != null) this.thrI = lerp(this.thrI, thrust, Math.min(1, dt * 0.05));
      // Boeing autothrottle physically moves the levers
      if (!this.airbus && thrust != null) this.leverTarget = thrust; else this.leverTarget = null;
      if (onG && this.vert === 'ROLL OUT') { this.athr = false; this.thr = ''; }
    } else this.leverTarget = null;
    if (onG && (a.gs || 0) < 30) this.retard = false;
    // max speed protection on the selected target
    if (this.thr === 'SPEED' && spdT > (T.speeds.vmo - 5)) this.fcu.spd = T.speeds.vmo - 5;

    // ---------------- output ----------------
    const pilotOverride = Math.abs(inp.pitch) > 0.45 || Math.abs(inp.roll) > 0.45;
    if (this.ap && pilotOverride) this.disconnectAP('AUTOPILOT DISCONNECT（驾驶员超控）');
    if (this.ap && onG && this.vert !== 'ROLL OUT') this.disconnectAP();
    if (this.ap && f.stalled) this.disconnectAP('AUTOPILOT DISCONNECT（失速）');
    this.out.active = this.ap;
    this.out.qCmd = this.ap && this.vert !== 'ROLL OUT' ? qCmd : null;
    this.out.pCmd = this.ap ? (this.lat === 'ROLL OUT' ? clamp(-1.5 * a.bank, -3, 3) : pCmd) : null;
    this.out.yawCmd = this.ap && this.lat === 'ROLL OUT' && nav1?.valid ? clamp(-nav1.offsetM * 0.05 - wrap180(a.trk - nav1.crsTrue) * 0.2, -1, 1) : 0;
    if (this.ap && this.lat === 'ROLL OUT' && (a.gs || 0) < 30) this.disconnectAP('滑跑减速完成，自动驾驶断开');
    this.out.thrust = this.athr ? thrust : null;
    this.prevAp = this.ap;
    return this.out;
  }

  fma() {
    const n = m => this.name(m);
    return {
      thr: this.athr || this.thr ? n(this.thr || '') : '', vert: n(this.vert || ''), lat: n(this.lat || ''),
      vertArm: this.vertArm ? n(this.vertArm) : (this.vert === 'OP CLB' || this.vert === 'V/S' || this.vert === 'OP DES' ? n('ALT') : ''),
      latArm: this.latArm ? n(this.latArm) : '',
      ap: this.ap ? (this.airbus ? 'AP1' : 'CMD A') : '', fd: this.fd ? (this.airbus ? '1 FD 2' : 'FD') : '', athr: this.athr ? (this.airbus ? 'A/THR' : 'A/T') : this.athrArmed ? (this.airbus ? 'A/THR' : 'A/T ARM') : '',
      athrArmed: this.athrArmed && !this.athr, lvrClb: this.lvrClb, retard: this.retard,
      cat: this.vertArm === 'G/S' || this.vert === 'G/S' || this.vert === 'FLARE' ? (this.ap ? 'CAT 3' : 'CAT 1') : '',
    };
  }
}
