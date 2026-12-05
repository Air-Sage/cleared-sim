#!/usr/bin/env python3
"""Download the OpenStreetMap data around each airport from the OSM API (/api/0.6/map), in small tiles,
sequentially and cached, then merge the tiles into one JSON file per airport (tools/cache/osm/<ICAO>.json).
The Overpass API is not reachable from the build machine, so this uses the main API sparingly."""
import csv, json, math, os, sys, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, 'cache', 'osm')
OA = os.path.join(HERE, 'cache', 'oa')
UA = 'cleared-sim-airport-builder/1.0 (small non-commercial flight-sim scenery build)'
TILE = 0.03

def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 509) or e.code == 429:
                if e.code == 400: return 400, e.read()
                time.sleep(20 * (attempt + 1)); continue
            if e.code >= 500: time.sleep(10 * (attempt + 1)); continue
            raise
        except Exception as e:
            print('  retry', e); time.sleep(10 * (attempt + 1))
    raise RuntimeError('failed ' + url)

def fetch_box(w, s, e, n, depth=0):
    key = f'{w:.4f}_{s:.4f}_{e:.4f}_{n:.4f}'
    path = os.path.join(CACHE, 'tiles', key + '.json')
    if os.path.exists(path):
        return [path]
    code, body = get(f'https://api.openstreetmap.org/api/0.6/map.json?bbox={w:.5f},{s:.5f},{e:.5f},{n:.5f}')
    time.sleep(1.5)
    if code == 400:  # too many nodes: split in four
        print('  split', key, body[:80])
        mx, my = (w + e) / 2, (s + n) / 2
        out = []
        for b in [(w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)]:
            out += fetch_box(*b, depth=depth + 1)
        return out
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(body)
    return [path]

def airport_box(icao):
    A = {r['ident']: r for r in csv.DictReader(open(os.path.join(OA, 'airports.csv')))}[icao]
    lat, lon = float(A['latitude_deg']), float(A['longitude_deg'])
    pts = [(lat, lon)]
    for r in csv.DictReader(open(os.path.join(OA, 'runways.csv'))):
        if r['airport_ident'] != icao: continue
        for p in ('le', 'he'):
            try: pts.append((float(r[p + '_latitude_deg']), float(r[p + '_longitude_deg'])))
            except ValueError: pass
    la = [p[0] for p in pts]; lo = [p[1] for p in pts]
    m = 0.03  # ~3 km margin: terminals, aprons, the whole aerodrome boundary
    s, n = min(la) - m, max(la) + m
    k = 1 / math.cos(math.radians(lat))
    w, e = min(lo) - m * k, max(lo) + m * k
    # at least 9 km across
    if n - s < 0.08: c = (n + s) / 2; s, n = c - 0.04, c + 0.04
    if e - w < 0.08 * k: c = (e + w) / 2; w, e = c - 0.04 * k, c + 0.04 * k
    return w, s, e, n

def fetch_airport(icao):
    out = os.path.join(CACHE, icao + '.json')
    if os.path.exists(out): print(icao, 'cached'); return
    w, s, e, n = airport_box(icao)
    nx, ny = math.ceil((e - w) / TILE), math.ceil((n - s) / TILE)
    print(icao, f'bbox {w:.3f},{s:.3f},{e:.3f},{n:.3f}  tiles {nx}x{ny}')
    files = []
    for i in range(nx):
        for j in range(ny):
            tw, ts = w + (e - w) * i / nx, s + (n - s) * j / ny
            files += fetch_box(tw, ts, w + (e - w) * (i + 1) / nx, s + (n - s) * (j + 1) / ny)
    nodes, ways, rels = {}, {}, {}
    for f in files:
        for el in json.load(open(f))['elements']:
            t = el['type']
            if t == 'node': nodes[el['id']] = [el['lat'], el['lon'], el.get('tags')]
            elif t == 'way': ways[el['id']] = [el['nodes'], el.get('tags', {})]
            else: rels[el['id']] = [[(m['type'], m['ref'], m.get('role', '')) for m in el['members']], el.get('tags', {})]
    json.dump({'bbox': [w, s, e, n], 'nodes': nodes, 'ways': ways, 'rels': rels}, open(out, 'w'))
    print(icao, len(nodes), 'nodes', len(ways), 'ways', len(rels), 'relations')

if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    for icao in sys.argv[1:]:
        fetch_airport(icao)
