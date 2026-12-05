// ISA atmosphere, weather state (wind, temperature, QNH, visibility, clouds), air-data conversions.
import { FT, KT, D2R, clamp, smooth } from './geo.js';

export const P0 = 101325, T0 = 288.15, RHO0 = 1.225, L = 0.0065, Rg = 287.053, GAM = 1.4, A0 = 340.294;

// pressure altitude (m) -> static pressure (Pa)
export function pressureAt(hp) {
  if (hp < 11000) return P0 * Math.pow(1 - L * hp / T0, 5.25588);
  return 22632.06 * Math.exp(-(hp - 11000) / 6341.62);
}
export function pressureAltitude(p) {
  if (p > 22632.06) return T0 / L * (1 - Math.pow(p / P0, 1 / 5.25588));
  return 11000 - 6341.62 * Math.log(p / 22632.06);
}
export function isaTemp(hp) { return hp < 11000 ? T0 - L * hp : 216.65; }

// Calibrated airspeed from impact pressure (subsonic)
export function casFromQc(qc) { return A0 * Math.sqrt(5 * (Math.pow(qc / P0 + 1, 2 / 7) - 1)); }
export function qcFromCas(cas) { return P0 * (Math.pow(1 + 0.2 * (cas / A0) ** 2, 3.5) - 1); }
export function machFromQc(qc, p) { return Math.sqrt(5 * (Math.pow(qc / p + 1, 2 / 7) - 1)); }

export class Weather {
  constructor() {
    this.qnhHpa = 1013.25;      // sea-level pressure setting
    this.oatSl = 15;            // °C at the reference airport surface (ISA deviation is derived)
    this.windDir = 270;         // degrees TRUE the wind blows FROM, at the surface
    this.windKt = 0;
    this.gustKt = 0;
    this.visM = 20000;
    this.clouds = [];           // {cover:'FEW|SCT|BKN|OVC', baseFt AGL}
    this.turb = 0;              // 0..1
    this.precip = '';           // '', 'RA', 'SN'
    this.metar = null;          // raw text if from a real observation
    this.source = 'preset';
    this.refElevM = 0;
    this._t = 0; this._g = [0, 0, 0]; this._gs = 0;
  }
  get isaDev() { return this.oatSl - (15 - 0.0065 * this.refElevM); }
  // ambient state at geometric altitude h (m MSL)
  ambient(h) {
    // pressure field shifted by QNH: pressure altitude = h + (1013.25 - QNH) * ~8.43 m/hPa (approx 27 ft per hPa)
    const hp = h + (1013.25 - this.qnhHpa) * 8.43;
    const p = pressureAt(Math.max(-500, hp));
    const T = isaTemp(Math.max(-500, hp)) + this.isaDev;
    const rho = p / (Rg * T);
    return { p, T, rho, a: Math.sqrt(GAM * Rg * T), hp };
  }
  // wind vector (m/s, in local three coords: x east, z south) — direction the air moves TO
  wind(hAgl, hMsl, dt, out) {
    // log-law surface profile; veers ~30° and strengthens with height
    const z0 = 0.05, href = 10;
    const prof = hAgl > 0.5 ? Math.log(Math.max(hAgl, 0.5) / z0) / Math.log(href / z0) : 0.4;
    let spd = this.windKt * KT * clamp(prof, 0.3, 1.0);
    const up = smooth(300, 3000, hAgl);
    spd += up * (this.windKt * KT * 0.8 + 12 * smooth(0, 10000, hMsl) * (this.windKt > 0 ? 1 : 0.3));
    const dir = this.windDir + 25 * up;
    const to = (dir + 180) * D2R;
    out.x = Math.sin(to) * spd; out.y = 0; out.z = -Math.cos(to) * spd;
    // gusts and turbulence: low-pass filtered noise
    if (dt > 0) {
      this._t += dt;
      const sig = (this.turb * 3.2 + (this.gustKt > this.windKt ? (this.gustKt - this.windKt) * KT * 0.45 : 0)) * (hAgl < 600 ? 1 : 0.6);
      const k = Math.min(1, dt / 1.6);
      for (let i = 0; i < 3; i++) this._g[i] += ((Math.random() * 2 - 1) * sig * 2.4 - this._g[i]) * k;
    }
    const damp = clamp(hAgl / 15, 0.15, 1);
    out.x += this._g[0] * damp; out.y += this._g[1] * 0.5 * damp; out.z += this._g[2] * damp;
    return out;
  }
  // altimeter: indicated altitude (ft) for a static pressure p and Kollsman setting (hPa)
  static indicatedAlt(p, settingHpa) {
    return (1 - Math.pow(p / (settingHpa * 100), 0.190263)) * 145442.16;
  }
  ceilingFt() {
    const c = this.clouds.filter(c => c.cover === 'BKN' || c.cover === 'OVC').sort((a, b) => a.baseFt - b.baseFt)[0];
    return c ? c.baseFt : null;
  }
  flightCategory() {
    const c = this.ceilingFt() ?? 99999, v = this.visM / 1609.34;
    if (c < 500 || v < 1) return 'LIFR';
    if (c < 1000 || v < 3) return 'IFR';
    if (c <= 3000 || v <= 5) return 'MVFR';
    return 'VFR';
  }
  inHg() { return this.qnhHpa / 33.8639; }
}

export const PRESETS = {
  calm: { name: '晴朗无风 CAVOK', windKt: 0, gustKt: 0, visM: 30000, clouds: [], turb: 0, qnhHpa: 1013.25, oatSl: 15 },
  breezy: { name: '轻风少云', windKt: 12, gustKt: 0, visM: 16000, clouds: [{ cover: 'FEW', baseFt: 4500 }, { cover: 'SCT', baseFt: 9000 }], turb: 0.15, qnhHpa: 1018, oatSl: 18 },
  gusty: { name: '大风侧风', windKt: 22, gustKt: 34, visM: 12000, clouds: [{ cover: 'SCT', baseFt: 3500 }, { cover: 'BKN', baseFt: 7000 }], turb: 0.45, qnhHpa: 1004, oatSl: 11 },
  ifr: { name: '低云 IFR (需仪表进近)', windKt: 8, gustKt: 0, visM: 2400, clouds: [{ cover: 'BKN', baseFt: 600 }, { cover: 'OVC', baseFt: 1500 }], turb: 0.1, qnhHpa: 1009, oatSl: 9, precip: 'RA' },
  cat2: { name: '大雾 CAT II (RVR 400 m)', windKt: 3, gustKt: 0, visM: 400, clouds: [{ cover: 'OVC', baseFt: 150 }], turb: 0, qnhHpa: 1021, oatSl: 6 },
  storm: { name: '雷雨颠簸', windKt: 18, gustKt: 38, visM: 5000, clouds: [{ cover: 'BKN', baseFt: 2500 }, { cover: 'OVC', baseFt: 6000 }], turb: 0.8, qnhHpa: 998, oatSl: 24, precip: 'RA' },
};

// Parse a METAR text (FAA/ICAO) into weather fields; returns null on failure.
export function parseMetar(raw) {
  if (!raw) return null;
  const out = { clouds: [], precip: '', metar: raw };
  const t = raw.split(/\s+/);
  for (const w of t) {
    let m;
    if ((m = w.match(/^(\d{3}|VRB)(\d{2,3})(G(\d{2,3}))?KT$/))) { out.windDir = m[1] === 'VRB' ? 0 : +m[1]; out.windKt = +m[2]; out.gustKt = m[4] ? +m[4] : 0; }
    else if ((m = w.match(/^(\d+)?\s*(\d\/\d)?SM$/)) || (m = w.match(/^M?(\d+)SM$/))) { out.visM = Math.min(16093, (+m[1] || 0) * 1609.34); }
    else if ((m = w.match(/^(\d\/\d)SM$/))) { const [a, b] = m[1].split('/'); out.visM = a / b * 1609.34; }
    else if ((m = w.match(/^(FEW|SCT|BKN|OVC)(\d{3})/))) out.clouds.push({ cover: m[1], baseFt: +m[2] * 100 });
    else if ((m = w.match(/^VV(\d{3})$/))) out.clouds.push({ cover: 'OVC', baseFt: +m[1] * 100 });
    else if ((m = w.match(/^(M?\d{2})\/(M?\d{2})?$/))) out.oatSl = parseInt(m[1].replace('M', '-'), 10);
    else if ((m = w.match(/^A(\d{4})$/))) out.qnhHpa = +m[1] / 100 * 33.8639;
    else if ((m = w.match(/^Q(\d{4})$/))) out.qnhHpa = +m[1];
    else if (/^(-|\+)?(RA|SN|DZ|TSRA|SHRA)/.test(w)) out.precip = w.includes('SN') ? 'SN' : 'RA';
    else if (w === 'CAVOK') out.visM = 20000;
  }
  if (/(\s|^)(\d)\s(\d\/\d)SM/.test(raw)) { const m = raw.match(/(\s|^)(\d)\s(\d)\/(\d)SM/); out.visM = (+m[2] + m[3] / m[4]) * 1609.34; }
  out.turb = clamp(((out.gustKt || 0) - (out.windKt || 0)) / 25 + (out.windKt || 0) / 60, 0, 0.8);
  return out;
}
