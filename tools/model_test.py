"""Which weather models (and rules) make the best water forecast? A leave-one-winter-out test: every
correction (factor per model and lead day, storm-direction multipliers, blend weights, a rule's
setting) is fitted on the other winters, as tools/calibrate.py fits them, and scored on the held-out
winter. Water, not snow: the snow-per-inch table is the same whichever models are blended.

  python3 -I tools/model_test.py            Alta, against the NWS co-op station ALTA (420072, 8,710 ft,
                                            read at 6 pm, so its days are the app's 6 pm-to-6 pm days),
                                            1 and 2 days ahead: today's blend, ECMWF's AI model (AIFS)
                                            added or in ECMWF 0.25°'s place, the HRRR added, ECMWF 9 km
                                            (winters it exists), and two big-storm rules
  python3 -I tools/model_test.py resorts    every resort, against its own SNOTEL (calendar days, as
                                            calibrate.py measures), 1-3 days ahead: today's blend vs AIFS
                                            in ECMWF 0.25°'s place

Forecasts: Open-Meteo Previous Runs (previous_dayN = what the run N days earlier said for that hour).
The HRRR's archive has only 1 day ahead; ECMWF 9 km (ecmwf_ifs) starts Nov 2025. Open-Meteo filed
AIFS as ecmwf_aifs025 until mid-2025 and ecmwf_aifs025_single since; the two are joined.
Replies are kept in tools/.cache/model_test (git-ignored).
"""
import hashlib, json, math, pathlib, random, sys, time, urllib.request, datetime as dt
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / 'tools' / '.cache' / 'model_test'
RESORTS = json.loads((ROOT / 'data' / 'resorts.json').read_text())['resorts']
SEASONS = {'2024-25': ('2024-11-15', '2025-04-15'), '2025-26': ('2025-11-15', '2026-04-15'), '2026-27': ('2026-11-15', '2026-12-19')}
OLD = ['ncep_nbm_conus', 'ecmwf_ifs025', 'gfs_global', 'gem_seamless']        # the blend until 2026-12-20
NEW = ['ncep_nbm_conus', 'aifs', 'gfs_global', 'gem_seamless']                # ECMWF's AI model in ECMWF 0.25°'s place
FETCH = OLD + ['ecmwf_aifs025', 'ecmwf_aifs025_single', 'ncep_hrrr_conus', 'ecmwf_ifs']
NAMES = {'ncep_nbm_conus': 'NBM', 'ecmwf_ifs025': 'ECMWF 0.25°', 'gfs_global': 'GFS', 'gem_seamless': 'GEM', 'aifs': 'ECMWF AI',
         'ncep_hrrr_conus': 'HRRR', 'ecmwf_ifs': 'ECMWF 9 km'}


def get(url):
    f = CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.json')
    if f.exists():
        return json.loads(f.read_text())
    for k in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'wasatch-bc-atlas'}), timeout=300) as r:
                j = json.load(r)
            CACHE.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps(j)); return j
        except Exception:
            if k == 4: raise
            time.sleep(5 * (k + 1))


def add(d, n): return (dt.date.fromisoformat(d) + dt.timedelta(days=n)).isoformat()


def sector(deg):
    if deg >= 285 or deg < 15: return 'NW'
    if deg >= 225: return 'W'
    if deg >= 135: return 'SW'
    return 'other'


def load(point, day_of, tz, leads, truth):
    """Daily forecast water per (model, lead), daily flow sector, and the observed water."""
    lat, lon, elev = point['lat'], point['lon'], round(point['ft'] * 0.3048)
    fc, flow, obs, season_of = defaultdict(dict), {}, {}, {}
    for name, (a, b) in SEASONS.items():
        h = get(f'https://previous-runs-api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&elevation={elev}'
                f'&start_date={add(a, -1)}&end_date={b}&hourly={",".join(f"precipitation_previous_day{n}" for n in leads)}'
                f'&models={",".join(FETCH)}&precipitation_unit=inch&timezone={tz}')['hourly']
        for n in leads:
            for m in FETCH[:4] + ['aifs', 'ncep_hrrr_conus', 'ecmwf_ifs']:
                if m == 'aifs':
                    vals = [x if x is not None else y for x, y in zip(h[f'precipitation_previous_day{n}_ecmwf_aifs025_single'], h[f'precipitation_previous_day{n}_ecmwf_aifs025'])]
                else:
                    vals = h[f'precipitation_previous_day{n}_{m}']
                tot, cnt = defaultdict(float), defaultdict(int)
                for t, v in zip(h['time'], vals):
                    if v is not None:
                        tot[day_of(t)] += v; cnt[day_of(t)] += 1
                for d in tot:
                    if a <= d <= b and cnt[d] == 24:
                        fc[(m, n)][d] = tot[d]
        fl = get(f'https://historical-forecast-api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}'
                 f'&start_date={add(a, -1)}&end_date={b}&hourly=wind_direction_700hPa,wind_speed_700hPa&models=gfs_global&timezone={tz}')['hourly']
        acc = defaultdict(lambda: [0.0, 0.0])
        for t, wd, ws in zip(fl['time'], fl['wind_direction_700hPa'], fl['wind_speed_700hPa']):
            if wd is not None and ws is not None:
                x = acc[day_of(t)]; x[0] += ws * math.sin(math.radians(wd)); x[1] += ws * math.cos(math.radians(wd))
        for d, (x, y) in acc.items():
            flow[d] = sector((math.degrees(math.atan2(x, y)) + 360) % 360)
        for d, w in truth(a, b).items():
            obs[d] = w; season_of[d] = name
    return fc, flow, obs, season_of


def predict(fc, flow, obs, models, lead, train, test, rule=None, grid=(0,)):
    """Fit on `train` (as calibrate.py does), forecast `test`; a rule's setting is chosen by train RMSE."""
    cal = {}
    for m in models:
        p = [(d, obs[d], fc[(m, lead)][d]) for d in train]
        so, sf = sum(x for _, x, _ in p), sum(y for _, _, y in p)
        k = so / sf if sf else 1
        dirs = {}
        for s in ('NW', 'W', 'SW', 'other'):
            ps = [z for z in p if flow.get(z[0]) == s]
            o, f2 = sum(x for _, x, _ in ps), sum(y for _, _, y in ps)
            wet = sum(1 for _, x, _ in ps if x >= 0.1)
            dirs[s] = 1 + (((o / f2) / k if f2 > 0.3 else 1.0) - 1) * wet / (wet + 15)
        cal[m] = {'k': k, 'dir': dirs, 'mae': sum(abs(x - y * k) for _, x, y in p) / len(p)}
    inv = sum(1 / c['mae'] for c in cal.values())

    def raw(d):
        mem = {m: fc[(m, lead)][d] * cal[m]['k'] * cal[m]['dir'].get(flow.get(d), 1) for m in models}
        return sum((1 / cal[m]['mae']) / inv * v for m, v in mem.items()), mem
    rule = rule or (lambda W, mem, p: W)
    best = min(grid, key=lambda p: sum((obs[d] - rule(*raw(d), p)) ** 2 for d in train))
    return {d: rule(*raw(d), best) for d in test}, best


def loso(fc, flow, obs, season_of, models, lead, days, **kw):
    pred, params = {}, []
    for s in SEASONS:
        test = [d for d in days if season_of[d] == s]
        if test:
            p, best = predict(fc, flow, obs, models, lead, [d for d in days if season_of[d] != s], test, **kw)
            pred.update(p); params.append(best)
    return pred, params


def scores(pred, truth, days):
    P = [(truth[d], pred[d]) for d in days if truth[d] >= 0.1 or pred[d] >= 0.1]
    so, sf = sum(o for o, _ in P), sum(f for _, f in P)
    out = f'{len(P)} wet days  miss {sum(abs(o - f) for o, f in P) / len(P):.3f}"  rmse {math.sqrt(sum((o - f) ** 2 for o, f in P) / len(P)):.3f}"  bias {100 * (sf - so) / so:+.1f}%'
    for t in (0.4, 0.8):
        hit = sum(1 for o, f in P if o >= t and f >= t); miss = sum(1 for o, f in P if o >= t and f < t); fa = sum(1 for o, f in P if o < t and f >= t)
        out += f'  {t}"+: caught {hit}/{hit + miss}, false {fa}'
    return out


def mae(pred, truth, days):
    w = [d for d in days if truth[d] >= 0.1 or pred[d] >= 0.1]
    return sum(abs(truth[d] - pred[d]) for d in w) / len(w)


def alta():
    def coop(a, b):
        out = {}
        for d, _, w in get(f'https://data.rcc-acis.org/StnData?sid=420072&elems=snow,pcpn&sdate={a}&edate={b}')['data']:
            if w == 'T': out[d] = 0.0
            elif w not in ('M', 'S') and not w[-1].isalpha(): out[d] = float(w)
        return out
    ski_day = lambda t: add(t[:10], 1) if int(t[11:13]) >= 18 else t[:10]   # forecast-data.js skiDay
    r = RESORTS[0]
    fc, flow, obs, season_of = load(r['point'], ski_day, 'America%2FDenver', (1, 2), coop)
    rules = {
        'lean wet': (lambda W, mem, p: W + p * (max(mem.values()) - W), [x / 20 for x in range(21)]),
        'stretch big days': (lambda W, mem, p: W if W <= 0.2 else 0.2 + (W - 0.2) * p, [1 + x / 20 for x in range(31)]),
    }
    for lead in (1, 2):
        allm = OLD + ['aifs'] + (['ncep_hrrr_conus'] if lead == 1 else [])
        days = [d for d in sorted(obs) if all(d in fc[(m, lead)] for m in allm)]
        print(f'\nAlta, {lead} day ahead, {min(days)} to {max(days)}, against co-op ALTA water')
        variants = {'blend until 2026-12-20': OLD, 'ECMWF AI added': OLD + ['aifs'], 'ECMWF AI for ECMWF 0.25°': NEW}
        if lead == 1:
            variants['HRRR added'] = OLD + ['ncep_hrrr_conus']
        preds = {}
        for name, models in variants.items():
            preds[name] = loso(fc, flow, obs, season_of, models, lead, days)[0]
            print(f'  {name:26} {scores(preds[name], obs, days)}')
            print(' ' * 29 + '  '.join(f'{s} {mae(preds[name], obs, [d for d in days if season_of[d] == s]):.3f}"' for s in SEASONS))
        for name, (fn, grid) in rules.items():
            p, params = loso(fc, flow, obs, season_of, OLD, lead, days, rule=fn, grid=grid)
            print(f'  {name:26} {scores(p, obs, days)}  (setting chosen per winter: {params})')
        base, new = preds['blend until 2026-12-20'], preds['ECMWF AI for ECMWF 0.25°']
        wet = [d for d in days if obs[d] >= 0.1 or base[d] >= 0.1 or new[d] >= 0.1]
        diff = [abs(obs[d] - new[d]) - abs(obs[d] - base[d]) for d in wet]
        random.seed(1)
        bs = sorted(sum(random.choice(diff) for _ in diff) / len(diff) for _ in range(4000))
        print(f'  ECMWF AI swap: {sum(diff) / len(diff):+.4f}" per wet day, 90% range {bs[200]:+.4f} to {bs[3800]:+.4f}')
        print('  measured ÷ forecast by forecast size (blend until 2026-12-20): ' + '  '.join(
            f'{lo}-{hi}" x{sum(obs[d] for d in ds) / sum(base[d] for d in ds):.2f} ({len(ds)} d)'
            for lo, hi in ((0.05, 0.2), (0.2, 0.4), (0.4, 0.7), (0.7, 9)) if (ds := [d for d in days if lo <= base[d] < hi])))
        for nm, span in (('Dec 4-6, 2026', ('2026-12-04', '2026-12-06')), ('Dec 11-15, 2026', ('2026-12-11', '2026-12-15'))):
            ds = [d for d in days if span[0] <= d <= span[1]]
            print(f'  {nm}: measured {sum(obs[d] for d in ds):.2f}"  ' + '  '.join(f'{k} {sum(v[d] for d in ds):.2f}"' for k, v in preds.items()))
    # ECMWF 9 km, on the winters it exists, each fitted on the other
    for lead in (1, 2):
        days = [d for d in sorted(obs) if season_of[d] != '2024-25' and all(d in fc[(m, lead)] for m in OLD + ['aifs', 'ecmwf_ifs'])]
        v = {'blend until 2026-12-20': OLD, 'ECMWF 9 km for 0.25°': ['ncep_nbm_conus', 'ecmwf_ifs', 'gfs_global', 'gem_seamless'], 'ECMWF AI for 0.25°': NEW}
        print(f'\nAlta, {lead} day ahead, ECMWF 9 km test ({min(days)} on, {len(days)} days): ' + '  '.join(
            f'{k} {mae(loso(fc, flow, obs, season_of, m, lead, days)[0], obs, days):.3f}"' for k, m in v.items()))


def resorts():
    for r in RESORTS:
        std = -8 if r.get('tz') == 'America/Los_Angeles' else -7
        day_of = lambda t, std=std: (dt.datetime.fromisoformat(t) + dt.timedelta(hours=std)).date().isoformat()

        def snotel(a, b, trip=r['snotel']['triplet']):
            v = get(f'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets={trip}'
                    f'&elements=PREC&duration=DAILY&beginDate={add(a, -1)}&endDate={b}')[0]['data'][0]['values']
            v = [(x['date'][:10], x.get('value')) for x in v]
            return {d: y - x for (_, x), (d, y) in zip(v, v[1:]) if x is not None and y is not None and 0 <= y - x < 6}
        fc, flow, obs, season_of = load(r['point'], day_of, 'GMT', (1, 2, 3), snotel)
        for lead in (1, 2, 3):
            days = [d for d in sorted(obs) if all(d in fc[(m, lead)] for m in OLD + ['aifs'])]
            a = loso(fc, flow, obs, season_of, OLD, lead, days)[0]; b = loso(fc, flow, obs, season_of, NEW, lead, days)[0]
            ma, mb = mae(a, obs, days), mae(b, obs, days)
            print(f'{r["id"]:9} {lead} day ahead: miss {ma:.3f}" -> {mb:.3f}" with ECMWF AI ({100 * (mb / ma - 1):+.1f}%)   '
                  + '  '.join(f'{s} {mae(a, obs, ds):.3f}->{mae(b, obs, ds):.3f}' for s in SEASONS if (ds := [d for d in days if season_of[d] == s])))


if __name__ == '__main__':
    resorts() if 'resorts' in sys.argv[1:] else alta()
