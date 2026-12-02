// Cloudflare Worker for the atlas: serves the static site, and every morning saves the Alta
// forecast and what actually happened so /scorecard can show how accurate it has been.
//
// KV keys (binding SCORE):
//   snap:<date>  forecast made that morning: per-day water/snow (as the page shows it: corrected blend,
//                ensemble average from day 5 since 2026-11-13, `ensemble` false if it fell back; raw models),
//                Atwater high/low (corrected and raw), and hourly raw wind for the next 8 days
//   obs:<date>   Atwater SNOTEL: water, depth gain, and high/low from the hourly readings (the same
//                on-the-hour sampling as the forecast; SNOTEL's own daily TMAX runs ~1°F higher)
//   wind:<date>  Hidden Peak hourly wind and gust (mph), kept because NWS only holds about a week
//   (wind entries are [mean speed, max gust, mean direction°]; direction added 2026-10-26)
//   corrections  { temperature: rolling 14-day bias at Atwater, wind: factors learned from snap + wind },
//                read by the forecast page and by tomorrow's snapshot

import '../snow.js';
import '../forecast-data.js';
import calib from '../data/alta_calibration.json';
import resortsCfg from '../data/resorts.json';

const { MODELS, ENSEMBLES, POINT, ATWATER, TZ, HOURLY_VARS, omQuery, getJSON, getForecast, build, rollingTempBias, localKey, dateOf, addDays } = globalThis;
const LEADS = [1, 2, 3, 4, 5, 6, 7];
const WIND_STATION = 'HDP';     // Hidden Peak, 11,000 ft, the nearest ridgetop wind in the NWS feed
const WIND_MIN_DAYS = 14;       // matched days before the wind correction switches on
const KMH_TO_MPH = 0.621371;

const json = (body, maxAge = 0) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json', 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
});
const round = (v, d = 2) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/scorecard') return json(await scorecard(env), 600);
    if (url.pathname === '/api/avalanche') return avalancheCached(request, env, url.searchParams.get('asOf'));
    if (url.pathname === '/api/uphill') return uphillCached(request);
    if (url.pathname === '/api/corrections') return json((await env.SCORE.get('corrections', 'json')) || {}, 1800);
    const resort = RESORTS[url.searchParams.get('r') || 'alta'];
    if (url.pathname === '/api/report') return edgeCached(request, '/api/report', 900, altaReport);
    if (url.pathname === '/api/outlook' && resort) return edgeCached(request, `/api/outlook?r=${resort.id}`, 3 * 3600, () => outlook(resort));
    if (url.pathname === '/api/camtimes' && resort) return edgeCached(request, `/api/camtimes?r=${resort.id}`, 60, () => camTimes(resort));
    if (url.pathname === '/api/video' && resort?.video) return edgeCached(request, `/api/video?r=${resort.id}`, 1800, () => latestVideos(resort.video));
    if (url.pathname === '/api/obs' && resort) {
      const st = (resort.obs || []).find(o => o[0] === url.searchParams.get('s'));
      return st ? edgeCached(request, `/api/obs?r=${resort.id}&s=${st[0]}`, 900, () => stationHistory(st))
        : edgeCached(request, `/api/obs?r=${resort.id}`, 600, () => mountainObs(resort));
    }
    if (url.pathname === '/api/run' && request.method === 'POST') {
      if (!env.RUN_KEY || request.headers.get('x-run-key') !== env.RUN_KEY) return new Response('Forbidden', { status: 403 });
      return json(await nightly(env));
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(nightly(env));
  },
};

// ---------- nightly ----------
async function nightly(env) {
  const today = dateOf(localKey(new Date()));
  const settle = async (name, p) => { try { report[name] = await p; } catch (e) { report[name] = `failed: ${e.message || e}`; } };
  const report = {};
  // The temperature correction is re-learned first so this morning's snapshot uses it
  await Promise.all([settle('temperature', learnTemp(env, today)), settle('observed', observed(env, today)), settle('wind', windObs(env))]);
  await settle('snapshot', snapshot(env, today));
  await settle('corrections', learnWind(env));
  return report;
}

// Today's forecast, kept small: days 1–8 only use the deterministic models, so no ensembles
async function snapshot(env, today) {
  const corrections = (await env.SCORE.get('corrections', 'json')) || {};
  const models = MODELS.map(m => m.id).join(',');
  // The ensembles too, so days 5–7 are scored as the page shows them (their average, not the blend);
  // if they don't answer the day still gets saved, from the blend, and says so
  const [det, detAtw, ens] = await Promise.all([
    getForecast(omQuery({ hourly: HOURLY_VARS.join(','), models, forecast_days: 9 })),
    getForecast(omQuery({ hourly: 'temperature_2m', models, forecast_days: 9 }, ATWATER)),
    getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?' + omQuery({ hourly: 'precipitation,temperature_2m', models: ENSEMBLES.map(e => e.id).join(','), forecast_days: 9 })).catch(() => null),
  ]);
  const b = build({ data: { calib, det, ens, corrections } });
  const atw = build({ data: { calib, det: detAtw } });

  const byDate = (hours, f) => {
    const out = {};
    for (const h of hours) {
      const v = f(h);
      if (v != null) (out[dateOf(h.t)] ||= []).push(v);
    }
    return out;
  };
  // Calendar days (midnight to midnight) to match SNOTEL's daily readings
  const water = byDate(b.allHours, h => h.water);
  const raw = Object.fromEntries(MODELS.map(m => [m.id, byDate(b.allHours, h => h.per[m.id].water)]));
  const snow = byDate(b.allHours, h => h.snow);
  const tC = byDate(atw.allHours, h => h.tempF), tR = byDate(atw.allHours, h => h.tempRaw);
  const days = [];
  for (const lead of LEADS) {
    const d = addDays(today, lead);
    if ((water[d] || []).length < 24) continue;
    days.push({
      date: d, lead,
      water: round(water[d].reduce((s, v) => s + v, 0)),
      snow: round(snow[d].reduce((s, v) => s + v, 0), 1),
      raw: Object.fromEntries(MODELS.map(m => [m.id, (raw[m.id][d] || []).length >= 24 ? round(raw[m.id][d].reduce((s, v) => s + v, 0)) : null])),
      hi: round(Math.max(...(tC[d] || [NaN])), 1), lo: round(Math.min(...(tC[d] || [NaN])), 1),
      hiRaw: round(Math.max(...(tR[d] || [NaN])), 1), loRaw: round(Math.min(...(tR[d] || [NaN])), 1),
    });
  }
  const windHours = b.allHours.filter(h => h.wsRaw != null && dateOf(h.t) > today && dateOf(h.t) <= addDays(today, 8));
  const snap = {
    made: today, at: new Date().toISOString(), days, ensemble: !!ens,
    wind: { t0: windHours[0]?.t, ws: windHours.map(h => round(h.wsRaw, 1)), wg: windHours.map(h => round(h.wgRaw, 1)) },
  };
  await env.SCORE.put(`snap:${today}`, JSON.stringify(snap));
  return { days: days.length, windHours: windHours.length };
}

// Atwater SNOTEL readings for the last 10 days (rewritten each night in case of late fixes)
async function observed(env, today) {
  const [d, h] = await Promise.all([
    getJSON('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=1308:UT:SNTL'
      + `&elements=PREC,SNWD&duration=DAILY&beginDate=${addDays(today, -11)}&endDate=${addDays(today, -1)}`),
    getJSON('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=1308:UT:SNTL'
      + `&elements=TOBS&duration=HOURLY&beginDate=${addDays(today, -11)}%2000:00&endDate=${today}%2001:00`),
  ]);
  const series = code => Object.fromEntries((d[0].data.find(e => e.stationElement.elementCode === code)?.values || [])
    .map(v => [v.date.slice(0, 10), v.value]));
  const P = series('PREC'), D = series('SNWD');
  const { hi: HI, lo: LO } = hourlyHiLo(snotelHourlyUtc(h[0].data[0].values));
  const dates = Object.keys(P).sort();
  let n = 0;
  for (let i = 1; i < dates.length; i++) {
    const day = dates[i], prev = dates[i - 1];
    const w = P[day] != null && P[prev] != null ? P[day] - P[prev] : null;
    const g = D[day] != null && D[prev] != null ? D[day] - D[prev] : null;
    await env.SCORE.put(`obs:${day}`, JSON.stringify({
      date: day, water: w != null && w >= 0 && w < 6 ? round(w) : null, depthGain: g == null ? null : Math.max(0, g),
      hi: HI[day] ?? null, lo: LO[day] ?? null,
    }));
    n++;
  }
  return { days: n };
}

// Hidden Peak hourly wind, merged into per-day keys
async function windObs(env) {
  // The NWS refuses requests without a User-Agent, which Workers don't send by default
  const r = await fetch(`https://api.weather.gov/stations/${WIND_STATION}/observations?limit=200`, {
    headers: { 'User-Agent': 'wasatch-bc-atlas (https://wasatch-bc-atlas.mattsanford.workers.dev)', Accept: 'application/geo+json' },
  });
  if (!r.ok) throw new Error(`${r.status} from api.weather.gov`);
  const d = await r.json();
  const hours = {};
  for (const f of d.features || []) {
    const p = f.properties, ws = p.windSpeed?.value, wg = p.windGust?.value, wd = p.windDirection?.value;
    if (ws == null) continue;
    const k = localKey(new Date(p.timestamp));
    const h = (hours[k] ||= { ws: [], wg: [], x: 0, y: 0 });
    h.ws.push(ws * KMH_TO_MPH);
    if (wg != null) h.wg.push(wg * KMH_TO_MPH);
    if (wd != null) { h.x += ws * Math.sin(wd * Math.PI / 180); h.y += ws * Math.cos(wd * Math.PI / 180); }
  }
  const byDay = {};
  for (const [k, v] of Object.entries(hours)) {
    const wd = v.x || v.y ? Math.round((Math.atan2(v.x, v.y) * 180 / Math.PI + 360) % 360) : null;
    (byDay[dateOf(k)] ||= {})[k] = [round(mean(v.ws), 1), v.wg.length ? round(Math.max(...v.wg), 1) : null, wd];
  }
  for (const [day, hrs] of Object.entries(byDay)) {
    const old = (await env.SCORE.get(`wind:${day}`, 'json')) || {};
    await env.SCORE.put(`wind:${day}`, JSON.stringify({ ...old, ...hrs }));
  }
  return { hours: Object.keys(hours).length };
}

// Rolling 14-day temperature bias at Atwater: each model's forecasts 1–7 days ahead vs the sensor
async function learnTemp(env, today) {
  const start = addDays(today, -16);
  const [prev, tobs] = await Promise.all([
    getJSON('https://previous-runs-api.open-meteo.com/v1/forecast?' + new URLSearchParams({
      latitude: ATWATER.lat, longitude: ATWATER.lon, elevation: ATWATER.elevM, start_date: start, end_date: today,
      hourly: [1, 2, 3, 4, 5, 6, 7].map(n => `temperature_2m_previous_day${n}`).join(','),
      models: MODELS.map(m => m.id).join(','), temperature_unit: 'fahrenheit', timezone: 'GMT',
    })),
    getJSON('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=1308:UT:SNTL&elements=TOBS&duration=HOURLY'
      + `&beginDate=${start}%2000:00&endDate=${today}%2023:00`),
  ]);
  const obs = snotelHourlyUtc(tobs[0].data[0].values);
  const bias = rollingTempBias(prev.hourly, obs, Date.now());
  await mergeCorrections(env, { temperature: { bias, days: 14, station: 'Atwater SNOTEL', updated: new Date().toISOString() } });
  return { hours: Object.keys(obs).length };
}

// SNOTEL hourly readings are in Mountain Standard Time all year; key them by UTC hour, dropping glitches
function snotelHourlyUtc(values) {
  const out = {};
  let prev = null;
  for (const { date, value } of values) {
    if (value == null || value <= -40 || value >= 85 || (prev != null && Math.abs(value - prev) > 15)) { if (value != null) prev = value; continue; }
    prev = value;
    out[new Date(Date.parse(date.replace(' ', 'T') + ':00Z') + 7 * 3600e3).toISOString().slice(0, 13) + ':00'] = value;
  }
  return out;
}

// Daily high and low of the hourly readings, by local calendar day like the forecast (needs 20+ hours)
function hourlyHiLo(obsUtc) {
  const byDay = {};
  for (const [k, v] of Object.entries(obsUtc)) (byDay[dateOf(localKey(new Date(k + ':00Z')))] ||= []).push(v);
  const hi = {}, lo = {};
  for (const [day, v] of Object.entries(byDay)) if (v.length >= 20) { hi[day] = Math.max(...v); lo[day] = Math.min(...v); }
  return { hi, lo };
}

async function mergeCorrections(env, patch) {
  const c = (await env.SCORE.get('corrections', 'json')) || {};
  await env.SCORE.put('corrections', JSON.stringify({ ...c, ...patch }));
}

// Compare stored raw forecast wind (1–7 days ahead) with what Hidden Peak measured
async function learnWind(env) {
  const snaps = await getAll(env, 'snap:');
  const winds = await getAll(env, 'wind:');
  const obs = Object.assign({}, ...Object.values(winds));
  let so = 0, sf = 0, go = 0, gf = 0, hours = 0;
  const days = new Set();
  for (const s of Object.values(snaps)) {
    const t0 = s.wind?.t0;
    if (!t0) continue;
    const start = Date.parse(t0 + ':00Z');
    s.wind.ws.forEach((fc, i) => {
      const k = new Date(start + i * 3600e3).toISOString().slice(0, 13) + ':00';  // same local-key format
      const o = obs[k];
      if (!o || o[0] == null || fc == null) return;
      so += o[0]; sf += fc; hours++; days.add(dateOf(k));
      const fg = s.wind.wg[i];
      if (o[1] != null && fg != null) { go += o[1]; gf += fg; }
    });
  }
  const wind = {
    station: 'Hidden Peak (HDP), 11,000 ft', days: days.size, hours,
    active: days.size >= WIND_MIN_DAYS && sf > 0,
    speed: sf ? round(so / sf, 3) : null, gust: gf ? round(go / gf, 3) : null,
    needDays: WIND_MIN_DAYS, updated: new Date().toISOString(),
  };
  await mergeCorrections(env, { wind });
  return wind;
}

async function getAll(env, prefix) {
  const out = {};
  let cursor;
  do {
    const page = await env.SCORE.list({ prefix, cursor });
    const vals = await Promise.all(page.keys.map(k => env.SCORE.get(k.name, 'json')));
    page.keys.forEach((k, i) => { out[k.name.slice(prefix.length)] = vals[i]; });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

// ---------- scorecard ----------
async function scorecard(env) {
  const [snaps, obs, corr] = await Promise.all([getAll(env, 'snap:'), getAll(env, 'obs:'), env.SCORE.get('corrections', 'json')]);
  // forecasts[date][lead] = that day's forecast made `lead` days earlier
  const forecasts = {};
  for (const s of Object.values(snaps)) for (const d of s.days) (forecasts[d.date] ||= {})[d.lead] = { ...d, reconstructed: !!s.reconstructed };

  const leads = LEADS.map(lead => {
    const pairs = Object.values(obs).filter(o => o.water != null && forecasts[o.date]?.[lead]).map(o => [o, forecasts[o.date][lead]]);
    const err = f => pairs.map(([o, fc]) => f(o, fc)).filter(v => v != null && !Number.isNaN(v));
    const mae = f => round(mean(err((o, fc) => { const v = f(o, fc); return v == null ? null : Math.abs(v); })));
    const wet = pairs.filter(([o, fc]) => o.water >= 0.1 || fc.water >= 0.1);
    // Scored the way OpenSnow scores PEAKS 2.0: share of "significant errors" (water: a miss, a false
    // alarm or more than 0.5" off; temperature: more than 3°F off) and how often each forecast was best
    const sigW = (o, w) => w == null ? null : (Math.abs(w - o.water) > 0.5 || (o.water >= 0.1 && w < 0.02) || (w >= 0.1 && o.water < 0.02)) ? 1 : 0;
    const rate = f => { const v = err(f); return v.length ? round(100 * mean(v), 0) : null; };
    const contenders = [['blend', fc => fc.water], ...MODELS.map(m => [m.id, fc => fc.raw[m.id]])];
    const bestCount = Object.fromEntries(contenders.map(([id]) => [id, 0]));
    let bestDays = 0;
    for (const [o, fc] of pairs) {
      const vals = contenders.map(([id, g]) => [id, g(fc)]).filter(([, v]) => v != null);
      if (vals.length < 2 || (o.water < 0.02 && vals.every(([, v]) => v < 0.02))) continue;   // dry and everyone right: no contest
      const errs = vals.map(([id, v]) => [id, Math.abs(v - o.water)]);
      const min = Math.min(...errs.map(e => e[1]));
      const winners = errs.filter(e => e[1] - min < 0.005);
      winners.forEach(([id]) => { bestCount[id] += 1 / winners.length; });
      bestDays++;
    }
    return {
      lead, days: pairs.length, wetDays: wet.length, reconstructedDays: pairs.filter(([, fc]) => fc.reconstructed).length,
      water: {
        blend: mae((o, fc) => fc.water - o.water),
        bias: round(mean(err((o, fc) => fc.water - o.water))),
        raw: Object.fromEntries(MODELS.map(m => [m.id, mae((o, fc) => fc.raw[m.id] == null ? null : fc.raw[m.id] - o.water)])),
        sig: { blend: rate((o, fc) => sigW(o, fc.water)), raw: Object.fromEntries(MODELS.map(m => [m.id, rate((o, fc) => sigW(o, fc.raw[m.id]))])) },
        best: { days: bestDays, share: Object.fromEntries(Object.entries(bestCount).map(([id, n]) => [id, bestDays ? round(100 * n / bestDays, 0) : null])) },
      },
      temp: {
        hi: mae((o, fc) => o.hi == null ? null : fc.hi - o.hi), hiRaw: mae((o, fc) => o.hi == null ? null : fc.hiRaw - o.hi),
        lo: mae((o, fc) => o.lo == null ? null : fc.lo - o.lo), loRaw: mae((o, fc) => o.lo == null ? null : fc.loRaw - o.lo),
        sig: rate((o, fc) => o.hi == null || o.lo == null ? null : (Math.abs(fc.hi - o.hi) > 3) + (Math.abs(fc.lo - o.lo) > 3) > 0 ? 1 : 0),
        sigRaw: rate((o, fc) => o.hi == null || o.lo == null ? null : (Math.abs(fc.hiRaw - o.hi) > 3) + (Math.abs(fc.loRaw - o.lo) > 3) > 0 ? 1 : 0),
      },
    };
  });
  const recent = Object.values(obs).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 21).map(o => ({
    ...o, f1: pick(forecasts[o.date]?.[1]), f3: pick(forecasts[o.date]?.[3]), f5: pick(forecasts[o.date]?.[5]),
  }));
  return {
    since: Object.keys(snaps).sort()[0] || null, snapshots: Object.keys(snaps).length,
    liveSince: Object.keys(snaps).filter(k => !snaps[k].reconstructed).sort()[0] || null,
    reconstructed: Object.values(snaps).filter(x => x.reconstructed).length,
    models: MODELS.map(m => ({ id: m.id, name: m.name })), leads, recent, wind: corr?.wind || null,
    point: POINT,
  };
}
const pick = d => d ? { water: d.water, snow: d.snow, hi: d.hi, lo: d.lo, reconstructed: d.reconstructed } : null;

// ---------- resort extras: Alta's own report, NOAA's week-2 outlook, cam picture times ----------
const RESORTS = Object.fromEntries(resortsCfg.resorts.map(r => [r.id, r]));
const UA = { 'User-Agent': 'wasatch-bc-atlas (https://wasatch-bc-atlas.mattsanford.workers.dev)' };

// Saves each answer in Cloudflare's cache for maxAge seconds; failures aren't cached
async function edgeCached(request, path, maxAge, make) {
  const cache = caches.default;
  const key = new Request(new URL(path, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try { body = await make(); } catch (e) { return json({ error: String(e.message || e) }); }
  const res = json(body, maxAge);
  await cache.put(key, res.clone());
  return res;
}

// Alta's snow report, from the data alta.com/weather builds its page from (window.Alta): snow in the
// last 12 and 24 h, storm total, base depth and season total, the temperatures and wind at report
// time (base 8,560 ft, mid 9,662 ft, top of Collins 10,443 ft), Alta's road status, lifts and runs
// open, and its daily snow history (new snow and water per day)
const ALTA_WEATHER = 'https://www.alta.com/weather';
async function altaReport() {
  const r = await fetch(ALTA_WEATHER, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} from alta.com`);
  const html = await r.text();
  const i = html.indexOf('window.Alta =');
  if (i < 0) throw new Error('No report on alta.com/weather');
  const s = html.indexOf('{', i);
  const A = JSON.parse(html.slice(s, html.indexOf('</script>', s)).trim().replace(/;$/, ''));
  const c = A.conditions || {};
  const num = v => v == null || v === '' || isNaN(+v) ? null : +v;
  const road = (A.alerts || []).find(a => a.type === 'road-status' || /road/i.test(a.name || ''));
  return {
    at: c.dated_at || null,                       // Alta's local time, e.g. 2026-12-02 15:00:00
    last12: num(c.last12), last24: num(c.last24), storm: num(c.storm_total), base: num(c.base_depth), season: num(c.year_to_date),
    temp: { base: num(c.base_temp), mid: num(c.mid_temp), top: num(c.top_temp) },
    wind: { dir: num(c.wind_direction), mph: num(c.wind_speed) },
    sky: c.sky_cover || null,
    road: road ? { status: road.status || null, message: road.message ? String(road.message).replace(/<[^>]+>/g, '') : null } : null,
    lifts: A.operations?.lifts || null, runs: A.operations?.runs || null,
    history: (A.weather?.snowfall?.history || []).slice(-15).map(h => ({ date: h.reported_at, snow: num(h.new_snow), water: num(h.new_water) })),
    url: ALTA_WEATHER,
  };
}

// NOAA Climate Prediction Center 6-10 and 8-14 day outlooks at the resort: the favoured category
// (Above, Below or Normal) and its probability, for temperature and precipitation, plus any CPC
// hazard (heavy snow, heavy precipitation, cold) covering the point. Read from NOAA's map services.
const CPC = 'https://mapservices.weather.noaa.gov/vector/rest/services';
async function outlook(r) {
  const at = layer => `${CPC}/${layer}/query?geometry=${r.point.lon},${r.point.lat}&geometryType=esriGeometryPoint&inSR=4326`
    + '&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json';
  const q = async layer => {
    const res = await fetch(at(layer), { headers: UA });
    if (!res.ok) throw new Error(`${res.status} from NOAA CPC`);
    const d = await res.json();
    if (d.error) throw new Error(`NOAA CPC: ${d.error.message}`);
    return (d.features || []).map(f => f.attributes);
  };
  const day = ms => ms == null ? null : new Date(ms).toISOString().slice(0, 10);
  // No polygon over the point means CPC calls it equal chances (EC); the dates then come from the other variable
  const one = feats => {
    const a = feats.sort((x, y) => (y.prob || 0) - (x.prob || 0))[0];
    return a ? { cat: a.cat, prob: a.prob, start: day(a.start_date), end: day(a.end_date), issued: day(a.fcst_date) } : { cat: 'EC', prob: null };
  };
  const pair = (t, p) => {
    const temp = one(t), precip = one(p), dates = temp.start ? temp : precip;
    for (const x of [temp, precip]) if (!x.start) Object.assign(x, { start: dates.start || null, end: dates.end || null, issued: dates.issued || null });
    return { temp, precip };
  };
  const [t610, p610, t814, p814, hz37t, hz37p, hz814t, hz814p] = await Promise.all([
    q('outlooks/cpc_6_10_day_outlk/MapServer/0'), q('outlooks/cpc_6_10_day_outlk/MapServer/1'),
    q('outlooks/cpc_8_14_day_outlk/MapServer/0'), q('outlooks/cpc_8_14_day_outlk/MapServer/1'),
    ...[1, 4, 3, 6].map(l => q(`hazards/cpc_weather_hazards/MapServer/${l}`).catch(() => [])),
  ]);
  const hazards = [...hz37t, ...hz37p, ...hz814t, ...hz814p]
    .map(h => ({ label: h.label, start: day(h.start_date), end: day(h.end_date) })).filter(h => h.label)
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
  return {
    d610: pair(t610, p610),
    d814: pair(t814, p814),
    hazards,
  };
}

// When each cam picture was taken, from its Last-Modified header (the pictures themselves come
// straight from the cam hosts). A time ahead of the clock is a host with a wrong clock: dropped.
async function camTimes(r) {
  const imgs = r.cams?.images || [];
  const now = Date.now();
  const times = await Promise.all(imgs.map(async v => {
    try {
      // One byte is enough for the headers (HDRelay answers HEAD with an error)
      const res = await fetch(v.src, { headers: { ...UA, Range: 'bytes=0-0' } });
      res.body?.cancel();
      const t = Date.parse(res.headers.get('last-modified') || '');
      return res.ok && t && t <= now + 120e3 ? new Date(t).toISOString() : null;
    } catch { return null; }
  }));
  return { times, checked: new Date(now).toISOString() };
}

// Live mountain stations near the resort (resorts.json obs), from the NWS observations feed. Each
// value is the newest reading that has it, within 3 hours (some stations send the gust and the
// temperature in separate reports). °C → °F, km/h → mph.
const cToF = c => c == null ? null : round(c * 9 / 5 + 32, 1);
const kmhToMph = v => v == null ? null : round(v * KMH_TO_MPH, 1);
async function nwsObs(id, query) {
  const r = await fetch(`https://api.weather.gov/stations/${id}/observations?${query}`, { headers: { ...UA, Accept: 'application/geo+json' } });
  if (!r.ok) throw new Error(`${r.status} from api.weather.gov`);
  return ((await r.json()).features || []).map(f => f.properties);
}
async function mountainObs(r) {
  const stations = await Promise.all((r.obs || []).map(async ([id, name, ft]) => {
    try {
      const obs = await nwsObs(id, 'limit=12');
      const t0 = obs[0] ? Date.parse(obs[0].timestamp) : null;
      const pick = k => { const o = obs.find(x => x[k]?.value != null && t0 - Date.parse(x.timestamp) <= 3 * 3600e3); return o ? o[k].value : null; };
      return { id, name, ft, at: obs[0]?.timestamp || null, temp: cToF(pick('temperature')), wd: pick('windDirection'),
        ws: kmhToMph(pick('windSpeed')), wg: kmhToMph(pick('windGust')) };
    } catch { return { id, name, ft, at: null }; }
  }));
  return { stations };
}
// One station's last 72 hours, an entry per hour: mean temperature and wind, highest gust
async function stationHistory([id, name, ft]) {
  const obs = await nwsObs(id, `start=${new Date(Date.now() - 72 * 3600e3).toISOString()}&limit=500`);
  const hours = {};
  for (const o of obs) {
    const k = new Date(Math.floor(Date.parse(o.timestamp) / 3600e3) * 3600e3).toISOString().slice(0, 13);
    const h = (hours[k] ||= { t: [], ws: [], wg: [] });
    if (o.temperature?.value != null) h.t.push(o.temperature.value);
    if (o.windSpeed?.value != null) h.ws.push(o.windSpeed.value);
    if (o.windGust?.value != null) h.wg.push(o.windGust.value);
  }
  return {
    id, name, ft,
    hours: Object.keys(hours).sort().map(k => {
      const h = hours[k];
      return { t: k + ':00Z', temp: cToF(mean(h.t)), ws: kmhToMph(mean(h.ws)), wg: h.wg.length ? kmhToMph(Math.max(...h.wg)) : null };
    }),
  };
}

// Newest uploads of the resort's weather-video channel (resorts.json video), from YouTube's public feed
async function latestVideos(v) {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${v.channel}`, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} from YouTube`);
  const xml = await r.text();
  const tag = (e, t) => (e.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || null;
  const unent = s => s && s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const videos = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 5).map(([, e]) => ({
    id: tag(e, 'yt:videoId'), title: unent(tag(e, 'title')), published: tag(e, 'published'),
  })).filter(x => x.id && /^[\w-]{11}$/.test(x.id));
  return { name: v.name, url: v.url, videos };
}

// ---------- avalanche ----------
// UAC Salt Lake zone danger from avalanche.org's public API (today's rating, travel advice, and the
// daily overall rating history), plus Hidden Peak wind history from KV for the wind-loading view.
// UAC's own feed (danger rose, problems, bottom line) needs an API token; avalanche.org only
// carries UAC's overall rating per day.
const AVY_ZONE = 'Salt Lake';
const WIND_LOADING_MPH = 15;   // Avalanche Canada: moderate winds, 25–40 km/h (~15–25 mph), build wind slabs best

// Alta's uphill-travel status, read off alta.com/uphill-travel (the page's own wording, plus its "Updated" stamp)
const ALTA_UPHILL = 'https://www.alta.com/uphill-travel';
async function uphillCached(request) {
  const cache = caches.default;
  const key = new Request(new URL('/api/uphill', request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try {
    const r = await fetch(ALTA_UPHILL, { headers: { 'User-Agent': 'wasatch-bc-atlas (https://wasatch-bc-atlas.mattsanford.workers.dev)' } });
    if (!r.ok) throw new Error(`${r.status} from alta.com`);
    const text = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/\s+/g, ' ');
    const status = text.match(/Alta Ski Area is (?:currently )?(open|closed) (?:to|for) Uphill Travel[^.]*\./i);
    const updated = text.match(/Updated\s+([0-9/]+\s*@?\s*[0-9:]+\s*[ap]m)/i);
    const road = text.match(/The Summer Road is[^.]*\./i);
    body = { status: status ? status[1].toLowerCase() : 'unknown', text: status?.[0] || null, updated: updated?.[1] || null,
             summerRoad: road?.[0] || null, url: ALTA_UPHILL, fetched: new Date().toISOString() };
  } catch (e) {
    return json({ status: 'unknown', error: String(e.message || e), url: ALTA_UPHILL });
  }
  const res = json(body, 1800);
  await cache.put(key, res.clone());
  return res;
}

async function avalancheCached(request, env, asOf) {
  const cache = caches.default;
  const key = new Request(new URL(`/api/avalanche${asOf ? '?asOf=' + asOf : ''}`, request.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  let body;
  try { body = await avalanche(env, asOf); } catch (e) { return json({ error: String(e.message || e) }); }
  const res = json(body, 1800);
  await cache.put(key, res.clone());
  return res;
}

async function avalanche(env, asOf) {
  const today = dateOf(localKey(new Date()));
  const end = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && asOf <= today ? asOf : today;
  const start = addDays(end, -30);
  const [layer, list] = await Promise.all([
    end === today ? getJSON('https://api.avalanche.org/v2/public/products/map-layer/UAC') : null,
    // date_end is exclusive
    getJSON(`https://api.avalanche.org/v2/public/products?avalanche_center_id=UAC&date_start=${start}&date_end=${addDays(end, 1)}`),
  ]);
  const byDate = {};
  for (const p of list || []) {
    if (p.product_type !== 'forecast' || !p.forecast_zone?.some(z => z.name === AVY_ZONE) || !p.start_date) continue;
    const date = dateOf(localKey(new Date(p.start_date)));
    if (date < start || date > end) continue;
    const prev = byDate[date];
    if (!prev || p.published_time > prev.published) {
      byDate[date] = { date, rating: p.danger_rating >= 1 && p.danger_rating <= 5 ? p.danger_rating : null, published: p.published_time, id: p.id };
    }
  }
  const history = [];
  for (let d = start; d <= end; d = addDays(d, 1)) history.push(byDate[d] || { date: d, rating: null });

  let zone = null;
  const f = layer?.features?.find(x => x.properties?.name === AVY_ZONE);
  if (f) {
    const p = f.properties;
    zone = {
      name: p.name, danger: p.danger, level: p.danger_level >= 1 ? p.danger_level : null, color: p.color,
      travelAdvice: p.travel_advice, link: p.link, start: p.start_date, end: p.end_date, offSeason: p.off_season,
      warning: p.warning?.product || null,
    };
  } else {
    const h = byDate[end];
    zone = { name: AVY_ZONE, level: h?.rating ?? null, link: 'https://utahavalanchecenter.org/forecast/salt-lake', historical: true };
  }

  // Hidden Peak: daily max wind, max gust, hours at or above the loading speed and their mean direction
  const wind = [];
  const days = history.map(h => h.date);
  const stored = await Promise.all(days.map(d => env.SCORE.get(`wind:${d}`, 'json')));
  days.forEach((d, i) => {
    const hrs = Object.values(stored[i] || {});
    if (!hrs.length) { wind.push({ date: d, hours: 0 }); return; }
    let x = 0, y = 0, loading = 0;
    for (const [ws, , wd] of hrs) {
      if (ws >= WIND_LOADING_MPH) {
        loading++;
        if (wd != null) { x += ws * Math.sin(wd * Math.PI / 180); y += ws * Math.cos(wd * Math.PI / 180); }
      }
    }
    wind.push({
      date: d, hours: hrs.length, loadingHours: loading,
      maxWs: round(Math.max(...hrs.map(h => h[0] ?? 0)), 0),
      maxGust: round(Math.max(...hrs.map(h => h[1] ?? 0)), 0) || null,
      loadingDir: x || y ? Math.round((Math.atan2(x, y) * 180 / Math.PI + 360) % 360) : null,
    });
  });

  return {
    asOf: end, zone, history, wind,
    sources: {
      danger: 'Utah Avalanche Center via avalanche.org public API',
      wind: 'NWS station HDP (Hidden Peak, 11,000 ft), saved nightly',
      windLoading: `${WIND_LOADING_MPH} mph+ (Avalanche Canada glossary, wind transport)`,
    },
  };
}
