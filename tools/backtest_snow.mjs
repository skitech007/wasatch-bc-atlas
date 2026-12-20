// Backtest the Alta snow forecast: replays the morning forecast for each past day with the site's own
// code (snow.js, forecast-data.js), the clock set back and fed with what each model forecast then
// (Open-Meteo Previous Runs), and scores tomorrow's snow against what Alta measured.
//
// Measured: NWS co-op station ALTA (420072, 8,710 ft), new snow and water for the 24 h to 6 pm, the
// same 6 pm-to-6 pm day as the app's, via ACIS.
//
// Variants, all from the same model data:
//   kuchera   the method live until 2026-11: rain/snow split + Kuchera ratio at the forecast point
//             (with the archived short-range GFS 700 mb temperature standing in for each model's,
//             since past upper-air forecasts aren't archived)
//   measured  Alta's measured snow-to-water table, at the SNOTEL's height (the calibration as written)
//   top       the same table at the forecast point's own temperature (offset 0)
// plus each with temperature `shift` °F for the range test.
//
// Run:  node tools/backtest_snow.mjs 2024-11-01 2025-04-28 [out.json]
// (first and last morning; needs the co-op's numbers for two days after the last)

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [first, last, outPath] = process.argv.slice(2);
if (!first || !last) throw new Error('usage: node tools/backtest_snow.mjs <first morning> <last morning> [out.json]');

const RealDate = Date;
let fakeNow = RealDate.now();
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [fakeNow])); }
  static now() { return fakeNow; }
};
await import(pathToFileURL(path.join(root, 'snow.js')));
await import(pathToFileURL(path.join(root, 'forecast-data.js')));
const { MODELS, POINT, ATWATER, TZ, build, leadOf, dateOf, addDays, rollingTempBias, localKey } = globalThis;
const calib = JSON.parse(fs.readFileSync(path.join(root, 'data/alta_calibration.json'), 'utf8'));
const ids = MODELS.map(m => m.id);

// BT_CACHE=<dir> keeps each reply on disk, so trial variants rerun without refetching
async function get(url) {
  const cache = process.env.BT_CACHE && path.join(process.env.BT_CACHE, createHash('sha1').update(url).digest('hex') + '.json');
  if (cache && fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'wasatch-bc-atlas' } });
    if (r.ok) { const j = await r.json(); if (cache) { fs.mkdirSync(process.env.BT_CACHE, { recursive: true }); fs.writeFileSync(cache, JSON.stringify(j)); } return j; }
    if (i >= 2) throw new Error(`${r.status} ${url}`);
    await new Promise(res => setTimeout(res, 5000));
  }
}
const end = addDays(last, 9);
// Open-Meteo filed ECMWF's AI model as ecmwf_aifs025 until mid-2025, then as ecmwf_aifs025_single:
// fetch both and join them under the new name
const OLD_NAMES = { ecmwf_aifs025_single: 'ecmwf_aifs025' };
const withOld = list => [...list, ...list.filter(m => OLD_NAMES[m]).map(m => OLD_NAMES[m])].join(',');
function joinOld(j) {
  const h = j.hourly;
  for (const [nu, old] of Object.entries(OLD_NAMES)) {
    for (const k of Object.keys(h)) {
      if (!k.endsWith('_' + old)) continue;
      const kn = k.slice(0, -old.length) + nu;
      if (h[kn]) h[kn] = h[kn].map((v, i) => v ?? h[k][i]);
      delete h[k];
    }
  }
  return j;
}
const prev = (point, v, unit) => get('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams({
  latitude: point.lat, longitude: point.lon, elevation: point.elevM, start_date: first, end_date: end, timezone: TZ,
  hourly: [1, 2, 3, 4, 5, 6, 7].map(n => `${v}_previous_day${n}`).join(','), models: withOld(ids), ...unit,
})).then(joinOld);
const rollStart = addDays(first, -16);
const [precip, temp, flow, prevAtw, tobsData, coop] = await Promise.all([
  prev(POINT, 'precipitation', { precipitation_unit: 'inch' }),
  prev(POINT, 'temperature_2m', { temperature_unit: 'fahrenheit' }),
  get('https://historical-forecast-api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: POINT.lat, longitude: POINT.lon, start_date: first, end_date: end, timezone: TZ,
    hourly: 'wind_direction_700hPa,wind_speed_700hPa,temperature_700hPa', models: 'gfs_global', temperature_unit: 'fahrenheit',
  })),
  get('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: ATWATER.lat, longitude: ATWATER.lon, elevation: ATWATER.elevM, start_date: rollStart, end_date: addDays(last, 3), timezone: 'GMT',
    hourly: [1, 2, 3, 4, 5, 6, 7].map(n => `temperature_2m_previous_day${n}`).join(','), models: withOld(ids), temperature_unit: 'fahrenheit',
  })).then(joinOld),
  get('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=1308:UT:SNTL&elements=TOBS&duration=HOURLY'
    + `&beginDate=${rollStart}%2000:00&endDate=${addDays(last, 3)}%2001:00`),
  get(`https://data.rcc-acis.org/StnData?sid=420072&elems=snow,pcpn&sdate=${first}&edate=${addDays(last, 2)}`),
]);
// Atwater hourly temperature keyed by UTC hour (same glitch filter as the worker), and by local hour
const tobsUtc = {}, tobsLocal = {};
{
  let prevV = null;
  for (const { date, value } of tobsData[0].data[0].values) {
    if (value == null || value <= -40 || value >= 85 || (prevV != null && Math.abs(value - prevV) > 15)) { if (value != null) prevV = value; continue; }
    prevV = value;
    const utc = new RealDate(RealDate.parse(date.replace(' ', 'T') + ':00Z') + 7 * 3600e3);
    tobsUtc[utc.toISOString().slice(0, 13) + ':00'] = value;
    tobsLocal[localKey(utc)] = value;
  }
}
const num = v => v === 'T' ? 0 : v == null || /[MS]/.test(v) ? null : parseFloat(v);
const measured = Object.fromEntries(coop.data.map(([d, s, w]) => [d, { snow: num(s), water: num(w) }]));

const idx = Object.fromEntries(precip.hourly.time.map((t, i) => [t, i]));
function detFor(made, shift = 0) {
  const startI = idx[`${made}T00:00`], nowI = idx[`${made}T06:00`];
  const hourly = { time: precip.hourly.time.slice(startI, startI + 24 * 9) };
  for (const m of ids) {
    hourly[`precipitation_${m}`] = hourly.time.map((t, j) => precip.hourly[`precipitation_previous_day${leadOf(startI + j - nowI)}_${m}`]?.[idx[t]] ?? null);
    hourly[`temperature_2m_${m}`] = hourly.time.map((t, j) => {
      const v = temp.hourly[`temperature_2m_previous_day${leadOf(startI + j - nowI)}_${m}`]?.[idx[t]];
      return v == null ? null : v + shift;
    });
    hourly[`temperature_700hPa_${m}`] = hourly.time.map(t => flow.hourly.temperature_700hPa?.[idx[t]] ?? null);
  }
  hourly.wind_direction_700hPa_gfs_global = hourly.time.map(t => flow.hourly.wind_direction_700hPa[idx[t]] ?? null);
  hourly.wind_speed_700hPa_gfs_global = hourly.time.map(t => flow.hourly.wind_speed_700hPa[idx[t]] ?? null);
  return { hourly, hourly_units: {}, timezone: TZ };
}

const { snow_ratio, ...kuchera } = calib;
const variants = {
  kuchera,
  measured: calib,
  top: { ...calib, snow_ratio: { ...snow_ratio, offset_f: 0 } },
};
// Trial tables before writing one: ALT_RATIOS="name:shiftF:waterFactor,..." moves the table that many
// °F warmer and scales it, e.g. to try fits against Alta's mid-mountain plot (tools/snow_ratio.py)
for (const spec of (process.env.ALT_RATIOS || '').split(',').filter(Boolean)) {
  const [name, sh, fa] = spec.split(':');
  variants[name] = { ...calib, snow_ratio: { ...snow_ratio, knots: snow_ratio.knots.map(([t, r]) => [t + +sh, r * +fa]) } };
}
// Trial calibrations: CALIBS="name:path,..." adds each file as a variant (e.g. a calibrate.py run on other seasons)
for (const spec of (process.env.CALIBS || '').split(',').filter(Boolean)) {
  const [name, file] = spec.split(':');
  variants[name] = JSON.parse(fs.readFileSync(file, 'utf8'));
}
const SHIFT = 3;   // °F, for the range: the same forecast if it ran this much warmer / colder
const rows = [];
const tempErr = Object.fromEntries([...ids, 'blend'].map(id => [id, []]));
for (let made = first; made <= last; made = addDays(made, 1)) {
  fakeNow = new RealDate(`${made}T12:30:00Z`).getTime();
  const corrections = { temperature: { bias: rollingTempBias(prevAtw.hourly, tobsUtc, fakeNow) } };
  const row = { made };
  for (const [name, c] of Object.entries(variants)) {
    const b = build({ data: { calib: c, corrections, det: detFor(made) } });
    for (const lead of [1, 2]) {
      const d = b.days[lead];
      if (!d) continue;
      row[`${name}${lead}`] = { date: d.date, snow: d.snow, water: d.water, frac: d.frac, sector: d.sector };
    }
    if (name === 'measured') {
      for (const sh of [SHIFT, -SHIFT]) {
        const bs = build({ data: { calib: c, corrections, det: detFor(made, sh) } });
        row[`measured1_${sh > 0 ? 'warm' : 'cold'}`] = bs.days[1]?.snow ?? null;
      }
      // Each model's corrected temperature in tomorrow's wet hours vs Atwater, moved to Atwater's
      // height by the table's offset; only hours on days Alta measured 0.20"+ of water
      const day = b.days[1]?.date;
      if (day && (measured[day]?.water ?? 0) >= 0.2) {
        for (const h of b.allHours) {
          if (globalThis.skiDay(h.t) !== day || tobsLocal[h.t] == null) continue;
          for (const m of ids) {
            const x = h.per[m];
            if (x.tempF != null && (x.water ?? 0) >= 0.01) tempErr[m].push(x.tempF + snow_ratio.offset_f - tobsLocal[h.t]);
          }
          if (h.tempF != null && (h.water ?? 0) >= 0.01) tempErr.blend.push(h.tempF + snow_ratio.offset_f - tobsLocal[h.t]);
        }
      }
    }
  }
  const d1 = row.measured1?.date;
  row.obs1 = d1 ? measured[d1] : null;
  row.obs2 = row.measured2 ? measured[row.measured2.date] : null;
  rows.push(row);
}

// ---------- summary ----------
const r1 = v => Math.round(v * 10) / 10;
function score(lead, name) {
  const pairs = rows.map(r => [r[`${name}${lead}`], r[`obs${lead}`]]).filter(([f, o]) => f?.snow != null && o?.snow != null && o?.water != null);
  const wet = pairs.filter(([f, o]) => o.water >= 0.1 || f.snow >= 1);
  const fs = wet.reduce((s, [f]) => s + f.snow, 0), os = wet.reduce((s, [, o]) => s + o.snow, 0);
  const mae = wet.reduce((s, [f, o]) => s + Math.abs(f.snow - o.snow), 0) / (wet.length || 1);
  const big = wet.filter(([, o]) => o.snow >= 6);
  const bust = wet.filter(([f, o]) => Math.abs(f.snow - o.snow) >= 6).length;
  return { days: wet.length, forecast: r1(fs), measured: r1(os), bias: r1(100 * (fs - os) / (os || 1)), mae: r1(mae), bust6: bust,
    big: big.length, bigForecast: r1(big.reduce((s, [f]) => s + f.snow, 0)), bigMeasured: r1(big.reduce((s, [, o]) => s + o.snow, 0)) };
}
const out = { period: [first, last], scores: {}, temperature: {}, rows };
for (const lead of [1, 2]) for (const name of Object.keys(variants)) out.scores[`${name}, ${lead} day ahead`] = score(lead, name);
// Range check: how often the measured snow landed between the warm and cold runs (1 day ahead)
{
  const rr = rows.filter(r => r.obs1?.snow != null && r.measured1 && r.measured1_warm != null && (r.obs1.water >= 0.1 || r.measured1.snow >= 1));
  const inside = rr.filter(r => r.obs1.snow >= Math.min(r.measured1_warm, r.measured1_cold) - 0.5 && r.obs1.snow <= Math.max(r.measured1_warm, r.measured1_cold) + 0.5);
  out.range = { shiftF: SHIFT, days: rr.length, inside: inside.length };
}
for (const [id, e] of Object.entries(tempErr)) {
  if (!e.length) continue;
  out.temperature[id] = { hours: e.length, bias: r1(e.reduce((s, v) => s + v, 0) / e.length), mae: r1(e.reduce((s, v) => s + Math.abs(v), 0) / e.length) };
}
if (outPath) fs.writeFileSync(outPath, JSON.stringify(out));
console.log(JSON.stringify({ period: out.period, scores: out.scores, range: out.range, temperature: out.temperature }, null, 1));
