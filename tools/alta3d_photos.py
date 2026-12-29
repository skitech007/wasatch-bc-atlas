"""Alta in 3D: photos of entrances, gates and landmarks for the camera pins.

Usage: python tools/alta3d_photos.py CACHE      (CACHE: a folder for the originals, outside the repo)
Writes tiles/alta3d/v1/photos/*.jpg and data/alta3d_photos.json

Every photo here is on Flickr or Wikimedia Commons under a license that allows reuse (CC BY, CC BY-SA or
public domain), checked again on each run; author, license and link travel with it and show on the photo.
A photo is only pinned where its own title, description, tags, GPS or a sign in the picture says it is.
`runs`: shown on those runs, at the top. `at`: metres east and south, as in alta3d_pack.py.
`gates`: gates side by side, highest first. `to`: its runs (label, run, the mapped hike up to it, a warning); `way`: the mapped lines that lead
there from it (a leading "-": walked backwards); `pic`: which of the photos is of that gate; `tip`: how to go, from someone who skis it, or its sign; `warn`: a danger on the way. A run in `to` can be an area. `look`: x, z, distance, azimuth and tilt of the view when no way is drawn. An 'own' photo is one of ours, already in the photos folder.
Changes made: made smaller; `crop` (left, top, right, bottom, as shares) where given.
"""
import io, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path
from PIL import Image, ImageOps

PINS = [
    # Matt, 2026-12-27, with four photos: the gates climb the slope right of the chair at the top of Collins. The top one is a sidestep up,
    # then along the top of the ridge past the first gates to East Greeley. The second highest has the sign "High Greeley, Gunsight" and
    # gets you to all but Eddie's, a huge hike up and over to the east side. The low one, sign "High Traverse, High Rustler", gets all the
    # west runs, from right after the gate: `to` lists the ones that start on the mapped High Traverse, in order.
    # firsttracksonline.com thread 12054 (2016) also has three entrances and sends Eddie's through the highest one; slopelab.com/high-traverse-alta
    # has a rope over a cliff band on the way to Eddie's. No map has a line from the top gate to Eddie's, only the last sidestep: none is drawn.
    # Placed where the mapped sidestep starts beside the lift station; the view from there in 3D matches the photo
    dict(n='Collins gates', kind='gate', at=[1846, 2983], gates=[
        dict(n='Top', pic=2, tip='Sidestep up · stay on the ridge · pass the first gates', way=['-Yellow Trail Sidestep', 'High Notch Chute', 'East Greeley Traverse'],
             to=[['East Greeley', 'East Greeley Traverse'], ["Eddie's", "Eddie's High Nowhere", "Eddie's Sidestep", 'Rope over a cliff band']]),
        dict(n='2nd', pic=1, tip='Sign: High Greeley · Gunsight', way=['High Traverse', 'Upper High Traverse', '-Gunsight Sidestep'], to=[['Gunsight', 'Gunsight', 'Gunsight Sidestep']]),
        dict(n='Low', pic=0, tip='Sign: High Traverse · High Rustler', way=['High Traverse'],
             to=[[n, n] for n in ('High Traverse', 'Spruces', 'Race Course', 'Sunspot', 'Columbine', 'Watson Line', "Annie's", "Jake's", 'No Name', 'Santa Clause', 'Jitterbug', 'Stone Crusher', "Alf's High Rustler", 'Rustler Four')])],
         pics=[('own', 'collins-gate-low', 'Low gate'), ('own', 'collins-gate-2nd', '2nd gate'), ('own', 'collins-ridge-gate', 'Top gate'), ('own', 'collins-gates', 'Low to top'), ('fl', 'doglotion/3327198062', 'Top of Collins')]),
    # Matt, 2026-12-28, with a photo: at the top of the High Traverse, stay up and north for High Rustler, and for Stone Crusher (traverse right from the upper way, then drop in); Regal Chute is just past High Rustler on the same path, good trees and steep; the lower split goes into the trees,
    # Santa Clause, Jitterbug and other faces, pretty open but steep. Placed where the mapped traverse tops out on the crest and changes sides,
    # at the start of Santa Clause. Rustler Four starts at the end of the mapped traverse. The lower track isn't on any map: not drawn
    dict(n='High T split', kind='split', at=[1771, 2030], look=[1771, 1990, 260, 350, 40], gates=[
        dict(n='High', pic=0, tip='Stay up · head north', way=['High Traverse'], to=[['Stone Crusher', 'Stone Crusher'], ["Alf's High Rustler", "Alf's High Rustler"], ['Rustler Four', 'Rustler Four'], ['Regal Chute', 'Regal Chute']]),
        dict(n='Low', pic=0, tip='Trees · open but steep', way=[], to=[['Santa Clause', 'Santa Clause'], ['Jitterbug', 'Jitterbug']])],
         pics=[('own', 'high-t-split', 'Low split at left')]),
    # Matt, 2026-12-28, with two photos: left off the Sugarloaf chair, the hike into Devil's Castle and the Castle Apron, the day both opened (alta.com's
    # status for the two changed that afternoon as well). The sign: "Avalanche terrain, enter thru gates only". unofficialnetworks.com/2025/01/17/alta-devils-castle-apron:
    # the Apron is through Devil's Castle, then a bootpack. Placed at the white gate sign: from beside the unload the 3D view matches the photo.
    # No map has the line, so none is drawn. `warn`: the band under its first half, 150, 145, 125 and 120 ft in our own cliff list
    dict(n='Castle hike', kind='hike', at=[2150, 3588], look=[2250, 3520, 740, 98, 46], gates=[
        dict(n='Castle', pic=0, tip='Left off the Sugarloaf chair', warn='Cliffs below, up to 150 ft', way=[], to=[["Devil's Castle", "Devil's Castle"], ['Castle Apron', 'Castle Apron']])],
         pics=[('own', 'castle-hike', 'Gate'), ('own', 'castle-hike-lift', 'From the lift')]),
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
        if src == 'own':
            if not (out / (key + '.jpg')).exists(): sys.exit(f'{key}.jpg is missing from {out}')
            pics.append(dict(f=key + '.jpg', t=cap)); continue
        raw, by, lic, lu, url = (flickr if src == 'fl' else commons)(key)
        if not OK.match(lic): sys.exit(f'{key}: license is now "{lic}"')
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
        if crop: w, h = im.size; a, b, c, d = crop[0]; im = im.crop((int(a * w), int(b * h), int(c * w), int(d * h)))
        im.thumbnail((1000, 1000), Image.LANCZOS); f = re.sub(r'\W+', '-', key.rsplit('/', 1)[-1].rsplit('.', 1)[0] if src == 'wc' else key).strip('-').lower() + '.jpg'
        im.save(out / f, quality=76, optimize=True, progressive=True)      # no EXIF kept
        pics.append(dict(f=f, t=cap, by=by, lic=lic, lu=lu, url=url))
    rows.append({k: p[k] for k in ('n', 'kind', 'runs', 'at', 'look', 'gates') if k in p} | {'pics': pics}); print(p['n'], len(pics), flush=True)
keep = {q['f'] for r in rows for q in r['pics']}
for f in out.glob('*.jpg'):
    if f.name not in keep: f.unlink()
json.dump(rows, open(root / 'data/alta3d_photos.json', 'w'), ensure_ascii=False, indent=1)
print(len(keep), 'photos', sum((out / f).stat().st_size for f in keep) // 1024, 'KB')
