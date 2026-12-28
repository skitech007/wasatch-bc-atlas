"""Alta in 3D, step 2 of 3: ground, snow surface, cliffs, what lies below, the way down, trees, light.

Reads   work/dem2018.npy, dem2020.npy, dem2023.npy   USGS 3DEP 1 m bare-earth (alta3d_fetch.py)
        work/pts_*.npz                               highest lidar hit per metre (USGS 3DEP point cloud, flown 2018-08-09)
        work/osm.json, osm2.json                     OpenStreetMap (ODbL)
Writes  work/*.npy for alta3d_pack.py

Grid: UTM 12N, 1 m, west edge 444700, north edge 4494480, 4800 x 4480 m, row 0 in the north.
Everything here is worked out on snow-free ground.
"""
import json, sys, time
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd
from pyproj import Transformer

E0, N1, W, H = 444700, 4494480, 4800, 4480
CLIFF_DEG, KEEP_DEG = 55, 50     # a cliff starts where 1 m ground is this steep, and goes on while it stays above KEEP_DEG
CLIFF_MIN_M = 3.0                # smaller steps than this (10 ft) aren't called cliffs
SKI_MAX_DEG = 53                 # steeper 2 m cells are never used for a way down
FT = 3.28084
work = sys.argv[1]
t0 = time.time()
say = lambda *a: print(f'{time.time() - t0:5.1f}s', *a, flush=True)
to_utm = Transformer.from_crs(4326, 26912, always_xy=True)


def ground():
    a, b, c = (np.load(f'{work}/dem{y}.npy') for y in (2023, 2018, 2020))
    g = np.where(np.isnan(a), b + np.nanmedian(a - b), a)
    g = np.where(np.isnan(g), c + np.nanmedian(a - c), g)
    bad = np.isnan(g)
    if bad.any():
        g = g[tuple(nd.distance_transform_edt(bad, return_distances=False, return_indices=True))]
    say('ground', g.min(), g.max(), 'filled', int(bad.sum()))
    return g.astype('f4'), b


def slope_deg(z, d):
    gy, gx = np.gradient(z, d)
    return np.degrees(np.arctan(np.hypot(gx, gy))).astype('f4')


D8 = np.array([[-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]])   # N NE E SE S SW W NW


@njit(cache=True)
def run_drop(z, steep, order, sign):
    """Metres of unbroken steep ground below (sign 1) or above (-1) each cell, along the steepest way."""
    H, W = z.shape
    out = np.zeros((H, W), np.float32)
    for k in order:
        r, c = k // W, k % W
        if not steep[r, c]:
            continue
        best, br, bc = 0.0, -1, -1
        for i in range(8):
            y, x = r + D8[i, 0], c + D8[i, 1]
            if 0 <= y < H and 0 <= x < W:
                g = sign * (z[r, c] - z[y, x]) / (1.0 if i % 2 == 0 else 1.41421356)
                if g > best:
                    best, br, bc = g, y, x
        if br >= 0:
            out[r, c] = abs(z[r, c] - z[br, bc]) + (out[br, bc] if steep[br, bc] else 0)
    return out


def cliffs(g):
    s = slope_deg(g, 1)
    keep = s >= KEEP_DEG
    lab, n = nd.label(keep, np.ones((3, 3)))
    core = np.zeros(n + 1, bool); core[np.unique(lab[s >= CLIFF_DEG])] = True; core[0] = False
    keep = core[lab]
    asc = np.argsort(g, axis=None, kind='stable')
    drop = run_drop(g, keep, asc, 1) + run_drop(g, keep, asc[::-1], -1)
    drop[~keep | (s < CLIFF_DEG - 2)] = 0
    drop[drop < CLIFF_MIN_M] = 0
    # a speck of steep cells isn't a cliff: keep patches of 6 m2 or more
    lab, n = nd.label(drop > 0, np.ones((3, 3)))
    size = np.bincount(lab.ravel()); size[0] = 0
    drop[size[lab] < 6] = 0
    say('cliffs: share of ground', round(float((drop > 0).mean() * 100), 2), '% tallest', round(float(drop.max() * FT)), 'ft')
    return drop, s


def snow_surface(g, s):
    """Snow buries bumps and roads but not cliffs: smooth where it's skiable, leave rock as it is."""
    soft = nd.gaussian_filter(g, 1.6)
    k = np.clip((nd.gaussian_filter(s, 1.0) - 42) / 12, 0, 1)
    return (soft * (1 - k) + g * k).astype('f4')


@njit(cache=True)
def below(z, cliff, order, d, reach):
    """Share of the ways straight down from each cell that go over a cliff, fading with distance (reach, m)."""
    H, W = z.shape
    e = np.zeros((H, W), np.float32)
    near = np.zeros((H, W), np.float32)     # height of the cliff met, weighted the same way
    for k in order:
        r, c = k // W, k % W
        if cliff[r, c] > 0:
            e[r, c] = 1; near[r, c] = cliff[r, c]
            continue
        tot = 0.0; v = 0.0; hgt = 0.0; steepest = 0.0
        for i in range(8):
            y, x = r + D8[i, 0], c + D8[i, 1]
            if 0 <= y < H and 0 <= x < W:
                L = d * (1.0 if i % 2 == 0 else 1.41421356)
                t = (z[r, c] - z[y, x]) / L
                if t > 0:
                    w = t * t
                    f = np.exp(-L / reach)
                    tot += w; v += w * e[y, x] * f; hgt += w * near[y, x] * f
                    steepest = max(steepest, t)
        if tot > 0:
            run = min(1.0, max(0.0, (steepest - 0.27) / 0.2))     # nothing slides far below ~15 degrees
            e[r, c] = v / tot * run; near[r, c] = hgt / tot * run
    return e, near


@njit(cache=True)
def way_down(z, cost, ok, src, d):
    """Cheapest way down to a lift or the road from every cell (Dijkstra, run uphill from the bottom).
    Moves may climb a little (a short sidestep or a flat run-out), never through a blocked cell or
    diagonally past one. Returns the first step of the way (D8), 8 at the bottom, 9 where there is none."""
    H, W = z.shape
    INF = np.float32(1e30)
    dist = np.full((H, W), INF, np.float32)
    nxt = np.full((H, W), 9, np.uint8)
    # bucket queue: costs are small, so buckets one unit wide keep it close to exact
    NB = 1 << 16
    head = np.full(NB, -1, np.int32)
    link = np.full(H * W * 2, -1, np.int32); node = np.empty(H * W * 2, np.int32); key = np.empty(H * W * 2, np.float32)
    free = 0
    for k in range(H * W):
        r, c = k // W, k % W
        if src[r, c] and ok[r, c]:
            dist[r, c] = 0; nxt[r, c] = 8
            node[free] = k; key[free] = 0; link[free] = head[0]; head[0] = free; free += 1
    b = 0
    while b < NB:
        q = head[b]
        if q < 0:
            b += 1
            continue
        head[b] = link[q]
        k = node[q]; r, c = k // W, k % W
        if key[q] > dist[r, c]:
            continue
        for i in range(8):
            y, x = r + D8[i, 0], c + D8[i, 1]           # y, x is uphill of r, c on the way
            if not (0 <= y < H and 0 <= x < W) or not ok[y, x]:
                continue
            diag = i % 2 == 1
            if diag and not (ok[r, x] and ok[y, c]):
                continue
            L = d * (1.41421356 if diag else 1.0)
            t = (z[y, x] - z[r, c]) / L                  # + is downhill in the direction of travel
            if t < -0.18:                                # no climbing steeper than about 10 degrees
                continue
            m = 1.0 + (25.0 * -t if t < 0 else 0.0)
            nd_ = dist[r, c] + L * m * 0.5 * (cost[r, c] + cost[y, x])
            if nd_ < dist[y, x] - 1e-3 and free < len(node):
                dist[y, x] = nd_; nxt[y, x] = (i + 4) % 8
                bb = min(NB - 1, int(nd_))
                node[free] = y * W + x; key[free] = nd_; link[free] = head[bb]; head[bb] = free; free += 1
    return nxt, dist


@njit(cache=True)
def steepest_on_way(nxt, dist, s):
    """Steepest ground met on the way down from each cell."""
    H, W = nxt.shape
    out = np.zeros((H, W), np.float32)
    for k in np.argsort(dist.ravel()):
        r, c = k // W, k % W
        i = nxt[r, c]
        if i < 8:
            out[r, c] = max(s[r, c], out[r + D8[i, 0], c + D8[i, 1]])
        elif i == 8:
            out[r, c] = s[r, c]
    return out


@njit(parallel=True, cache=True)
def light(z, d, sun_az, sun_alt, ndir=16, far=260.0):
    """Sky seen (0-1) and sun (0-1, soft edge) for each cell, by looking along rays."""
    H, W = z.shape
    sky = np.zeros((H, W), np.float32); sun = np.zeros((H, W), np.float32)
    steps = np.array([1, 2, 3, 5, 8, 12, 18, 27, 40, 60, 90, 130], np.float32)
    sx, sy, ta = np.sin(sun_az), -np.cos(sun_az), np.tan(sun_alt)
    for r in prange(H):
        for c in range(W):
            z0 = z[r, c]; tot = 0.0
            for a in range(ndir):
                an = 2 * np.pi * a / ndir; dx, dy = np.sin(an), -np.cos(an); mx = 0.0
                for st in steps:
                    if st * d > far: break
                    y, x = int(r + dy * st + .5), int(c + dx * st + .5)
                    if not (0 <= y < H and 0 <= x < W): break
                    mx = max(mx, (z[y, x] - z0) / (st * d))
                tot += 1 - mx / np.sqrt(1 + mx * mx)
            sky[r, c] = tot / ndir
            mg = 1.0; t = 1.5
            while t * d < 1500:
                y, x = r + sy * t, c + sx * t
                if not (0 <= y < H - 1 and 0 <= x < W - 1): break
                hgt = z[int(y), int(x)] - z0 - ta * t * d
                mg = min(mg, 0.5 - hgt / (0.05 * t * d + 0.6) * 0.5)
                if mg <= 0: break
                t *= 1.035; t += 0.6
            sun[r, c] = max(0.0, mg)
    return sky, sun


def rc(lon, lat, d=1):
    x, y = to_utm.transform(lon, lat)
    return (N1 - np.asarray(y)) / d, (np.asarray(x) - E0) / d


def paint(shape, geoms, d, width=None):
    """Mask of polygons (or of lines `width` metres wide) given as lon/lat lists."""
    from PIL import Image, ImageDraw
    im = Image.new('L', (shape[1], shape[0])); dr = ImageDraw.Draw(im)
    for g in geoms:
        r, c = rc([p[0] for p in g], [p[1] for p in g], d)
        pts = list(zip(np.atleast_1d(c).tolist(), np.atleast_1d(r).tolist()))
        if width is None:
            if len(pts) > 2: dr.polygon(pts, fill=1)
        else: dr.line(pts, fill=1, width=max(1, round(width / d)))
    return np.array(im) > 0


def geom(e):
    if e.get('geometry'): return [[(p['lon'], p['lat']) for p in e['geometry']]]
    return [[(p['lon'], p['lat']) for p in m['geometry']] for m in e.get('members', []) if m.get('geometry')]


def half(a, f=np.mean):
    return f(a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2), axis=(1, 3))


def main():
    osm = json.load(open(f'{work}/osm2.json'))['elements']; pist = json.load(open(f'{work}/osm.json'))['elements']
    alta = geom(next(e for e in osm if e['tags'].get('landuse') == 'winter_sports' and e['tags'].get('name') == 'Alta Ski Area'))
    g, g18 = ground()
    drop, s1 = cliffs(g)
    z = snow_surface(g, s1)
    np.save(f'{work}/snow.npy', z); np.save(f'{work}/drop.npy', drop); np.save(f'{work}/slope1.npy', s1)

    # trees: highest hit above the ground of the same flight
    top = np.max([np.load(f'{work}/pts_{d}_{i}.npz')['top'] for d in (5, 11) for i in range(6)], axis=0).reshape(H, W)
    base = np.where(np.isnan(g18), g, g18)
    chm = np.where(top > -1e8, top - base, np.nan).astype('f4')
    say('metres with a hit', round(float(np.isfinite(chm).mean() * 100), 1), '%')
    chm = np.where(np.isnan(chm), 0, chm); chm[(chm > 45) | (chm < 0)] = 0
    bld = paint((H, W), [q for e in osm if 'building' in e['tags'] for q in geom(e)], 1)
    bld_h = chm.copy()
    cable = paint((H, W), [q for e in osm if e['tags'].get('aerialway') in ('chair_lift', 'cable_car', 'rope_tow', 'zip_line') and 'geometry' in e for q in geom(e)], 1, 9)
    chm[nd.binary_dilation(bld, iterations=3)] = 0
    chm[cable] = 0
    # rock: a "tree" standing on a cliff cell is usually the lip of the cliff above
    lip = nd.maximum_filter(drop, 3) > 0
    chm[lip & (chm < nd.maximum_filter(drop, 5) + 1)] = 0
    chm = nd.median_filter(chm, 3) * .35 + chm * .65
    sm = nd.gaussian_filter(chm, .7)
    peak = (sm == nd.maximum_filter(sm, size=3)) & (chm >= 2.4)
    big = nd.maximum_filter(sm, footprint=np.hypot(*np.mgrid[-2:3, -2:3]) <= 2.3)
    peak &= (sm >= big) | (chm < 7) & (sm == nd.maximum_filter(sm, size=3))
    r, c = np.nonzero(peak); h = nd.maximum_filter(chm, 3)[r, c]
    trees = np.stack([c + .5, r + .5, h], 1).astype('f4')
    canopy = nd.gaussian_filter((chm > 2).astype('f4'), 1.2)
    np.save(f'{work}/trees.npy', trees); np.save(f'{work}/bldh.npy', bld_h); say('trees', len(trees), 'heights m', np.percentile(h, [5, 50, 95]).round(1), 'cover', round(float((chm > 2).mean() * 100), 1), '%')

    # 2 m grids
    z2 = half(z).astype('f4'); g2 = half(g).astype('f4'); cl2 = half(drop, np.max); can2 = half(canopy)
    s2 = slope_deg(z2, 2)
    asc = np.argsort(z2, axis=None, kind='stable')
    exp, exph = below(z2, cl2, asc, 2.0, 90.0)
    np.save(f'{work}/below.npy', exp); np.save(f'{work}/cliff2.npy', cl2); np.save(f'{work}/z2.npy', z2); np.save(f'{work}/canopy2.npy', can2)
    say('ground above a cliff', round(float((exp > .35).mean() * 100), 1), '%')

    area = paint(z2.shape, alta, 2)
    field = nd.binary_dilation(area, iterations=40)
    s2g = slope_deg(g2, 2)
    # a cell is shut by a cliff if a quarter of it is one, or by ground steeper than SKI_MAX_DEG
    shut = (half((drop > 0).astype('f4')) >= .25) | (np.minimum(s2, s2g) > SKI_MAX_DEG)
    water = paint(z2.shape, [q for e in osm if e['tags'].get('natural') == 'water' for q in geom(e)], 2)
    cost = 1 + (s2 / 35) ** 2 + 6 * np.clip((s2 - 35) / 10, 0, None) ** 2 + 5 * np.clip(can2 * 1.4, 0, 1)
    # the bottom: lift loading areas and the road through the two bases
    lifts = [e for e in osm if e['tags'].get('aerialway') == 'chair_lift' and e.get('geometry')]
    src = np.zeros(z2.shape, bool)
    for e in lifts:
        if e['tags'].get('name') not in ('Collins', 'Wildcat', 'Sunnyside', 'Sugarloaf', 'Supreme'): continue
        ends = [e['geometry'][0], e['geometry'][-1]]
        rr = [tuple(int(v) for v in rc(p['lon'], p['lat'], 2)) for p in ends]
        lo = min(rr, key=lambda q: z2[min(max(q[0], 0), z2.shape[0] - 1), min(max(q[1], 0), z2.shape[1] - 1)])
        src[lo[0] - 8:lo[0] + 9, lo[1] - 8:lo[1] + 9] = True; say('  bottom of', e['tags']['name'], lo, round(float(z2[lo] * FT)), 'ft')
    ok = field & ~shut
    nxt, dist = way_down(z2, cost.astype('f4'), ok, src, 2.0)
    mx = steepest_on_way(nxt, np.where(dist > 1e29, 1e30, dist), s2)
    stuck = ok & (nxt == 9)
    # specks a few metres across are ledges and noise, not places to ski into
    lab, n = nd.label(stuck); size = np.bincount(lab.ravel()); size[0] = 0; stuck &= size[lab] >= 12
    say('inside Alta: no way down', round(float((stuck & area).sum() / area.sum() * 100), 2), '% shut', round(float((shut & area).sum() / area.sum() * 100), 2), '%')
    say('steepest on the way, share of Alta', {t: round(float(((mx > t) & area & (nxt < 9)).sum() / area.sum() * 100), 1) for t in (30, 35, 40, 45, 50)})
    np.savez(f'{work}/way.npz', nxt=nxt, mx=mx, stuck=stuck, shut=shut, area=area, field=field, src=src)

    sky, sun = light(z2 + np.clip(half(chm) - 1, 0, None) * .55, 2.0, np.radians(68), np.radians(36))
    np.save(f'{work}/sky.npy', sky); np.save(f'{work}/sun.npy', sun); np.save(f'{work}/water2.npy', water)
    say('done')


if __name__ == '__main__':
    main()
