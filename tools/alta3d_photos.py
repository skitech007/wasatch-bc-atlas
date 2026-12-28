"""Alta in 3D: photos of entrances, gates and landmarks for the camera pins.

Usage: python tools/alta3d_photos.py CACHE      (CACHE: a folder for the originals, outside the repo)
Writes tiles/alta3d/v1/photos/*.jpg and data/alta3d_photos.json

Every photo here is on Flickr or Wikimedia Commons under a license that allows reuse (CC BY, CC BY-SA or
public domain), checked again on each run; author, license and link travel with it and show on the photo.
A photo is only pinned where its own title, description, tags, GPS or a sign in the picture says it is.
`runs`: shown on those runs, at the top. `at`: metres east and south, as in alta3d_pack.py.
Changes made: made smaller; `crop` (left, top, right, bottom, as shares) where given.
"""
import io, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path
from PIL import Image, ImageOps

PINS = [
    # the sign itself; then the top of Collins with the same sign at left
    dict(n='High Traverse', runs=['High Traverse'], pics=[('fl', 'cpgmattr/523905540', 'Sign', (.60, .40, 1, 1)), ('fl', 'doglotion/3327198062', 'Top of Collins')]),
    # signs on the shack at the top of Collins: Glory Hole and East Greeley up and left, Mambo right
    dict(n='Glory Hole · East Greeley', at=[1849, 3045], pics=[('fl', 'whyisjake/3089678802', 'Patrol shack')]),
    dict(n='East Greeley', runs=['East Greeley Traverse'], pics=[('fl', 'whyisjake/3088843873', 'East Greeley'), ('fl', 'whyisjake/3088843633', 'East Greeley')]),
    dict(n="Mambo · Devil's Way", runs=['Mambo', "Devil's Way"], pics=[('fl', 'whyisjake/3089679612', 'Signs')]),
    dict(n='Challenger', runs=['Challenger'], pics=[('fl', 'erikorama/110589295', 'Sign')]),
    # tagged Baldy Chutes; which of them isn't said, so all sit under the one name
    dict(n='Baldy Chutes', runs=['Main Chute', 'Little Chute'], pics=[('wc', 'Alta Baldy Chutes.JPG', 'Baldy Chutes'), ('fl', 'rudiriet/2361783784', 'Looking down'), ('fl', 'rudiriet/2360952055', 'Looking up'), ('fl', 'rudiriet/2360951995', 'In the chute'), ('fl', 'rudiriet/2361784112', 'From below')]),
    dict(n='Baldy hike', at=[1316, 3437], pics=[('fl', 'rudiriet/2361783848', 'Heading up'), ('fl', 'rudiriet/2360951773', 'The ridge'), ('fl', 'rudiriet/2361783958', 'Weather station')]),
    dict(n='High Rustler', runs=["Alf's High Rustler"], pics=[('fl', 'erikorama/110589653', 'From the Peruvian')]),
    dict(n='Rustler Four', runs=['Rustler Four'], pics=[('fl', 'owenxu/6068307453', 'Summer')]),
    dict(n='Elephant Butt Rock', at=[3715, 2783], pics=[('wc', 'Elephant Butt Rock Alta Utah.jpg', 'Elephant Butt Rock')]),   # GPS in the photo
    dict(n='Top of Supreme', at=[4298, 2920], pics=[('wc', 'Viewfromcatherinesalta.jpg', 'Top of Supreme')]),                  # GPS
    dict(n='Top of Sugarloaf', at=[2109, 3575], pics=[('wc', 'AltaPano.jpg', 'Top of Sugarloaf')]),
    # Flickr has the first of these as "Devil's Castle" (whyisjake/3088841781); the peak in it is Sugarloaf, as Commons says
    dict(n='Sugarloaf Mountain', at=[2411, 3721], pics=[('wc', 'Sugarloaf Mountain nw.jpg', 'Northwest side'), ('wc', 'Sugarloaf Alta.jpg', 'Sugarloaf, Baldy at right')]),
    dict(n="Devil's Castle", at=[2567, 3547], pics=[('fl', 'rudiriet/15850298359', 'From the Sugarloaf lift')]),
    dict(n='Collins angle station', at=[1310, 2050], pics=[('fl', 'whyisjake/3089678318', 'Angle station')]),
    dict(n='Watson Shelter', at=[1375, 2090], pics=[('fl', 'whyisjake/3089678028', 'Watson Shelter')]),
    dict(n='Albion base', at=[2090, 1005], pics=[('wc', 'Alta Albion Basin Entrance.jpg', 'Albion base')]),
]
OK = re.compile(r'^(CC BY(-SA)? [234]\.0|CC0.*|Public domain)$')
H = {'User-Agent': 'map-build/1.0'}
cache = Path(sys.argv[1]); cache.mkdir(parents=True, exist_ok=True)
root = Path(__file__).parent.parent; out = root / 'tiles/alta3d/v1/photos'; out.mkdir(parents=True, exist_ok=True)


def get(url):
    f = cache / re.sub(r'\W+', '_', url)[-120:]
    if not f.exists():
        time.sleep(1.5); f.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=60).read())
    return f.read_bytes()


def flickr(pid):
    d = json.loads(get('https://www.flickr.com/services/oembed/?' + urllib.parse.urlencode({'format': 'json', 'maxwidth': 1024, 'maxheight': 1024, 'url': 'https://www.flickr.com/photos/' + pid})))
    return get(d['url']), d['author_name'], d['license'], d['license_url'], 'https://www.flickr.com/photos/' + pid + '/'


def commons(name):
    d = json.loads(get('https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode({'action': 'query', 'format': 'json', 'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'iiurlwidth': 1280, 'titles': 'File:' + name})))
    i = next(iter(d['query']['pages'].values()))['imageinfo'][0]; m = i['extmetadata']; g = lambda k: re.sub('<[^>]+>', '', m.get(k, {}).get('value', '')).strip()
    return get(i['thumburl']), g('Artist'), g('LicenseShortName'), g('LicenseUrl') or i['descriptionurl'], i['descriptionurl']


rows = []
for p in PINS:
    pics = []
    for src, key, cap, *crop in p['pics']:
        raw, by, lic, lu, url = (flickr if src == 'fl' else commons)(key)
        if not OK.match(lic): sys.exit(f'{key}: license is now "{lic}"')
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
        if crop: w, h = im.size; a, b, c, d = crop[0]; im = im.crop((int(a * w), int(b * h), int(c * w), int(d * h)))
        im.thumbnail((1000, 1000), Image.LANCZOS); f = re.sub(r'\W+', '-', key.rsplit('/', 1)[-1].rsplit('.', 1)[0] if src == 'wc' else key).strip('-').lower() + '.jpg'
        im.save(out / f, quality=76, optimize=True, progressive=True)      # no EXIF kept
        pics.append(dict(f=f, t=cap, by=by, lic=lic, lu=lu, url=url))
    rows.append({k: p[k] for k in ('n', 'runs', 'at') if k in p} | {'pics': pics}); print(p['n'], len(pics), flush=True)
keep = {q['f'] for r in rows for q in r['pics']}
for f in out.glob('*.jpg'):
    if f.name not in keep: f.unlink()
json.dump(rows, open(root / 'data/alta3d_photos.json', 'w'), ensure_ascii=False, indent=1)
print(len(keep), 'photos', sum((out / f).stat().st_size for f in keep) // 1024, 'KB')
