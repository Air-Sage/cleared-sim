// Aircraft type data. Dimensions, weights, thrust and speed limits are published figures
// (manufacturer airport-planning documents, EASA/FAA type-certificate data sheets, FCOM limitation
// pages as reproduced in public training material). Aerodynamic coefficients are engineering
// estimates tuned so the model reproduces the published stall speeds, approach speeds,
// cruise drag (L/D ~ 16-17) and climb performance. They are NOT certified data.

const KG = 1, N = 1, M = 1;

export const TYPES = {
  A320: {
    icao: 'A320', name: 'Airbus A320-200', engineName: 'CFM56-5B4/P', maker: 'Airbus', fbw: true, seats: 180,
    family: 'airbus',
    dims: { span: 35.80, length: 37.57, height: 11.76, wingArea: 122.6, mac: 4.19, fuseDiam: 3.95, wheelbase: 12.64, track: 7.59 },
    mass: { oew: 42600, mzfw: 62500, mtow: 78000, mlw: 66000, maxFuel: 18730, paxKg: 84, bagKg: 15, cargoMax: 4000 },
    inertia: [1.25e6, 2.85e6, 3.95e6], // roll, pitch, yaw at 65 t (kg m^2)
    cg: { fwd: 0.17, aft: 0.40, mac0X: 0 }, // %MAC limits (fractions)
    engine: {
      count: 2, thrust: 120100, y: 5.75, z: -1.20, x: 2.6, // N, lateral arm, vertical arm (neg = below CG), forward of CG
      n1Idle: 19.5, n1Max: 88.5, n2Idle: 58.5, n2Max: 97.5, egtIdle: 395, egtMax: 865, ffIdle: 290, tsfc0: 0.0367, tsfcM: 0.0314, rev: 0.36,
      spoolUp: 2.6, spoolDn: 1.6,
    },
    apu: { name: 'APS 3200' },
    aero: {
      CLa: 5.35, CL0: 0.20, CD0: 0.0192, k: 0.040, mcrit: 0.775, xnp: 0.50, Cm0: 0.07,
      Cmq: -30, Cmad: -9, Cmde: 1.30, Cmih: 2.70, CLde: 0.30, CLq: 6,
      CYb: -0.85, CYdr: 0.17, Clb: -0.17, Clp: -0.50, Clr: 0.12, Clda: 0.135, Cldr: 0.009,
      Cnb: 0.14, Cnp: -0.05, Cnr: -0.30, Cnda: -0.006, Cndr: -0.105,
      gearCD: 0.018, gearCm: 0.012, spoilCD: 0.060, spoilCL: -0.38, spoilRoll: 0.06,
    },
    // lever detents: name, slat deg, flap deg, dCL0, CLmax, dCD, dCm, VFE kt
    flaps: [
      { name: '0', slat: 0, flap: 0, dCL: 0, CLmax: 1.46, dCD: 0, dCm: 0, vfe: 350 },
      { name: '1', slat: 18, flap: 0, dCL: 0.05, CLmax: 1.84, dCD: 0.005, dCm: -0.01, vfe: 230 },
      { name: '1+F', slat: 18, flap: 10, dCL: 0.26, CLmax: 2.02, dCD: 0.011, dCm: -0.03, vfe: 215 },
      { name: '2', slat: 22, flap: 15, dCL: 0.40, CLmax: 2.22, dCD: 0.021, dCm: -0.045, vfe: 200 },
      { name: '3', slat: 22, flap: 20, dCL: 0.52, CLmax: 2.38, dCD: 0.031, dCm: -0.06, vfe: 185 },
      { name: 'FULL', slat: 27, flap: 35, dCL: 0.76, CLmax: 2.66, dCD: 0.063, dCm: -0.085, vfe: 177 },
    ],
    leverPositions: ['0', '1', '2', '3', 'FULL'], // physical lever; "1" becomes 1+F on ground / below 100 kt
    toFlaps: [1, 2, 3], ldgFlaps: [4, 5], // indices into leverPositions
    speeds: { vmo: 350, mmo: 0.82, vle: 280, vlo: 250, vloRet: 220, maxTaxi: 30, tireLimit: 195 },
    ceilingFt: 39800, cruiseMach: 0.78, optCruiseFL: 350,
    controls: { elev: [-17, 30], ail: 25, rud: 30, ih: [-4.0, 13.5], steerTiller: 75, steerPedal: 6, rollSpoilers: true },
    gear: { // body coords: x right, y up, z back (m, relative to CG, gear at static extension)
      nose: [0, -3.20, -11.30], left: [-3.795, -3.28, 1.34], right: [3.795, -3.28, 1.34],
      stroke: 0.42, retractTime: 10,
    },
    strike: [[0, -0.1, 15.5], [-17.9, 0.4, 4.2], [17.9, 0.4, 4.2], [-5.75, -2.45, -2.2], [5.75, -2.45, -2.2], [0, -1.95, 0]], // tail, wingtips, nacelles, belly (gear points are fully extended; ~0.26 m static compression)
    eye: [-0.52, 1.36, -14.40],
    fuel: { tanks: { L: 6090, C: 6550, R: 6090 } },
  },
  B738: {
    icao: 'B738', name: 'Boeing 737-800', engineName: 'CFM56-7B26', maker: 'Boeing', fbw: false, seats: 172,
    family: 'boeing',
    dims: { span: 35.79, length: 39.47, height: 12.55, wingArea: 124.58, mac: 3.96, fuseDiam: 3.76, wheelbase: 15.60, track: 5.72 },
    mass: { oew: 41413, mzfw: 62732, mtow: 79016, mlw: 66361, maxFuel: 20894, paxKg: 84, bagKg: 15, cargoMax: 4500 },
    inertia: [1.20e6, 3.15e6, 4.25e6],
    cg: { fwd: 0.08, aft: 0.33 },
    engine: {
      count: 2, thrust: 117000, y: 4.91, z: -0.95, x: 3.1,
      n1Idle: 20.5, n1Max: 94.0, n2Idle: 60.0, n2Max: 98.5, egtIdle: 420, egtMax: 880, ffIdle: 300, tsfc0: 0.0372, tsfcM: 0.0320, rev: 0.34,
      spoolUp: 2.7, spoolDn: 1.7,
    },
    apu: { name: 'APS 3200 / GTCP131-9B' },
    aero: {
      CLa: 5.30, CL0: 0.18, CD0: 0.0196, k: 0.041, mcrit: 0.77, xnp: 0.44, Cm0: 0.075,
      Cmq: -32, Cmad: -9, Cmde: 1.35, Cmih: 2.75, CLde: 0.30, CLq: 6,
      CYb: -0.85, CYdr: 0.17, Clb: -0.16, Clp: -0.48, Clr: 0.13, Clda: 0.13, Cldr: 0.009,
      Cnb: 0.13, Cnp: -0.05, Cnr: -0.29, Cnda: -0.006, Cndr: -0.10,
      gearCD: 0.019, gearCm: 0.012, spoilCD: 0.060, spoilCL: -0.36, spoilRoll: 0.06,
    },
    flaps: [
      { name: 'UP', slat: 0, flap: 0, dCL: 0, CLmax: 1.32, dCD: 0, dCm: 0, vfe: 340 },
      { name: '1', slat: 18, flap: 1, dCL: 0.08, CLmax: 1.62, dCD: 0.004, dCm: -0.005, vfe: 250 },
      { name: '2', slat: 18, flap: 2, dCL: 0.12, CLmax: 1.68, dCD: 0.006, dCm: -0.01, vfe: 250 },
      { name: '5', slat: 18, flap: 5, dCL: 0.20, CLmax: 1.80, dCD: 0.010, dCm: -0.02, vfe: 250 },
      { name: '10', slat: 18, flap: 10, dCL: 0.30, CLmax: 1.92, dCD: 0.016, dCm: -0.03, vfe: 210 },
      { name: '15', slat: 18, flap: 15, dCL: 0.40, CLmax: 2.02, dCD: 0.024, dCm: -0.04, vfe: 200 },
      { name: '25', slat: 27, flap: 25, dCL: 0.56, CLmax: 2.16, dCD: 0.042, dCm: -0.055, vfe: 190 },
      { name: '30', slat: 27, flap: 30, dCL: 0.70, CLmax: 2.30, dCD: 0.055, dCm: -0.07, vfe: 175 },
      { name: '40', slat: 27, flap: 40, dCL: 0.86, CLmax: 2.44, dCD: 0.076, dCm: -0.085, vfe: 162 },
    ],
    leverPositions: ['UP', '1', '2', '5', '10', '15', '25', '30', '40'],
    toFlaps: [3, 4, 5], ldgFlaps: [7, 8],
    speeds: { vmo: 340, mmo: 0.82, vle: 320, vlo: 270, vloRet: 235, maxTaxi: 30, tireLimit: 195 },
    ceilingFt: 41000, cruiseMach: 0.785, optCruiseFL: 350,
    controls: { elev: [-20, 22], ail: 25, rud: 26, ih: [-4.2, 12.8], steerTiller: 78, steerPedal: 7, rollSpoilers: true },
    gear: { nose: [0, -2.60, -14.20], left: [-2.86, -2.70, 1.40], right: [2.86, -2.70, 1.40], stroke: 0.40, retractTime: 9 },
    strike: [[0, 0.55, 17.0], [-17.9, 0.6, 4.6], [17.9, 0.6, 4.6], [-4.91, -1.98, -2.6], [4.91, -1.98, -2.6], [0, -1.80, 0]],
    eye: [-0.53, 1.40, -17.30],
    fuel: { tanks: { L: 3915, C: 13064, R: 3915 } },
  },
};

// stabilizer trim units the way the 737 shows them (0..17) and the A320 THS degrees
export function trimDisplay(type, ih) {
  if (type.family === 'boeing') return { text: (ih * 0.97 + 4.1).toFixed(1), unit: 'UNITS' };
  return { text: (ih >= 0 ? 'UP ' : 'DN ') + Math.abs(ih).toFixed(1), unit: '°' };
}
