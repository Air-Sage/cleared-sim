#!/usr/bin/env python3
"""Turn the cached OSM data (fetch_osm.py) and OurAirports tables into the game's airport files
(data/airports/<ICAO>.json, same format as the FAA-built US airports) and add them to data/index.json.

Sources
  - OpenStreetMap (ODbL): runway centrelines, taxiways, holding points, aprons, gates and parking positions with
    their lead-in lines, terminals and other buildings, jet bridges, control tower, windsocks, aerodrome boundary, water.
  - OurAirports (public domain): names, field elevation, runway width / surface / displaced thresholds,
    ATC frequencies, VOR navaids and magnetic variation.
  - AWS Terrain Tiles (terrarium, open data): runway-end elevations, so the flattened airfield matches the terrain.
  - ILS frequencies and approach-light types are not in any open source for these airports: they are filled with
    typical values and marked "synthetic" in the file.
"""
import csv, io, json, math, os, sys, urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OA = os.path.join(HERE, 'cache', 'oa')
OSM = os.path.join(HERE, 'cache', 'osm')
DEM = os.path.join(HERE, 'cache', 'dem')
FT = 0.3048

AIRPORTS = {
    # icao: (中文名, 城市, 英文城市, tower call, approach call, country)
    'ZBAA': ('北京首都国际机场', '北京', 'BEIJING', 'BEIJING', 'BEIJING', 'CN'),
    'ZBAD': ('北京大兴国际机场', '北京', 'BEIJING', 'DAXING', 'BEIJING', 'CN'),
    'ZSPD': ('上海浦东国际机场', '上海', 'SHANGHAI', 'PUDONG', 'SHANGHAI', 'CN'),
    'ZSSS': ('上海虹桥国际机场', '上海', 'SHANGHAI', 'HONGQIAO', 'SHANGHAI', 'CN'),
    'ZGGG': ('广州白云国际机场', '广州', 'GUANGZHOU', 'BAIYUN', 'GUANGZHOU', 'CN'),
    'ZGSZ': ('深圳宝安国际机场', '深圳', 'SHENZHEN', 'SHENZHEN', 'ZHUHAI', 'CN'),
    'ZUUU': ('成都双流国际机场', '成都', 'CHENGDU', 'SHUANGLIU', 'CHENGDU', 'CN'),
    'ZUTF': ('成都天府国际机场', '成都', 'CHENGDU', 'TIANFU', 'CHENGDU', 'CN'),
    'ZPPP': ('昆明长水国际机场', '昆明', 'KUNMING', 'KUNMING', 'KUNMING', 'CN'),
    'ZLXY': ('西安咸阳国际机场', '西安', "XI'AN", 'XIANYANG', "XI'AN", 'CN'),
    'ZSHC': ('杭州萧山国际机场', '杭州', 'HANGZHOU', 'HANGZHOU', 'HANGZHOU', 'CN'),
    'ZUCK': ('重庆江北国际机场', '重庆', 'CHONGQING', 'JIANGBEI', 'CHONGQING', 'CN'),
    'VHHH': ('香港国际机场', '香港', 'HONG KONG', 'HONG KONG', 'HONG KONG', 'HK'),
}

# ---------------------------------------------------------------- geodesy (same ellipsoid as src/geo.js)
A_ = 6378137.0; F_ = 1 / 298.257223563; E2 = F_ * (2 - F_)
def ecef(lat, lon, h=0.0):
    la, lo = math.radians(lat), math.radians(lon); s = math.sin(la)
    N = A_ / math.sqrt(1 - E2 * s * s)
    return ((N + h) * math.cos(la) * math.cos(lo), (N + h) * math.cos(la) * math.sin(lo), (N * (1 - E2) + h) * s)
class ENU:
    def __init__(self, lat, lon):
        self.o = ecef(lat, lon); la, lo = math.radians(lat), math.radians(lon)
        self.e = (-math.sin(lo), math.cos(lo), 0)
        self.n = (-math.sin(la) * math.cos(lo), -math.sin(la) * math.sin(lo), math.cos(la))
    def __call__(self, lat, lon):
        p = ecef(lat, lon); d = (p[0] - self.o[0], p[1] - self.o[1], p[2] - self.o[2])
        return [round(sum(a * b for a, b in zip(d, self.e)), 1), round(sum(a * b for a, b in zip(d, self.n)), 1)]

# ---------------------------------------------------------------- terrain heights (terrarium tiles)
_tiles = {}
def elev_m(lat, lon, z=13):
    n = 2 ** z
    xf = (lon + 180) / 360 * n
    yf = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    x, y = int(xf), int(yf)
    k = (z, x, y)
    if k not in _tiles:
        path = os.path.join(DEM, f'{z}_{x}_{y}.png')
        if not os.path.exists(path):
            os.makedirs(DEM, exist_ok=True)
            data = urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', timeout=60).read()
            open(path, 'wb').write(data)
        _tiles[k] = Image.open(path).convert('RGB')
    im = _tiles[k]
    px, py = min(255, int((xf - x) * 256)), min(255, int((yf - y) * 256))
    r, g, b = im.getpixel((px, py))
    return r * 256 + g + b / 256 - 32768

# ---------------------------------------------------------------- helpers
def tag_num(v, default=None):
    if v is None: return default
    try: return float(str(v).split(';')[0].replace('m', '').strip())
    except ValueError: return default

def poly_area(pts):
    return abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2

def join_rings(segs):
    """join member ways (lists of node ids) into closed rings"""
    segs = [list(s) for s in segs if len(s) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]: ring += s[1:]
                elif s[-1] == ring[-1]: ring += s[::-1][1:]
                elif s[-1] == ring[0]: ring = s[:-1] + ring
                elif s[0] == ring[0]: ring = s[::-1][:-1] + ring
                else: continue
                segs.pop(i); changed = True; break
        if ring[0] == ring[-1] and len(ring) >= 4: rings.append(ring)
    return rings

def simplify(pts, tol=1.5):
    if len(pts) < 3: return pts
    def rdp(a, b):
        A, B = pts[a], pts[b]; dx, dy = B[0] - A[0], B[1] - A[1]; L = math.hypot(dx, dy) or 1
        best, bi = -1, -1
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - A[0]) - dx * (pts[i][1] - A[1])) / L
            if d > best: best, bi = d, i
        if best > tol: return rdp(a, bi)[:-1] + rdp(bi, b)
        return [A, B]
    return rdp(0, len(pts) - 1)

ILS_CH = [108.1, 108.3, 108.5, 108.7, 108.9, 109.1, 109.3, 109.5, 109.7, 109.9, 110.1, 110.3, 110.5, 110.7, 110.9,
          111.1, 111.3, 111.5, 111.7, 111.9, 108.15, 108.35, 108.55, 108.75, 108.95, 109.15, 109.35, 109.55, 109.75,
          109.95, 110.15, 110.35, 110.55, 110.75, 110.95, 111.15, 111.35, 111.55, 111.75, 111.95]

# ---------------------------------------------------------------- build one airport
def build(icao, oa):
    zh, cityZh, cityEn, twrCall, appCall, country = AIRPORTS[icao]
    A = oa['airports'][icao]
    lat0, lon0 = float(A['latitude_deg']), float(A['longitude_deg'])
    enu = ENU(lat0, lon0)
    raw = json.load(open(os.path.join(OSM, icao + '.json')))
    N, W, R = raw['nodes'], raw['ways'], raw['rels']
    N = {int(k): v for k, v in N.items()}; W = {int(k): v for k, v in W.items()}
    P = lambda nid: enu(N[nid][0], N[nid][1])
    has = lambda w: all(n in N for n in w[0])

    # magnetic variation from the nearest VORs (OurAirports: degrees, west negative), like FAA's "14E" = +14
    best = sorted(oa['vors'], key=lambda v: (v['lat'] - lat0) ** 2 + ((v['lon'] - lon0) * math.cos(math.radians(lat0))) ** 2)[:3]
    mv = [v['magvar'] for v in best if v['magvar'] is not None]
    magvar = round(sum(mv) / len(mv)) if mv else -4

    # aerodrome boundary: the outline the scenery hangs on
    boundary = None
    cands = []
    for wid, w in W.items():
        if w[1].get('aeroway') == 'aerodrome' and has(w) and w[0][0] == w[0][-1]: cands.append(w[0])
    for rid, r in R.items():
        if r[1].get('aeroway') == 'aerodrome':
            outer = [W[m[1]][0] for m in r[0] if m[0] == 'way' and m[2] in ('outer', '') and m[1] in W and has(W[m[1]])]
            cands += join_rings(outer)
    if cands:
        best_ring = max(cands, key=lambda ring: poly_area([P(n) for n in ring]))
        boundary = simplify([P(n) for n in best_ring[:-1]], 3)

    def in_area(p, margin=1500):
        if not boundary: return math.hypot(*p) < 6000
        xs = [q[0] for q in boundary]; ys = [q[1] for q in boundary]
        return min(xs) - margin <= p[0] <= max(xs) + margin and min(ys) - margin <= p[1] <= max(ys) + margin

    # ---- runways from OSM centrelines, merged per designator
    oa_rw = oa['runways'].get(icao, [])
    rw_ways = {}
    for wid, w in W.items():
        t = w[1]
        if t.get('aeroway') != 'runway' or not has(w): continue
        if t.get('disused') == 'yes' or t.get('abandoned') == 'yes' or t.get('construction'): continue
        if t.get('surface') in ('grass', 'dirt'): continue
        if 'military' in (t.get('note', '') + t.get('military', '') + t.get('access', '')).lower(): continue
        ref = (t.get('ref') or '').replace(' ', '').upper()
        if '/' not in ref: continue
        rw_ways.setdefault(ref, []).append(w)
    runways = []
    for ref, ws in rw_ways.items():
        pts = [P(n) for w in ws for n in w[0]]
        # farthest pair of points = the two runway ends
        best = (0, None, None)
        for i in range(len(pts)):
            for j in range(i + 1, len(pts)):
                d = math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])
                if d > best[0]: best = (d, pts[i], pts[j])
        L, p1, p2 = best
        if L < 1500: continue
        ids = ref.split('/')
        num = lambda s: int(''.join(c for c in s if c.isdigit()) or 0)
        brg12 = (math.degrees(math.atan2(p2[0] - p1[0], p2[1] - p1[1])) + 360) % 360
        # end ids[0] has heading ~ num*10 magnetic; true = mag + magvar. Its threshold is where you start rolling.
        want = (num(ids[0]) * 10 + magvar) % 360
        diff = lambda a, b: abs((a - b + 180) % 360 - 180)
        if diff(brg12, want) > 90: p1, p2 = p2, p1
        width = tag_num(ws[0][1].get('width'))
        o = next((r for r in oa_rw if {r['le_ident'].upper(), r['he_ident'].upper()} == set(ids)), None)
        if not width and o and o['width_ft']: width = float(o['width_ft']) * FT
        width = width or 45
        surf = (ws[0][1].get('surface') or (o['surface'] if o else 'concrete') or 'concrete').upper()[:4]
        ends = []
        for k, (pa, pb) in enumerate([(p1, p2), (p2, p1)]):
            eid = ids[k]
            hdg = (math.degrees(math.atan2(pb[0] - pa[0], pb[1] - pa[1])) + 360) % 360
            disp = 0.0
            if o:
                side = 'le' if o['le_ident'].upper() == eid else 'he'
                disp = float(o[side + '_displaced_threshold_ft'] or 0)
            ux, uy = (pb[0] - pa[0]) / L, (pb[1] - pa[1]) / L
            thr = [round(pa[0] + ux * disp * FT, 1), round(pa[1] + uy * disp * FT, 1)]
            lat, lon = to_geo(enu, lat0, lon0, pa)
            ends.append({'id': eid, 'trueHdg': round(hdg), 'lat': round(lat, 6), 'lon': round(lon, 6), 'pos': pa, 'elevFt': None,
                         'thr': thr, 'dispFt': round(disp), 'tdzeFt': None, 'tchFt': 50, 'vgsi': 'P4L', 'vgsiAngle': 3,
                         'als': 'ALSF2', 'cl': True, 'tdzl': True, 'reil': False, 'marking': 'PIR', 'rightTraffic': False,
                         'tora': round(L / FT), 'lda': round(L / FT - disp), 'ils': None, 'hdg': round(hdg, 2)})
        runways.append({'id': ref, 'lenFt': round(L / FT), 'widFt': round(width / FT), 'surface': surf, 'lights': 'HIGH', 'ends': ends, '_L': L})
    runways.sort(key=lambda r: r['id'])
    # elevations from the DEM (median of a few samples near each threshold), then a plane through them
    for r in runways:
        for e in r['ends']:
            o = r['ends'][1] if e is r['ends'][0] else r['ends'][0]
            ux, uy = (o['pos'][0] - e['pos'][0]) / r['_L'], (o['pos'][1] - e['pos'][1]) / r['_L']
            hs = sorted(elev_m(*to_geo(enu, lat0, lon0, [e['pos'][0] + ux * s, e['pos'][1] + uy * s])) for s in (100, 200, 300, 400, 500))
            ft = hs[2] / FT
            # reclaimed-land airfields read as sea level in the DEM: use the published field elevation there
            if ft < 5 and A['elevation_ft']: ft = float(A['elevation_ft'])
            e['elevFt'] = round(ft, 1); e['tdzeFt'] = e['elevFt']
    pts = [(e['pos'][0], e['pos'][1], e['elevFt'] * FT) for r in runways for e in r['ends']]
    plane = fit_plane(pts)
    elevFt = round(sum(p[2] for p in pts) / len(pts) / FT, 1) if pts else float(A['elevation_ft'] or 0)
    # ILS on every end (all these runways have one), typical values: localizer 300 m beyond the far end,
    # glide slope 300 m past the threshold, 120 m to the side
    ch = iter(ILS_CH)
    for r in runways:
        for e in r['ends']:
            o = r['ends'][1] if e is r['ends'][0] else r['ends'][0]
            ux, uy = (o['pos'][0] - e['pos'][0]) / r['_L'], (o['pos'][1] - e['pos'][1]) / r['_L']
            loc = [round(o['pos'][0] + ux * 300, 1), round(o['pos'][1] + uy * 300, 1)]
            gs = [round(e['thr'][0] + ux * 300 + uy * 120, 1), round(e['thr'][1] + uy * 300 - ux * 120, 1)]
            e['ils'] = {'id': 'I' + e['id'], 'freq': next(ch, 110.1), 'cat': 'II', 'crsMag': round((e['hdg'] - magvar) % 360, 2),
                        'loc': loc, 'locElev': o['elevFt'], 'gs': {'angle': 3, 'pos': gs, 'elev': e['elevFt']}, 'dme': loc, 'synthetic': True}
        del r['_L']

    # ---- taxi network: taxiways (0), taxilanes (1), runways (2)
    nodes, nidx, ways, edges = [], {}, [], []
    KIND = {'taxiway': 0, 'taxilane': 1, 'runway': 2}
    WID = {0: 23, 1: 15, 2: 45}
    def node(nid):
        if nid not in nidx: nidx[nid] = len(nodes); nodes.append(P(nid))
        return nidx[nid]
    for wid, w in W.items():
        t = w[1]; k = KIND.get(t.get('aeroway'))
        if k is None or not has(w) or len(w[0]) < 2: continue
        if t.get('disused') == 'yes' or t.get('construction'): continue
        if not in_area(P(w[0][0]), 300): continue
        wi = len(ways)
        wd = tag_num(t.get('width'))
        ways.append([t.get('ref') or t.get('name') or '', k, round(wd) if wd and 8 < wd < 80 else WID[k]])
        for a, b in zip(w[0], w[0][1:]): edges.append([node(a), node(b), wi])
    # holding points: on the network, or snapped to the nearest network node
    holds = []
    for nid, n in N.items():
        if not n[2] or n[2].get('aeroway') != 'holding_position': continue
        p = P(nid)
        if nid in nidx: ni = nidx[nid]
        else:
            if not nodes: continue
            ni = min(range(len(nodes)), key=lambda i: (nodes[i][0] - p[0]) ** 2 + (nodes[i][1] - p[1]) ** 2)
            if math.hypot(nodes[ni][0] - p[0], nodes[ni][1] - p[1]) > 15: continue
        holds.append({'ref': n[2].get('ref', ''), 'p': p, 'n': ni})
    for wid, w in W.items():  # holding positions drawn as short lines across the taxiway
        if w[1].get('aeroway') != 'holding_position' or not has(w): continue
        shared = [n for n in w[0] if n in nidx]
        if shared: holds.append({'ref': w[1].get('ref', ''), 'p': P(shared[0]), 'n': nidx[shared[0]]})

    # ---- gates and parking positions
    stands = []
    for nid, n in N.items():
        t = n[2] or {}
        a = t.get('aeroway')
        if a in ('gate', 'parking_position'):
            p = P(nid)
            if in_area(p, 200): stands.append({'ref': t.get('ref', ''), 'kind': a, 'p': p})
    for wid, w in W.items():
        if w[1].get('aeroway') != 'parking_position' or not has(w): continue
        line = [P(n) for n in w[0]]
        if in_area(line[-1], 200): stands.append({'ref': w[1].get('ref', ''), 'kind': 'parking_position', 'p': line[-1], 'line': line})
    # airports mapped with parking positions only: let them stand in for gates (the game parks at named gates)
    if not any(s['kind'] == 'gate' and s['ref'] for s in stands):
        for s in stands:
            if s['kind'] == 'parking_position' and s['ref']:
                stands.append({'ref': s['ref'], 'kind': 'gate', 'p': s['p']})

    # ---- areas: aprons, buildings, water
    def areas(pred):
        out = []
        for wid, w in W.items():
            if pred(w[1]) and has(w) and w[0][0] == w[0][-1] and len(w[0]) >= 4: out.append((w[1], [P(n) for n in w[0][:-1]]))
        for rid, r in R.items():
            if r[1].get('type') == 'multipolygon' and pred(r[1]):
                outer = [W[m[1]][0] for m in r[0] if m[0] == 'way' and m[2] in ('outer', '') and m[1] in W and has(W[m[1]])]
                for ring in join_rings(outer): out.append((r[1], [P(n) for n in ring[:-1]]))
        return out
    aprons = [simplify(p, 1.0) for t, p in areas(lambda t: t.get('aeroway') == 'apron') if in_area(p[0], 300)]
    buildings = []
    def bkind(t):
        if t.get('aeroway') == 'terminal' or t.get('building') == 'terminal': return 'terminal'
        if t.get('aeroway') == 'hangar' or t.get('building') == 'hangar': return 'hangar'
        b = t.get('building', 'yes'); return b if b not in ('no',) else None
    for t, p in areas(lambda t: 'building' in t or t.get('aeroway') in ('terminal', 'hangar')):
        k = bkind(t)
        if not k or not in_area(p[0], 1500) or len(p) < 3: continue
        h = tag_num(t.get('height')) or (tag_num(t.get('building:levels')) or 0) * 3.4 or {'terminal': 30, 'hangar': 22}.get(k, 9 if k in ('house', 'residential', 'yes') else 14)
        buildings.append({'k': k, 'h': round(min(h, 250), 1), 'pts': [[round(q[0]), round(q[1])] for q in simplify(p, 0.8)]})
    # keep the file small near big cities: every terminal / hangar, then the biggest of the rest
    if len(buildings) > 2500:
        keep = [b for b in buildings if b['k'] in ('terminal', 'hangar')]
        rest = sorted([b for b in buildings if b['k'] not in ('terminal', 'hangar')], key=lambda b: -poly_area(b['pts']))
        buildings = keep + rest[:2500 - len(keep)]
    waters = [simplify(p, 4) for t, p in areas(lambda t: t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin') or t.get('waterway') == 'riverbank')]
    waters = [w for w in waters if poly_area(w) > 15000 and in_area(w[0], 4000)]
    waters = sorted(waters, key=lambda w: -poly_area(w))[:40]
    jet = [[P(n) for n in w[0]] for w in W.values() if w[1].get('aeroway') == 'jet_bridge' and has(w)]
    socks = [P(nid) for nid, n in N.items() if n[2] and n[2].get('aeroway') == 'windsock']
    tower = None
    def is_tower(t): return t.get('aeroway') == 'control_tower' or (t.get('man_made') == 'tower' and t.get('tower:type') in ('airport_control', 'observation') and t.get('aeroway') != 'no')
    for nid, n in N.items():
        if n[2] and is_tower(n[2]) and n[2].get('aeroway') == 'control_tower': tower = {'p': P(nid), 'h': tag_num(n[2].get('height'), 75)}
    if not tower:
        for t, p in areas(lambda t: t.get('aeroway') == 'control_tower' or (t.get('man_made') == 'tower' and t.get('tower:type') == 'airport_control')):
            c = [sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p)]
            tower = {'p': [round(c[0], 1), round(c[1], 1)], 'h': tag_num(t.get('height'), 75)}; break

    # ---- frequencies
    freqs = []
    MAP = [('ATIS', 'ATIS'), ('CLD', 'CLD'), ('DEL', 'CLD'), ('GND', 'GND'), ('TWR', 'TWR'), ('DEP', 'DEP'), ('APN', None), ('AP', 'APP'), ('APP', 'APP')]
    seen = set()
    for f in oa['freqs'].get(icao, []):
        ty = f['type'].upper(); m = None
        for pre, t in MAP:
            if ty.startswith(pre): m = t; break
        if ty.startswith('APN'): m = None
        if not m: continue
        fr = round(float(f['frequency_mhz']), 3)
        freqs.append({'type': m, 'f': fr, 'use': f['description'], 'primary': m not in seen})
        seen.add(m)

    navs = [{'id': v['id'], 'name': v['name'], 'type': v['type'], 'freq': v['freq'], 'lat': v['lat'], 'lon': v['lon'], 'elev': v['elev']}
            for v in oa['vors'] if abs(v['lat'] - lat0) < 1.6 and abs(v['lon'] - lon0) < 1.8]

    lats = [e['lat'] for r in runways for e in r['ends']]; lons = [e['lon'] for r in runways for e in r['ends']]
    data = {
        'icao': icao, 'faa': A.get('iata_code') or icao, 'name': A['name'].upper(), 'city': cityEn, 'state': country,
        'country': country, 'nameZh': zh, 'cityZh': cityZh, 'airac': 'OSM 2026-12',
        'lat': lat0, 'lon': lon0, 'elevFt': elevFt, 'magvar': magvar, 'artcc': '', 'tpaFt': None,
        'plane': plane, 'bbox': [min(lats), min(lons), max(lats), max(lons)],
        'call': {'tower': twrCall, 'approach': appCall, 'departure': appCall},
        'freqs': freqs, 'runways': runways, 'navaids': navs, 'fixes': {}, 'sids': [], 'stars': [],
        'osm': {'ways': ways, 'nodes': nodes, 'edges': edges, 'holds': holds, 'stands': stands, 'aprons': aprons,
                'buildings': buildings, 'jetBridges': jet, 'tower': tower, 'windsocks': socks, 'boundary': boundary or [], 'waters': waters},
        'sources': ['© OpenStreetMap contributors (ODbL), via the OSM API: runways, taxiways, gates, buildings',
                    'OurAirports (public domain): names, runway widths, frequencies, VORs, magnetic variation',
                    'AWS Terrain Tiles: runway elevations',
                    'ILS frequencies / approach lights: typical values, not published data (synthetic)'],
    }
    return data

def to_geo(enu, lat0, lon0, p):
    # inverse of the tangent-plane projection, good to centimetres within 10 km
    m_lat = 111132.954 - 559.822 * math.cos(2 * math.radians(lat0)) + 1.175 * math.cos(4 * math.radians(lat0))
    m_lon = math.pi / 180 * A_ * math.cos(math.radians(lat0)) / math.sqrt(1 - E2 * math.sin(math.radians(lat0)) ** 2)
    lat, lon = lat0 + p[1] / m_lat, lon0 + p[0] / m_lon
    for _ in range(3):  # refine
        q = enu(lat, lon); lat += (p[1] - q[1]) / m_lat; lon += (p[0] - q[0]) / m_lon
    return lat, lon

def fit_plane(pts):
    if len(pts) < 3: return [pts[0][2] if pts else 0, 0, 0]
    # least squares z = a + b e + c n
    n = len(pts); Se = sum(p[0] for p in pts); Sn = sum(p[1] for p in pts); Sz = sum(p[2] for p in pts)
    See = sum(p[0] ** 2 for p in pts); Snn = sum(p[1] ** 2 for p in pts); Sen = sum(p[0] * p[1] for p in pts)
    Sez = sum(p[0] * p[2] for p in pts); Snz = sum(p[1] * p[2] for p in pts)
    M = [[n, Se, Sn, Sz], [Se, See, Sen, Sez], [Sn, Sen, Snn, Snz]]
    for i in range(3):
        piv = max(range(i, 3), key=lambda r: abs(M[r][i])); M[i], M[piv] = M[piv], M[i]
        if abs(M[i][i]) < 1e-9: return [Sz / n, 0, 0]
        for r in range(3):
            if r != i:
                k = M[r][i] / M[i][i]; M[r] = [a - k * b for a, b in zip(M[r], M[i])]
    a, b, c = (M[i][3] / M[i][i] for i in range(3))
    # keep the slope sane (survey-grade airfields are within ~1 %)
    return [round(a, 3), round(max(-0.01, min(0.01, b)), 6), round(max(-0.01, min(0.01, c)), 6)]

def load_oa():
    airports = {r['ident']: r for r in csv.DictReader(open(os.path.join(OA, 'airports.csv'))) if r['ident'] in AIRPORTS}
    runways, freqs = {}, {}
    for r in csv.DictReader(open(os.path.join(OA, 'runways.csv'))):
        if r['airport_ident'] in AIRPORTS and r['closed'] != '1': runways.setdefault(r['airport_ident'], []).append(r)
    for r in csv.DictReader(open(os.path.join(OA, 'airport-frequencies.csv'))):
        if r['airport_ident'] in AIRPORTS: freqs.setdefault(r['airport_ident'], []).append(r)
    vors = []
    for r in csv.DictReader(open(os.path.join(OA, 'navaids.csv'))):
        if r['iso_country'] not in ('CN', 'HK', 'MO') or 'VOR' not in r['type']: continue
        try: lat, lon = float(r['latitude_deg']), float(r['longitude_deg'])
        except ValueError: continue
        mv = r['magnetic_variation_deg']
        vors.append({'id': r['ident'], 'name': r['name'].upper(), 'type': r['type'], 'freq': round(float(r['frequency_khz']) / 1000, 2),
                     'lat': lat, 'lon': lon, 'elev': round(float(r['elevation_ft'] or 0), 1), 'magvar': float(mv) if mv else None})
    return {'airports': airports, 'runways': runways, 'freqs': freqs, 'vors': vors}

if __name__ == '__main__':
    oa = load_oa()
    out_dir = os.path.join(ROOT, 'data', 'airports')
    idx_path = os.path.join(ROOT, 'data', 'index.json')
    idx = json.load(open(idx_path))
    for icao in (sys.argv[1:] or AIRPORTS):
        if not os.path.exists(os.path.join(OSM, icao + '.json')): print(icao, 'no OSM data yet'); continue
        d = build(icao, oa)
        json.dump(d, open(os.path.join(out_dir, icao + '.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
        nst = len([s for s in d['osm']['stands'] if s['kind'] == 'gate' and s['ref']])
        entry = {'icao': icao, 'name': d['name'], 'city': d['city'], 'state': d['state'], 'country': d['country'],
                 'nameZh': d['nameZh'], 'cityZh': d['cityZh'], 'lat': d['lat'], 'lon': d['lon'], 'elevFt': d['elevFt'],
                 'runways': [r['id'] for r in d['runways']], 'tower': True, 'stands': nst}
        idx['airports'] = [a for a in idx['airports'] if a['icao'] != icao] + [entry]
        print(f"{icao}: {len(d['runways'])} rwys {[r['id'] for r in d['runways']]}, magvar {d['magvar']}, elev {d['elevFt']} ft, "
              f"{len(d['osm']['ways'])} ways, {len(d['osm']['edges'])} edges, {len(d['osm']['holds'])} holds, {nst} named gates, "
              f"{len(d['osm']['stands'])} stands, {len(d['osm']['aprons'])} aprons, {len(d['osm']['buildings'])} bldgs, "
              f"{len(d['osm']['jetBridges'])} jetbridges, tower {'OSM' if d['osm']['tower'] else 'none'}, {len(d['freqs'])} freqs, "
              f"{os.path.getsize(os.path.join(out_dir, icao + '.json')) // 1024} KB")
    json.dump(idx, open(idx_path, 'w'), indent=1, ensure_ascii=False)
