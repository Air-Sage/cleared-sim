// Radio navigation receivers (ILS localizer/glideslope, VOR, DME) and the FMS flight plan with LNAV.
import { D2R, R2D, NM, FT, clamp, wrap180, wrap360, distNm, bearing, Frame } from '../geo.js';

export class Nav {
  constructor(world) {
    this.world = world; // has .airports (Map icao -> data with .frame)
    this.rx = { nav1: null, nav2: null };
    this.plan = { legs: [], active: 0, dep: null, arr: null, rwy: null, appr: null, name: '' };
    this.lnav = { dtk: 0, xtk: 0, dist: 0, wp: null, valid: false };
  }

  findIls(freq, lat, lon) {
    let best = null;
    for (const apt of this.world.airports.values()) {
      if (distNm(lat, lon, apt.lat, apt.lon) > 60) continue;
      for (const rw of apt.runways) for (const e of rw.ends) {
        if (e.ils && Math.abs(e.ils.freq - freq) < 0.01) {
          // prefer the one whose approach the aircraft is on
          const d = distNm(lat, lon, apt.lat, apt.lon);
          const opp = rw.ends.find(x => x !== e);
          const score = d + (Math.abs(wrap180(bearing(lat, lon, e.lat, e.lon) - e.hdg)) < 60 ? 0 : 50);
          if (!best || score < best.score) best = { apt, rw, end: e, opp, score };
        }
      }
    }
    return best;
  }
  findVor(freq, lat, lon) {
    let best = null;
    for (const apt of this.world.airports.values()) for (const n of apt.navaids) {
      if (!n.freq || Math.abs(n.freq - freq) > 0.01 || !/VOR/.test(n.type)) continue;
      const d = distNm(lat, lon, n.lat, n.lon);
      if (d < 130 && (!best || d < best.d)) best = { n, d, apt };
    }
    return best;
  }

  receiver(freq, crsMag, air) {
    if (!freq) return null;
    const lat = air.lat, lon = air.lon, altM = air.altMsl * FT;
    if (freq >= 108 && freq < 112 && Math.floor(freq * 10 + 1e-6) % 2 === 1) {
      const f = this.findIls(freq, lat, lon);
      if (!f) return { kind: 'ILS', valid: false, freq };
      const { apt, end, opp } = f;
      const ils = end.ils;
      const p = apt.frame.toLocal(lat, lon, altM);
      const e = p.x, n = -p.z;
      const crs = end.hdg * D2R; // true approach course
      const ax = Math.sin(crs), an = Math.cos(crs);
      const dx = e - ils.loc[0], dn = n - ils.loc[1];
      const along = -(dx * ax + dn * an);        // metres from LOC antenna, positive on the approach side
      const offset = dx * an - dn * ax;          // metres right of course (looking along approach)
      const thrDist = Math.hypot(ils.loc[0] - end.thr[0], ils.loc[1] - end.thr[1]);
      const half = Math.atan2(106.7, thrDist) * R2D; // course width tailored to 700 ft at threshold
      const devDeg = Math.atan2(offset, Math.max(1, along)) * R2D;
      const distLoc = Math.hypot(dx, dn) / NM;
      const locValid = along > 0 && distLoc < 25 && Math.abs(devDeg) < 35;
      let gsDev = null, gsDevDeg = null, gsErrM = null, gsValid = false;
      if (ils.gs) {
        const gx = e - ils.gs.pos[0], gn = n - ils.gs.pos[1];
        const galong = -(gx * ax + gn * an);
        const hgt = altM - (ils.gs.elev ?? apt.elevFt) * FT - 0;
        const ang = Math.atan2(hgt, Math.max(1, galong)) * R2D;
        gsDevDeg = ang - ils.gs.angle;
        gsDev = gsDevDeg / 0.35; // 1 dot ≈ 0.35°
        gsErrM = hgt - Math.tan(ils.gs.angle * D2R) * galong;
        gsValid = galong > 100 && galong < 12 * NM && Math.abs(devDeg) < 10 && gsDevDeg > -1.6;
      }
      const dmeP = ils.dme || ils.loc;
      const dme = Math.hypot(e - dmeP[0], n - dmeP[1], altM - apt.elevFt * FT) / NM;
      const thrAlong = -((e - end.thr[0]) * ax + (n - end.thr[1]) * an);
      return {
        kind: 'ILS', valid: locValid, freq, ident: ils.id, apt: apt.icao, rwy: end.id, crsTrue: end.hdg, crsMag: ils.crsMag,
        locDev: devDeg / (half / 2), locDevDeg: devDeg, offsetM: offset, alongM: along, thrDistM: thrAlong,
        gsValid, gsDev, gsDevDeg, gsErrM, gsAngle: ils.gs?.angle ?? 3, dme, cat: ils.cat, end, aptData: apt,
      };
    }
    // VOR
    const v = this.findVor(freq, lat, lon);
    if (!v) return { kind: 'VOR', valid: false, freq };
    const radialTrue = bearing(v.n.lat, v.n.lon, lat, lon);
    const magvar = v.apt.magvar || 0;
    const radial = wrap360(radialTrue - magvar);
    const crs = crsMag ?? 0;
    let dev = wrap180(radial - crs); let to = false;
    if (Math.abs(dev) > 90) { to = true; dev = wrap180(radial + 180 - crs); }
    return { kind: 'VOR', valid: true, freq, ident: v.n.id, name: v.n.name, radial, dev: (to ? -dev : dev) / 5, to, dme: v.d, lat: v.n.lat, lon: v.n.lon };
  }

  update(sys, air) {
    this.rx.nav1 = this.receiver(sys.sw.nav1.act, sys.sw.nav1.crs, air);
    this.rx.nav2 = this.receiver(sys.sw.nav2.act, sys.sw.nav2.crs, air);
    this.updateLnav(air);
  }

  // ---------------- flight plan ----------------
  setPlan(legs, meta = {}) {
    this.plan = { ...this.plan, ...meta, legs, active: Math.min(1, legs.length - 1) };
  }
  directTo(i) { if (i >= 0 && i < this.plan.legs.length) this.plan.active = i; this.plan.direct = true; }
  updateLnav(air) {
    const P = this.plan, L = P.legs;
    if (!L.length || P.active >= L.length) { this.lnav.valid = false; return; }
    const to = L[P.active];
    const from = P.active > 0 && !P.direct ? L[P.active - 1] : null;
    const dist = distNm(air.lat, air.lon, to.lat, to.lon);
    const brgTo = bearing(air.lat, air.lon, to.lat, to.lon);
    let dtk = brgTo, xtk = 0;
    if (from) {
      const legCrs = bearing(from.lat, from.lon, to.lat, to.lon);
      const d13 = distNm(from.lat, from.lon, air.lat, air.lon) / 3440.065;
      const b13 = bearing(from.lat, from.lon, air.lat, air.lon) * D2R;
      xtk = Math.asin(Math.sin(d13) * Math.sin(b13 - legCrs * D2R)) * 3440.065; // nm, + right of course
      dtk = wrap360(bearing(air.lat, air.lon, to.lat, to.lon) + 0 * xtk);
      dtk = legCrs; // course along the leg; correction applied by the guidance law
      const legDist = distNm(from.lat, from.lon, to.lat, to.lon);
      if (legDist < 0.1) dtk = brgTo;
    }
    // sequencing: turn anticipation
    const next = L[P.active + 1];
    let turn = 0;
    if (next) turn = Math.abs(wrap180(bearing(to.lat, to.lon, next.lat, next.lon) - dtk));
    const gsMs = Math.max(60, air.gs || 140) * 0.5144;
    const radius = gsMs * gsMs / (9.81 * Math.tan(25 * D2R)) / NM;
    const anticip = Math.min(8, radius * Math.tan(Math.min(150, turn) * D2R / 2));
    const passed = Math.abs(wrap180(brgTo - dtk)) > 100 && dist < 3;
    if ((dist < Math.max(0.25, anticip) || passed) && P.active < L.length - 1) { P.active++; P.direct = false; }
    this.lnav = { valid: true, dtk, xtk, dist, wp: to, brgTo, next: L[P.active + 1] || null };
  }
  // total remaining distance along the plan
  remaining(air) {
    const P = this.plan, L = P.legs; if (!L.length) return 0;
    let d = distNm(air.lat, air.lon, L[P.active].lat, L[P.active].lon);
    for (let i = P.active; i < L.length - 1; i++) d += distNm(L[i].lat, L[i].lon, L[i + 1].lat, L[i + 1].lon);
    return d;
  }
}
