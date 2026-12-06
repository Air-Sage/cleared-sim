// Six-degree-of-freedom flight dynamics: rigid body + aerodynamics + turbofans + landing gear.
// Frames: world = three local frame (x east, y up, z south). Body (three) = x right, y up, z aft (nose is -z).
// Aero body convention used inside the force model: u fwd, v right, w down; p roll (right wing down +),
// q pitch (nose up +), r yaw (nose right +).
import * as THREE from 'three';
import { FT, KT, D2R, R2D, G0, clamp, lerp, smooth, wrap360 } from '../geo.js';
import { casFromQc, Weather } from '../atmosphere.js';

const V3 = () => new THREE.Vector3();
const tmpA = V3(), tmpB = V3(), tmpC = V3(), tmpD = V3(), tmpE = V3();
const tq = new THREE.Quaternion();

// ---------------------------------------------------------------------------------------------
export class Engine {
  constructor(spec, idx) {
    this.s = spec; this.idx = idx;
    this.p = 0;          // spool state 0..1 (fraction between idle and max)
    this.n1 = 0; this.n2 = 0; this.egt = 15; this.ff = 0; this.thrust = 0; this.oil = 0;
    this.running = false; this.state = 'off'; // off | crank | ignite | lightoff | run | shutdown
    this.fuelOn = false; this.starter = false; this.ignition = false;
    this.reverser = 0; this.revCmd = false;
    this.failed = false; this.fire = false;
    this.cmd = 0; this.startT = 0;
  }
  setRunning(on) {
    this.running = on; this.state = on ? 'run' : 'off';
    this.fuelOn = on; this.n2 = on ? this.s.n2Idle : 0; this.n1 = on ? this.s.n1Idle : 0; this.p = 0;
    this.egt = on ? this.s.egtIdle : 15; this.oil = on ? 60 : 0;
  }
  // cmd: 0..1 forward power demand; revCmd: reverse requested; amb: {T, rho, mach, hMsl, ias}; bleed: starter air available
  step(dt, cmd, rev, amb, bleed, onGround) {
    const s = this.s;
    const oatC = amb.T - 273.15;
    const ambEgt = oatC;
    const sig = amb.rho / 1.225;
    const M = amb.mach;
    const hk = clamp(amb.hMsl / 11000, 0, 1);
    // windmilling N2 in flight
    const windmill = this.state === 'off' || this.state === 'shutdown' ? clamp((amb.ias - 80) / 250, 0, 1) * 18 : 0;
    if (this.failed && this.running) { this.running = false; this.state = 'shutdown'; }
    // reverser door motion (needs engine running, on ground)
    const revWant = rev && onGround && this.running ? 1 : 0;
    this.reverser += clamp(revWant - this.reverser, -dt / 1.5, dt / 1.8);

    if (this.state === 'run') {
      if (!this.fuelOn || this.failed) { this.state = 'shutdown'; this.running = false; }
    }
    if (this.state === 'run') {
      const want = this.reverser > 0.9 && rev ? clamp(cmd, 0, 1) : (this.reverser > 0.05 ? 0 : clamp(cmd, 0, 1));
      const up = want > this.p;
      const tau = up ? s.spoolUp * (1.5 - 0.9 * this.p) : s.spoolDn;
      this.p += (want - this.p) * Math.min(1, dt / tau);
      const n1i = s.n1Idle + 9 * hk + 9 * M, n1m = s.n1Max + 6 * hk;
      const n1Target = n1i + (n1m - n1i) * Math.pow(this.p, 0.72);
      this.n1 += (n1Target - this.n1) * Math.min(1, dt * 3);
      const n2Target = s.n2Idle + 4 * hk + (s.n2Max - s.n2Idle) * Math.pow(this.p, 0.5);
      this.n2 += (n2Target - this.n2) * Math.min(1, dt * 3);
      const egtT = s.egtIdle + (s.egtMax - s.egtIdle) * Math.pow(this.p, 1.15) + (oatC - 15) * 0.9;
      this.egt += (egtT - this.egt) * Math.min(1, dt * 0.8);
      this.oil += (55 + 40 * this.p - this.oil) * Math.min(1, dt * 0.3);
      // thrust available: density and Mach lapse, flat-rated to ISA+15
      const flat = oatC > 30 ? 1 - 0.0075 * (oatC - 30) : 1;
      const tmax = s.thrust * Math.pow(sig, 0.82) * (1 - 0.48 * M + 0.22 * M * M) * flat;
      const idleFrac = 0.045 - 0.06 * M;
      let T = tmax * (idleFrac + (1 - idleFrac) * Math.pow(this.p, 1.35));
      if (this.reverser > 0.05) T = lerp(T, -s.rev * tmax * (0.08 + 0.92 * Math.pow(this.p, 1.3)), this.reverser);
      this.thrust = T;
      const tsfc = s.tsfc0 + s.tsfcM * M;
      this.ff = Math.max(s.ffIdle * (0.6 + 0.4 * sig), tsfc * Math.abs(T));
    } else if (this.state === 'shutdown' || this.state === 'off') {
      this.p = 0; this.thrust = 0; this.ff = 0;
      const n2w = this.starter && bleed ? 24 : windmill;
      this.n2 += (n2w - this.n2) * Math.min(1, dt * (this.starter && bleed ? 0.07 : 0.25));
      this.n1 += (this.n2 * 0.28 - this.n1) * Math.min(1, dt * 0.4);
      this.egt += (ambEgt + (this.n2 > 1 ? 10 : 0) - this.egt) * Math.min(1, dt * 0.08);
      this.oil += (0 - this.oil) * Math.min(1, dt * 0.5);
      if (this.state === 'shutdown' && this.n2 < 15) this.state = 'off';
      // starting
      if (this.starter && bleed && this.state === 'off') this.state = 'crank';
    }
    if (this.state === 'crank') {
      this.thrust = 0;
      if (!this.starter || !bleed) { this.state = 'off'; }
      else {
        this.n2 += (26 - this.n2) * Math.min(1, dt * 0.09);
        this.n1 += (this.n2 * 0.25 - this.n1) * Math.min(1, dt * 0.5);
        this.oil = Math.min(25, this.oil + dt * 2);
        if (this.fuelOn && this.n2 > 16 && this.ignition) { this.state = 'lightoff'; this.startT = 0; }
        this.ff = 0;
      }
    }
    if (this.state === 'lightoff') {
      this.startT += dt;
      this.ff = this.startT > 1 ? 180 + 120 * clamp((this.n2 - 20) / 38, 0, 1) : 0;
      if (!this.fuelOn) { this.state = 'shutdown'; }
      else if (this.startT > 3.5) {
        // combustion: accelerate to idle; starter assists below 50% N2
        const acc = (this.n2 < 50 && this.starter ? 1.25 : 0.95);
        this.n2 += acc * dt * (1.3 + 0.4 * Math.sin(this.startT));
        this.n1 += (this.n2 * (s.n1Idle / s.n2Idle) - this.n1) * Math.min(1, dt * 0.6);
        const egtPeak = s.egtIdle + 230;
        const target = this.n2 < s.n2Idle - 6 ? egtPeak : s.egtIdle + 20;
        this.egt += (target - this.egt) * Math.min(1, dt * 0.35);
        this.oil = Math.min(60, this.oil + dt * 2.2);
        if (this.n2 >= s.n2Idle - 0.3) { this.state = 'run'; this.running = true; this.n2 = s.n2Idle; this.p = 0; }
      }
      this.thrust = 0;
    }
    return this.thrust;
  }
}

// ---------------------------------------------------------------------------------------------
export class FDM {
  constructor(type) {
    this.type = type;
    this.pos = V3(); this.vel = V3(); this.q = new THREE.Quaternion(); this.w = V3(); // w: body angular velocity (three axes)
    this.up = new THREE.Vector3(0, 1, 0);
    this.engines = Array.from({ length: type.engine.count }, (_, i) => new Engine(type.engine, i));
    // controls actually applied to surfaces (deg / fractions)
    this.elev = 0; this.ail = 0; this.rud = 0; this.ih = 2.0; this.steer = 0;
    this.flapPos = 0; this.flapCfgTarget = 0; this.slatDeg = 0; this.flapDeg = 0;
    this.spoiler = 0; this.spoilL = 0; this.spoilR = 0; this.gear = 1; this.gearDown = true; this.gearTransit = 0;
    this.brakeL = 0; this.brakeR = 0;
    // mass
    this.fuel = { L: 3000, C: 0, R: 3000 };
    this.payload = 12000; this.cgMac = 0.27;
    // derived/air data
    this.air = {};
    this.wind = V3();
    this.onGround = false; this.wow = [false, false, false]; this.gearLoad = [0, 0, 0]; this.strokes = [0, 0, 0];
    this.crashed = null; this.events = [];
    this.alphaPrev = 0; this.alphaDot = 0;
    this.nz = 1; this.ny = 0;
    this.time = 0;
    this.airborneT = 0; this.groundT = 0;
    this.touchdown = null;
    this.stallWarn = false; this.overspeed = false;
    this.gearPts = [type.gear.nose, type.gear.left, type.gear.right].map(a => new THREE.Vector3(...a));
    this.strikePts = type.strike.map(a => new THREE.Vector3(...a));
    this.contactInfo = [{}, {}, {}];
  }
  get mass() { return this.type.mass.oew + this.payload + this.fuelTotal; }
  get fuelTotal() { return this.fuel.L + this.fuel.C + this.fuel.R; }
  get fwd() { return tmpE.set(0, 0, -1).applyQuaternion(this.q); }

  // --- attitude helpers (relative to local up/north) ---
  attitude() {
    const f = V3().set(0, 0, -1).applyQuaternion(this.q);
    const r = V3().set(1, 0, 0).applyQuaternion(this.q);
    const u = this.up;
    const pitch = Math.asin(clamp(f.dot(u), -1, 1)) * R2D;
    // heading: forward projected onto the local horizontal plane
    const fh = f.clone().addScaledVector(u, -f.dot(u));
    const north = V3().set(0, 0, -1); north.addScaledVector(u, -north.dot(u)).normalize();
    const east = V3().crossVectors(north, u); // north x up = east
    const hdg = wrap360(Math.atan2(fh.dot(east), fh.dot(north)) * R2D);
    // bank: right wing below horizon = positive
    const rUpComp = -r.dot(u);
    const upB = V3().set(0, 1, 0).applyQuaternion(this.q);
    const bank2 = Math.atan2(rUpComp, upB.dot(u)) * R2D;
    return { pitch, hdg, bank: bank2 };
  }

  setAttitude(hdgDeg, pitchDeg = 0, bankDeg = 0) {
    // build from yaw (about up), pitch (about right), roll (about fwd)
    const e = new THREE.Euler(pitchDeg * D2R, -hdgDeg * D2R, -bankDeg * D2R, 'YXZ');
    this.q.setFromEuler(e);
    // align with the local up if not +Y
    const align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.up);
    this.q.premultiply(align);
  }

  // ---------------------------------------------------------------------------------------
  // ctl: { elev, ail, rud (deg, already shaped by FBW / direct law), ihRate, steer (deg), brakeL, brakeR (0..1),
  //        thrust:[0..1], rev:[bool], flapCfg (target config index), spoilerCmd (0..1), gearDown }
  // env: { weather, frame, groundElev(lat,lon)->m, surfaceAt(lat,lon) }
  step(dt, ctl, env) {
    if (this.crashed) return;
    const T = this.type, A = T.aero, D = T.dims;
    this.time += dt;
    const geo = env.frame.toGeo(this.pos);
    this.geo = geo;
    env.frame.upAt(this.pos, this.up);
    const up = this.up;
    const groundCG = env.groundElev(geo.lat, geo.lon);
    const hAgl = geo.h - groundCG;
    const amb = env.weather.ambient(geo.h);

    // wind & relative air
    env.weather.wind(Math.max(0, hAgl - 3), geo.h, dt, this.wind);
    const vAir = tmpA.copy(this.vel).sub(this.wind);
    const qi = tq.copy(this.q).invert();
    const vb = tmpB.copy(vAir).applyQuaternion(qi);
    const u = -vb.z, v = vb.x, w = -vb.y;
    const V = Math.max(0.01, Math.hypot(u, v, w));
    const alpha = Math.atan2(w, Math.max(0.5, Math.abs(u)) * Math.sign(u || 1));
    const beta = Math.asin(clamp(v / V, -1, 1));
    const mach = V / amb.a;
    const qbar = 0.5 * amb.rho * V * V;
    const p = -this.w.z, q = this.w.x, r = -this.w.y;
    this.alphaDot += ((alpha - this.alphaPrev) / dt - this.alphaDot) * Math.min(1, dt * 8);
    this.alphaPrev = alpha;

    // ---- configuration actuators ----
    const cfgs = T.flaps;
    const flapRate = 1 / 7; // configs per second
    this.flapPos += clamp(ctl.flapCfg - this.flapPos, -flapRate * dt, flapRate * dt);
    const i0 = Math.floor(this.flapPos), i1 = Math.min(cfgs.length - 1, i0 + 1), ft = this.flapPos - i0;
    const cf = k => lerp(cfgs[i0][k], cfgs[i1][k], ft);
    this.slatDeg = cf('slat'); this.flapDeg = cf('flap');
    // gear
    const gearWant = ctl.gearDown ? 1 : 0;
    if (Math.abs(gearWant - this.gear) > 1e-4) {
      if (!this.onGround || gearWant === 1) this.gear += clamp(gearWant - this.gear, -dt / T.gear.retractTime, dt / T.gear.retractTime);
    }
    this.gearTransit = this.gear > 0.001 && this.gear < 0.999;
    // spoilers: speedbrake + roll spoilers
    this.spoiler += clamp(ctl.spoilerCmd - this.spoiler, -dt * 1.2, dt * 1.2);
    const rollSp = clamp(Math.abs(this.ail) / T.controls.ail - 0.15, 0, 1);
    this.spoilL = clamp(this.spoiler + (this.ail < 0 ? rollSp : 0), 0, 1);
    this.spoilR = clamp(this.spoiler + (this.ail > 0 ? rollSp : 0), 0, 1);
    // surfaces follow commands with rate limits
    const lim = T.controls;
    this.elev += clamp(clamp(ctl.elev, lim.elev[0], lim.elev[1]) - this.elev, -60 * dt, 60 * dt);
    this.ail += clamp(clamp(ctl.ail, -lim.ail, lim.ail) - this.ail, -80 * dt, 80 * dt);
    const rudLim = lim.rud * clamp(1 - ((this.air.ias || 0) - 160) / 400, 0.25, 1); // travel limiter
    this.rud += clamp(clamp(ctl.rud, -rudLim, rudLim) - this.rud, -50 * dt, 50 * dt);
    this.ih = clamp(this.ih + (ctl.ihRate || 0) * dt, lim.ih[0], lim.ih[1]);
    if (ctl.ihSet != null) this.ih = clamp(ctl.ihSet, lim.ih[0], lim.ih[1]);

    // ---- aerodynamic coefficients ----
    const hWing = Math.max(0.5, hAgl - 1.0);
    const hb = hWing / D.span;
    const ge = hb < 1.2 ? (16 * hb) ** 2 / (1 + (16 * hb) ** 2) : 1; // induced drag factor
    const geLift = 1 + 0.10 * Math.exp(-hb * 9);
    const cl0 = A.CL0 + cf('dCL');
    const clmax = cf('CLmax') * (1 - clamp((mach - 0.3) * 0.5, 0, 0.25));
    const as = (clmax - cl0) / A.CLa; // stall alpha
    let CLw;
    const knee = 0.05;
    if (alpha < -0.25) CLw = cl0 - A.CLa * 0.25 + (alpha + 0.25) * 0.6;
    else if (alpha < as - knee) CLw = cl0 + A.CLa * alpha;
    else if (alpha < as + 0.03) {
      const a0 = as - knee, x = (alpha - a0) / (knee + 0.03);
      CLw = lerp(cl0 + A.CLa * a0, clmax, Math.sin(x * Math.PI / 2));
    } else {
      CLw = Math.max(clmax - 3.2 * (alpha - as - 0.03), 1.05 * Math.sin(2 * alpha) * 0.55 + 0.25);
    }
    const stalled = alpha > as + 0.02;
    this.stallMargin = as - alpha; this.alphaStall = as; this.alphaProt = as - 0.07; this.alphaMax = as - 0.025;
    const spoilAvg = (this.spoilL + this.spoilR) / 2;
    CLw = CLw * geLift + A.spoilCL * spoilAvg * Math.max(0.3, CLw);
    const cbar = D.mac, bspan = D.span;
    const Vn = Math.max(V, 15);
    const de = this.elev * D2R, da = this.ail * D2R, dr = -this.rud * D2R, ih = this.ih * D2R; // dr: standard sign (TE left +); this.rud: right pedal +
    let CL = CLw + A.CLde * de + A.CLq * q * cbar / (2 * Vn);
    const mDiv = A.mcrit;
    const wave = mach > mDiv ? 20 * (mach - mDiv) ** 4 + (mach > mDiv + 0.06 ? 2 * (mach - mDiv - 0.06) ** 2 : 0) : 0;
    let CD = A.CD0 + cf('dCD') + A.gearCD * this.gear + A.spoilCD * spoilAvg + A.k * (CLw - 0.1) ** 2 * ge + wave + 0.9 * beta * beta
      + (stalled ? 0.9 * (alpha - as) : 0) + this.engines.filter(e => !e.running).length * 0.0025;
    const CY = A.CYb * beta + A.CYdr * dr;
    const Cm = A.Cm0 + cf('dCm') + A.gearCm * this.gear + CLw * (this.cgMac - A.xnp) + A.Cmq * q * cbar / (2 * Vn)
      + A.Cmad * this.alphaDot * cbar / (2 * Vn) + A.Cmde * de + A.Cmih * ih - 0.045 * Math.exp(-hb * 8)
      - (stalled ? 0.4 * (alpha - as) : 0);
    let Cl = A.Clb * beta + (A.Clp * p + (A.Clr + 0.18 * CLw) * r) * bspan / (2 * Vn) + A.Clda * da + A.Cldr * dr
      + A.spoilRoll * (this.spoilL - this.spoilR) * 0.5;
    if (stalled) Cl += Math.sin(this.time * 1.7) * 0.02 * clamp((alpha - as) * 10, 0, 1); // wing drop
    const Cn = A.Cnb * beta + (A.Cnp - CLw / 10) * p * bspan / (2 * Vn) + A.Cnr * r * bspan / (2 * Vn) + A.Cnda * da + A.Cndr * dr;
    const S = D.wingArea;
    const Lf = qbar * S * CL, Df = qbar * S * CD, Yf = qbar * S * CY;
    this.dbg = { L: Lf, D: Df, CL, CD, qbar, V, alpha: alpha * R2D };
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    const Xa = -Df * ca + Lf * sa, Za = -Df * sa - Lf * ca;
    // aero forces to three body axes, then world
    const Fb = tmpC.set(Yf, -Za, -Xa);
    const Mb = tmpD.set(qbar * S * cbar * Cm, -qbar * S * bspan * Cn, -qbar * S * bspan * Cl);

    // ---- engines ----
    const ias = this.air.ias || 0;
    const ambE = { T: amb.T, rho: amb.rho, mach, hMsl: geo.h, ias };
    let thrustTot = 0;
    const es = T.engine;
    this.engines.forEach((e, i) => {
      const th = e.step(dt, ctl.thrust[i] ?? 0, ctl.rev?.[i], ambE, ctl.bleed, this.onGround);
      thrustTot += th;
      const y = (i === 0 ? -1 : 1) * es.y;
      // thrust acts along body forward (-z) at (y, z, -x)
      Fb.z -= th;
      // torque r x F: r=(y, es.z, -es.x), F=(0,0,-th)
      Mb.x += es.z * -th;          // ry*Fz - rz*Fy
      Mb.y -= y * -th;             // rz*Fx - rx*Fz
    });
    this.thrustTot = thrustTot;
    const mass = this.mass;
    // fuel burn
    const burn = this.engines.reduce((s, e) => s + e.ff, 0) * dt / 3600 + (ctl.apuBurn || 0) * dt / 3600;
    if (burn > 0) {
      if (this.fuel.C > 0 && ctl.centerPumps !== false) this.fuel.C = Math.max(0, this.fuel.C - burn);
      else { this.fuel.L = Math.max(0, this.fuel.L - burn / 2); this.fuel.R = Math.max(0, this.fuel.R - burn / 2); }
      if (this.fuelTotal < 1) this.engines.forEach(e => (e.fuelOn = false));
    }

    // ---- landing gear (spring/damper + tyre friction), world frame ----
    const Fw = tmpA.copy(Fb).applyQuaternion(this.q); // aero+thrust in world
    const Mw = V3(); // ground torques accumulated in world, converted later
    const fwdW = V3().set(0, 0, -1).applyQuaternion(this.q);
    const gs = T.gear;
    let anyWow = false;
    this.onGroundMain = false;
    const kMain = mass * G0 * 0.46 / 0.26, kNose = mass * G0 * 0.10 / 0.22;
    for (let g = 0; g < 3; g++) {
      if (this.gear < 0.98) { this.wow[g] = false; this.gearLoad[g] = 0; continue; }
      const rb = this.gearPts[g];
      const rw = V3().copy(rb).applyQuaternion(this.q);
      const pt = V3().copy(this.pos).add(rw);
      const height = geo.h + rw.dot(up); // geodetic height of the wheel bottom (approx)
      const gp = height === height ? env.frame.toGeo(pt) : geo;
      const gEl = env.groundElev(gp.lat, gp.lon);
      const pen = gEl - height + gs.stroke * 0; // positive into ground
      const vPt = V3().copy(this.w).applyQuaternion(this.q); // world angular velocity
      const vc = V3().crossVectors(vPt, rw).add(this.vel);
      const vn = vc.dot(up);
      this.strokes[g] = clamp(pen, 0, gs.stroke);
      if (pen > 0) {
        const k = g === 0 ? kNose : kMain;
        const c = 2 * 0.55 * Math.sqrt(k * mass * (g === 0 ? 0.1 : 0.45));
        let N = k * pen - c * vn;
        if (pen > gs.stroke) N += k * 8 * (pen - gs.stroke); // bottoming
        N = Math.max(0, N);
        this.gearLoad[g] = N;
        this.wow[g] = N > 10;
        anyWow = anyWow || this.wow[g];
        if (g > 0 && this.wow[g]) this.onGroundMain = true;
        // wheel axes in ground plane
        let wf = V3().copy(fwdW);
        if (g === 0) wf.applyAxisAngle(up, -this.steer * D2R);
        wf.addScaledVector(up, -wf.dot(up)).normalize();
        const wl = V3().crossVectors(wf, up); // right
        const vl = vc.dot(wf), vs = vc.dot(wl);
        const surf = env.surfaceAt ? env.surfaceAt(gp.lat, gp.lon) : { mu: 0.8, roll: 0.015 };
        const mu = surf.mu;
        const brake = g === 0 ? 0 : (g === 1 ? this.brakeL : this.brakeR);
        let Fl = -surf.roll * N * Math.tanh(vl / 0.3);
        const muB = Math.min(mu * 0.85, 0.62);
        Fl += -brake * muB * N * Math.tanh(vl / 0.4);
        if (brake > 0.5 && Math.abs(vl) < 0.4) Fl += -vl * N * 1.2; // static holding
        let Fs = -vs * N * (g === 0 ? 1.4 : 2.2);
        const lim = mu * N;
        Fs = clamp(Fs, -lim, lim);
        const Ft = V3().copy(up).multiplyScalar(N).addScaledVector(wf, Fl).addScaledVector(wl, Fs);
        Fw.add(Ft);
        Mw.add(V3().crossVectors(rw, Ft));
        this.contactInfo[g] = { vl, vs, N };
      } else { this.wow[g] = false; this.gearLoad[g] = 0; }
    }
    // structure strikes (tail, wingtips, nacelles, belly)
    for (let i = 0; i < this.strikePts.length; i++) {
      const rw = V3().copy(this.strikePts[i]).applyQuaternion(this.q);
      const height = geo.h + rw.dot(up);
      const pen = (i === 0 || i === 5 ? groundCG : groundCG) - height;
      if (pen > 0.05) {
        const what = ['机尾擦地 Tail strike', '左翼尖触地 Left wingtip strike', '右翼尖触地 Right wingtip strike', '左发动机触地 Left nacelle strike', '右发动机触地 Right nacelle strike', '机腹触地 Belly contact'][i];
        const vn = this.vel.dot(up);
        if (i === 0 && vn > -2.5 && this.gear > 0.9) { this.events.push({ t: 'tailstrike', msg: what }); this.tailStrike = true; }
        else { this.crash(what); return; }
        // tail scrape: push up
        Fw.addScaledVector(up, pen * mass * 30);
        Mw.add(V3().crossVectors(rw, V3().copy(up).multiplyScalar(pen * mass * 30)));
      }
    }

    const wasGround = this.onGround;
    this.onGround = anyWow;
    if (this.onGround) { this.groundT += dt; } else { this.airborneT += dt; }
    if (!wasGround && this.onGround && this.airborneT > 3) {
      const vs = this.vel.dot(up) / (FT / 60);
      this.touchdown = { t: this.time, vs, ias: this.air.ias, pitch: this.air.pitch, bank: this.air.bank, geo: { ...geo }, g: this.nz, cfg: cfgs[Math.round(this.flapPos)].name };
      this.events.push({ t: 'touchdown', data: this.touchdown });
      if (vs < -950) { this.crash(`重着陆导致结构损坏 Gear collapse (${vs.toFixed(0)} fpm)`); return; }
      this.airborneT = 0;
    }
    if (wasGround && !this.onGround) { this.groundT = 0; this.events.push({ t: 'liftoff', data: { ias: this.air.ias, pitch: this.air.pitch } }); }

    // ---- integrate ----
    const gravity = V3().copy(up).multiplyScalar(-G0 * mass);
    Fw.add(gravity);
    const acc = V3().copy(Fw).divideScalar(mass);
    this.dbg.accUp = acc.dot(up); this.dbg.fUp = (Fw.dot(up) + G0 * mass) / (G0 * mass); this.dbg.upY = up.y;
    { const fh = V3().copy(fwdW).addScaledVector(up, -fwdW.dot(up)).normalize(); this.accLong = acc.dot(fh); }
    this.vel.addScaledVector(acc, dt);
    this.pos.addScaledVector(this.vel, dt);
    // load factor (specific force along body up), side force
    const fSpec = V3().copy(Fw).sub(gravity).divideScalar(mass * G0).applyQuaternion(qi);
    this.nz += (fSpec.y - this.nz) * Math.min(1, dt * 20);
    this.ny = fSpec.x;

    // rotational: body torques (three body axes)
    const Mbody = V3().copy(Mw).applyQuaternion(qi).add(Mb);
    const mr = mass / 65000;
    const I = [T.inertia[1] * mr, T.inertia[2] * mr, T.inertia[0] * mr]; // about x(pitch), y(yaw), z(roll)
    const wv = this.w;
    const Iw = V3(I[0] * wv.x, I[1] * wv.y, I[2] * wv.z);
    const gyro = V3().crossVectors(wv, Iw);
    wv.x += (Mbody.x - gyro.x) / I[0] * dt;
    wv.y += (Mbody.y - gyro.y) / I[1] * dt;
    wv.z += (Mbody.z - gyro.z) / I[2] * dt;
    // quaternion integration dq = 0.5 q * (0, w)
    const qw = this.q;
    const ox = wv.x * dt * 0.5, oy = wv.y * dt * 0.5, oz = wv.z * dt * 0.5;
    const nx = qw.x + (qw.w * ox + qw.y * oz - qw.z * oy);
    const ny = qw.y + (qw.w * oy + qw.z * ox - qw.x * oz);
    const nz = qw.z + (qw.w * oz + qw.x * oy - qw.y * ox);
    const nw = qw.w - (qw.x * ox + qw.y * oy + qw.z * oz);
    qw.set(nx, ny, nz, nw).normalize();

    // ---- air data ----
    const qc = amb.p * (Math.pow(1 + 0.2 * mach * mach, 3.5) - 1);
    const cas = casFromQc(qc) / KT;
    const att = this.attitude();
    const vUp = this.vel.dot(up);
    const hv = V3().copy(this.vel).addScaledVector(up, -vUp);
    const north = V3().set(0, 0, -1); north.addScaledVector(up, -north.dot(up)).normalize();
    const east = V3().crossVectors(north, up);
    const trk = wrap360(Math.atan2(hv.dot(east), hv.dot(north)) * R2D);
    const ra = hAgl - (-gs.left[1]) + 0.3;
    this.air = {
      ias: Math.max(0, cas * (u > 0 ? 1 : 0)), cas, tas: V / KT, mach, gs: hv.length() / KT, vs: vUp / (FT / 60), alpha: alpha * R2D, beta: beta * R2D,
      pitch: att.pitch, bank: att.bank, hdg: att.hdg, trk, altMsl: geo.h / FT, hAgl, ra: ra / FT, p: amb.p, oat: amb.T - 273.15, tat: amb.T * (1 + 0.2 * mach * mach) - 273.15,
      rho: amb.rho, qbar, nz: this.nz, lat: geo.lat, lon: geo.lon, windTo: this.wind.clone(), fpa: Math.atan2(vUp, Math.max(0.1, hv.length())) * R2D,
      groundElev: groundCG,
    };
    this.stallWarn = !this.onGround && alpha > as - 0.035 && this.air.ias > 40;
    this.stalled = stalled && !this.onGround;
    const vmo = T.speeds.vmo, mmo = T.speeds.mmo;
    this.overspeed = this.air.ias > vmo + 4 || mach > mmo + 0.006 || this.air.ias > (cfgs[Math.round(this.flapPos)].vfe + 4) || (this.gear > 0.05 && this.air.ias > T.speeds.vle + 4);
    if (this.overspeed && this.air.ias > vmo + 70) this.crash('严重超速导致结构损坏 Structural failure (overspeed)');
    if (Math.abs(this.nz) > 3.8 && !this.onGround) this.crash('过载超限导致结构损坏 Structural overload (' + this.nz.toFixed(1) + ' g)');
    if (!this.onGround && hAgl < -1 && this.gear < 0.98) this.crash('机腹着陆 Gear-up landing');
  }
  crash(reason) {
    if (this.crashed) return;
    this.crashed = reason; this.events.push({ t: 'crash', msg: reason });
    this.vel.set(0, 0, 0); this.w.set(0, 0, 0);
  }
}
