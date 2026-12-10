// Streaming quadtree terrain on a round earth: USGS orthoimagery (public domain; EOX Sentinel-2 outside the US) draped over
// AWS Terrain Tiles (terrarium heights, public open data). Airports are flattened to their surveyed plane.
import * as THREE from 'three';
import { ecef, threeBasis, D2R, R2D, clamp, smooth, lonToTileX, latToTileY, tileXToLon, tileYToLat, distNm } from '../geo.js';

// USGS orthoimagery covers the United States; everywhere else: Sentinel-2 cloudless 2020 by EOX
// (https://s2maps.eu, CC BY-NC-SA 4.0, contains modified Copernicus Sentinel data 2020)
const inUS = (z, x, y) => {
  const lon = tileXToLon(x + 0.5, z), lat = tileYToLat(y + 0.5, z);
  return (lat > 24 && lat < 50 && lon > -126 && lon < -66) || (lat > 51 && lat < 72 && lon > -170 && lon < -129) || (lat > 18 && lat < 23 && lon > -161 && lon < -154);
};
const IMAGERY = (z, x, y) => z >= 9 && inUS(z, x, y)
  ? `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`
  : `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${z}/${y}/${x}.jpg`;
const ELEV = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const ROOT_Z = 7, MAX_Z = 16, ELEV_MAX_Z = 13, SEG = 32;

class Elev {
  constructor(z, x, y) { this.z = z; this.x = x; this.y = y; this.data = null; this.state = 'new'; this.waiters = []; }
}

export class Terrain {
  constructor(scene, frame, renderer) {
    this.scene = scene; this.frame = frame; this.renderer = renderer;
    this.group = new THREE.Group(); this.group.name = 'terrain'; scene.add(this.group);
    this.tiles = new Map();   // key -> tile
    this.elev = new Map();    // key -> Elev
    this.queue = []; this.active = 0; this.maxActive = 10;
    this.frameNo = 0; this.airports = [];
    this.loadedCount = 0; this.failed = 0;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.matParams = { night: 0 };
    this.detail = 1.0;
    this.offline = false;
  }

  setAirports(list) { this.airports = list; }

  key(z, x, y) { return z + '/' + x + '/' + y; }

  // ------------------------------------------------------------ elevation tiles
  getElev(z, x, y) {
    const k = this.key(z, x, y);
    let e = this.elev.get(k);
    if (!e) { e = new Elev(z, x, y); this.elev.set(k, e); }
    if (e.state === 'new') {
      e.state = 'loading';
      e.promise = this.fetchQueued(ELEV(z, x, y), 'elev', z).then(async blob => {
        const bmp = await createImageBitmap(blob);
        const cv = new OffscreenCanvas(256, 256); const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(bmp, 0, 0); const px = cx.getImageData(0, 0, 256, 256).data;
        const d = new Float32Array(256 * 256);
        for (let i = 0; i < d.length; i++) d[i] = Math.max(0, px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768);
        e.data = d; e.state = 'ready'; bmp.close?.();
      }).catch(() => { e.state = 'error'; e.data = null; });
    }
    return e;
  }
  sampleElev(e, lat, lon) {
    const fx = (lonToTileX(lon, e.z) - e.x) * 256 - 0.5, fy = (latToTileY(lat, e.z) - e.y) * 256 - 0.5;
    const x0 = clamp(Math.floor(fx), 0, 255), y0 = clamp(Math.floor(fy), 0, 255);
    const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1);
    const tx = clamp(fx - x0, 0, 1), ty = clamp(fy - y0, 0, 1);
    const d = e.data;
    const a = d[y0 * 256 + x0], b = d[y0 * 256 + x1], c = d[y1 * 256 + x0], f = d[y1 * 256 + x1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + f * tx) * ty;
  }
  // raw DEM height (no airport flattening) from the finest loaded tile
  demAt(lat, lon) {
    for (let z = ELEV_MAX_Z; z >= 4; z--) {
      const x = Math.floor(lonToTileX(lon, z)), y = Math.floor(latToTileY(lat, z));
      const e = this.elev.get(this.key(z, x, y));
      if (e && e.data) return this.sampleElev(e, lat, lon);
    }
    return null;
  }
  // airport plane blend: returns [weight, planeHeight]
  airportBlend(lat, lon) {
    let best = null;
    for (const a of this.airports) {
      if (Math.abs(lat - a.lat) > 0.12 || Math.abs(lon - a.lon) > 0.16) continue;
      const p = a.frame.toLocal(lat, lon, 0, _v);
      const e = p.x, n = -p.z;
      const d = a.distOutside(e, n); // metres outside the flatten polygon (<=0 inside)
      const w = 1 - smooth(0, 450, d);
      if (w > 0 && (!best || w > best[0])) best = [w, a.planeAt(e, n)];
    }
    return best;
  }
  elevationAt(lat, lon) {
    const ab = this.airportBlend(lat, lon);
    if (ab && ab[0] >= 1) return ab[1];
    let h = this.demAt(lat, lon);
    if (h == null) h = ab ? ab[1] : 0;
    return ab ? h + (ab[1] - h) * ab[0] : h;
  }

  // ------------------------------------------------------------ loading
  fetchQueued(url, kind, z) {
    return new Promise((resolve, reject) => {
      this.queue.push({ url, kind, z, resolve, reject, prio: 0 });
      this.pump();
    });
  }
  pump() {
    while (this.active < this.maxActive && this.queue.length) {
      // lowest zoom first keeps the world covered, then nearest
      this.queue.sort((a, b) => (a.prio - b.prio));
      const job = this.queue.shift();
      this.active++;
      fetch(job.url, { mode: 'cors' }).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then(job.resolve, job.reject).finally(() => { this.active--; this.pump(); });
    }
  }

  // ------------------------------------------------------------ tiles
  makeTile(z, x, y) {
    const t = { z, x, y, key: this.key(z, x, y), state: 'new', mesh: null, used: 0, children: null };
    const lonW = tileXToLon(x, z), lonE = tileXToLon(x + 1, z), latN = tileYToLat(y, z), latS = tileYToLat(y + 1, z);
    t.bounds = { lonW, lonE, latN, latS };
    t.lat = (latN + latS) / 2; t.lon = (lonW + lonE) / 2;
    t.c = ecef(t.lat, t.lon, 0);
    t.size = (latN - latS) * 111320;
    t.radius = Math.hypot(t.size, (lonE - lonW) * 111320 * Math.cos(t.lat * D2R)) / 2;
    this.tiles.set(t.key, t);
    return t;
  }
  getTile(z, x, y) { return this.tiles.get(this.key(z, x, y)) || this.makeTile(z, x, y); }

  loadTile(t, prio) {
    if (t.state !== 'new') return;
    t.state = 'loading';
    const ze = Math.min(t.z, ELEV_MAX_Z);
    const sh = t.z - ze;
    const e = this.getElev(ze, t.x >> sh, t.y >> sh);
    const img = this.offline ? Promise.reject(new Error('offline')) : this.fetchQueued(IMAGERY(t.z, t.x, t.y), 'img', t.z);
    const q = this.queue.find(j => j.url.includes(`/${t.z}/${t.y}/${t.x}`)); if (q) q.prio = prio;
    Promise.allSettled([img, e.promise]).then(async ([ir]) => {
      let tex = null;
      if (ir.status === 'fulfilled') {
        try {
          const bmp = await createImageBitmap(ir.value, { imageOrientation: 'flipY' });
          tex = new THREE.Texture(bmp); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = this.maxAniso;
          tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.flipY = false; tex.needsUpdate = true;
        } catch { tex = null; }
      } else this.failed++;
      this.buildMesh(t, e.data ? e : null, tex);
      t.state = 'ready'; this.loadedCount++;
    });
  }

  buildMesh(t, e, tex) {
    const N = SEG + 1;
    const basis = threeBasis(t.lat, t.lon);
    const pos = new Float32Array((N * N + 4 * N) * 3);
    const uv = new Float32Array((N * N + 4 * N) * 2);
    const { lonW, lonE, latN, latS } = t.bounds;
    const yN = latToTileY(latN, t.z), yS = latToTileY(latS, t.z);
    const hs = new Float32Array(N * N);
    const P = [0, 0, 0];
    const setV = (i, lat, lon, h, u, v) => {
      ecef(lat, lon, h, P);
      const dx = P[0] - t.c[0], dy = P[1] - t.c[1], dz = P[2] - t.c[2];
      pos[i * 3] = basis[0][0] * dx + basis[0][1] * dy + basis[0][2] * dz;
      pos[i * 3 + 1] = basis[1][0] * dx + basis[1][1] * dy + basis[1][2] * dz;
      pos[i * 3 + 2] = basis[2][0] * dx + basis[2][1] * dy + basis[2][2] * dz;
      uv[i * 2] = u; uv[i * 2 + 1] = v;
    };
    let minH = 1e9;
    for (let j = 0; j < N; j++) {
      const v = j / SEG;
      const lat = tileYToLat(t.y + v, t.z);
      for (let i = 0; i < N; i++) {
        const u = i / SEG, lon = lonW + (lonE - lonW) * u;
        let h = e ? this.sampleElev(e, lat, lon) : 0;
        const ab = this.airports.length ? this.airportBlend(lat, lon) : null;
        if (ab) h = h + (ab[1] - h) * ab[0];
        hs[j * N + i] = h; minH = Math.min(minH, h);
        setV(j * N + i, lat, lon, h, u, 1 - v);
      }
    }
    // skirts hide cracks between levels
    const skirt = Math.max(15, t.size * 0.02);
    let k = N * N;
    const edges = [];
    for (let i = 0; i < N; i++) edges.push([0, i], [SEG, i], [i, 0], [i, SEG]);
    const skirtIdx = new Map();
    for (const [j, i] of edges) {
      const key = j * N + i; if (skirtIdx.has(key)) continue;
      const v = j / SEG, u = i / SEG;
      setV(k, tileYToLat(t.y + v, t.z), lonW + (lonE - lonW) * u, hs[key] - skirt, u, 1 - v);
      skirtIdx.set(key, k++);
    }
    const idx = [];
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const addSkirt = (a, b) => { const sa = skirtIdx.get(a), sb = skirtIdx.get(b); idx.push(a, sa, b, b, sa, sb); };
    for (let i = 0; i < SEG; i++) {
      addSkirt(i + 1, i);                       // north edge (j=0)
      addSkirt(SEG * N + i, SEG * N + i + 1);   // south edge
      addSkirt(i * N, (i + 1) * N);             // west edge
      addSkirt((i + 1) * N + SEG, i * N + SEG); // east edge
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, k * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv.subarray(0, k * 2), 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mat = new THREE.MeshLambertMaterial({ map: tex, color: tex ? 0xffffff : 0x6d7a55 });
    if (tex) mat.color.setScalar(1.0);
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false; mesh.frustumCulled = true;
    mesh.receiveShadow = true;
    t.mesh = mesh; t.minH = minH;
    this.place(t);
  }
  place(t) {
    if (!t.mesh) return;
    this.frame.ecefToLocal(t.c, t.mesh.position);
    this.frame.quatFrom(t.lat, t.lon, t.mesh.quaternion);
    t.mesh.updateMatrix();
  }
  rebase(frame) { this.frame = frame; for (const t of this.tiles.values()) this.place(t); }

  // ------------------------------------------------------------ LOD selection
  update(camPos, camGeo) {
    this.frameNo++;
    const want = [];
    const camE = this.frame.localToEcef(camPos, [0, 0, 0]);
    const n = 1 << ROOT_Z;
    const cx = Math.floor(lonToTileX(camGeo.lon, ROOT_Z)), cy = Math.floor(latToTileY(camGeo.lat, ROOT_Z));
    const R = 2;
    const visible = new Set();
    const dist = t => Math.max(1, Math.hypot(t.c[0] - camE[0], t.c[1] - camE[1], t.c[2] - camE[2]) - t.radius);
    const K = 2.0 * this.detail;
    const visit = (t) => {
      t.used = this.frameNo;
      const d = dist(t);
      const split = t.z < MAX_Z && d < t.size * K && t.z < 19;
      if (t.state === 'new') this.loadTile(t, t.z * 10 + d / 1000);
      if (split) {
        const kids = [];
        for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) kids.push(this.getTile(t.z + 1, t.x * 2 + i, t.y * 2 + j));
        kids.forEach(c => { c.used = this.frameNo; if (c.state === 'new') this.loadTile(c, c.z * 10 + dist(c) / 1000); });
        if (kids.every(c => c.state === 'ready')) { kids.forEach(visit); return; }
      }
      if (t.state === 'ready') visible.add(t);
    };
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const x = ((cx + i) % n + n) % n, y = cy + j; if (y < 0 || y >= n) continue;
      visit(this.getTile(ROOT_Z, x, y));
    }
    // sync scene
    for (const t of this.tiles.values()) {
      if (!t.mesh) continue;
      const on = visible.has(t);
      if (on && !t.mesh.parent) this.group.add(t.mesh);
      if (!on && t.mesh.parent) this.group.remove(t.mesh);
    }
    // evict
    if (this.tiles.size > 900) {
      const old = [...this.tiles.values()].filter(t => t.used < this.frameNo - 120 && t.state !== 'loading').sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - 700)) {
        if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.material.map?.image?.close?.(); t.mesh.material.map?.dispose(); t.mesh.material.dispose(); if (t.mesh.parent) this.group.remove(t.mesh); }
        this.tiles.delete(t.key);
      }
    }
    if (this.elev.size > 500) {
      for (const [k, e] of this.elev) { if (this.elev.size < 400) break; if (e.state === 'ready' && e.z > 9) this.elev.delete(k); }
    }
    this.visibleCount = visible.size;
    // pending work near the camera
    this.pending = this.queue.length + this.active;
  }
  // true when the area around a point has terrain and elevation loaded at a useful level
  readyAround(lat, lon) {
    const e = this.elev.get(this.key(ELEV_MAX_Z, Math.floor(lonToTileX(lon, ELEV_MAX_Z)), Math.floor(latToTileY(lat, ELEV_MAX_Z))));
    return (e && (e.state === 'ready' || e.state === 'error')) && this.pending < 30;
  }
}
const _v = new THREE.Vector3();
