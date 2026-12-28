"""Alta in 3D, step 3 of 3: pack the grids and the runs, lifts, lodges and cliff heights for alta3d.js.

Usage: python tools/alta3d_pack.py WORK OUT      (WORK as in alta3d_terrain.py; OUT = tiles/alta3d/v1)

ground.bin  1 m snow surface, 16 bit in 5 cm steps, plane-predicted, deflated
over.bin    2 m layers, one byte a cell: cliff height, below a cliff or not, way down
light.webp  2 m: open sky, sun, tree cover
trees.bin   x, y (10 cm), height (20 cm)
ring.bin    the mountains around, 70 m    ring.webp, photo.webp   USGS winter aerial photo
alta.json   runs, areas, lifts, lodges, peaks, cliff heights
"""
import json, re, sys, zlib
from collections import Counter
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from pyproj import Transformer

work, out = Path(sys.argv[1]), Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
E0, N1, W, H = 444700, 4494480, 4800, 4480
FT, Z0, ZQ = 3.28084, 2470.0, 0.05
to_utm = Transformer.from_crs(4326, 26912, always_xy=True)

# Lines OpenStreetMap has that Alta's own 2026-27 trail map doesn't name
OFF_MAP = {'Thirds', 'Main Chute', 'Little Chute', 'High Notch Chute', 'Hourglass Chute', 'Erosion Gullies', 'Sneaky Pete', 'Keyhole Gulch',
           'Cecret Cutoff', 'East Greeley Traverse', "Eddie's Sidestep/Bootpack", 'Gunsight Sidestep', 'High Traverse (Upper Level)',
           'Yellow Trail Sidestep', 'Who Cares'}
# Spelled as Alta's map spells them; None: a name Alta no longer uses
RENAME = {'180° Bend': '180 Bend', 'No name': 'No Name', 'Patsy Marley': 'Patsey Marley', "Nina's Curve": "Nina's", 'East Baldy Traverse': 'EBT',
          'Spiney Chutes Area': 'Spiney Chutes', 'Blackjack Snowbird Return': 'Blackjack / Snowbird Return', "Eddie's Sidestep/Bootpack": "Eddie's Sidestep",
          'High Traverse (Upper Level)': 'Upper High Traverse', 'Albion Basin Road': 'Summer Road', 'White Squaw Area': None}
TRAVERSE = re.compile(r'travers|sidestep|bootpack|cutoff|return|out run|\bEBT\b|summer road', re.I)


def deflate(b): c = zlib.compressobj(9, zlib.DEFLATED, 15, 9); return c.compress(b) + c.flush()
def save(name, b): (out / name).write_bytes(b); print(f'{name:12} {len(b) / 1e6:.2f} MB')
def xy(g): x, y = to_utm.transform([p['lon'] for p in g], [p['lat'] for p in g]); return np.stack([np.array(x) - E0, N1 - np.array(y)], 1)
def inside(pts, ring):
    x, y = pts[:, 0], pts[:, 1]; s = np.zeros(len(pts), bool)
    for (x1, y1), (x2, y2) in zip(ring, np.roll(ring, 1, 0)):
        with np.errstate(divide='ignore', invalid='ignore'): s ^= ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return s
def at(a, p, d=1): return a[np.clip((p[:, 1] / d).astype(int), 0, a.shape[0] - 1), np.clip((p[:, 0] / d).astype(int), 0, a.shape[1] - 1)]
def dense(p, step):
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; n = max(2, int(s[-1] / step) + 1); t = np.linspace(0, s[-1], n)
    return np.stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], 1), t
rnd = lambda p: [[round(float(a), 1), round(float(b), 1)] for a, b in p]

snow, drop = np.load(work / 'snow.npy'), np.load(work / 'drop.npy')
way = np.load(work / 'way.npz')

# ---- ground
v = np.round((snow - Z0) / ZQ).astype('i4'); assert v.min() >= 0 and v.max() < 65536
p = np.zeros_like(v); p[1:, 1:] = v[1:, :-1] + v[:-1, 1:] - v[:-1, :-1]; p[0, 1:] = v[0, :-1]; p[1:, 0] = v[:-1, 0]
r = v - p; r[0, 0] = 0; zz = np.where(r >= 0, 2 * r, -2 * r - 1)
esc = zz[zz >= 255].astype('<u2')
save('ground.bin', np.array([v[0, 0], len(esc)], '<u4').tobytes() + deflate(np.minimum(zz, 255).astype('u1').tobytes() + esc.tobytes()))

# ---- 2 m layers
u8 = lambda a: np.clip(np.round(a), 0, 255).astype('u1')
cl2 = np.load(work / 'cliff2.npy')
nxt = way['nxt'].copy(); nxt[way['shut'] | ~way['field']] = 10; nxt[way['stuck'] & way['area']] = 9; nxt[(nxt == 9) & ~(way['stuck'] & way['area'])] = 10
L = {'cliff': u8(np.where(cl2 > 0, np.maximum(1, cl2 * FT / 2), 0)), 'below': u8(np.load(work / 'below.npy') * 255), 'way': nxt.astype('u1') | (way['area'].astype('u1') << 4)}
buf = b''
for k, a in L.items():
    if k == 'below': a = (a >> 2) << 2; a = np.diff(a, axis=1, prepend=np.zeros((a.shape[0], 1), 'u1')).astype('u1')
    buf += a.tobytes(); print('  ', k, round(len(deflate(a.tobytes())) / 1e6, 2))
save('over.bin', deflate(buf))
# sky, sun and tree cover only colour the ground, so a picture will do: red, green, blue
Image.fromarray(np.stack([u8(np.load(work / f'{k}.npy') * 255) for k in ('sky', 'sun', 'canopy2')], -1)).save(out / 'light.webp', quality=82, method=6)
print('light.webp', (out / 'light.webp').stat().st_size / 1e6)

# ---- trees, grouped in 160 m squares, tallest first in each so a far square can draw just the tallest
t = np.load(work / 'trees.npy'); sq = (t[:, 1] // 160).astype(int) * 30 + (t[:, 0] // 160).astype(int); o = np.lexsort((-t[:, 2], sq)); t, sq = t[o], sq[o]
rng = np.random.default_rng(1); jit = rng.uniform(-.35, .35, (len(t), 2))
n = np.bincount(sq, minlength=30 * 28).astype('<u2')
save('trees.bin', deflate(n.tobytes() + np.round((t[:, 0] + jit[:, 0]) * 10).astype('<u2').tobytes() + np.round((t[:, 1] + jit[:, 1]) * 10).astype('<u2').tobytes() + u8(t[:, 2] * 5).tobytes()))

# ---- the mountains around
rd = np.load(work / 'ring_dem.npy'); save('ring.bin', deflate(np.round(rd * 4).astype('<u2').tobytes()))
Image.open(work / 'ring_pic.png').save(out / 'ring.webp', quality=72, method=6); Image.open(work / 'near_pic.png').save(out / 'photo.webp', quality=74, method=6)
print('ring.webp', (out / 'ring.webp').stat().st_size / 1e6, 'photo.webp', (out / 'photo.webp').stat().st_size / 1e6)

# ---- runs
osm = json.load(open(work / 'osm2.json'))['elements']; pist = json.load(open(work / 'osm.json'))['elements']
ring = xy(next(e for e in osm if e['tags'].get('landuse') == 'winter_sports' and e['tags'].get('name') == 'Alta Ski Area')['geometry'])
sm = nd.gaussian_filter(snow, 2)
clear = nd.distance_transform_edt(drop == 0)      # metres to the nearest cliff
_, (ir, ic) = nd.distance_transform_edt(drop == 0, return_indices=True)
runs, areas = [], []
for e in pist:
    tg = e['tags']
    if 'piste:type' not in tg or not e.get('geometry'): continue
    q = xy(e['geometry'])
    if inside(q, ring).mean() < .4: continue
    name = tg.get('name', ''); name = RENAME.get(name, name)
    if name is None: continue
    lvl = {'novice': 0, 'easy': 0, 'intermediate': 1, 'advanced': 2, 'expert': 3, 'freeride': 3, 'extreme': 3}.get(tg.get('piste:difficulty'), 2)
    if tg.get('area') == 'yes': areas.append({'n': name, 'd': lvl, 'c': rnd([q[:-1].mean(0)])[0], 'p': rnd(q)}); continue
    dp, s = dense(q, 4); z = at(sm, dp)
    if z[0] < z[-1]: q, dp, z = q[::-1], dp[::-1], z[::-1]
    k = max(1, min(5, len(z) - 1)); pitch = np.degrees(np.arctan((z[:-k] - z[k:]) / (s[k] - s[0])))      # over 20 m
    near = at(clear, dp); i = int(near.argmin()); inr, inc = (at(ir, dp)[i], at(ic, dp)[i]); hgt = drop[max(0, inr - 6):inr + 7, max(0, inc - 6):inc + 7].max() * FT
    o = {'n': name, 'd': lvl, 'p': rnd(q), 'len': round(float(s[-1] * FT)), 'vert': round(float((z[0] - z[-1]) * FT)), 'avg': round(float(np.degrees(np.arctan2(z[0] - z[-1], s[-1])))), 'max': round(float(pitch.max()))}
    if near[i] < 12: o['cliff'] = [round(float(hgt)), round(float(near[i] * FT))]
    if TRAVERSE.search(name) or (not name and o['avg'] < 7): o['t'] = 1
    if tg.get('name') in OFF_MAP: o['off'] = 1
    if tg.get('piste:grooming') in ('classic', 'mogul;classic') or lvl < 2 and not o.get('t'): o['g'] = 1
    runs.append(o)
print(len(runs), 'lines', len({o['n'] for o in runs if o['n']}), 'names', sum('off' in o for o in runs), 'off the trail map', len(areas), 'areas; with a cliff within 12 m:', sum('cliff' in o for o in runs))

# ---- lifts, lodges, places
lifts = []
pyl = np.array([xy([{'lon': e['lon'], 'lat': e['lat']}])[0] for e in osm if e['tags'].get('aerialway') == 'pylon'])
for e in osm:
    k = e['tags'].get('aerialway')
    if k not in ('chair_lift', 'cable_car', 'rope_tow', 'magic_carpet') or not e.get('geometry'): continue
    q = xy(e['geometry'])
    if not ((q > 0).all() and (q[:, 0] < W).all() and (q[:, 1] < H).all()): continue
    name = re.sub(r' (Lift|Tow)$', '', e['tags'].get('name', ''))
    tw = []
    if k in ('chair_lift', 'cable_car') and len(pyl):
        for pt in pyl:
            for a, b in zip(q[:-1], q[1:]):
                u = np.clip(np.dot(pt - a, b - a) / max(1e-6, np.dot(b - a, b - a)), 0, 1)
                if np.hypot(*(a + u * (b - a) - pt)) < 4: tw.append(pt); break
    lifts.append({'n': name, 'k': k, 'p': rnd(q), 'tw': rnd(tw), 'alta': int(inside(q, ring).mean() > .5)})
bh = np.load(work / 'bldh.npy'); blds = []
for e in osm:
    if 'building' not in e['tags']: continue
    for g in ([e['geometry']] if e.get('geometry') else [m['geometry'] for m in e.get('members', []) if m.get('role') == 'outer' and m.get('geometry')]):
        q = xy(g)
        if (q < 2).any() or (q[:, 0] > W - 2).any() or (q[:, 1] > H - 2).any(): continue
        x0, y0 = np.floor(q.min(0)).astype(int); x1, y1 = np.ceil(q.max(0)).astype(int); gy, gx = np.mgrid[y0:y1 + 1, x0:x1 + 1]
        m = inside(np.stack([gx.ravel() + .5, gy.ravel() + .5], 1), q); hh = bh[y0:y1 + 1, x0:x1 + 1].ravel()[m]; hh = hh[hh > 1.5]
        blds.append({'h': round(float(np.percentile(hh, 70)) if len(hh) > 4 else 4.0, 1), 'p': rnd(q[:-1]), **({'n': e['tags']['name']} if e['tags'].get('name') else {})})
spots = []
for e in osm:
    tg = e['tags']; k = tg.get('natural')
    if e['type'] == 'node' and k in ('peak', 'saddle') and tg.get('name'):
        q = xy([{'lon': e['lon'], 'lat': e['lat']}])[0]
        if 0 < q[0] < W and 0 < q[1] < H:
            i = q.astype(int); best = snow[max(0, i[1] - 25):i[1] + 26, max(0, i[0] - 25):i[0] + 26].max() if k == 'peak' else snow[i[1], i[0]]
            spots.append({'n': tg['name'], 'k': k, 'c': rnd([q])[0], 'ft': round(float(best * FT))})
    if tg.get('name') == 'Cecret Lake' and e.get('geometry'): spots.append({'n': 'Cecret Lake', 'k': 'lake', 'c': rnd([xy(e['geometry']).mean(0)])[0]})
# Alta's trail map marks Snake Pit as permanently closed; placed by eye from that map, between Home Run and High Nowhere
x, y = to_utm.transform(-111.6262, 40.5873); spots.append({'n': 'Snake Pit', 'k': 'closed', 'c': rnd([[x - E0, N1 - y]])[0]})

# ---- cliff heights: the tallest point of each cliff, 40 m or more apart, marked at its top edge
yy, xx = np.nonzero(drop >= 4.5); o = np.argsort(-drop[yy, xx]); taken = np.zeros((H // 10 + 9, W // 10 + 9), bool); marks = []
field = np.repeat(np.repeat(way['area'], 2, 0), 2, 1)
for i in o:
    r, c = yy[i], xx[i]
    if not field[r, c] or taken[r // 10 + 4, c // 10 + 4]: continue
    taken[r // 10:r // 10 + 9, c // 10:c // 10 + 9] = True; d = drop[r, c]
    for _ in range(300):
        a = snow[max(0, r - 1):r + 2, max(0, c - 1):c + 2]; j = np.unravel_index(a.argmax(), a.shape); nr, nc = max(0, r - 1) + j[0], max(0, c - 1) + j[1]
        if (nr, nc) == (r, c) or drop[r, c] == 0: break
        r, c = nr, nc
    marks.append([int(c), int(r), int(round(d * FT / 5) * 5)])
marks.sort(key=lambda m: -m[2])
print(len(marks), 'cliff heights, tallest', marks[:5], Counter(min(200, m[2] // 20 * 20) for m in marks))
road = [rnd(xy(e['geometry'])) for e in osm if e['tags'].get('highway') in ('secondary',) and e.get('geometry')]
save('alta.json', json.dumps({'runs': runs, 'areas': areas, 'lifts': lifts, 'bld': blds, 'spots': spots, 'cliffs': marks, 'edge': rnd(ring), 'road': road}, ensure_ascii=False, separators=(',', ':')).encode())
