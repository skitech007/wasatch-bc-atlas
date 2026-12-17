// Avalanche data shared by the home page and the backcountry map: UAC Salt Lake danger (via the
// worker's /api/avalanche, which reads avalanche.org's public API) and the weather red flags.

// North American Public Avalanche Danger Scale: names and colours (avalanche.org)
const DANGER = [
  null,
  { name: 'Low', color: '#50b848', ink: '#0b1a06' },
  { name: 'Moderate', color: '#fff200', ink: '#1d1a00' },
  { name: 'Considerable', color: '#f7941e', ink: '#1f1000' },
  { name: 'High', color: '#ed1c24', ink: '#fff' },
  { name: 'Extreme', color: '#231f20', ink: '#fff', border: '#ed1c24' },
];
const UAC_SALT_LAKE = 'https://utahavalanchecenter.org/forecast/salt-lake';

// Red-flag thresholds, each with its source
const FLAGS = {
  newSnowIn: 12,      // avalanche.org, "Loading / Loading Rate": a foot of new snow in 24 hours
  waterIn: 1,         // avalanche.org, same page: an inch of snow water equivalent in 24 hours
  windMph: 15,        // Avalanche Canada glossary, "wind transport": 25–40 km/h builds wind slabs best
};

const AVY_SAVED_H = 72;   // a saved copy older than this isn't shown
async function fetchAvalanche(asOf) {
  const key = 'avy-v1' + (asOf || '');
  try {
    const c = JSON.parse(localStorage.getItem(key));
    if (c && Date.now() - c.at < 30 * 60e3) return c.data;
  } catch { /* storage unavailable */ }
  const r = await fetch('api/avalanche' + (asOf ? `?asOf=${asOf}` : ''), { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`${r.status} from the avalanche feed`);
  const data = await r.json();
  if (data.error) throw new Error(data.error);
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* quota */ }
  return data;
}
// The last copy fetchAvalanche saved (up to AVY_SAVED_H old), marked with when: drawn at once, and kept
// when there's no signal to fetch a new one
function savedAvalanche(asOf) {
  try {
    const c = JSON.parse(localStorage.getItem('avy-v1' + (asOf || '')));
    if (c?.data && Date.now() - c.at < AVY_SAVED_H * 3600e3) return { ...c.data, savedAt: c.at };
  } catch { /* storage unavailable */ }
  return null;
}
// Past the end of the day it was issued for (avalanche.org's end_date, UTC)
const avyExpired = a => !!a?.zone?.end && Date.now() > Date.parse(/[Z+]|-\d\d:\d\d$/.test(a.zone.end.slice(10)) ? a.zone.end : a.zone.end + 'Z');

// Avaluator 3.0 Trip Planner (Avalanche Canada, 2025, avalanche.ca/avaluator): the day's danger rating
// against the trip's terrain class (ATES v2) gives 0 normal caution, 1 extra caution or 2 not
// recommended. The chart is drawn as a gradient; this is its colour at each crossing, and a crossing
// on a colour boundary (Moderate × Challenging) takes the more serious side. Rows are the danger
// level; columns Simple, Challenging, Complex, Extreme. The UAC overall rating is the highest in the
// zone, which the Avaluator uses for Challenging and Complex terrain (and is the stricter for Simple).
const AVALUATOR = [null, [0, 0, 1, 1], [0, 1, 1, 2], [0, 1, 2, 2], [1, 2, 2, 2], [2, 2, 2, 2]];
const AVALUATOR_NAMES = ['Normal caution', 'Extra caution', 'Not recommended'];
const AVALUATOR_URL = 'https://avalanche.ca/avaluator';
// A tour's terrain class: the highest class on its line for more than 15 m (0.01 mi), as on the
// tour card; class 0 (non-avalanche) reads as Simple on the chart
const tourClass = atesMi => (atesMi || []).reduce((w, v, k) => v >= 0.01 ? k : w, 0);
const avaluator = (level, cls) => AVALUATOR[level]?.[Math.max(1, cls) - 1] ?? null;

// Wind blowing FROM `deg` loads the slopes facing the same way it blows TO (the lee side)
function leeAspects(deg) {
  if (deg == null) return [];
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const to = (deg + 180) % 360;
  const i = Math.round(to / 45) % 8;
  return [names[(i + 7) % 8], names[i], names[(i + 1) % 8]];
}

// Atwater SNOTEL daily series → [{date, depth, gain, water}]
function snotelDaily(snotel) {
  const d = snotel?.[0]?.data;
  if (!d) return [];
  const series = code => Object.fromEntries((d.find(e => e.stationElement.elementCode === code)?.values || []).map(v => [v.date.slice(0, 10), v.value]));
  const D = series('SNWD'), P = series('PREC'), T = series('TOBS');
  const dates = Object.keys(D).sort();
  return dates.slice(1).map((dt, i) => {
    const prev = dates[i];
    const dd = D[dt] != null && D[prev] != null ? D[dt] - D[prev] : null;
    const pw = P[dt] != null && P[prev] != null ? P[dt] - P[prev] : null;
    return { date: dt, depth: D[dt], gain: dd != null && dd > 0 ? dd : 0, change: dd, water: pw != null && pw >= 0 && pw < 6 ? pw : null, temp: T[dt] };
  });
}

Object.assign(globalThis, { DANGER, UAC_SALT_LAKE, FLAGS, fetchAvalanche, savedAvalanche, avyExpired, leeAspects, snotelDaily, AVALUATOR_NAMES, AVALUATOR_URL, tourClass, avaluator });
