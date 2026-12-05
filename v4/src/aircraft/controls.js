// Control laws: turns pilot/autopilot inputs into surface, thrust, brake and steering commands.
//  - Airbus: fly-by-wire normal law (pitch: rate command / flight-path hold with auto-trim, flare
//    mode below 50 ft, AoA / attitude / load-factor / speed protections; roll: rate command,
//    bank hold to 33°, limit 67°; turn coordination). Direct law on the ground.
//  - Boeing: conventional controls (column -> elevator, wheel -> ailerons + roll spoilers),
//    manual stabilizer trim, yaw damper. The autopilot closes its own loops through the same
//    rate controllers and trims the stabilizer.
import { clamp, lerp, D2R, R2D, G0, KT } from '../geo.js';

export const A320_LEVER = { IDLE: 0, CL: 0.62, FLX: 0.80, TOGA: 1.0 };

export class ControlLaws {
  constructor(type, fdm, sys) {
    this.type = type; this.f = fdm; this.sys = sys;
    this.airbus = type.family === 'airbus';
    this.iq = 0; this.ip = 0; this.gammaRef = 0; this.phiRef = 0; this.flightBlend = 0;
    this.flareTheta = null; this.flareT = 0; this.pitchHold = false; this.rollHold = false;
    this.autoBrakeActive = false; this.abI = 0; this.groundSpoilers = false; this.rto = false;
    this.law = 'NORMAL';
    this.trimRate = 0;
    this.out = { elev: 0, ail: 0, rud: 0, ihRate: 0, steer: 0, thrust: [0, 0], rev: [false, false], flapCfg: 0, spoilerCmd: 0, gearDown: true, bleed: false };
    this.prot = '';
  }

  // lever position -> spool demand 0..1
  leverToPower(l) {
    if (l <= 0) return 0;
    if (this.airbus) return l <= A320_LEVER.CL ? l / A320_LEVER.CL * 0.86 : 0.86 + (l - A320_LEVER.CL) / (1 - A320_LEVER.CL) * 0.14;
    return l;
  }

  // inp: pilot input; ap: autoflight output {active, qCmd, pCmd, thrust (0..1 or null), ihRate}
  update(dt, inp, ap) {
    const f = this.f, T = this.type, s = this.sys.sw, air = f.air;
    const o = this.out;
    const ias = air.ias || 0, V = Math.max(30, (air.tas || 0) * KT);
    const qbar = Math.max(500, air.qbar || 0);
    const qref = 10130;
    const gain = clamp(qref / qbar, 0.35, 5);
    const q = f.w.x * R2D, p = -f.w.z * R2D, r = -f.w.y * R2D; // deg/s
    const theta = air.pitch || 0, phi = air.bank || 0, gamma = air.fpa || 0;
    const ra = air.ra ?? 1000;
    const hyd = this.sys.hyd > 1500;
    const onGround = f.onGround;

    // -------- pitch & roll --------
    let elev = 0, ail = 0, rud = 0, ihRate = 0;
    const apActive = ap && ap.active;
    const yawIn = clamp((inp.yaw || 0) + (ap?.yawCmd || 0), -1, 1);
    // transition between ground (direct) and flight laws
    this.flightBlend = clamp(this.flightBlend + (onGround && f.groundT > 0.5 ? -dt / 1.5 : dt / 4), 0, 1);
    if (this.airbus) {
      // Normal law
      let qCmd, pCmd;
      const stickP = inp.pitch, stickR = inp.roll;
      // pitch
      const neutralP = Math.abs(stickP) < 0.04;
      const landingCfg = f.flapPos >= 3.5 && f.gear > 0.9;
      if (!onGround && landingCfg && ra < 50 && !apActive) {
        if (this.flareTheta == null) { this.flareTheta = theta; this.flareT = 0; }
        this.flareT += dt;
      } else if (ra > 60 || onGround) this.flareTheta = null;
      if (apActive && ap.qCmd != null) {
        qCmd = ap.qCmd + stickP * 3;
        this.gammaRef = gamma;
      } else if (this.flareTheta != null) {
        const tgt = this.flareTheta - Math.min(2, this.flareT * 0.25);
        qCmd = stickP * 6 + (neutralP ? 0.8 * (tgt - theta) : 0);
        this.gammaRef = gamma;
      } else if (neutralP) {
        qCmd = 0.7 * (this.gammaRef - gamma);
        // turn compensation up to 33° bank
        const pb = clamp(phi, -33, 33) * D2R;
        qCmd += G0 / V * Math.tan(pb) * Math.sin(pb) * R2D;
      } else {
        qCmd = stickP * (stickP > 0 ? 5.5 : 6.5);
        this.gammaRef = gamma;
        const pb = clamp(phi, -33, 33) * D2R;
        qCmd += G0 / V * Math.tan(pb) * Math.sin(pb) * R2D;
      }
      // protections
      this.prot = '';
      const alpha = (air.alpha || 0) * D2R;
      if (!onGround && this.flightBlend > 0.5 && alpha > f.alphaProt && ias > 60) {
        const aCmd = f.alphaProt + Math.max(0, stickP) * (f.alphaMax - f.alphaProt);
        qCmd = Math.min(qCmd, 2.5 * (aCmd - alpha) * R2D);
        this.prot = 'α PROT';
        this.alphaFloor = alpha > f.alphaMax - 0.01;
      } else this.alphaFloor = false;
      const thMax = landingCfg ? 25 : 30;
      if (theta > thMax - 3) qCmd = Math.min(qCmd, 1.2 * (thMax - theta));
      if (theta < -12) qCmd = Math.max(qCmd, 1.2 * (-15 - theta));
      const nzMax = f.flapPos > 0.5 ? 2.0 : 2.5;
      if (f.nz > nzMax - 0.15) qCmd = Math.min(qCmd, -8 * (f.nz - nzMax));
      if (f.nz < -0.85) qCmd = Math.max(qCmd, 8 * (-1 - f.nz));
      if (ias > T.speeds.vmo + 6) { qCmd += (ias - T.speeds.vmo - 6) * 0.25; this.prot = 'HI SPD'; }
      // roll
      const neutralR = Math.abs(stickR) < 0.04;
      const phiLim = ias > T.speeds.vmo + 6 ? 45 : this.prot === 'α PROT' ? 45 : 67;
      if (apActive && ap.pCmd != null) { pCmd = ap.pCmd; this.phiRef = phi; }
      else if (neutralR) {
        if (Math.abs(this.phiRef) > 33) this.phiRef = 33 * Math.sign(this.phiRef);
        pCmd = 1.2 * (this.phiRef - phi);
      } else { pCmd = stickR * 15; this.phiRef = phi; }
      if (phi > phiLim - 3) pCmd = Math.min(pCmd, 1.5 * (phiLim - phi));
      if (phi < -phiLim + 3) pCmd = Math.max(pCmd, 1.5 * (-phiLim - phi));
      // inner loops (gain-scheduled rate controllers with integrators = auto-trim)
      const eq = qCmd - q, ep = pCmd - p;
      this.iq = clamp(this.iq + eq * dt * 1.4 * gain, -25, 25);
      this.ip = clamp(this.ip + ep * dt * 0.6 * gain, -15, 15);
      let eLaw = (1.1 * eq) * gain + this.iq;
      let aLaw = (0.55 * ep) * gain + this.ip;
      // auto-trim: THS offloads the elevator (frozen in flare / α prot / on ground)
      if (!onGround && this.flareTheta == null && this.prot !== 'α PROT') {
        ihRate = clamp(this.iq * 0.25, -0.7, 0.7);
        this.iq -= ihRate * dt * (T.aero.Cmih / T.aero.Cmde);
      }
      // ground: direct law
      const eDir = stickP * (stickP > 0 ? T.controls.elev[1] : -T.controls.elev[0]);
      const aDir = stickR * T.controls.ail;
      const b = this.flightBlend;
      if (b < 1) { this.iq *= b; this.ip *= b; this.gammaRef = gamma; this.phiRef = phi; }
      elev = lerp(eDir, eLaw, b); ail = lerp(aDir, aLaw, b);
      // yaw: turn coordination + yaw damping + pedals
      const rCoord = G0 / V * Math.tan(phi * D2R) * Math.cos(theta * D2R) * R2D;
      rud = yawIn * T.controls.rud + (onGround ? 0 : b * (2.0 * (rCoord - r) * gain * 0.6 + 1.5 * (air.beta || 0) * gain));
      this.law = onGround && b < 0.5 ? 'GROUND' : this.flareTheta != null ? 'FLARE' : 'NORMAL';
    } else {
      // Boeing: conventional
      const col = inp.pitch, whl = inp.roll;
      if (apActive && ap.qCmd == null && ap.pCmd != null) { elev = 0; ail = clamp(0.55 * (ap.pCmd - p) * gain, -10, 10); }
      else if (apActive && ap.qCmd != null) {
        // autopilot drives the column through a rate loop and trims the stabilizer
        const qCmd = ap.qCmd, pCmd = ap.pCmd;
        const eq = qCmd - q, ep = pCmd - p;
        this.iq = clamp(this.iq + eq * dt * 1.4 * gain, -20, 20);
        this.ip = clamp(this.ip + ep * dt * 0.6 * gain, -15, 15);
        elev = 1.1 * eq * gain + this.iq + col * 8;
        ail = 0.55 * ep * gain + this.ip + whl * 8;
        ihRate = clamp(this.iq * 0.25, -0.5, 0.5);
        this.iq -= ihRate * dt * (T.aero.Cmih / T.aero.Cmde);
      } else {
        this.iq *= Math.max(0, 1 - dt * 2); this.ip *= Math.max(0, 1 - dt * 2);
        const shaped = c => 0.55 * c + 0.45 * c * c * c;
        elev = shaped(col) * (col > 0 ? T.controls.elev[1] : -T.controls.elev[0]);
        ail = shaped(whl) * T.controls.ail;
        // manual electric trim (rate depends on flap position)
        const rate = f.flapPos > 0.5 ? 0.42 : 0.21; // deg/s
        ihRate = (inp.trim || 0) * rate;
      }
      // yaw damper
      const rCoord = G0 / V * Math.tan(phi * D2R) * Math.cos(theta * D2R) * R2D;
      const yd = s.yd && !onGround ? clamp(1.6 * (rCoord - r) * gain * 0.5, -3, 3) : 0;
      rud = yawIn * T.controls.rud + yd;
      this.law = 'CONV';
      this.alphaFloor = false; this.prot = '';
    }
    if (!hyd) { elev = -8; ail = 0; rud = 0; ihRate = 0; } // no hydraulics: surfaces droop
    if (inp.trimOverride != null) ihRate = inp.trimOverride;
    o.elev = elev; o.ail = ail; o.rud = rud; o.ihRate = ihRate;
    o.ihSet = inp.ihSet ?? null;

    // -------- nosewheel steering --------
    const gsKt = air.gs || 0;
    const tillerFade = clamp(1 - (gsKt - 20) / 60, 0, 1);
    const pedalFade = clamp(1 - (gsKt - 100) / 60, 0, 1);
    o.steer = hyd ? (inp.tiller * T.controls.steerTiller * tillerFade + yawIn * T.controls.steerPedal * pedalFade) : 0;
    if (Math.abs(inp.tiller) < 0.01 && gsKt < 25) o.steer += inp.yaw * (T.controls.steerTiller * 0.5) * clamp(1 - gsKt / 25, 0, 1) * (inp.pedalTiller ? 1 : 0);

    // -------- thrust --------
    const lev = inp.levers;
    const rev = lev.map(l => l < -0.02);
    o.rev = rev;
    o.thrust = lev.map((l, i) => {
      if (l < 0) return clamp(-l, 0, 1);
      const lp = this.leverToPower(l);
      if (ap && ap.thrust != null) {
        if (this.airbus) return Math.min(ap.thrust, lp); // A/THR acts between idle and the lever
        return ap.thrust;                                 // 737 A/T moves the levers
      }
      return lp;
    });
    if (this.alphaFloor) o.thrust = o.thrust.map(() => 1);
    o.bleed = this.sys.bleedForStart;

    // -------- flaps / gear / spoilers --------
    if (this.airbus) {
      const lv = s.flapLever; // 0..4 physical
      o.flapCfg = lv === 0 ? 0 : lv === 1 ? (ias < 100 || (onGround) || (o.flapCfg === 2 && ias < 210) ? 2 : 1) : lv + 1;
    } else o.flapCfg = s.flapLever;
    o.gearDown = s.gearLever === 'DOWN' && hyd || (s.gearLever === 'DOWN' && f.gear > 0.99) || (!hyd && f.gear > 0.5);
    if (s.gearLever === 'UP' && onGround) o.gearDown = true; // squat switch
    // ground spoilers: armed + main gear on ground + thrust levers idle (or reverse)
    const leversIdle = lev.every(l => l < 0.06);
    const anyRev = lev.some(l => l < -0.02);
    if (f.onGroundMain && (s.spoilerArm || anyRev) && (leversIdle || anyRev) && gsKt > 40) this.groundSpoilers = true;
    if (!leversIdle && !anyRev && lev.some(l => l > 0.15)) this.groundSpoilers = false;
    if (!f.onGround) this.groundSpoilers = false;
    o.spoilerCmd = this.groundSpoilers ? 1 : clamp(s.speedbrake, 0, f.onGround ? 1 : 1) * (f.onGround ? 1 : 0.6);

    // -------- brakes / autobrake --------
    let bl = inp.brakeL, br = inp.brakeR;
    if (s.parkBrake) { bl = Math.max(bl, 1); br = Math.max(br, 1); }
    const ab = s.autobrake;
    const decel = -(f.accLong || 0);
    if (ab !== 'OFF' && f.onGroundMain && this.groundSpoilers && !s.parkBrake) {
      const tgt = this.airbus ? { LO: 1.7, MED: 3.0, MAX: 6 }[ab] : { '1': 1.2, '2': 1.5, '3': 2.1, MAX: 4.3, RTO: 6 }[ab];
      if (tgt && (ab !== 'RTO' && ab !== 'MAX' || f.groundT > 0 && (gsKt > 60 || this.autoBrakeActive))) {
        const takeoffRoll = f.airborneT === 0 && f.groundT > 0 && !f.touchdown;
        if ((ab === 'RTO' || (this.airbus && ab === 'MAX')) && !takeoffRoll && !this.autoBrakeActive && f.touchdown) {
          // RTO/MAX on landing (A320 MAX is takeoff only, treat as MED)
        }
        this.autoBrakeActive = true;
        this.abI = clamp(this.abI + (tgt - decel) * dt * 0.35, 0, 1);
        const abCmd = clamp(this.abI + (tgt - decel) * 0.12, 0, 1);
        bl = Math.max(bl, abCmd); br = Math.max(br, abCmd);
      }
    } else { this.autoBrakeActive = false; this.abI = 0; }
    if ((inp.brakeL > 0.6 || inp.brakeR > 0.6) && this.autoBrakeActive && !s.parkBrake) { s.autobrake = 'OFF'; this.autoBrakeActive = false; }
    if (gsKt < 1 && this.autoBrakeActive) { this.autoBrakeActive = false; }
    f.brakeL = hyd || s.parkBrake ? bl : bl * 0.6; f.brakeR = hyd || s.parkBrake ? br : br * 0.6;
    return o;
  }
}
