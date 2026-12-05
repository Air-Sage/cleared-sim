// Aircraft systems at the level a line pilot operates them: electrics, APU, bleed, engine start,
// fuel pumps, lights, transponder, brakes, radios. Simplified, but every switch the normal
// procedures and checklists call for exists and has the right consequence.
import { clamp } from '../geo.js';

export class Systems {
  constructor(type, fdm) {
    this.type = type; this.fdm = fdm;
    this.airbus = type.family === 'airbus';
    this.sw = {
      bat: false, extPwr: false, apuMaster: false, apuStart: false, apuGen: true, apuBleed: false,
      engGen: [true, true], engBleed: [true, true], packs: [true, true],
      pumps: { L: false, C: false, R: false },
      // Airbus engine start: ENG MODE selector + MASTER switches. Boeing: start switches + start levers.
      engMode: 'NORM', master: [false, false],
      startSw: ['OFF', 'OFF'], startLever: ['CUTOFF', 'CUTOFF'],
      lights: { beacon: false, nav: false, strobe: 'OFF', landing: false, taxi: false, turnoff: false, logo: false, wing: false },
      signs: { belts: false, smoking: true },
      xpdr: 'STBY', squawk: '2000', ident: 0,
      parkBrake: true, autobrake: this.airbus ? 'OFF' : 'OFF',
      spoilerArm: false, speedbrake: 0, gearLever: 'DOWN', flapLever: 0,
      baro: { hpa: 1013, std: false, unitHg: true },
      chocks: true, extPwrAvail: true, doorsClosed: false,
      yd: true, probeHeat: false, antiIce: false, adirs: false, fdSw: true,
      com1: { act: 121.5, stby: 122.8 }, com2: { act: 121.5, stby: 121.5 },
      nav1: { act: 108.0, stby: 108.0, crs: 0 }, nav2: { act: 108.0, stby: 108.0, crs: 0 },
      apuBleedReq: false,
    };
    this.apuN = 0; this.apuEgt = 15; this.apuState = 'off';
    this.irsAlign = 0; // 0..1, ADIRS alignment progress
    this.ac = false; this.dc = false; this.bleedPsi = 0; this.hyd = 0;
    this.chime = null; this.masterCaution = []; this.masterWarning = [];
    this.memo = [];
  }

  // Put the aeroplane in a ready-to-fly state (used for scenario starts after engine start)
  setReady(stage) {
    const s = this.sw;
    s.bat = true; s.adirs = true; this.irsAlign = 1; s.doorsClosed = true; s.chocks = false; s.extPwr = false;
    s.pumps = { L: true, C: true, R: true }; s.lights.nav = true; s.lights.beacon = true; s.signs.belts = true; s.yd = true;
    s.xpdr = 'TA/RA'; s.probeHeat = true; s.fdSw = true;
    if (this.airbus) { s.master = [true, true]; s.engMode = 'NORM'; } else { s.startLever = ['IDLE', 'IDLE']; s.startSw = ['OFF', 'OFF']; }
    this.fdm.engines.forEach(e => { e.setRunning(true); e.fuelOn = true; e.ignition = false; });
    if (stage === 'air') { s.lights.strobe = 'ON'; s.lights.landing = true; s.parkBrake = false; s.gearLever = 'UP'; }
    if (stage === 'runway') { s.lights.strobe = 'ON'; s.lights.landing = true; s.lights.taxi = true; s.parkBrake = false; s.spoilerArm = true; s.autobrake = this.airbus ? 'MAX' : 'RTO'; }
    this.apuN = 0; this.apuState = 'off'; s.apuMaster = false;
  }
  setColdDark() {
    const s = this.sw;
    s.bat = false; s.extPwr = false; s.apuMaster = false; s.apuStart = false; s.apuBleed = false;
    s.pumps = { L: false, C: false, R: false }; s.master = [false, false]; s.engMode = 'NORM'; s.startSw = ['OFF', 'OFF']; s.startLever = ['CUTOFF', 'CUTOFF'];
    for (const k in s.lights) s.lights[k] = k === 'strobe' ? 'OFF' : false;
    s.signs.belts = false; s.xpdr = 'STBY'; s.parkBrake = true; s.chocks = true; s.adirs = false; this.irsAlign = 0; s.doorsClosed = false;
    s.spoilerArm = false; s.speedbrake = 0; s.autobrake = 'OFF'; s.flapLever = 0; s.gearLever = 'DOWN';
    this.fdm.engines.forEach(e => e.setRunning(false));
    this.apuN = 0; this.apuState = 'off';
  }

  update(dt) {
    const s = this.sw, f = this.fdm;
    // --- electrics ---
    this.dc = s.bat;
    const extOk = s.extPwr && s.extPwrAvail && f.onGround && (f.air.gs || 0) < 2;
    const apuGen = s.apuGen && this.apuState === 'avail';
    const engGen = f.engines.some((e, i) => e.running && s.engGen[i]);
    this.ac = this.dc && (extOk || apuGen || engGen) || (extOk || apuGen || engGen) && s.bat;
    if (!s.bat && (engGen)) this.ac = true;
    // --- ADIRS alignment (needs DC) ---
    if (s.adirs && this.dc) this.irsAlign = Math.min(1, this.irsAlign + dt / 90);
    else if (!s.adirs) this.irsAlign = Math.max(0, this.irsAlign - dt / 5);
    // --- APU ---
    if (!s.apuMaster || !this.dc) {
      if (this.apuState !== 'off') this.apuState = this.apuN > 1 ? 'spooldown' : 'off';
      s.apuStart = false;
    }
    if (s.apuMaster && this.dc) {
      if (this.apuState === 'off' && s.apuStart) { this.apuState = 'starting'; }
      if (this.apuState === 'starting') {
        this.apuN = Math.min(100, this.apuN + dt * (this.apuN < 40 ? 1.6 : 3.2));
        this.apuEgt += ((this.apuN < 60 ? 700 : 480) - this.apuEgt) * dt * 0.3;
        if (this.apuN >= 99.5) { this.apuState = 'avail'; s.apuStart = false; }
      }
      if (this.apuState === 'avail') { this.apuN = 100; this.apuEgt += (420 - this.apuEgt) * dt * 0.2; }
    }
    if (this.apuState === 'spooldown') { this.apuN = Math.max(0, this.apuN - dt * 4); this.apuEgt += (40 - this.apuEgt) * dt * 0.05; if (this.apuN <= 0) this.apuState = 'off'; }
    if (this.apuState === 'off') this.apuEgt += (15 - this.apuEgt) * dt * 0.02;
    // APU bleed is selected automatically on the 737 by the APU bleed switch; Airbus has a push-button
    const apuBleedOn = this.apuState === 'avail' && s.apuBleed;
    const engBleed = f.engines.some((e, i) => e.running && s.engBleed[i]);
    this.bleedPsi += ((apuBleedOn ? 38 : engBleed ? 30 : 0) - this.bleedPsi) * Math.min(1, dt * 1.5);
    const bleedForStart = this.bleedPsi > 20;
    // --- engine start logic ---
    f.engines.forEach((e, i) => {
      if (this.airbus) {
        const starting = s.engMode === 'IGN' && s.master[i];
        e.starter = (starting && e.n2 < 50 && !e.running) || (s.engMode === 'CRANK' && !s.master[i]);
        e.ignition = s.engMode === 'IGN';
        e.fuelOn = s.master[i] && (e.running || e.n2 > 21 || !f.onGround);
        if (!s.master[i]) e.fuelOn = false;
      } else {
        const sw = s.startSw[i];
        if (sw === 'GRD' && e.n2 >= 56) s.startSw[i] = 'OFF'; // starter cut-out releases the switch
        e.starter = s.startSw[i] === 'GRD';
        e.ignition = s.startSw[i] !== 'OFF' || e.running;
        e.fuelOn = s.startLever[i] === 'IDLE';
      }
      if (s.fireHandle && s.fireHandle[i]) { e.fuelOn = false; e.starter = false; }
      // pumps: engines suction-feed without pumps, but at altitude they can flame out — keep simple
      if (!this.dc && !e.running) e.ignition = false;
    });
    this.bleedForStart = bleedForStart;
    // --- hydraulics: any engine running or electric pump with AC ---
    const hydTarget = f.engines.some(e => e.running) ? 3000 : (this.ac && f.onGround ? 3000 * 0 : 0);
    this.hyd += (hydTarget - this.hyd) * Math.min(1, dt * 0.8);
    // --- warnings ---
    this.updateMemo();
  }

  apuBurn() { return this.apuState === 'avail' || this.apuState === 'starting' ? 120 : 0; }

  updateMemo() {
    const s = this.sw, f = this.fdm, m = [];
    if (s.parkBrake) m.push(this.airbus ? 'PARK BRK' : 'PARKING BRAKE SET');
    if (s.signs.belts) m.push('SEAT BELTS');
    if (s.spoilerArm) m.push(this.airbus ? 'GND SPLRS ARMED' : 'SPEEDBRAKE ARMED');
    if (this.apuState === 'avail') m.push('APU AVAIL');
    if (s.apuBleed && this.apuState === 'avail') m.push('APU BLEED');
    if (s.lights.landing) m.push('LDG LT');
    if (s.autobrake !== 'OFF') m.push('AUTO BRK ' + s.autobrake);
    if (s.engMode === 'IGN') m.push('IGNITION');
    if (s.speedbrake > 0.05 && !f.onGround) m.push('SPEED BRK');
    this.memo = m;
    // cautions
    const c = [];
    if (!this.ac && this.dc) c.push('ELEC: NO AC POWER');
    if (f.engines.some((e, i) => !e.running && (this.airbus ? s.master[i] : s.startLever[i] === 'IDLE') && e.state === 'off' && !f.onGround)) c.push('ENG FLAMEOUT');
    if (f.fuelTotal < 1500) c.push('FUEL LOW');
    if (s.pumps.L === false && f.engines.some(e => e.running) && !f.onGround) c.push('FUEL PUMPS OFF');
    if (s.xpdr === 'STBY' && !f.onGround) c.push('XPDR STBY');
    if (!s.lights.beacon && f.engines.some(e => e.running)) c.push('BEACON OFF, ENG RUNNING');
    this.masterCaution = c;
    const w = [];
    if (f.engines.some(e => e.fire)) w.push('ENG FIRE');
    if (f.stallWarn) w.push('STALL');
    if (f.overspeed) w.push('OVERSPEED');
    this.masterWarning = w;
  }
}
