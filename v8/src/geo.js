// WGS-84 geodesy and the local render/physics frame.
// three.js world axes: x = East, y = Up, z = South (so -z is North). Heading 0 = north.
import * as THREE from 'three';

export const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), B = A * (1 - F);
export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const FT = 0.3048, NM = 1852, KT = NM / 3600, FPM = FT / 60;
export const G0 = 9.80665;

export function ecef(lat, lon, h = 0, out = [0, 0, 0]) {
  const s = Math.sin(lat * D2R), c = Math.cos(lat * D2R);
  const N = A / Math.sqrt(1 - E2 * s * s);
  out[0] = (N + h) * c * Math.cos(lon * D2R);
  out[1] = (N + h) * c * Math.sin(lon * D2R);
  out[2] = (N * (1 - E2) + h) * s;
  return out;
}

export function geodetic(x, y, z) {
  // Bowring's method, two iterations: sub-millimetre
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  let lat = Math.atan2(z, p * (1 - E2));
  for (let i = 0; i < 3; i++) {
    const s = Math.sin(lat);
    const N = A / Math.sqrt(1 - E2 * s * s);
    lat = Math.atan2(z + E2 * N * s, p);
  }
  const s = Math.sin(lat), c = Math.cos(lat);
  const N = A / Math.sqrt(1 - E2 * s * s);
  const h = Math.abs(c) > 1e-6 ? p / c - N : Math.abs(z) / Math.abs(s) - N * (1 - E2);
  return { lat: lat * R2D, lon: lon * R2D, h };
}

// rows of the matrix taking ECEF deltas into three-coords at (lat, lon): [east; up; -north]
export function threeBasis(lat, lon) {
  const sl = Math.sin(lat * D2R), cl = Math.cos(lat * D2R), so = Math.sin(lon * D2R), co = Math.cos(lon * D2R);
  return [
    [-so, co, 0],                       // x = east
    [cl * co, cl * so, sl],             // y = up
    [sl * co, sl * so, -cl],            // z = south = -north
  ];
}

// A tangent frame anchored at (lat, lon, 0). Converts between geodetic and local three coords.
export class Frame {
  constructor(lat, lon) { this.set(lat, lon); }
  set(lat, lon) {
    this.lat = lat; this.lon = lon;
    this.o = ecef(lat, lon, 0);
    this.M = threeBasis(lat, lon);
    return this;
  }
  // geodetic -> local Vector3
  toLocal(lat, lon, h = 0, out = new THREE.Vector3()) {
    const p = ecef(lat, lon, h, _t);
    return this.ecefToLocal(p, out);
  }
  ecefToLocal(p, out = new THREE.Vector3()) {
    const dx = p[0] - this.o[0], dy = p[1] - this.o[1], dz = p[2] - this.o[2];
    const M = this.M;
    return out.set(M[0][0] * dx + M[0][1] * dy + M[0][2] * dz, M[1][0] * dx + M[1][1] * dy + M[1][2] * dz, M[2][0] * dx + M[2][1] * dy + M[2][2] * dz);
  }
  localToEcef(v, out = [0, 0, 0]) {
    const M = this.M;
    out[0] = this.o[0] + M[0][0] * v.x + M[1][0] * v.y + M[2][0] * v.z;
    out[1] = this.o[1] + M[0][1] * v.x + M[1][1] * v.y + M[2][1] * v.z;
    out[2] = this.o[2] + M[0][2] * v.x + M[1][2] * v.y + M[2][2] * v.z;
    return out;
  }
  toGeo(v) { const p = this.localToEcef(v, _t); return geodetic(p[0], p[1], p[2]); }
  // rotation taking vectors expressed in the tangent frame at (lat, lon) into this frame
  quatFrom(lat, lon, out = new THREE.Quaternion()) {
    const T = threeBasis(lat, lon), M = this.M;
    // R = M * T^T
    const r = (i, j) => M[i][0] * T[j][0] + M[i][1] * T[j][1] + M[i][2] * T[j][2];
    _m.set(r(0, 0), r(0, 1), r(0, 2), 0, r(1, 0), r(1, 1), r(1, 2), 0, r(2, 0), r(2, 1), r(2, 2), 0, 0, 0, 0, 1);
    return out.setFromRotationMatrix(_m);
  }
  // local "up" unit vector at a local position
  upAt(v, out = new THREE.Vector3()) {
    const g = this.toGeo(v);
    const T = threeBasis(g.lat, g.lon), M = this.M;
    // up in ECEF is T[1]; express in this frame
    return out.set(
      M[0][0] * T[1][0] + M[0][1] * T[1][1] + M[0][2] * T[1][2],
      M[1][0] * T[1][0] + M[1][1] * T[1][1] + M[1][2] * T[1][2],
      M[2][0] * T[1][0] + M[2][1] * T[1][1] + M[2][2] * T[1][2]);
  }
}
const _t = [0, 0, 0];
const _m = new THREE.Matrix4();

export function distNm(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * D2R, dLon = (lon2 - lon1) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2 - lon1) * D2R) * Math.cos(lat2 * D2R);
  const x = Math.cos(lat1 * D2R) * Math.sin(lat2 * D2R) - Math.sin(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.cos((lon2 - lon1) * D2R);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}
export function destination(lat, lon, brgDeg, distNmVal) {
  const d = distNmVal / 3440.065, b = brgDeg * D2R, p1 = lat * D2R, l1 = lon * D2R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * R2D, lon: ((l2 * R2D + 540) % 360) - 180 };
}
export const wrap360 = a => ((a % 360) + 360) % 360;
export const wrap180 = a => ((a + 540) % 360) - 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

// Web-Mercator tile helpers
export function lonToTileX(lon, z) { return (lon + 180) / 360 * (1 << z); }
export function latToTileY(lat, z) { const r = lat * D2R; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * (1 << z); }
export function tileXToLon(x, z) { return x / (1 << z) * 360 - 180; }
export function tileYToLat(y, z) { const n = Math.PI - 2 * Math.PI * y / (1 << z); return R2D * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); }

// phonetic alphabet & number readouts for radio phraseology
export const PHONETIC = { A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
