"""Alta in 3D, step 1 of 3: fetch what the map is made from.

Usage: python tools/alta3d_fetch.py WORK [dem] [osm] [ring] [points]      (WORK: a folder outside the repo, about 6 GB; no part named: all)
Then   python tools/alta3d_terrain.py WORK
       python tools/alta3d_pack.py WORK tiles/alta3d/v1
       python tools/alta3d_photos.py CACHE

dem      USGS 3DEP 1 m bare-earth elevation: flown 2018 (Central Utah QL1), 2020 (north-central Utah) and 2023 (Forest Service)
points   USGS 3DEP point cloud, Central Utah QL1 2018 (flown over Alta on 2018-08-09), the usgs-lidar-public copy on AWS: highest hit per metre
osm      OpenStreetMap through the Overpass API (© OpenStreetMap contributors, ODbL): ski runs, lifts, buildings, peaks, roads
ring     the mountains around: AWS Terrain Tiles (USGS 3DEP) and the USGS Imagery Only aerial photo
"""
import io, json, subprocess, sys, time, urllib.parse, urllib.request
import concurrent.futures as cf
from pathlib import Path
import numpy as np
from pyproj import Transformer

E0, N1, W, H = 444700, 4494480, 4800, 4480      # the grid of alta3d_terrain.py: UTM 12N, 1 m
RING = (436000, 4501400, 22400, 20160)          # 22.4 x 20.2 km around Alta
UA = {'User-Agent': 'map-build/1.0'}
EPT = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/USGS_LPC_UT_Central_QL1_B1_2018_LAS_2019'
DEM = {2018: 'UT_Central_QL1_B1_2018/TIFF/USGS_one_meter_x44y450_UT_Central_QL1_B1_2018.tif',
       2020: 'UT_StatewideNCentral_2020_A20/TIFF/USGS_1M_12_x44y450_UT_StatewideNCentral_2020_A20.tif',
       2023: 'NV_USFSR4_D23/TIFF/USGS_1M_12_x44y450_NV_USFSR4_D23.tif'}
BOX, WIDE = '40.560,-111.665,40.600,-111.605', '40.555,-111.668,40.606,-111.590'
OSM = {'osm.json': f'[out:json][timeout:50];(way["piste:type"]({BOX});relation["piste:type"]({BOX});way["aerialway"]({BOX});nwr["natural"~"cliff|peak|bare_rock|scree|saddle|ridge|arete"]({BOX}););out tags geom;',
       'osm2.json': f'[out:json][timeout:80][bbox:{WIDE}];(nwr["landuse"="winter_sports"];nwr["leisure"~"ski_resort|sports_centre|nature_reserve"];nwr["site"="piste"];way["building"];node["aerialway"];way["aerialway"];nwr["barrier"~"gate|fence|rope"];'
                    'way["natural"="water"];relation["natural"="water"];way["highway"];nwr["amenity"];nwr["tourism"];nwr["emergency"];nwr["place"];nwr["natural"~"peak|saddle"];nwr["avalanche_protection"];nwr["ski"];nwr["natural"="valley"];way["natural"~"cliff|ridge|arete"];);out tags geom;'}
TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
PHOTO = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'


def get(url, data=None, tries=4, timeout=60):
    for a in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(url, data=data, headers=UA), timeout=timeout).read()
        except Exception:
            if a == tries - 1: raise
            time.sleep(1 + 2 * a)


def dem(work):
    import rasterio
    from rasterio.windows import from_bounds
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MULTIPLEX='YES', GDAL_HTTP_MERGE_CONSECUTIVE_RANGES='YES'):
        for y, path in DEM.items():
            with rasterio.open('/vsicurl/https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/' + path) as r:
                a = r.read(1, window=from_bounds(E0, N1 - H, E0 + W, N1, r.transform)); a = np.where(a == r.nodata, np.nan, a).astype('f4')
            np.save(work / f'dem{y}.npy', a); print('dem', y, a.shape, 'missing', round(float(np.isnan(a).mean()), 4), flush=True)


def osm(work):
    for f, q in OSM.items():
        raw = get('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': q}).encode(), timeout=120)
        print('osm', f, len(json.loads(raw)['elements']), 'elements', flush=True); (work / f).write_bytes(raw)


def tiles(url, z, box, n, m, is_dem=False):
    """a web-mercator tile layer, sampled on an n x m grid over box (west, north, width, height in UTM)"""
    from PIL import Image
    from scipy import ndimage as nd
    e, no = np.meshgrid(box[0] + (np.arange(n) + .5) * box[2] / n, box[1] - (np.arange(m) + .5) * box[3] / m)
    lon, lat = Transformer.from_crs(26912, 4326, always_xy=True).transform(e, no); s, r = 2 ** z * 256, np.radians(lat)
    px, py = (lon + 180) / 360 * s, (1 - np.log(np.tan(r) + 1 / np.cos(r)) / np.pi) / 2 * s
    x0, x1, y0, y1 = int(px.min() // 256), int(px.max() // 256), int(py.min() // 256), int(py.max() // 256)
    im = Image.new('RGB', (256 * (x1 - x0 + 1), 256 * (y1 - y0 + 1))); at = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    with cf.ThreadPoolExecutor(8) as ex:
        for (x, y), raw in zip(at, ex.map(lambda p: get(url.format(z=z, x=p[0], y=p[1])), at)): im.paste(Image.open(io.BytesIO(raw)).convert('RGB'), ((x - x0) * 256, (y - y0) * 256))
    a = np.asarray(im).astype('f4')
    if is_dem: a = (a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768)[..., None]
    c = np.array([py - y0 * 256 - .5, px - x0 * 256 - .5]); o = np.stack([nd.map_coordinates(a[..., k], c, order=1, mode='nearest') for k in range(a.shape[2])], -1)
    return o[..., 0] if is_dem else Image.fromarray(o.astype('u1'))


def ring(work):
    np.save(work / 'ring_dem.npy', tiles(TERRAIN, 12, RING, 320, 288, True).astype('f4'))
    tiles(PHOTO, 14, RING, 1120, 1008).save(work / 'ring_pic.png'); tiles(PHOTO, 16, (E0, N1, W, H), 2400, 2240).save(work / 'near_pic.png'); print('ring', flush=True)


def points(work):
    """which blocks of the point cloud touch the grid, then six processes at a time over them"""
    b = json.loads(get(EPT + '/ept.json'))['bounds']; size = b[3] - b[0]; t = Transformer.from_crs(26912, 3857, always_xy=True)
    c = [t.transform(x, y) for x in (E0, E0 + W) for y in (N1 - H, N1)]; X0, X1, Y0, Y1 = min(p[0] for p in c), max(p[0] for p in c), min(p[1] for p in c), max(p[1] for p in c)

    def hit(k):
        d, x, y, z = map(int, k.split('-')); s = size / 2 ** d; x0, y0, z0 = b[0] + x * s, b[1] + y * s, b[2] + z * s
        return x0 < X1 and x0 + s > X0 and y0 < Y1 and y0 + s > Y0 and z0 < 3700 and z0 + s > 2200
    nodes, todo = {}, ['0-0-0-0']
    with cf.ThreadPoolExecutor(16) as ex:
        while todo:
            more = []
            for h in ex.map(lambda k: json.loads(get(f'{EPT}/ept-hierarchy/{k}.json')), todo):
                for k, v in h.items():
                    if hit(k): more.append(k) if v == -1 else nodes.__setitem__(k, v)
            todo = more
    (work / 'nodes.json').write_text(json.dumps(nodes)); print('points', len(nodes), 'blocks', flush=True)
    for lo, hi in ((5, 10), (11, 11)):      # deeper blocks weren't used
        ps = [subprocess.Popen([sys.executable, __file__, str(work), 'share', str(i), str(lo), str(hi)]) for i in range(6)]
        if any([p.wait() for p in ps]): sys.exit('a share of the point cloud failed: run points again')


def share(work, i, lo, hi):
    import laspy
    nodes = json.loads((work / 'nodes.json').read_text()); ks = sorted(k for k, v in nodes.items() if v > 0 and lo <= int(k.split('-')[0]) <= hi)[i::6]
    t = Transformer.from_crs(3857, 26912, always_xy=True); top = np.full(W * H, -1e9, 'f4')
    with cf.ThreadPoolExecutor(8) as ex:
        for raw in ex.map(lambda k: get(f'{EPT}/ept-data/{k}.laz'), ks):
            l = laspy.read(io.BytesIO(raw)); c = np.asarray(l.classification); ok = (c != 7) & (c != 18)      # not noise
            x, y = t.transform(np.asarray(l.x)[ok], np.asarray(l.y)[ok]); z = np.asarray(l.z)[ok].astype('f4')
            q, r = np.floor(x - E0).astype('i8'), np.floor(N1 - y).astype('i8'); m = (q >= 0) & (q < W) & (r >= 0) & (r < H)
            np.maximum.at(top, (r * W + q)[m], z[m])
    np.savez_compressed(work / f'pts_{lo}_{i}.npz', top=top); print('points', lo, i, len(ks), 'blocks', flush=True)


if __name__ == '__main__':
    work = Path(sys.argv[1]); work.mkdir(parents=True, exist_ok=True); want = sys.argv[2:]
    if want[:1] == ['share']: share(work, *map(int, want[1:4]))
    else:
        for f in (dem, osm, ring, points):
            if not want or f.__name__ in want: f(work)
