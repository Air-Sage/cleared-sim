// The flyable aeroplane: ties together flight model, systems, control laws, nav and autoflight.
import { TYPES } from './types.js';
import { FDM } from './fdm.js';
import { Systems } from './systems.js';
import { ControlLaws, A320_LEVER } from './controls.js';
import { Nav } from './nav.js';
import { Autoflight } from './autoflight.js';
import { Weather } from '../atmosphere.js';
import { clamp, wrap360, FT, KT, G0 } from '../geo.js';

export const PHYS_HZ = 240;

export class Aircraft {
  constructor(typeKey, world) {
    this.key = typeKey;
    this.type = TYPES[typeKey];
    this.world = world;
    this.fdm = new FDM(this.type);
    this.sys = new Systems(this.type, this.fdm);
    this.laws = new ControlLaws(this.type, this.fdm, this.sys);
    this.nav = new Nav(world);
    this.af = new Autoflight(this.type, this.fdm, this.sys, this.nav);
    this.input = { pitch: 0, roll: 0, yaw: 0, tiller: 0, brakeL: 0, brakeR: 0, levers: [0, 0], trim: 0 };
    this.acc = 0;
    this.perf = {};
    this.callsign = 'N/A';
  }
  get air() { return this.fdm.air; }

  // weight & balance + takeoff/landing speeds from the flight model's own CLmax data
  computePerf(toCfg, ldgCfg) {
    const T = this.type, f = this.fdm;
    const W = f.mass * G0, S = T.dims.wingArea, rho0 = 1.225;
    const vs = cfg => Math.sqrt(2 * W / (rho0 * S * T.flaps[cfg].CLmax)) / KT;
    const toI = toCfg ?? (this.type.family === 'airbus' ? 2 : 3);
    const ldI = ldgCfg ?? (this.type.family === 'airbus' ? 5 : 7);
    const v2 = Math.round(Math.max(vs(toI) * 1.13, 120 + (f.mass - 50000) / 1500));
    const vr = Math.round(v2 - 6), v1 = Math.round(vr - 3);
    const mlw = Math.min(f.mass, T.mass.mlw);
    const vsl = Math.sqrt(2 * mlw * G0 / (rho0 * S * T.flaps[ldI].CLmax)) / KT;
    const vref = Math.round(vsl * 1.23);
    const greenDot = Math.round(2 * f.mass / 1000 + 85);
    this.perf = { v1, vr, v2, vref, vapp: vref + 5, greenDot, sSpeed: Math.round(vs(1) * 1.23 + 5), fSpeed: Math.round(vs(3) * 1.22 + 5), toCfg: toI, ldgCfg: ldI,
      vsClean: Math.round(vs(0)), mass: f.mass, cg: f.cgMac };
    this.af.v2 = v2; this.af.vapp = vref + 5;
    return this.perf;
  }
  // steady level-flight attitude and stabilizer setting for the current configuration (spawning in the air)
  trimLevel(iasKt, altM, flapPos) {
    const T = this.type, A = T.aero, f = this.fdm;
    const cfgs = T.flaps, i0 = Math.floor(flapPos), i1 = Math.min(cfgs.length - 1, i0 + 1), ft = flapPos - i0;
    const cf = k => cfgs[i0][k] + (cfgs[i1][k] - cfgs[i0][k]) * ft;
    const rho = this.world?.weather?.ambient ? this.world.weather.ambient(altM).rho : 1.225 * Math.exp(-altM / 9000);
    const V = iasKt * KT * Math.sqrt(1.225 / rho);
    const q = 0.5 * rho * V * V, W = f.mass * G0;
    const cl0 = A.CL0 + cf('dCL');
    const CL = W / (q * T.dims.wingArea);
    const alpha = (CL - cl0) / A.CLa;
    const CD = A.CD0 + cf('dCD') + A.gearCD * f.gear + A.k * (CL - 0.1) ** 2;
    const thrustMoment = q * T.dims.wingArea * CD * -T.engine.z; // thrust = drag, acting below the CG -> nose up
    const Cm = A.Cm0 + cf('dCm') + A.gearCm * f.gear + CL * (f.cgMac - A.xnp) + thrustMoment / (q * T.dims.wingArea * T.dims.mac);
    const ih = clamp(-Cm / A.Cmih * 57.2958, T.controls.ih[0], T.controls.ih[1]);
    return { alphaDeg: alpha * 57.2958, ih, tas: V };
  }
  // move whatever the elevator is holding onto the stabilizer (hand-over from the autopilot)
  transferTrim() {
    const f = this.fdm, A = this.type.aero, lim = this.type.controls.ih;
    if (this.type.family !== 'airbus') { f.ih = clamp(f.ih + f.elev * A.Cmde / A.Cmih, lim[0], lim[1]); f.elev = 0; }
    this.laws.iq = 0;
  }
  // take-off stabilizer trim for the current CG (green band centre)
  takeoffTrim() {
    const cg = this.fdm.cgMac, T = this.type;
    return clamp(T.family === 'airbus' ? 1.0 + (0.30 - cg) * 22 : 4.0 + (0.20 - cg) * 18, T.controls.ih[0], T.controls.ih[1]);
  }

  step(dt, env) {
    const f = this.fdm, s = this.sys, inp = this.input;
    for (const k of ['pitch', 'roll', 'yaw', 'tiller', 'brakeL', 'brakeR', 'trim']) if (!Number.isFinite(inp[k])) inp[k] = 0;
    for (let i = 0; i < inp.levers.length; i++) if (!Number.isFinite(inp.levers[i])) inp.levers[i] = 0;
    const magvar = env.magvarAt ? env.magvarAt(f.air.lat ?? 0, f.air.lon ?? 0) : 0;
    this.af.magvar = magvar;
    s.update(dt);
    this.nav.update(s, this.deriveAir(magvar));
    const apOut = this.af.update(dt, inp);
    // Boeing autothrottle drives the physical levers
    if (this.af.leverTarget != null) {
      for (let i = 0; i < inp.levers.length; i++) inp.levers[i] += clamp(this.af.leverTarget - inp.levers[i], -dt * 0.25, dt * 0.25);
    }
    const ctl = this.laws.update(dt, inp, apOut);
    ctl.apuBurn = s.apuBurn();
    // integrate physics at a fixed rate
    this.acc += dt;
    const h = 1 / PHYS_HZ;
    let n = 0;
    while (this.acc >= h && n < 40) { f.step(h, ctl, env); this.acc -= h; n++; }
    if (n >= 40) this.acc = 0;
    this.deriveAir(magvar);
  }
  deriveAir(magvar) {
    const a = this.fdm.air, s = this.sys.sw;
    if (a.p == null) return a;
    const setting = s.baro.std ? 1013.25 : s.baro.hpa;
    a.altInd = Weather.indicatedAlt(a.p, setting);
    a.hdgMag = wrap360(a.hdg - magvar);
    a.trkMag = wrap360(a.trk - magvar);
    a.magvar = magvar;
    return a;
  }
}

export { TYPES, A320_LEVER };
