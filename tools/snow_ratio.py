"""Measured snow-to-water ratio at Alta, by the air temperature while it fell.

Replaces the Kuchera formula, which turned this November's storms into 12-16" of snow per inch of
water when Alta measured 4-11". Writes `snow_ratio` into data/<resort>_calibration.json for the
Utah resorts (all four sit within 6 km of Alta, at 9,200-9,900 ft).

Each resort's water is calibrated against its SNOTEL, so its snow is worked out at that height too:
`offset_f` warms the forecast point's temperature to the SNOTEL's height by the same 6.5 °C/km
lapse rate Open-Meteo uses to move model temperatures between heights.

Sources (all public, no key):
  - NWS co-op station ALTA (420072, 8,710 ft, Alta Guard), via ACIS: new snow and water for the 24 h
    ending 6 pm, the same 6 pm-to-6 pm day the app uses
  - NRCS SNOTEL Atwater (1308:UT:SNTL, 8,750 ft, 0.3 km away): hourly air temperature and
    precipitation gauge, from its start in August 2022

For each co-op day with 0.20"+ of water, the temperature is Atwater's, averaged over the hours the
gauge rose (weighted by how much it rose). On days the gauge didn't move though the co-op caught
water (it stalled for weeks in the deep winters of 2023 and early 2024), the plain average over
the day's 24 hours is used instead. The ratio is total snow / total water per temperature
band, so it counts rain as no snow: one curve covers both the rain/snow split and the density.
Bands too thin to trust are merged with a neighbour, and the curve is made to never rise with
temperature.

Run: python3 -I tools/snow_ratio.py            (prints the table and writes the calibration files)
     python3 -I tools/snow_ratio.py --dry-run  (prints only)
"""
import datetime as dt
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESORTS = ['alta', 'snowbird', 'brighton', 'solitude']
COOP = 'https://data.rcc-acis.org/StnData?sid=420072&elems=snow,pcpn'
SNOTEL = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=1308:UT:SNTL&elements=TOBS,PREC&duration=HOURLY'
FIRST = dt.date(2022, 10, 1)       # first full season at Atwater
LAPSE_F_PER_FT = 0.0065 * 1.8 * 0.3048   # Open-Meteo's standard lapse rate, °F per ft
MIN_WATER = 0.20                   # co-op water for a day to count
MIN_DAYS = 12                      # fewest days in a temperature band
BAND_F = 2                         # band width, °F


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'wasatch-bc-atlas'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def seasons(last):
    y = FIRST.year
    while dt.date(y, 10, 1) <= last:
        yield dt.date(y, 10, 1), min(dt.date(y + 1, 5, 31), last)
        y += 1


def coop_days(last):
    out = {}
    for a, b in seasons(last):
        for day, snow, water in get(f'{COOP}&sdate={a}&edate={b}')['data']:
            num = lambda v: 0.0 if v == 'T' else (None if v in ('M', 'S') or v[-1:].isalpha() else float(v))
            s, w = num(snow), num(water)
            if s is not None and w is not None:
                out[dt.date.fromisoformat(day)] = (s, w)
    return out


def atwater_hours(last):
    """{datetime (MST, SNOTEL's clock): (tempF, gauge in)}"""
    out = {}
    for a, b in seasons(last):
        a0 = a - dt.timedelta(days=1)
        data = get(f'{SNOTEL}&beginDate={a0}%2000:00&endDate={b}%2023:00')[0]['data']
        el = {e['stationElement']['elementCode']: {v['date']: v.get('value') for v in e['values']} for e in data}
        for k, t in el.get('TOBS', {}).items():
            p = el.get('PREC', {}).get(k)
            if t is None or p is None or not -40 < t < 85:
                continue
            out[dt.datetime.fromisoformat(k)] = (t, p)
    return out


def storm_temp(hours, day):
    """Gauge-weighted temperature over the co-op day (6 pm the evening before to 6 pm).
    The gauge jitters by a tenth or so; taking each hour's lowest later reading removes the upward
    spikes, so only lasting rises count."""
    end = dt.datetime.combine(day, dt.time(18))
    keys = [end - dt.timedelta(hours=h) for h in range(25, -1, -1)]
    if any(k not in hours for k in keys):
        return None, 0
    gauge = [hours[k][1] for k in keys]
    floor = [min(gauge[i:]) for i in range(len(gauge))]
    num = den = 0.0
    for i in range(1, len(keys)):
        rise = floor[i] - floor[i - 1]
        if rise > 0:
            t = (hours[keys[i]][0] + hours[keys[i - 1]][0]) / 2
            num += rise * t
            den += rise
    if den >= 0.1:
        return num / den, den
    # Gauge stalled: average the whole day instead
    return sum(hours[k][0] for k in keys[1:]) / 24, 0


def table(rows):
    """[(tempF, snow, water)] -> [[band centre °F, ratio, days]], merged and made non-rising."""
    lo = min(int(t // BAND_F) * BAND_F for t, _, _ in rows)
    bands = {}
    for t, s, w in rows:
        b = int((t - lo) // BAND_F)
        x = bands.setdefault(b, [0.0, 0.0, 0, 0.0])
        x[0] += s; x[1] += w; x[2] += 1; x[3] += t * w
    groups = [bands[k] for k in sorted(bands)]
    # Merge thin bands into the neighbour on the side with fewer days, until all are big enough
    while len(groups) > 1 and min(g[2] for g in groups) < MIN_DAYS:
        i = min(range(len(groups)), key=lambda k: groups[k][2])
        j = i + 1 if i == 0 else i - 1 if i == len(groups) - 1 else (i - 1 if groups[i - 1][2] <= groups[i + 1][2] else i + 1)
        a, b = sorted((i, j))
        groups[a] = [groups[a][k] + groups[b][k] for k in range(4)]
        del groups[b]
    # Pool adjacent bands where the ratio rises with temperature (pool-adjacent-violators)
    blocks = [list(g) for g in groups]
    i = 0
    while i < len(blocks) - 1:
        if blocks[i + 1][0] / blocks[i + 1][1] > blocks[i][0] / blocks[i][1]:
            blocks[i] = [blocks[i][k] + blocks[i + 1][k] for k in range(4)]
            del blocks[i + 1]
            i = max(0, i - 1)
        else:
            i += 1
    return [[round(g[3] / g[1], 1), round(g[0] / g[1], 2), g[2]] for g in blocks]


def main():
    last = dt.date.today() - dt.timedelta(days=1)
    coop = coop_days(last)
    hours = atwater_hours(last)
    rows, skipped, stalled = [], 0, 0
    for day, (s, w) in sorted(coop.items()):
        if w < MIN_WATER or day < FIRST:
            continue
        t, rise = storm_temp(hours, day)
        if t is None:
            skipped += 1
            continue
        stalled += rise == 0
        rows.append((t, s, w))
    knots = table(rows)
    tot_s, tot_w = sum(r[1] for r in rows), sum(r[2] for r in rows)
    print(f'{len(rows)} co-op days with {MIN_WATER}"+ water and Atwater hourly data ({skipped} without), '
          f'{FIRST} to {last}: {tot_s:.0f}" of snow from {tot_w:.1f}" of water, {tot_s / tot_w:.1f}:1 overall; '
          f'{stalled} days used the plain daily average (gauge stalled)')
    print('temp while it fell (°F, Atwater)   snow per inch of water   days')
    for t, r, n in knots:
        print(f'  {t:6.1f}                             {r:5.1f}                  {n:3d}')
    if '--dry-run' in sys.argv:
        return
    entry = {
        'what': 'Inches of snow per inch of water by air temperature while it falls, measured at Alta; counts rain as no snow',
        'knots': [[t, r] for t, r, _ in knots],
        'days': [n for _, _, n in knots],
        'temperature': 'Atwater SNOTEL (8,750 ft) hourly air temperature, weighted by the hourly gauge rise over each co-op day',
        'source': 'NWS co-op ALTA 420072 (8,710 ft) daily new snow and water, 24 h to 6 pm, via ACIS; NRCS SNOTEL 1308:UT:SNTL hourly',
        'period': f'{FIRST} to {last}, October-May, days with {MIN_WATER}"+ of water',
        'generated': str(dt.date.today()),
    }
    resorts = {r['id']: r for r in json.loads((ROOT / 'data' / 'resorts.json').read_text())['resorts']}
    for rid in RESORTS:
        r = resorts[rid]
        path = ROOT / 'data' / f'{rid}_calibration.json'
        c = json.loads(path.read_text())
        c['snow_ratio'] = {**entry, 'offset_f': round((r['point']['ft'] - r['snotel']['ft']) * LAPSE_F_PER_FT, 2),
                           'offset_note': f"forecast point {r['point']['ft']:,} ft to the {r['snotel']['name']} SNOTEL at {r['snotel']['ft']:,} ft"}
        path.write_text(json.dumps(c, indent=2) + '\n')
    print('written to', ', '.join(f'data/{r}_calibration.json' for r in RESORTS))


if __name__ == '__main__':
    main()
