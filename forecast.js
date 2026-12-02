// Resort snow forecast page (forecast.html?r=alta|snowbird|brighton|solitude): renders the summary,
// day/night, cams, hourly, model and observed views. Data and maths come from forecast-data.js.

// ---------- shared bits ----------
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r0 = v => v == null ? '–' : Math.round(v).toString();
const in2 = v => v == null ? '–' : v.toFixed(2);
const isPowder = v => v != null && v >= POWDER_IN - 0.5;
const ft = v => Math.round(v).toLocaleString('en-US');
const RESORT_ID = new URLSearchParams(location.search).get('r') || 'alta';
let R = null;   // this page's resort, from data/resorts.json
const wind = (dir, spd) => spd == null ? '–' : `${SNOW.compass(dir)}${Math.round(spd)}`;
// Colour ramp for precip chance and snow cells (one hue, light to dark)
const chanceBg = c => c == null || c < 5 ? '' : `background: color-mix(in oklab, var(--s1) ${Math.round(c * 0.55)}%, transparent)`;

// ---------- renderers ----------
// Snow summary: the shared strip (last 24 h, then 15 days to swipe through); tapping a day spells out
// its amount, likely range and odds under the chart
let pickedDay = 0;
function renderSummary(b, data) {
  const last = report?.last24 != null ? { gain: Math.round(report.last24) } : snotelDaily(data.snotel).at(-1) ?? null;
  $('summary').innerHTML = snowStrip(b.days, { last });
  $('legend').innerHTML = snowLegend();
  fitStrips();
  renderDayDetail(b);
}
function renderDayDetail(b) {
  const i = Math.min(pickedDay, b.days.length - 1), d = b.days[i];
  document.querySelectorAll('#summary .sb-col').forEach(c => c.classList.toggle('sel', +c.dataset.i === i));
  if (!d) { $('day-detail').textContent = ''; return; }
  const type = precipType(d), v = d.snow ?? 0;
  const lr = likelyRange(d), mixRange = type === 'mix' && lr && lr[1] >= 0.5;
  const what = type === 'none' ? 'No snow' : type === 'rain' && v < 0.5 ? `Rain, ${in2(d.water)}" water`
    : mixRange ? `<b>${rangeText(d)}</b> snow, rain mixed in` : `${v < 0.5 ? 'Trace' : Math.round(v) + '"'} ${type === 'snow' ? 'snow' : PTYPE_NAME[type].toLowerCase()}`;
  const parts = [`<b>${i === 0 ? 'Today' : `${dow(d.date)} ${dom(d.date)}`}</b>`, what];
  if (lr && lr[1] >= 0.5 && !mixRange) parts.push(`likely <b>${rangeText(d)}</b>`);
  if (d.ens) parts.push(`<span class="${d.ens.pPowder >= 40 ? 'pow' : ''}">${Math.round(d.ens.pPowder)}% chance of ${POWDER_IN}"+</span>`);
  $('day-detail').innerHTML = parts.map(t => `<span class="nw">${t}</span>`).join(' · ');
}

// Day & night as a table you swipe sideways, one column per 12 hours under its date, with the row
// names pinned on the left: the snow as a bar under its likely range, what decides it, then
// weather, temperature and wind
function renderPeriods(b) {
  const ps = b.periods;
  const max = Math.max(2, ...ps.map(p => p.snow || 0));
  const lvl = p => p.snowLevel != null ? ft(Math.round(p.snowLevel / 100) * 100)
    : p.fz != null ? `<span title="Freezing level (models); NWS snow level runs out after ~7 days">${ft(Math.round(p.fz / 100) * 100)}<sup>FzL</sup></span>` : '–';
  const d0 = i => i === 0 || ps[i - 1].date !== ps[i].date ? ' class="d0"' : '';   // first column of a day draws the day's line
  const row = (label, unit, f, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><th scope="row">${label}${unit ? ` <small>${unit}</small>` : ''}</th>${ps.map((p, i) => `<td${d0(i)}>${f(p)}</td>`).join('')}</tr>`;
  const snow = p => {
    const type = precipType(p), rain = type === 'rain' && (p.water || 0) >= 0.01;
    const hi = likelyRange(p)?.[1] ?? p.snow ?? 0, cls = rain ? 'rain' : snowClass(p);
    const txt = rain ? 'Rain' : hi >= 0.5 ? rangeText(p) : (p.snow || 0) > 0.05 ? 'T' : '0';
    return `<div class="dn-snow"><span class="${hi >= 0.5 || rain ? 'c-' + cls : 'zero'}" title="${PTYPE_NAME[type]}">${txt}</span><i class="t-${cls}" style="height:${rain ? 0 : Math.min(100, 100 * (p.snow || 0) / max)}%"></i></div>`;
  };
  const days = [];
  ps.forEach(p => { const g = days.at(-1); if (g && g.date === p.date) g.n++; else days.push({ date: p.date, n: 1 }); });
  $('periods').innerHTML = `<div class="dn-wrap"><table class="dn">
    <thead><tr><th></th>${days.map(g => `<th colspan="${g.n}" class="d0">${g.date === b.today ? 'Today' : `${dow(g.date)} <b>${dom(g.date)}</b>`}</th>`).join('')}</tr>
      <tr class="pn"><th></th>${ps.map((p, i) => `<th${d0(i)}>${p.isDay ? 'Day' : 'Night'}</th>`).join('')}</tr></thead>
    <tbody>
      ${row('Snow', 'in', snow, 'snowrow')}
      ${row('Ratio', '', p => p.slr ? `${Math.round(p.slr)}:1` : '–')}
      ${row('Snow level', 'ft', lvl)}
      ${row('Chance', '%', p => p.chance == null ? '–' : Math.round(p.chance))}
      ${row('Water', 'in', p => in2(p.water))}
      ${row('Weather', '', p => wxIcon(p) || '', 'sec')}
      ${row('Temp', '°F', p => `<b>${r0(p.tempF)}</b>`)}
      ${row('Feels like', '°F', p => r0(p.app))}
      ${row('Wind', 'mph', p => wind(p.wd, p.ws), 'sec')}
      ${row('Gusts', 'mph', p => r0(p.wg))}
    </tbody></table></div>`;
}

// Hourly: one day at a time (chips pick the day), hours down the page so nothing scrolls sideways
let hourlyDay = null;
function renderHourly(b) {
  const days = b.days.map(d => d.date);
  if (!hourlyDay || !days.includes(hourlyDay)) hourlyDay = b.today;
  $('jump').innerHTML = days.map(d => `<button role="tab" data-day="${d}" aria-selected="${d === hourlyDay}">${d === b.today ? 'Today' : dow(d) + ' ' + dom(d)}</button>`).join('');
  const hs = b.hours.filter(h => dateOf(h.t) === hourlyDay);
  const snowBg = h => h.snow >= 0.05 ? `background: color-mix(in oklab, var(--c-snow) ${Math.min(75, 20 + Math.round(h.snow * 60))}%, transparent)` : '';
  $('hourly').innerHTML = `<div class="hhead"><span>Time</span><span></span><span>Temp</span><span>Snow"</span><span>Prec</span><span>Wind mph</span><span class="sl">Snow lvl</span><span class="x">Feels</span><span class="x">Cloud</span><span class="x">Ratio</span></div>
    <div class="hlist">${hs.map(h => {
      const hr = hourOf(h.t), now = h.t === b.nowKey;
      return `<div class="hrow${now ? ' now' : ''}"${now ? ' id="h-now"' : ''}>
        <span class="t">${hourLabel(hr)}${now ? '<small>Now</small>' : ''}</span>
        ${wxIcon({ ...h, isDay: hr >= 7 && hr < 19 }) || '<span></span>'}
        <span class="tmp">${r0(h.tempF)}°</span>
        <span class="sn${h.snow >= 0.05 ? '' : ' zero'}" style="${snowBg(h)}">${h.snow == null ? '–' : h.snow.toFixed(1)}</span>
        <span class="pc">${h.chance == null ? '–' : Math.round(h.chance) + '%'}</span>
        <span class="wd"><b>${wind(h.wd, h.ws)}</b>${h.wg ? ` g${r0(h.wg)}` : ''}</span>
        <span class="sl">${h.snowLevel != null ? (Math.round(h.snowLevel / 100) * 100).toLocaleString() : h.fz != null ? 'FzL ' + (Math.round(h.fz / 100) * 100).toLocaleString() : '–'}</span>
        <span class="x">${r0(h.app)}°</span>
        <span class="x">${r0(h.cc)}%</span>
        <span class="x">${h.slr ? Math.round(h.slr) + ':1' : '–'}</span>
      </div>`;
    }).join('') || '<p class="muted">No hourly data for this day.</p>'}</div>`;
  $('hourly-day').textContent = hourlyDay === b.today ? 'Today' : `${dow(hourlyDay)} ${dom(hourlyDay)}`;
  centreJump();
}
// Centre the chosen day in the picker by scrolling the picker sideways only; scrollIntoView
// also scrolled the page. Runs again when the Hourly tab opens (a hidden picker has no width)
function centreJump() {
  const jump = $('jump'), sel = jump.querySelector('[aria-selected="true"]');
  if (sel) { const r = sel.getBoundingClientRect(), jr = jump.getBoundingClientRect(); jump.scrollLeft += r.left - jr.left - (jr.width - r.width) / 2; }
}

function renderModels(b) {
  const lastDay = b.days.length;
  const rows = MODELS.map(m => {
    const vals = b.days.map(d => d.byModel[m.id]);
    const tot = vals.reduce((s, v) => s + (v || 0), 0);
    const ends = vals.findIndex(v => v == null);
    return `<tr><th><i class="key" style="background:${m.color}"></i>${m.name}</th>
      ${vals.map(v => `<td class="${isPowder(v) ? 'pw' : ''}">${v == null ? '<span class="muted">·</span>' : v < 0.05 ? '0' : v.toFixed(1)}</td>`).join('')}
      <td class="tot">${Math.round(tot)}"${ends >= 0 ? `<small> to day ${ends}</small>` : ''}</td></tr>`;
  });
  const nwsTot = b.days.reduce((s, d) => s + (d.nws || 0), 0);
  rows.push(`<tr><th><i class="key" style="background:var(--s7)"></i>NWS</th>
    ${b.days.map(d => `<td>${d.nws == null ? '<span class="muted">·</span>' : d.nws < 0.05 ? '0' : d.nws.toFixed(1)}</td>`).join('')}<td class="tot">${Math.round(nwsTot)}"</td></tr>`);
  rows.push(`<tr class="ensrow"><th>Ensemble median</th>
    ${b.days.map(d => `<td>${d.ens ? d.ens.p50.toFixed(1) : '·'}</td>`).join('')}<td class="tot">${Math.round(b.days.reduce((s, d) => s + (d.ens?.p50 || 0), 0))}"</td></tr>`);
  rows.push(`<tr class="ensrow"><th>Storm flow</th>${b.days.map(d => `<td>${d.sector ? (d.sector === 'other' ? '·' : d.sector) : '·'}</td>`).join('')}<td></td></tr>`);
  rows.push(`<tr class="blendrow"><th>${esc(R.name)} blend</th>${b.days.map(d => `<td class="${isPowder(d.snow) ? 'pw' : ''}">${d.snow == null ? '·' : d.snow.toFixed(1)}</td>`).join('')}
    <td class="tot">${Math.round(b.days.reduce((s, d) => s + (d.snow || 0), 0))}"</td></tr>`);
  $('models').innerHTML = `<table class="mtable"><thead><tr><th>Snow by day</th>
    ${b.days.map(d => `<th>${dow(d.date)[0]}<small>${dom(d.date)}</small></th>`).join('')}<th>${lastDay} days</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  renderCumulative(b);
}

// Redraw the models chart when its width changes (turning the phone, resizing the window)
let cumB = null;
if ('ResizeObserver' in window) { let w0 = 0; new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (cumB && Math.abs(w - w0) > 2) { w0 = w; renderCumulative(cumB); } }).observe($('cumulative')); }
function renderCumulative(b) {
  cumB = b;
  const W = Math.max(280, Math.round($('cumulative').clientWidth) || 720), H = W < 500 ? 210 : 240, L = 34, R = 76, T = 12, B = 26;
  const n = b.days.length;
  const every = Math.max(2, Math.ceil(26 / ((W - L - R) / n)));   // a day label every 2nd or 3rd day, never touching
  const series = MODELS.map(m => {
    let s = 0; const pts = [];
    b.days.forEach((d, i) => { if (d.byModel[m.id] == null) return; s += d.byModel[m.id]; pts.push([i + 1, s]); });
    return { ...m, pts: [[0, 0], ...pts] };
  });
  let bs = 0; const blend = [[0, 0], ...b.days.map((d, i) => [i + 1, bs += d.snow || 0])];
  // Ensemble band: 10th–90th percentile of each run's running total
  const band = [[0, 0, 0], ...b.days.map((d, i) => d.cum && [i + 1, d.cum.p10, d.cum.p90]).filter(Boolean)];
  const hi = band.at(-1)[2];
  const ymax = Math.max(6, ...series.flatMap(s => s.pts.map(p => p[1])), bs, hi) * 1.08;
  const x = i => L + (W - L - R) * i / n, y = v => T + (H - T - B) * (1 - v / ymax);
  const path = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const step = ymax > 60 ? 20 : ymax > 30 ? 10 : 5;
  const grid = []; for (let v = 0; v <= ymax; v += step) grid.push(v);
  const bandPath = band.length > 1 ? `M${band.map(p => `${x(p[0])},${y(p[2])}`).join('L')}L${band.slice().reverse().map(p => `${x(p[0])},${y(p[1])}`).join('L')}Z` : '';
  // Labels in a column at the right edge, level with each line's end and nudged apart so they don't collide
  // (NBM stops a few days early, so a label at its own end would sit on the other lines)
  const ends = [...series.map(s => ({ name: s.name, color: s.color, v: s.pts.at(-1)[1], i: s.pts.at(-1)[0] })), { name: 'Blend', color: 'var(--text)', v: bs, i: n }]
    .sort((a, b2) => b2.v - a.v);
  let lastY = -Infinity;
  ends.forEach(e => { e.y = Math.max(y(e.v), lastY + 13); lastY = e.y; });
  $('cumulative').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative snow by model over ${n} days">
    ${grid.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3}" class="ax" text-anchor="end">${v}"</text>`).join('')}
    ${b.days.map((d, i) => (i % every === 0) ? `<text x="${x(i + 0.5)}" y="${H - 8}" class="ax" text-anchor="middle">${dow(d.date)[0]}${dom(d.date)}</text>` : '').join('')}
    ${bandPath ? `<path d="${bandPath}" class="band"/>` : ''}
    ${series.map(s => `<path d="${path(s.pts)}" fill="none" stroke="${s.color}" stroke-width="2"/>`).join('')}
    <path d="${path(blend)}" fill="none" stroke="var(--text)" stroke-width="3"/>
    ${ends.map(e => `<text x="${W - R + 6}" y="${e.y + 4}" class="lbl" fill="${e.color}">${e.name} ${Math.round(e.v)}"</text>`).join('')}
    <line id="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" class="cross" visibility="hidden"/>
    <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="cum-hit"/>
  </svg>`;
  const svg = $('cumulative').querySelector('svg'), cross = svg.querySelector('#cross');
  svg.querySelector('#cum-hit').addEventListener('pointermove', ev => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(1, Math.min(n, Math.round((p.x - L) / ((W - L - R) / n))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    const d = b.days[i - 1];
    const at = s => { const q = s.pts.find(pp => pp[0] === i); return q ? Math.round(q[1]) + '"' : '–'; };
    const bd = band.find(q => q[0] === i);
    showTip(ev, `<b>Through ${dow(d.date)} ${dom(d.date)}</b><br>Blend ${Math.round(blend[i][1])}"<br>${series.map(s => `<span style="color:${s.color}">■</span> ${s.name} ${at(s)}`).join('<br>')}${bd ? `<br><span class="muted">Ensemble 10–90% ${Math.round(bd[1])}–${Math.round(bd[2])}"</span>` : ''}`);
  });
  svg.querySelector('#cum-hit').addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
}

function renderObserved(data) {
  const el = $('observed');
  const d = data.snotel?.[0]?.data;
  if (!d) { el.innerHTML = '<p class="muted">SNOTEL data unavailable right now.</p>'; return; }
  const series = code => (d.find(e => e.stationElement.elementCode === code)?.values || []);
  const depth = series('SNWD'), swe = series('WTEQ'), prec = series('PREC'), tobs = series('TOBS');
  const byDate = arr => Object.fromEntries(arr.map(v => [v.date.slice(0, 10), v.value]));
  const D = byDate(depth), P = byDate(prec), T = byDate(tobs), S = byDate(swe);
  const dates = Object.keys(D).sort();
  const daily = dates.slice(1).map((dt, i) => {
    const prev = dates[i];
    const dd = D[dt] != null && D[prev] != null ? D[dt] - D[prev] : null;
    const pw = P[dt] != null && P[prev] != null ? P[dt] - P[prev] : null;
    return { date: dt, depth: D[dt], gain: dd != null && dd > 0 ? dd : 0, change: dd, water: pw != null && pw >= 0 && pw < 6 ? pw : null, temp: T[dt] };
  });
  const last = daily.slice(-15);
  const sums = [[0, 5], [5, 10], [10, 15]].map(([a, z]) => last.slice(-z, a ? -a : undefined));
  const latest = daily.at(-1);
  const max = Math.max(4, ...last.map(x => x.gain));
  el.innerHTML = `
    <div class="obs-tiles">
      <div class="tile"><b>${latest?.depth ?? '–'}"</b><span>Snow depth</span></div>
      <div class="tile"><b>${latest?.change == null ? '–' : (latest.change > 0 ? '+' : '') + latest.change + '"'}</b><span>24 h change</span></div>
      <div class="tile"><b>${S[dates.at(-1)] ?? '–'}"</b><span>Snow water</span></div>
      <div class="tile"><b>${P[dates.at(-1)] ?? '–'}"</b><span>Season precip</span></div>
    </div>
    <div class="obs-groups">${['Last 5 days', '6–10 days ago', '11–15 days ago'].map((lbl, i) => {
      const g = sums[i];
      return `<div><span>${lbl}</span><b>${g.reduce((s, x) => s + x.gain, 0)}"</b><small>${g.reduce((s, x) => s + (x.water || 0), 0).toFixed(2)}" water</small></div>`;
    }).join('')}</div>
    <div class="bars obs">${last.map(x => `<div class="bar" data-tip="${esc(`${dow(x.date)} ${dom(x.date)}: depth ${x.depth ?? '–'}" (${x.change == null ? '–' : (x.change > 0 ? '+' : '') + x.change}") · water ${x.water == null ? '–' : x.water.toFixed(2)}" · ${x.temp ?? '–'}°F`)}">
      <div class="area"><i style="height:${Math.max(2, 100 * x.gain / max)}%">${x.gain ? `<span class="bv">${x.gain}</span>` : ''}</i></div><span class="bd">${dow(x.date)[0]}<br>${dom(x.date)}</span></div>`).join('')}</div>
  `;
}

const NWS_OFFICE = { SLC: 'Salt Lake City', REV: 'Reno' };
function renderNws(data) {
  const al = (data.alerts?.features || []).filter(f => !SNOW_ALERT.test(f.properties.event));   // snow alerts: renderStorm
  const until = t => t ? ` <span class="muted">until ${new Date(t).toLocaleString('en-US', { timeZone: R.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>` : '';
  $('alerts').innerHTML = al.map(({ properties: a }) => `<details class="alert"><summary><b>${esc(a.event)}</b>${until(a.ends || a.expires)}</summary>${a.description ? `<p>${esc(a.description)}</p>` : ''}<small>${esc(a.senderName || 'NWS')}</small></details>`).join('');
  const afd = data.afd?.productText;
  if (!afd) { $('afd').innerHTML = '<p class="muted">Forecast discussion unavailable.</p>'; return; }
  // Lead with the key messages / synopsis, then the full text
  const m = afd.match(/\.(KEY MESSAGES|SYNOPSIS)\.\.\.([\s\S]*?)(?=\n&&|\n\.[A-Z /]+\.\.\.)/);
  const issued = new Date(data.afd.issuanceTime).toLocaleString('en-US', { timeZone: R.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' });
  $('afd').innerHTML = `${m ? `<p class="afd-lead"><b>${m[1] === 'KEY MESSAGES' ? 'Key messages' : 'Synopsis'}</b> <span class="muted">· NWS ${NWS_OFFICE[R.nws.split('/')[0]] || R.nws.split('/')[0]}, ${issued}</span></p><pre>${esc(m[2].trim())}</pre>` : ''}
    <details><summary>Full forecast discussion</summary><pre>${esc(afd)}</pre></details>`;
}

// ---------- storm alert, now, beyond 7 days ----------
const when = t => new Date(t).toLocaleString('en-US', { timeZone: R.tz, weekday: 'short', hour: 'numeric' });
const inch = v => v == null ? '–' : `${Math.round(v)}"`;
const deg = v => v == null ? '–' : `${Math.round(v)}°`;
const round100 = v => ft(Math.round(v / 100) * 100);

// Atlas snow over the alert's hours (from now, if it has started); hour keys hold the hour before them
function atlasBetween(b, start, end) {
  const from = localKey(new Date(Math.max(Date.now(), Date.parse(start))), R.tz), to = localKey(new Date(end), R.tz);
  const hs = b.allHours.filter(h => h.t > from && h.t <= to);
  return hs.length ? hs.reduce((s, h) => s + (h.snow || 0), 0) : null;
}

// Storm card: the alert's window, NWS's amount next to Atlas's, and Atlas day by day around it
// (each column a ski day, 6 pm to 6 pm: the night before, then the day, as in the 15-day bars)
function renderStorm(b, data) {
  const al = stormAlerts(data.alerts, R.nwsArea);
  $('storm').hidden = !al.length;
  $('storm').innerHTML = al.map(({ a, start, end, sev, amount }) => {
    const atlas = atlasBetween(b, start, end);
    return `<section class="storm ${sev}">
      <div class="storm-head">${ICON.wx.snow}<div><b>${esc(a.event)}</b><span>${when(start)} – ${when(end)}</span></div></div>
      <div class="storm-vs">
        ${amount ? `<div><b>${amount}</b><span>NWS</span></div>` : ''}
        ${atlas != null ? `<div class="atlas"><b>${inch(atlas)}</b><span>Atlas</span></div>` : ''}
      </div>
      ${stormTimeline(b, start, end)}
      ${a.description ? `<details><summary>Full alert</summary><p>${esc(a.description.replace(/([^\n])\n(?!\n)/g, '$1 '))}</p><small>${esc(a.senderName || 'NWS')}</small></details>` : ''}
    </section>`;
  }).join('');
}
function stormTimeline(b, start, end) {
  const sd = skiDay(localKey(new Date(Math.max(Date.now(), Date.parse(start))), R.tz)), ed = skiDay(localKey(new Date(end), R.tz));
  const cols = b.days.filter(d => d.date >= addDays(sd, -1) && d.date <= addDays(ed, 1)).slice(0, 7);
  if (!cols.length) return '';
  const per = d => [b.periods.find(p => !p.isDay && p.date === addDays(d.date, -1)), b.periods.find(p => p.isDay && p.date === d.date)];
  const max = Math.max(2, ...cols.flatMap(d => per(d).map(p => p?.snow || 0)));
  const val = p => (p.snow || 0) >= 0.5 ? `${Math.round(p.snow)}"` : (p.snow || 0) > 0.05 ? 'T' : '0"';
  const bar = (p, icon) => p ? `<div class="tl-bar"><span class="${(p.snow || 0) >= 0.5 ? '' : 'zero'}">${ICON[icon]}${val(p)}</span><i class="t-${snowClass(p)}" style="height:${Math.max(3, 100 * (p.snow || 0) / max)}%"></i></div>` : '<div class="tl-bar"></div>';
  return `<div class="tl">${cols.map(d => {
    const [n, dy] = per(d), inWin = d.date >= sd && d.date <= ed, lr = likelyRange(d);
    return `<div class="tl-col${inWin ? ' in' : ''}">
      <div class="tl-tot"><b class="${isPowder(d.snow) ? 'c-pow' : ''}">${inch(d.snow)}</b>${lr && Math.round(lr[1]) > Math.round(lr[0]) ? `<small>${rangeText(d)}</small>` : '<small>&nbsp;</small>'}</div>
      <div class="tl-bars">${bar(n, 'moon')}${bar(dy, 'sun')}</div>
      <div class="tl-day"><b>${d.date === b.today ? 'Today' : dow(d.date)}</b><span>${mdy(d.date)}</span></div>
    </div>`;
  }).join('')}</div>`;
}

// Now: Alta's own report when it's in (snow, base, season, mid and top temperatures, wind, road,
// lifts); elsewhere the resort's SNOTEL and the forecast's current hour. Snow level: NWS, this hour.
let report = null, lastShown = null;
function renderNow(b, data) {
  const h = b.allHours.find(x => x.t === b.nowKey) || b.hours[0];
  const big = [], small = [], chips = [];
  let src = '';
  if (report) {
    big.push([inch(report.last24), '24 h'], [inch(report.storm), 'Storm'], [inch(report.base), 'Base'], [inch(report.season), 'Season']);
    if (report.temp.mid != null) small.push([deg(report.temp.mid), 'Mid']);
    if (report.temp.top != null) small.push([deg(report.temp.top), 'Top']);
    if (report.wind.mph != null) small.push([`${SNOW.compass(report.wind.dir)} ${Math.round(report.wind.mph)}`, 'Wind mph']);
    const st = report.road?.status;
    if (st) chips.push(`<span class="pill ${/^open$/i.test(st) ? 'ok' : 'warn'}">Road ${esc(st.toLowerCase())}</span>`);
    if (report.lifts?.total) chips.push(`<span class="pill">Lifts ${report.lifts.open}/${report.lifts.total}</span>`);
    if (report.runs?.total) chips.push(`<span class="pill">Runs ${report.runs.open}/${report.runs.total}</span>`);
    src = report.at ? `${R.name} ${new Date(report.at.replace(' ', 'T') + 'Z').toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })}` : R.name;
  } else {
    const last = snotelDaily(data.snotel).at(-1);
    if (last) big.push([inch(last.gain), '24 h'], [inch(last.depth), 'Depth']);
    if (h) big.push([deg(h.tempF), 'Temp'], [h.ws == null ? '–' : `${SNOW.compass(h.wd)} ${Math.round(h.ws)}`, 'Wind mph']);
    src = R.snotel?.name ? `${R.snotel.name} SNOTEL` : '';
  }
  if (h?.snowLevel != null) small.push([`${round100(h.snowLevel)}′`, 'Snow lvl']);
  $('s-now').hidden = !big.length;
  $('now-when').textContent = src;
  const tile = ([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`;
  $('now').innerHTML = `<div class="now-big">${big.map(tile).join('')}</div>`
    + (small.length ? `<div class="now-small">${small.map(tile).join('')}</div>` : '')
    + (chips.length ? `<div class="now-chips">${chips.join('')}</div>` : '');
}

// Mountain obs: the latest reading at each station near the resort (api/obs); tap one for its
// last 72 hours of temperature and wind
const obsHist = {};
const compass = d => d == null ? '' : SNOW.compass(d);
function renderObs(o) {
  const st = (o.stations || []).filter(x => x.at && (x.temp != null || x.ws != null));
  $('s-obs').hidden = !st.length;
  if (!st.length) return;
  const newest = Math.max(...st.map(x => Date.parse(x.at)));
  const mins = Math.max(0, Math.round((Date.now() - newest) / 60e3));
  $('obs-when').textContent = mins < 90 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  $('obs').innerHTML = st.map(x => {
    const calm = x.ws != null && x.ws < 1;
    const w = x.ws == null ? '' : calm ? '<span class="ob-w">Calm</span>'
      : `<span class="ob-w"><i style="transform:rotate(${(x.wd ?? 0) + 180}deg)"${x.wd == null ? ' hidden' : ''}>${ICON.arrow}</i>${compass(x.wd)} <b>${Math.round(x.ws)}</b>${x.wg != null ? ` g${Math.round(x.wg)}` : ''}</span>`;
    return `<button class="ob" data-s="${esc(x.id)}" aria-expanded="false"><span class="ob-name"><b>${esc(x.name)}</b><small>${ft(x.ft)} ft</small></span><b class="ob-t">${deg(x.temp)}</b>${w}</button>`;
  }).join('');
}
async function toggleObs(btn) {
  const open = btn.getAttribute('aria-expanded') === 'true';
  btn.nextElementSibling?.classList.contains('ob-hist') && btn.nextElementSibling.remove();
  btn.setAttribute('aria-expanded', !open);
  if (open) return;
  const box = document.createElement('div');
  box.className = 'ob-hist'; box.innerHTML = '<div class="skeleton" style="height:120px"></div>';
  btn.after(box);
  try {
    const id = btn.dataset.s;
    obsHist[id] ||= await getJSON(`api/obs?r=${R.id}&s=${encodeURIComponent(id)}`);
    if (obsHist[id].error) throw new Error(obsHist[id].error);
    box.innerHTML = obsChart(obsHist[id].hours, box.clientWidth);
  } catch { box.innerHTML = '<p class="muted">No history</p>'; delete obsHist[btn.dataset.s]; }
}
// 72 hours: temperature as a line on top, wind as bars below with the gust as a tick
function obsChart(hours, width) {
  const hs = hours.filter(h => h.temp != null || h.ws != null);
  if (hs.length < 2) return '<p class="muted">No history</p>';
  const W = Math.max(260, Math.round(width) || 320), H = 150, L = 34, Rr = 30, T1 = 10, B1 = 62, T2 = 76, B2 = 128;
  const t0 = Date.parse(hs[0].t), t1 = Date.parse(hs.at(-1).t), x = t => L + (W - L - Rr) * (Date.parse(t) - t0) / Math.max(1, t1 - t0);
  const temps = hs.filter(h => h.temp != null).map(h => h.temp);
  const tmin = Math.floor(Math.min(...temps)), tmax = Math.ceil(Math.max(...temps)), ty = v => B1 - (B1 - T1) * (v - tmin) / Math.max(1, tmax - tmin);
  const wmax = Math.max(10, ...hs.map(h => Math.max(h.ws || 0, h.wg || 0))), wy = v => B2 - (B2 - T2) * v / wmax;
  const bw = Math.max(1.5, (W - L - Rr) / hs.length - 1);
  let path = '', pen = false;
  hs.forEach(h => { if (h.temp == null) { pen = false; return; } path += `${pen ? 'L' : 'M'}${x(h.t).toFixed(1)},${ty(h.temp).toFixed(1)}`; pen = true; });
  // a line and label at each local midnight
  const days = [];
  for (let t = t0; t <= t1; t += 3600e3) { const k = localKey(new Date(t), R.tz); if (hourOf(k) === 0) days.push([t, dow(dateOf(k))]); }
  const xs = t => L + (W - L - Rr) * (t - t0) / Math.max(1, t1 - t0);
  const fz = tmin < 32 && tmax > 32 ? `<line x1="${L}" x2="${W - Rr}" y1="${ty(32)}" y2="${ty(32)}" class="fz"/><text x="${W - Rr + 4}" y="${ty(32) + 3}" class="ax">32°</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Last 72 hours">
    ${days.map(([t, d]) => `<line x1="${xs(t)}" x2="${xs(t)}" y1="${T1}" y2="${B2}" class="grid"/><text x="${xs(t) + 3}" y="${H - 6}" class="ax">${d}</text>`).join('')}
    ${fz}
    <text x="${L - 5}" y="${T1 + 4}" class="ax" text-anchor="end">${tmax}°</text><text x="${L - 5}" y="${B1 + 3}" class="ax" text-anchor="end">${tmin}°</text>
    <path d="${path}" class="tline"/>
    ${hs.map(h => h.ws == null ? '' : `<rect x="${(x(h.t) - bw / 2).toFixed(1)}" y="${wy(h.ws).toFixed(1)}" width="${bw.toFixed(1)}" height="${(B2 - wy(h.ws)).toFixed(1)}" class="wbar"/>`).join('')}
    ${hs.map(h => h.wg == null ? '' : `<rect x="${(x(h.t) - bw / 2).toFixed(1)}" y="${(wy(h.wg) - 1).toFixed(1)}" width="${bw.toFixed(1)}" height="2" class="gust"/>`).join('')}
    <text x="${L - 5}" y="${T2 + 4}" class="ax" text-anchor="end">${Math.round(wmax)}</text><text x="${L - 5}" y="${B2 + 3}" class="ax" text-anchor="end">mph</text>
  </svg>`;
}
$('obs').addEventListener('click', ev => { const b = ev.target.closest('.ob'); if (b) toggleObs(b); });

// Weather video (Alta): the newest of the channel's uploads as a still frame that starts YouTube's
// player when tapped, with the previous days under it
let videos = null;
function renderVideo(v, i = 0) {
  videos = v;
  const list = v.videos || [];
  $('s-video').hidden = !list.length;
  if (!list.length) return;
  const x = list[i], name = new RegExp(`,?\\s*(?:meteorologist\\s+)?${v.name}\\s*$`, 'i');
  const ago = h => h < 1 ? 'Just now' : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} d ago`;
  const day = p => new Date(p).toLocaleDateString('en-US', { timeZone: R.tz, month: 'short', day: 'numeric' });
  $('video-src').textContent = v.name; $('video-src').href = v.url;
  $('video').innerHTML = `<button class="cam vid" data-yt="${esc(x.id)}" aria-label="Play ${esc(x.title)}">
      <img src="https://i.ytimg.com/vi/${esc(x.id)}/hqdefault.jpg" alt="" loading="lazy">
      <span class="cam-play" aria-hidden="true">${ICON.play}</span></button>
    <div class="vid-meta"><b>${esc(x.title.replace(name, ''))}</b><span>${ago((Date.now() - Date.parse(x.published)) / 3600e3)}</span></div>
    ${list.length > 1 ? `<div class="segmented vid-days" role="tablist">${list.map((y, k) => `<button role="tab" data-vi="${k}" aria-selected="${k === i}">${k === 0 ? 'Latest' : day(y.published)}</button>`).join('')}</div>` : ''}`;
}
$('video').addEventListener('click', ev => { const b = ev.target.closest('[data-vi]'); if (b && videos) renderVideo(videos, +b.dataset.vi); });

// Trail map (Alta): fits the panel's height and swipes sideways; the button or a double tap zooms
const MAP_ZOOMS = [1, 1.8, 2.8];
let mapZoom = 0;
function openMap() {
  const img = $('tm-img');
  if (!img.src) { img.src = R.trailMap.img; img.onload = () => { setMapZoom(0); }; }
  else setMapZoom(mapZoom);
}
function setMapZoom(z, at) {
  const box = $('tm-scroll'), img = $('tm-img');
  if (!box.clientHeight) return;
  const r = box.getBoundingClientRect();
  const fx = at ? (at.x - r.left + box.scrollLeft) / Math.max(1, img.offsetWidth) : (box.scrollLeft + box.clientWidth / 2) / Math.max(1, img.offsetWidth);
  const fy = at ? (at.y - r.top + box.scrollTop) / Math.max(1, img.offsetHeight) : (box.scrollTop + box.clientHeight / 2) / Math.max(1, img.offsetHeight);
  const first = !img.style.height;
  mapZoom = z;
  img.style.height = `${Math.round(box.clientHeight * MAP_ZOOMS[z])}px`;
  const w = img.offsetWidth, hgt = img.offsetHeight;
  box.scrollLeft = (first ? 0.5 : fx) * w - (at ? at.x - r.left : box.clientWidth / 2);
  box.scrollTop = (first ? 0.5 : fy) * hgt - (at ? at.y - r.top : box.clientHeight / 2);
  const last = z === MAP_ZOOMS.length - 1;
  $('tm-zoom').innerHTML = last ? ICON.zoomOut : ICON.zoomIn;
  $('tm-zoom').setAttribute('aria-label', last ? 'Zoom out' : 'Zoom in');
}
$('tm-zoom').addEventListener('click', () => setMapZoom((mapZoom + 1) % MAP_ZOOMS.length));
{
  let lastTap = 0, down = null;
  $('tm-scroll').addEventListener('pointerdown', ev => { down = { x: ev.clientX, y: ev.clientY }; });
  $('tm-scroll').addEventListener('pointerup', ev => {
    if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 10) { lastTap = 0; return; }   // a swipe, not a tap
    const now = Date.now();
    if (now - lastTap < 300) { setMapZoom((mapZoom + 1) % MAP_ZOOMS.length, { x: ev.clientX, y: ev.clientY }); lastTap = 0; }
    else lastTap = now;
  });
}
window.addEventListener('resize', () => { if (!$('t-map').hidden && $('tm-img').src) setMapZoom(mapZoom); });

// Beyond 7 days: NOAA CPC's 6-10 and 8-14 day odds at the resort, and any CPC hazard over it
const OUTLOOK_T = { Above: ['Warmer', 'warm'], Below: ['Colder', 'cold'], Normal: ['Normal', ''], EC: ['Even odds', 'ec'] };
const OUTLOOK_P = { Above: ['Wetter', 'wet'], Below: ['Drier', 'dry'], Normal: ['Normal', ''], EC: ['Even odds', 'ec'] };
const mdy = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const span = (a, z) => !a ? '' : a.slice(0, 7) === z.slice(0, 7) ? `${mdy(a)}–${dom(z)}` : `${mdy(a)} – ${mdy(z)}`;
function renderOutlook(o) {
  const rows = [['6–10 days', o.d610], ['8–14 days', o.d814]].filter(([, x]) => x?.temp || x?.precip);
  if (!rows.length) { $('s-outlook').hidden = true; return; }
  const cell = (x, map, icon) => {
    const [name, cls] = map[x?.cat] || map.EC;
    return `<div class="ol-cell ${cls}">${ICON[icon]}<b>${name}</b>${x?.prob ? `<span>${Math.round(x.prob)}%</span>` : ''}</div>`;
  };
  $('outlook').innerHTML = rows.map(([lbl, x]) => {
    const d = x.temp?.start ? x.temp : x.precip;
    return `<div class="ol-row"><div class="ol-when"><b>${span(d.start, d.end)}</b><span>${lbl}</span></div>${cell(x.temp, OUTLOOK_T, 'thermo')}${cell(x.precip, OUTLOOK_P, 'drop')}</div>`;
  }).join('') + (o.hazards?.length ? `<div class="now-chips">${o.hazards.map(z => `<span class="pill warn">${esc(z.label)}${z.start ? ` · ${span(z.start, z.end)}` : ''}</span>`).join('')}</div>` : '');
  $('s-outlook').hidden = false;
}

// Extras from the worker: Alta's report (Alta only) and the NOAA outlook. Each draws on its own;
// one that fails leaves its card hidden.
function loadExtras() {
  if (R.id === 'alta') getJSON('api/report').then(r => {
    if (r.error) return;
    report = r;
    if (lastShown) { renderNow(lastShown.b, lastShown.data); renderSummary(lastShown.b, lastShown.data); }
  }).catch(() => {});
  getJSON(`api/outlook?r=${R.id}`).then(o => { if (!o.error) renderOutlook(o); }).catch(() => {});
  if (R.video) getJSON(`api/video?r=${R.id}`).then(v => { if (!v.error) renderVideo(v); }).catch(() => {});
  if (R.obs?.length) getJSON(`api/obs?r=${R.id}`).then(o => { if (!o.error) renderObs(o); }).catch(() => {});
}

// ---------- resort header, opening day, cams ----------
function renderHeader() {
  document.title = `${R.name} Snow Forecast`;
  $('rname').textContent = R.name;
  $('badge').innerHTML = resortBadge(R);
  $('social').innerHTML = R.instagram ? `<a class="ig" href="${esc(R.instagram)}" target="_blank" rel="noopener" aria-label="UDOT Cottonwoods on Instagram" title="@udotcottonwoods">${ICON.instagram}</a>` : '';
  const today = localKey(new Date(), R.tz).slice(0, 10);
  $('opening').innerHTML = R.opening && R.opening > today
    ? `<span class="pill warn">Opens ${new Date(R.opening + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>`
    : R.opening ? '' : '<span class="pill">Opening TBA</span>';
  renderCams();
  document.querySelector('.tabs [data-tab="map"]').hidden = !R.trailMap;
  if (R.trailMap) { $('tm-pdf').href = R.trailMap.pdf; $('tm-pdf').innerHTML = ICON.external; $('tm-img').alt = `${R.name} trail map`; }
  if (location.hash === '#map') showTab('map');
}

// Cams. Pictures (Alta, Snowbird) sit right on the page, reload every minute while the Cams tab is
// open, and open full screen on a tap. YouTube streams (Brighton, Solitude) show a still frame and
// start the player when tapped, so the page stays light. A resort with neither links to its page.
const CAM_REFRESH_MS = 60e3;
const camSrc = src => `${src}${src.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / CAM_REFRESH_MS)}`;
function renderCams() {
  const c = R.cams, imgs = c.images || [];
  const pics = imgs.map((v, i) => `<button class="cam pic${i === 0 ? ' hero' : ''}" data-cam="${i}" aria-label="${esc(v.name)}, full screen">
      <img src="${esc(camSrc(v.src))}" alt="" loading="${i < 4 ? 'eager' : 'lazy'}" decoding="async" onerror="this.closest('.cam').classList.add('down')">
      <span class="cam-name">${esc(v.name)}</span></button>`).join('');
  const yt = c.youtube.map(v => `<button class="cam" data-yt="${esc(v.id)}" aria-label="Play ${esc(v.name)} live">
      <img src="https://i.ytimg.com/vi/${esc(v.id)}/hqdefault_live.jpg" alt="" loading="lazy">
      <span class="cam-play" aria-hidden="true">${ICON.play}</span><span class="cam-name">${esc(v.name)}</span></button>`).join('');
  $('cams').innerHTML = pics || yt
    ? `<div class="cam-grid">${pics}${yt}</div>`
    : `<a class="cam-link" href="${esc(c.page)}" target="_blank" rel="noopener"><span><b>${esc(R.name)} cams</b></span>${ICON.external}</a>`;
  if (!$('t-cams').hidden) loadCamTimes();
}
// How old each picture is, from the cam host's Last-Modified (api/camtimes); none when unknown
let camTimes = null;
function camAge(i) {
  const t = camTimes?.[i]; if (!t) return null;
  const m = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60e3));
  return { text: m < 1 ? 'Now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`, old: m > 60 };
}
function paintCamAges() {
  document.querySelectorAll('#cams .cam.pic').forEach(b => {
    const a = camAge(+b.dataset.cam);
    let el = b.querySelector('.cam-age');
    if (!a) { el?.remove(); return; }
    if (!el) { el = document.createElement('span'); el.className = 'cam-age'; b.appendChild(el); }
    el.textContent = a.text; el.classList.toggle('old', a.old);
  });
}
async function loadCamTimes() {
  if (!R.cams.images?.length) return;
  try { const r = await getJSON(`api/camtimes?r=${R.id}`); if (r.error) return; camTimes = r.times; } catch { return; }
  paintCamAges();
}
function refreshCams() {
  loadCamTimes();
  document.querySelectorAll('#cams .cam.pic').forEach(b => {
    const v = R.cams.images[+b.dataset.cam], img = b.querySelector('img'), next = camSrc(v.src);
    if (img.src !== next) { b.classList.remove('down'); img.src = next; }
  });
  const lb = document.querySelector('.lightbox img');
  if (lb && !lb.closest('[hidden]')) lb.src = camSrc(R.cams.images[+lb.dataset.cam].src);
}
setInterval(() => { if (!document.hidden && !$('t-cams').hidden && R) refreshCams(); }, CAM_REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('t-cams').hidden && R) refreshCams(); });

// Full-screen cam: swipe or arrow keys for the next one
const lightbox = document.createElement('div');
lightbox.className = 'lightbox'; lightbox.hidden = true;
lightbox.setAttribute('role', 'dialog'); lightbox.setAttribute('aria-modal', 'true');
lightbox.innerHTML = `<img alt=""><div class="lb-bar"><b></b><span class="cam-age"></span><button class="icon-btn" aria-label="Close">${ICON.close}</button></div>`;
document.body.appendChild(lightbox);
function openCam(i) {
  const n = R.cams.images.length; i = (i + n) % n;
  const v = R.cams.images[i], img = lightbox.querySelector('img');
  img.dataset.cam = i; img.src = camSrc(v.src); img.alt = v.name;
  lightbox.querySelector('b').textContent = v.name;
  const a = camAge(i), ae = lightbox.querySelector('.cam-age');
  ae.textContent = a?.text || ''; ae.hidden = !a; ae.classList.toggle('old', !!a?.old);
  lightbox.hidden = false; document.documentElement.classList.add('lb-open');
}
function closeCam() { lightbox.hidden = true; document.documentElement.classList.remove('lb-open'); }
lightbox.addEventListener('click', e => { if (e.target.closest('button') || e.target === lightbox) closeCam(); });
document.addEventListener('keydown', e => {
  if (lightbox.hidden) return;
  if (e.key === 'Escape') closeCam();
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') openCam(+lightbox.querySelector('img').dataset.cam + (e.key === 'ArrowRight' ? 1 : -1));
});
{
  let x0 = null;
  lightbox.addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  lightbox.addEventListener('touchend', e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 50) openCam(+lightbox.querySelector('img').dataset.cam + (dx < 0 ? 1 : -1));
  });
}
document.addEventListener('click', ev => {
  const pic = ev.target.closest('.cam[data-cam]');
  if (pic) { openCam(+pic.dataset.cam); return; }
  const b = ev.target.closest('.cam[data-yt]');
  if (!b) return;
  const f = document.createElement('iframe');
  // live cams start muted; the weather video plays with sound
  f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.yt)}?autoplay=1${b.classList.contains('vid') ? '' : '&mute=1'}&playsinline=1`;
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  f.title = b.getAttribute('aria-label');
  f.className = 'cam-frame';
  b.replaceWith(f);
});

// ---------- tooltip ----------
const tip = document.createElement('div');
tip.className = 'tip'; tip.hidden = true; document.body.appendChild(tip);
function showTip(ev, html) {
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(window.innerWidth - r.width - 8, ev.clientX + 14) + 'px';
  tip.style.top = Math.max(8, ev.clientY - r.height - 10) + 'px';
}
function hideTip() { tip.hidden = true; }
document.addEventListener('pointerover', ev => { const t = ev.target.closest('[data-tip]'); if (t) showTip(ev, esc(t.dataset.tip)); });
document.addEventListener('pointerout', ev => { if (ev.target.closest('[data-tip]')) hideTip(); });
document.addEventListener('focusin', ev => {
  const t = ev.target.closest('[data-tip]'); if (!t) return;
  const r = t.getBoundingClientRect(); showTip({ clientX: r.left, clientY: r.top }, esc(t.dataset.tip));
});
document.addEventListener('focusout', hideTip);

// ---------- boot ----------
async function load(force) {
  let saved = null;
  $('status').textContent = 'Loading…';
  $('refresh').classList.add('spin');
  try {
    if (!R) { R = await resortById(RESORT_ID); renderHeader(); loadExtras(); }
    const show = res => {
      const b = build(res);
      lastShown = { b, data: res.data };
      renderStorm(b, res.data); renderNow(b, res.data);
      renderSummary(b, res.data); renderPeriods(b); renderHourly(b); renderModels(b);
      renderObserved(res.data); renderNws(res.data);
      const errs = Object.entries(res.errors);
      const when = new Date(res.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      const down = errs.filter(([k]) => k !== 'corrections');
      $('status').innerHTML = [`${ft(R.point.ft)} ft`, res.saved ? `saved ${when} · updating…` : `updated ${when}`, ...(down.length ? [`<span class="warn">${down.length} source${down.length > 1 ? 's' : ''} down</span>`] : [])]
        .map(t => `<span class="part">${t}</span>`).join('');
      if (!res.saved) $('alerts').insertAdjacentHTML('beforeend', down.length ? `<div class="alert"><b>Some sources didn't answer:</b> ${esc(down.map(([k]) => k).join(', '))}. The rest of the blend is shown.</div>` : '');
      window.resortForecast = b; // handy for poking at numbers in the console
    };
    // A saved forecast too old to reuse is drawn at once, then replaced; if the fresh one fails it stays
    show(await fetchAll(force, R.id, s => { saved = s; show(s); }));
  } catch (e) {
    const off = navigator.onLine === false;
    if (saved) {
      const when = new Date(saved.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      $('status').innerHTML = [`${ft(R.point.ft)} ft`, `<span class="warn">saved ${when}, ${off ? 'no signal' : "couldn't update"}</span>`].map(t => `<span class="part">${t}</span>`).join('');
      return;
    }
    $('status').innerHTML = `<span class="warn">${off ? 'No signal' : 'Forecast unavailable'}</span>`;
    $('summary').innerHTML = `<div class="banner ${off ? 'info' : 'danger'}">${ICON[off ? 'wifiOff' : 'alert']}<div><b>${off ? 'No signal' : 'Forecast failed to load'}</b>${off ? 'This forecast loads when you are back in coverage.' : esc(e.message)}</div></div>`;
    ['periods', 'hourly'].forEach(id => { $(id).innerHTML = ''; });
    console.error(e);
  } finally {
    $('refresh').classList.remove('spin');
  }
}

// ---------- tabs: Snow, Hourly, Cams, Report, Models. The hash keeps the tab on reload; replacing it
// rather than adding history means Back still goes to the resort list ----------
const TABS = ['snow', 'hourly', 'cams', 'map', 'report', 'models'];
function showTab(id) {
  if (!TABS.includes(id) || (id === 'map' && !R?.trailMap)) id = 'snow';
  document.querySelectorAll('.tabs [data-tab]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === id));
  TABS.forEach(t => { $('t-' + t).hidden = t !== id; });
  if (id === 'snow') fitStrips();
  if (id === 'hourly') centreJump();
  if (id === 'cams' && R) refreshCams();
  if (id === 'map') openMap();
}
document.querySelector('.tabs').addEventListener('click', ev => {
  const t = ev.target.closest('[data-tab]'); if (!t) return;
  ev.preventDefault();
  history.replaceState(null, '', '#' + t.dataset.tab);
  showTab(t.dataset.tab);
  window.scrollTo(0, 0);
});
showTab(location.hash.slice(1));

$('summary').addEventListener('click', ev => {
  const c = ev.target.closest('.sb-col'); if (!c || !window.resortForecast) return;
  pickedDay = +c.dataset.i; renderDayDetail(window.resortForecast);
});
$('refresh').addEventListener('click', () => load(true));
$('jump').addEventListener('click', ev => {
  const d = ev.target.closest('[data-day]')?.dataset.day; if (!d || !window.resortForecast) return;
  hourlyDay = d; renderHourly(window.resortForecast);
});
load(false);
