#!/usr/bin/env python3
"""Bake the start-screen globe texture: Sentinel-2 cloudless 2020 by EOX (s2maps.eu, CC BY-NC-SA 4.0),
web-mercator zoom-4 tiles stitched and reprojected to one equirectangular image (data/globe/earth.jpg)."""
import io, math, os, urllib.request, concurrent.futures as cf
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); C = os.path.join(HERE, 'cache', 'globe'); Z = 4; N = 2 ** Z
def tile(xy):
    x, y = xy; p = os.path.join(C, f'{Z}_{x}_{y}.jpg')
    if not os.path.exists(p):
        u = f'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{Z}/{y}/{x}.jpg'
        open(p, 'wb').write(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'cleared-sim-builder/1.0'}), timeout=60).read())
    return xy, Image.open(p).convert('RGB')
merc = Image.new('RGB', (256 * N, 256 * N))
with cf.ThreadPoolExecutor(4) as ex:
    for (x, y), im in ex.map(tile, [(x, y) for x in range(N) for y in range(N)]): merc.paste(im, (x * 256, y * 256))
W, H = 4096, 2048; M = merc.size[0]
out = Image.new('RGB', (W, H)); src = merc.load(); dst = out.load()
for j in range(H):
    lat = 90 - (j + 0.5) / H * 180
    la = max(-85.05, min(85.05, lat))
    yy = (1 - math.log(math.tan(math.radians(la)) + 1 / math.cos(math.radians(la))) / math.pi) / 2 * M
    yi = min(M - 1, int(yy))
    for i in range(W):
        dst[i, j] = src[int((i + 0.5) / W * M) % M, yi]
os.makedirs(os.path.join(os.path.dirname(HERE), 'data', 'globe'), exist_ok=True)
out.save(os.path.join(os.path.dirname(HERE), 'data', 'globe', 'earth.jpg'), quality=86)
print('ok', os.path.getsize(os.path.join(os.path.dirname(HERE), 'data', 'globe', 'earth.jpg')) // 1024, 'KB')
