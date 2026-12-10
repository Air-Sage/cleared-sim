// AI traffic: fictional-airline A320s / 737s that fly ILS arrivals, roll out, taxi to gates, push back,
// taxi out, hold short, line up and depart, all on the airport's real runways and taxiway graph.
// Motion is kinematic (no flight model) but follows real speeds, 3° glide paths and taxi speeds.
import * as THREE from 'three';
import { AirlinerModel } from '../render/airliner.js';
import { TYPES } from '../aircraft/types.js';
import { clamp, wrap360, wrap180, D2R, R2D, FT, KT, NM } from '../geo.js';
import { sayCall } from './phrase.js';

const LIVS = ['BAYLINE', 'PINEWOOD', 'SUNMESA', 'BAYLINE', 'PINEWOOD', 'LUMEN'];
const CALL = { BAYLINE: 'BAYLINE', PINEWOOD: 'PINEWOOD', SUNMESA: 'SUN MESA', LUMEN: 'LUMEN' };
const ICAO = { BAYLINE: 'BYL', PINEWOOD: 'PWD', SUNMESA: 'SMX', LUMEN: 'LMN' };
const GA = Math.tan(3 * D2R);

export class Traffic {
  constructor(atc) {
    this.atc = atc; this.g = atc.g; this.apt = atc.apt; this.graph = atc.graph;
    this.list = []; this.pool = []; this.nextId = 1;
    this.arrT = 30; this.depT = 90; this.geoT = 0;
    this.maxN = 8;
    this.usedCalls = new Set([atc.g?.ac?.callsign || 'LUMEN 217']);
    this.manual = false;  // the player acts as controller (no automatic clearances)
  }

  // --------------------------------------------------------------- runways used by AI
  setup() {
    const atc = this.atc, E = atc.rwyEnd, apt = this.apt;
    // parallel runway (same direction within 10°) for AI arrivals if there is one, else the player's
    const par = [...apt.ends.values()].filter(e => e !== E && Math.abs(wrap180(e.hdg - E.hdg)) < 10 && e.rw !== E.rw);
    par.sort((a, b) => (b.ils ? 1 : 0) - (a.ils ? 1 : 0) || b.rw.lenFt - a.rw.lenFt);
    this.arrEnd = par[0] || E;
    this.depEnd = par[1] || (par[0] ? E : E);
    if (par[0] && !par[1]) { this.arrEnd = par[0]; this.depEnd = par[0]; }
    this.sharedWithPlayer = this.arrEnd === E || this.depEnd === E;
    this.gates = apt.osm.stands.filter(s => s.kind === 'gate' && s.ref && !s.blocked);
    if (this.gates.length < 6) this.gates = apt.osm.stands.filter(s => !s.blocked);
    this.busyGates = new Set([this.g.spawnInfo?.stand]);
  }
  populate() {
    this.setup();
    const n = Math.min(4, Math.floor(this.gates.length / 6));
    for (let i = 0; i < n; i++) { const a = this.spawnParked(); if (a && i === 0) { a.t = 20 + Math.random() * 40; } }
    this.spawnArrival(7.5 * NM);
    if (!this.sharedWithPlayer || this.g.spawnInfo?.kind === 'gate') this.spawnArrival(13 * NM);
    const d = this.spawnParked(); if (d) { d.t = 5; }
  }

  newCall(liv) {
    for (let k = 0; k < 50; k++) { const c = CALL[liv] + ' ' + (100 + Math.floor(Math.random() * 899)); if (!this.usedCalls.has(c)) { this.usedCalls.add(c); return c; } }
    return CALL[liv] + ' ' + this.nextId;
  }
  make(phase) {
    if (this.list.length >= this.maxN) return null;
    const liv = LIVS[Math.floor(Math.random() * LIVS.length)], type = Math.random() < 0.5 ? 'A320' : 'B738';
    const call = this.newCall(liv);
    const reg = 'N' + (200 + Math.floor(Math.random() * 700)) + ICAO[liv].slice(0, 2);
    let model = null;
    const pi = this.pool.findIndex(p => p.typeKey === type && p.liv === liv);
    if (pi >= 0) { model = this.pool.splice(pi, 1)[0].model; }
    else { model = new AirlinerModel(type, TYPES[type], liv, reg); model.group.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } }); }
    this.g.scene.add(model.group);
    const a = { id: this.nextId++, call, spoken: sayCall(call), code: ICAO[liv] + call.split(' ').pop(), liv, type, T: TYPES[type], model, phase,
      e: 0, n: 0, alt: 0, hdg: 0, pitch: 0, bank: 0, spd: 0, vs: 0, gear: 1, flap: 0, t: 0, cleared: {}, squawk: String(1000 + Math.floor(Math.random() * 6777)).replace(/[89]/g, '7'), hist: [], geo: null, altFt: 0, eng: phase !== 'parked' };
    a.cgH = -a.T.gear.left[1] - 0.26;
    this.list.push(a);
    return a;
  }
  remove(a) {
    this.g.scene.remove(a.model.group);
    this.pool.push({ typeKey: a.type, liv: a.liv, model: a.model });
    this.list = this.list.filter(x => x !== a);
    if (a.gate) this.busyGates.delete(a.gate.ref);
    this.usedCalls.delete(a.call);
    if (this.atc.selected === a) this.atc.selected = null;
  }

  // --------------------------------------------------------------- spawners
  freeGate() {
    const free = this.gates.filter(s => !this.busyGates.has(s.ref));
    if (!free.length) return null;
    const s = free[Math.floor(Math.random() * free.length)];
    this.busyGates.add(s.ref);
    return { ...s, hdg: standHeading(this.apt, s) };
  }
  spawnParked() {
    const gt = this.freeGate(); if (!gt) return null;
    const a = this.make('parked'); if (!a) { this.busyGates.delete(gt.ref); return null; }
    a.gate = gt; a.e = gt.p[0]; a.n = gt.p[1]; a.hdg = gt.hdg; a.alt = this.ground(a); a.t = 120 + Math.random() * 400; a.eng = false;
    // shift so the nose sits at the stand point
    const back = this.noseOffset(a); a.e -= Math.sin(a.hdg * D2R) * back; a.n -= Math.cos(a.hdg * D2R) * back;
    return a;
  }
  spawnArrival(sM) {
    const E = this.arrEnd; if (!E) return null;
    const a = this.make('final'); if (!a) return null;
    a.rwy = E; a.s = sM; a.spd = (sM > 8 * NM ? 180 : 160) * KT; a.gear = sM < 9 * NM ? 1 : 0; a.flap = sM < 9 * NM ? 1 : 0.4;
    this.placeOnFinal(a, 0);
    this.atc.aiCall?.(a, 'arrival');
    return a;
  }
  // the player is on the ground close to this aircraft (don't push back into them)
  playerNear(a, m) { const p = this.atc.playerEN; return !!p && (this.atc.playerAgl ?? 99) < 6 && Math.hypot(p[0] - a.e, p[1] - a.n) < m; }
  noseOffset() { return 9; } // CG this far behind the stand stop point (same as the player's spawn)
  ground(a) { return this.apt.planeAt(a.e, a.n) + a.cgH; }

  // --------------------------------------------------------------- helpers
  rwyDir(E) { return [Math.sin(E.hdg * D2R), Math.cos(E.hdg * D2R)]; }
  placeOnFinal(a) {
    const E = a.rwy, d = this.rwyDir(E), thrH = (E.tdzeFt ?? E.elevFt ?? this.apt.elevFt) * FT;
    a.e = E.thr[0] - d[0] * a.s; a.n = E.thr[1] - d[1] * a.s; a.hdg = E.hdg;
    const h = Math.max(15, a.s * GA + 15);
    a.alt = thrH + h; a.vs = -a.spd * GA; a.pitch = 2.5; a.bank = 0;
  }
  runwayBusy(E, except) {
    // something on (or about to enter) the runway: AI on it, or the player on it
    const r = this.graph.rwys.find(x => x.ends.includes(E));
    for (const a of this.list) {
      if (a === except) continue;
      if (['lineup', 'takeoff', 'flare', 'rollout'].includes(a.phase) && (a.rwy?.rw === E.rw)) return a.call;
      if (a.phase === 'takeoff' && a.alt - this.apt.elevM < 150 && a.rwy?.rw === E.rw) return a.call;
    }
    const p = this.atc.playerEN;
    if (p && r && this.graph.runwayAt(p[0], p[1], 8) === r && (this.atc.playerAgl ?? 0) < 60) return this.atc.g?.ac?.callsign || 'LUMEN 217';
    return null;
  }
  arrivalWithin(E, distM) {
    for (const a of this.list) if (a.phase === 'final' && a.rwy?.rw === E.rw && a.s < distM) return a;
    const pl = this.atc.playerFinal;
    if (pl && pl.end?.rw === E.rw && pl.s < distM && pl.s > -300) return { call: this.atc.g?.ac?.callsign || 'LUMEN 217' };
    return null;
  }
  setPath(a, pts, startS = 0) {
    let len = 0; const cum = [0];
    for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(len); }
    a.path = { pts, cum, len, s: startS };
  }
  pathPoint(path, s) {
    const { pts, cum } = path; let i = 1; while (i < pts.length - 1 && cum[i] < s) i++;
    const A = pts[i - 1], B = pts[i], t = clamp((s - cum[i - 1]) / Math.max(0.01, cum[i] - cum[i - 1]), 0, 1);
    return { e: A[0] + (B[0] - A[0]) * t, n: A[1] + (B[1] - A[1]) * t, hdg: wrap360(Math.atan2(B[0] - A[0], B[1] - A[1]) * R2D), i };
  }
  // speed limit ahead from the sharpest turn within the next 60 m
  turnSpeed(path, s) {
    const h0 = this.pathPoint(path, s).hdg; let worst = 0;
    for (let d = 10; d <= 60; d += 10) { const h = this.pathPoint(path, Math.min(path.len, s + d)).hdg; worst = Math.max(worst, Math.abs(wrap180(h - h0))); }
    return (worst > 60 ? 7 : worst > 30 ? 10 : worst > 12 ? 14 : 18) * KT;
  }
  followPath(a, dt, vMax) {
    const P = a.path;
    const remain = P.len - P.s;
    const vt = Math.min(vMax, this.turnSpeed(P, P.s), Math.sqrt(Math.max(0, 2 * 0.6 * (remain - 2))) + 0.3);
    a.spd += clamp(vt - a.spd, -1.2 * dt, 0.6 * dt);
    if (a.hold) a.spd = Math.max(0, a.spd - 2 * dt);
    P.s = Math.min(P.len, P.s + a.spd * dt);
    // steer toward a point ahead (gives smooth turns at nodes)
    const look = this.pathPoint(P, Math.min(P.len, P.s + 9));
    const here = this.pathPoint(P, P.s);
    a.e = here.e; a.n = here.n;
    const want = Math.hypot(look.e - a.e, look.n - a.n) > 0.5 ? wrap360(Math.atan2(look.e - a.e, look.n - a.n) * R2D) : a.hdg;
    a.hdg = wrap360(a.hdg + clamp(wrap180(want - a.hdg), -25 * dt, 25 * dt));
    a.alt = this.ground(a); a.pitch = 0; a.bank = 0;
    return P.s >= P.len - 0.5;
  }

  // --------------------------------------------------------------- per-frame update
  update(dt) {
    if (!this.arrEnd) this.setup();
    const atc = this.atc;
    // scheduling
    this.arrT -= dt; this.depT -= dt;
    const arrivals = this.list.filter(a => a.phase === 'final');
    const lastArr = arrivals.reduce((m, a) => Math.max(m, a.s), 0);
    const playerOnArrRwy = atc.playerFinal && atc.playerFinal.end?.rw === this.arrEnd.rw && atc.playerFinal.s < 16 * NM && atc.playerFinal.s > -2000;
    if (this.arrT < 0 && arrivals.length < 2 && lastArr < 9 * NM && !playerOnArrRwy) { this.spawnArrival(14 * NM); this.arrT = 150 + Math.random() * 120; }
    if (this.depT < 0) {
      const parked = this.list.filter(a => a.phase === 'parked' && a.t <= 0);
      if (this.list.filter(a => a.phase === 'parked').length < 3) this.spawnParked();
      this.depT = 60 + Math.random() * 60;
      void parked;
    }
    for (const a of [...this.list]) this.step(a, dt);
    // geodetic positions for TCAS / radar (2 Hz)
    this.geoT -= dt;
    if (this.geoT < 0) {
      this.geoT = 0.5;
      for (const a of this.list) {
        a.geo = this.apt.geoOf(a.e, a.n, a.alt - this.apt.planeAt(a.e, a.n));
        a.altFt = a.alt / FT; a.gsKt = a.spd / KT;
        a.hist.unshift([a.e, a.n]); if (a.hist.length > 8) a.hist.pop();
      }
    }
  }

  step(a, dt) {
    const atc = this.atc, apt = this.apt;
    a.t -= dt;
    switch (a.phase) {
      case 'parked':
        a.spd = 0;
        if (a.t <= 0 && !this.playerNear(a, 130) && this.list.filter(x => x.phase === 'pushback' || x.phase === 'taxi-out' || x.phase === 'hold' || x.phase === 'lineup').length < 2) this.beginPush(a);
        break;
      case 'pushback': {
        a.eng = true;
        const done = this.followPathRev(a, dt);
        if (done) { a.phase = 'start'; a.t = 25 + Math.random() * 20; a.spd = 0; }
        break;
      }
      case 'start':
        if (a.t <= 0) this.beginTaxiOut(a);
        break;
      case 'taxi-out': {
        const crossing = this.crossingAhead(a);
        a.hold = !!crossing || this.conflictAhead(a);
        const done = this.followPath(a, dt, 18 * KT);
        if (done) { a.phase = 'hold'; a.spd = 0; a.t = 5; atc.aiCall?.(a, 'ready'); }
        break;
      }
      case 'hold':
        a.spd = 0;
        if (!this.manual && a.t <= 0) {
          const busy = this.runwayBusy(a.rwy, a), arr = this.arrivalWithin(a.rwy, 4.5 * NM);
          if (!busy && !arr) { atc.aiClear?.(a, 'takeoff'); }
          else if (!busy && arr && !a.cleared.lineup && this.arrivalWithin(a.rwy, 7 * NM) == null) { atc.aiClear?.(a, 'lineup'); }
          a.t = 6;
        }
        if (a.cleared.lineup || a.cleared.takeoff) this.beginLineup(a);
        break;
      case 'lineup': {
        const done = this.followPath(a, dt, 10 * KT);
        if (done) { a.spd = 0; if (a.cleared.takeoff) { a.phase = 'takeoff'; a.t = 0; } }
        else if (a.cleared.takeoff && a.path.len - a.path.s < 3) { a.phase = 'takeoff'; }
        if (!this.manual && a.cleared.lineup && !a.cleared.takeoff && done && a.t <= 0) {
          a.t = 5;
          if (!this.runwayBusy(a.rwy, a) && !this.arrivalWithin(a.rwy, 3 * NM)) atc.aiClear?.(a, 'takeoff');
        }
        break;
      }
      case 'takeoff': this.flyTakeoff(a, dt); break;
      case 'climb': this.flyClimb(a, dt); break;
      case 'final': this.flyFinal(a, dt); break;
      case 'flare': this.flyFlare(a, dt); break;
      case 'rollout': this.flyRollout(a, dt); break;
      case 'taxi-in': {
        a.hold = this.conflictAhead(a) || !!this.crossingAhead(a);
        const done = this.followPath(a, dt, 16 * KT);
        if (done) { a.phase = 'parked'; a.spd = 0; a.eng = false; a.t = 300 + Math.random() * 400; a.hdg = a.gate.hdg; }
        break;
      }
      case 'goaround': {
        a.spd += clamp(190 * KT - a.spd, -1, 1.5) * dt; a.pitch += clamp(12 - a.pitch, -3 * dt, 3 * dt);
        a.vs += clamp(2000 * FT / 60 - a.vs, -3 * dt, 3 * dt);
        a.alt += a.vs * dt; this.advance(a, dt); a.gear = Math.max(0, a.gear - dt / 8);
        if (a.alt - apt.elevM > 2500 * FT) a.vs = 0;
        if (Math.hypot(a.e, a.n) > 9 * NM) this.remove(a);
        break;
      }
    }
  }
  advance(a, dt) { a.e += Math.sin(a.hdg * D2R) * a.spd * dt; a.n += Math.cos(a.hdg * D2R) * a.spd * dt; }

  flyFinal(a, dt) {
    const atc = this.atc;
    const vapp = (a.type === 'A320' ? 136 : 142) * KT;
    const tgt = a.s > 8 * NM ? 180 * KT : a.s > 5 * NM ? 160 * KT : vapp;
    a.spd += clamp(tgt - a.spd, -0.9 * dt, 0.5 * dt);
    a.s -= a.spd * dt;
    if (a.s < 10 * NM) a.gear = Math.min(1, a.gear + dt / 10);
    a.flap = a.s < 5 * NM ? 1 : a.s < 10 * NM ? 0.6 : 0.3;
    this.placeOnFinal(a);
    if (!a.cleared.land && !this.manual && a.s < 6 * NM && !a.asked) {
      const busy = this.runwayBusy(a.rwy, a);
      if (!busy) atc.aiClear?.(a, 'land'); else if (a.s < 4 * NM && !a.toldContinue) { a.toldContinue = true; atc.aiClear?.(a, 'continue', busy); }
    }
    if (a.s < 1.2 * NM && !a.cleared.land && a.toldContinue && !this.manual && !this.runwayBusy(a.rwy, a)) atc.aiClear?.(a, 'land');
    if (a.s < 0.6 * NM && (!a.cleared.land || this.runwayBusy(a.rwy, a))) { this.goAround(a, a.cleared.land ? '跑道被占用' : '未获着陆许可'); return; }
    if (a.s <= 0) { a.phase = 'flare'; a.fl = 0; }
  }
  goAround(a, why) {
    a.phase = 'goaround'; a.cleared = {}; a.vs = 4; this.atc.aiCall?.(a, 'goaround', why);
  }
  flyFlare(a, dt) {
    const E = a.rwy, d = this.rwyDir(E);
    a.s -= a.spd * dt; a.fl += dt;
    a.e = E.thr[0] - d[0] * a.s; a.n = E.thr[1] - d[1] * a.s;
    const gH = this.ground(a), h = a.alt - gH;
    a.alt -= (h * 0.3 + 0.45) * dt;           // exponential flare: ~2 ft/s at touchdown
    a.spd = Math.max(120 * KT, a.spd - 0.6 * dt);
    a.pitch += clamp(5.5 - a.pitch, -2 * dt, 2 * dt);
    if (a.alt <= gH + 0.02 || a.s < -900) { a.alt = gH; a.phase = 'rollout'; a.pitch = 4; }
  }
  flyRollout(a, dt) {
    const E = a.rwy, d = this.rwyDir(E);
    a.spd = Math.max(22 * KT, a.spd - 2.1 * dt);
    a.s -= a.spd * dt; a.e = E.thr[0] - d[0] * a.s; a.n = E.thr[1] - d[1] * a.s; a.hdg = E.hdg;
    a.alt = this.ground(a); a.pitch = Math.max(0, a.pitch - dt * 2);
    if (a.spd <= 23 * KT && !a.exitTried) {
      a.exitTried = true;
      const ex = this.findExit(a);
      if (ex) {
        const gt = this.freeGate();
        if (gt) {
          a.gate = gt;
          const tgtNode = this.graph.nearestNode(gt.p[0], gt.p[1], i => this.graph.onlyTaxiNode(i));
          const r = this.graph.route(ex.node, tgtNode, { avoidRwy: this.graph.rwys.find(x => x.ends.includes(E)) });
          if (r) {
            const back = this.noseOffset(a), standPt = [gt.p[0] - Math.sin(gt.hdg * D2R) * back, gt.p[1] - Math.cos(gt.hdg * D2R) * back];
            const pts = [[a.e, a.n], [a.e + d[0] * 25, a.n + d[1] * 25], ...r.pts, standPt];
            this.setPath(a, smoothPts(pts));
            a.phase = 'taxi-in'; this.atc.aiCall?.(a, 'vacated', ex.name);
            return;
          }
          this.busyGates.delete(gt.ref);
        }
      }
      a.exitTried = false;
    }
    if (a.s < -(E.rw.lenFt * FT) + 50) this.remove(a);
  }
  findExit(a) {
    const E = a.rwy, d = this.rwyDir(E), G = this.graph;
    let best = null;
    for (let i = 0; i < G.nodes.length; i++) {
      if (!G.adj[i].length || !G.onlyTaxiNode(i)) continue;
      const p = G.nodes[i], dx = p[0] - a.e, dy = p[1] - a.n;
      const along = dx * d[0] + dy * d[1], lat = Math.abs(-dx * d[1] + dy * d[0]);
      if (along < 40 || along > 350 || lat < 40 || lat > 140) continue;
      if (G.runwayAt(p[0], p[1], 5)) continue;
      const sc = along + lat;
      if (!best || sc < best.sc) best = { node: i, sc, name: G.name(G.adj[i][0].wi) };
    }
    return best;
  }
  beginPush(a) {
    const back = 45, hd = a.hdg * D2R;
    // tail turns toward the side with more taxilane room: pick the side whose end point is closer to the graph
    const p0 = [a.e, a.n], p1 = [a.e - Math.sin(hd) * back * 0.6, a.n - Math.cos(hd) * back * 0.6];
    let best = null;
    for (const s of [-1, 1]) {
      const h2 = hd + s * Math.PI / 2;
      const p2 = [p1[0] - Math.sin(h2) * back * 0.5, p1[1] - Math.cos(h2) * back * 0.5];
      const nn = this.graph.nearestNode(p2[0], p2[1]); const q = this.graph.nodes[nn];
      const dd = Math.hypot(q[0] - p2[0], q[1] - p2[1]);
      if (!best || dd < best.dd) best = { s, p2, dd };
    }
    const pts = [p0]; for (let k = 1; k <= 12; k++) { const t = k / 12; pts.push(bez(p0, [p0[0] - Math.sin(hd) * back * 0.8, p0[1] - Math.cos(hd) * back * 0.8], best.p2, t)); }
    this.setPath(a, pts); a.phase = 'pushback'; a.spd = 0; this.busyGates.delete(a.gate?.ref); a.gate = null;
    this.atc.aiCall?.(a, 'push');
  }
  followPathRev(a, dt) {
    const P = a.path;
    a.spd += clamp(1.4 - a.spd, -0.5 * dt, 0.4 * dt);
    P.s = Math.min(P.len, P.s + a.spd * dt);
    const here = this.pathPoint(P, P.s), back = this.pathPoint(P, Math.min(P.len, P.s + 6));
    a.e = here.e; a.n = here.n;
    const tailDir = wrap360(Math.atan2(back.e - a.e, back.n - a.n) * R2D);
    if (Math.hypot(back.e - a.e, back.n - a.n) > 0.5) a.hdg = wrap360(a.hdg + clamp(wrap180(tailDir + 180 - a.hdg), -8 * dt, 8 * dt));
    a.alt = this.ground(a);
    return P.s >= P.len - 0.3;
  }
  beginTaxiOut(a) {
    const E = this.depEnd, G = this.graph;
    const hold = G.holdFor(E, [a.e, a.n]); if (!hold) { this.remove(a); return; }
    const st = G.nearestNode(a.e, a.n, i => G.onlyTaxiNode(i));
    const r = G.route(st, hold.node, { avoidRwy: hold.rwy });
    if (!r) { this.remove(a); return; }
    a.rwy = E; a.holdPt = hold;
    this.setPath(a, smoothPts([[a.e, a.n], ...r.pts]));
    a.phase = 'taxi-out'; a.cleared = {};
    this.atc.aiCall?.(a, 'taxi', r.names.join(' '));
  }
  beginLineup(a) {
    if (a.phase !== 'hold') return;
    const E = a.rwy, d = this.rwyDir(E);
    const r = this.graph.rwys.find(x => x.ends.includes(E));
    // line-up point on the centreline abeam the hold (or the threshold if the hold is behind it)
    const along = Math.max(0, (a.e - E.thr[0]) * d[0] + (a.n - E.thr[1]) * d[1]);
    const c = [E.thr[0] + d[0] * (along + 40), E.thr[1] + d[1] * (along + 40)];
    const c2 = [c[0] + d[0] * 40, c[1] + d[1] * 40];
    this.setPath(a, smoothPts([[a.e, a.n], [(a.e + c[0]) / 2, (a.n + c[1]) / 2], c, c2]));
    a.phase = 'lineup'; a.s = -(along + 80); void r;
  }
  flyTakeoff(a, dt) {
    const E = a.rwy, d = this.rwyDir(E);
    const vr = (a.type === 'A320' ? 145 : 150) * KT;
    const onG = a.alt <= this.ground(a) + 0.05;
    a.spd += (onG ? 2.0 : 1.0) * dt;
    a.hdg += clamp(wrap180(E.hdg - a.hdg), -3 * dt, 3 * dt);
    this.advance(a, dt);
    if (a.spd > vr) { a.pitch = Math.min(15, a.pitch + 3 * dt); }
    if (a.pitch > 8) { a.vs = Math.min(2500 * FT / 60, a.vs + 4 * dt); }
    a.alt = Math.max(this.ground(a), a.alt + a.vs * dt);
    const agl = a.alt - this.apt.elevM;
    if (agl > 120) a.gear = Math.max(0, a.gear - dt / 9);
    a.flap = agl > 300 ? Math.max(0, a.flap - dt / 30) : 0.4;
    if (agl > 450) { a.phase = 'climb'; a.outHdg = wrap360(E.hdg + (Math.random() < 0.5 ? -1 : 1) * (30 + Math.random() * 50)); this.atc.aiCall?.(a, 'airborne'); }
    void d;
  }
  flyClimb(a, dt) {
    a.spd += clamp(250 * KT - a.spd, -1, 1.2) * dt;
    a.hdg = wrap360(a.hdg + clamp(wrap180(a.outHdg - a.hdg), -2.5 * dt, 2.5 * dt));
    a.bank = clamp(wrap180(a.outHdg - a.hdg) * 1.2, -25, 25);
    a.vs += clamp(2200 * FT / 60 - a.vs, -2 * dt, 2 * dt); a.pitch += clamp(10 - a.pitch, -dt, dt);
    a.alt += a.vs * dt; this.advance(a, dt); a.gear = Math.max(0, a.gear - dt / 9);
    if (Math.hypot(a.e, a.n) > 16 * NM || a.alt > 12000 * FT) this.remove(a);
  }
  // hold for a runway crossing in front of a taxiing AI if that runway is active
  crossingAhead(a) {
    const P = a.path; if (!P) return null;
    for (let d = 15; d < 70; d += 10) {
      const p = this.pathPoint(P, Math.min(P.len, P.s + d)), r = this.graph.runwayAt(p.e, p.n, 15);
      if (r && !this.graph.runwayAt(a.e, a.n, 15)) {
        const E = r.ends[0];
        if (this.runwayBusy(E, a) || this.arrivalWithin(E, 3 * NM) || this.arrivalWithin(r.ends[1], 3 * NM)) return r;
      }
    }
    return null;
  }
  // simple following distance on the taxiways (other AI and the player)
  conflictAhead(a) {
    const hd = a.hdg * D2R, fx = Math.sin(hd), fy = Math.cos(hd);
    const others = this.list.filter(o => o !== a && o.alt - this.ground(o) < 5).map(o => [o.e, o.n]);
    if (this.atc.playerEN && (this.atc.playerAgl ?? 99) < 5) others.push(this.atc.playerEN);
    for (const [e, n] of others) {
      const dx = e - a.e, dy = n - a.n, along = dx * fx + dy * fy, lat = Math.abs(-dx * fy + dy * fx);
      if (along > 5 && along < 70 && lat < 18) return true;
    }
    return false;
  }

  // --------------------------------------------------------------- rendering
  render(dt) {
    const apt = this.apt, g = this.g, cam = g.camera, night = g.env3d.night ?? 0;
    if (!apt.group) return;
    const scale = g.renderer.domElement.height / (2 * Math.tan(cam.fov * D2R / 2)) / g.renderer.getPixelRatio();
    const qApt = apt.group.quaternion;
    for (const a of this.list) {
      const m = a.model, grp = m.group;
      apt.group.localToWorld(apt.local(a.e, a.n, a.alt - apt.planeAt(a.e, a.n), grp.position));
      const dist = grp.position.distanceTo(cam.position);
      grp.visible = dist < 30000;
      if (!grp.visible) continue;
      _e.set(a.pitch * D2R, -a.hdg * D2R, -a.bank * D2R, 'YXZ');
      grp.quaternion.copy(qApt).multiply(_q.setFromEuler(_e));
      const onG = a.alt - this.ground(a) < 0.3;
      const airborne = !onG;
      const lights = { beacon: a.eng, nav: true, strobe: (['takeoff', 'climb', 'final', 'flare', 'rollout', 'goaround', 'lineup'].includes(a.phase)) ? 'ON' : 'OFF',
        landing: ['takeoff', 'final', 'flare', 'goaround', 'lineup'].includes(a.phase) || (airborne && a.alt < 3000), taxi: ['taxi-out', 'taxi-in', 'lineup'].includes(a.phase), turnoff: a.phase === 'rollout', logo: night > 0.3, wing: false };
      const fd = a.flap * (a.type === 'A320' ? 35 : 30);
      m.update({ elev: 0, ail: 0, rud: 0, ih: 2, flapDeg: fd, slatDeg: a.flap > 0.1 ? 22 : 0, spoilL: a.phase === 'rollout' ? 1 : 0, spoilR: a.phase === 'rollout' ? 1 : 0, gear: a.gear,
        strokes: onG ? [0.2, 0.26, 0.26] : [0, 0, 0], steer: 0, gs: a.spd, onGround: onG, n1: a.eng ? [a.phase === 'takeoff' ? 85 : 22, a.phase === 'takeoff' ? 85 : 22] : [0, 0], rev: [a.phase === 'rollout' && a.spd > 60 * KT ? 1 : 0, a.phase === 'rollout' && a.spd > 60 * KT ? 1 : 0], lights, night }, dt, scale);
    }
  }
  rebase() { /* positions are kept in airport coordinates; nothing to do */ }
  dispose() { for (const a of this.list) this.g.scene.remove(a.model.group); this.list = []; }
}

const _e = new THREE.Euler(), _q = new THREE.Quaternion();
function bez(p0, p1, p2, t) { const u = 1 - t; return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]; }
// round the corners of a polyline a little (taxiway fillets)
export function smoothPts(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const A = pts[i - 1], B = pts[i], C = pts[i + 1];
    const l1 = Math.hypot(B[0] - A[0], B[1] - A[1]), l2 = Math.hypot(C[0] - B[0], C[1] - B[1]);
    const r = Math.min(18, l1 * 0.45, l2 * 0.45);
    if (r < 2) { out.push(B); continue; }
    const p0 = [B[0] + (A[0] - B[0]) / l1 * r, B[1] + (A[1] - B[1]) / l1 * r], p2 = [B[0] + (C[0] - B[0]) / l2 * r, B[1] + (C[1] - B[1]) / l2 * r];
    for (let k = 0; k <= 4; k++) out.push(bez(p0, B, p2, k / 4));
  }
  out.push(pts[pts.length - 1]);
  // drop duplicates
  return out.filter((p, i) => i === 0 || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.05);
}
// nose of a parked aircraft points away from the nearest taxilane (same rule as the player's stand)
export function standHeading(apt, st) {
  if (st.hdg != null) return st.hdg;
  let best = null;
  for (const [a, b] of apt.osm.edges) {
    const A = apt.osm.nodes[a], B = apt.osm.nodes[b];
    const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
    const t = clamp(((st.p[0] - A[0]) * dx + (st.p[1] - A[1]) * dy) / l2, 0, 1);
    const p = [A[0] + dx * t, A[1] + dy * t], d = Math.hypot(st.p[0] - p[0], st.p[1] - p[1]);
    if (d > 12 && (!best || d < best.d)) best = { d, p };
  }
  return best ? wrap360(Math.atan2(st.p[0] - best.p[0], st.p[1] - best.p[1]) * R2D) : 0;
}
