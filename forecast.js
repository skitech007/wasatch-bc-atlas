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
  $('summary').innerHTML = snowStrip(b.days, { last: snotelDaily(data.snotel).at(-1) ?? null, station: R.snotel.name });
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
    const fs = Object.values(b.calib?.factors?.[m.id] || { 1: 1 });
    const fr = `×${Math.min(...fs).toFixed(1)}${Math.max(...fs) - Math.min(...fs) >= 0.1 ? '–' + Math.max(...fs).toFixed(1) : ''}`;
    return `<tr><th><i class="key" style="background:${m.color}"></i>${m.name} <small>${fr}</small></th>
      ${vals.map(v => `<td class="${isPowder(v) ? 'pw' : ''}">${v == null ? '<span class="muted">·</span>' : v < 0.05 ? '0' : v.toFixed(1)}</td>`).join('')}
      <td class="tot">${Math.round(tot)}"${ends >= 0 ? `<small> to day ${ends}</small>` : ''}</td></tr>`;
  });
  const nwsTot = b.days.reduce((s, d) => s + (d.nws || 0), 0);
  rows.push(`<tr><th><i class="key" style="background:var(--s7)"></i>NWS <small>forecasters' grid, uncorrected</small></th>
    ${b.days.map(d => `<td>${d.nws == null ? '<span class="muted">·</span>' : d.nws < 0.05 ? '0' : d.nws.toFixed(1)}</td>`).join('')}<td class="tot">${Math.round(nwsTot)}"</td></tr>`);
  rows.push(`<tr class="ensrow"><th>Ensemble median <small>${b.memberCount} runs</small></th>
    ${b.days.map(d => `<td>${d.ens ? d.ens.p50.toFixed(1) : '·'}</td>`).join('')}<td class="tot">${Math.round(b.days.reduce((s, d) => s + (d.ens?.p50 || 0), 0))}"</td></tr>`);
  rows.push(`<tr class="ensrow"><th>Storm flow <small>700 mb wind</small></th>${b.days.map(d => `<td>${d.sector ? (d.sector === 'other' ? '·' : d.sector) : '·'}</td>`).join('')}<td></td></tr>`);
  rows.push(`<tr class="blendrow"><th>${esc(R.name)} blend</th>${b.days.map(d => `<td class="${isPowder(d.snow) ? 'pw' : ''}">${d.snow == null ? '·' : d.snow.toFixed(1)}</td>`).join('')}
    <td class="tot">${Math.round(b.days.reduce((s, d) => s + (d.snow || 0), 0))}"</td></tr>`);
  $('models').innerHTML = `<table class="mtable"><thead><tr><th>Snow by day, inches <small>(${esc(R.name)}-corrected)</small></th>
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
      <div class="tile"><b>${latest?.change == null ? '–' : (latest.change > 0 ? '+' : '') + latest.change + '"'}</b><span>Depth change, last day</span></div>
      <div class="tile"><b>${S[dates.at(-1)] ?? '–'}"</b><span>Snow water (SWE)</span></div>
      <div class="tile"><b>${P[dates.at(-1)] ?? '–'}"</b><span>Water-year precip (since Oct 1)</span></div>
    </div>
    <div class="obs-groups">${['Last 1–5 days', 'Prev 6–10 days', 'Prev 11–15 days'].map((lbl, i) => {
      const g = sums[i];
      return `<div><span>${lbl}</span><b>${g.reduce((s, x) => s + x.gain, 0)}"</b><small>${g.reduce((s, x) => s + (x.water || 0), 0).toFixed(2)}" water</small></div>`;
    }).join('')}</div>
    <div class="bars obs">${last.map(x => `<div class="bar" data-tip="${esc(`${dow(x.date)} ${dom(x.date)}: depth ${x.depth ?? '–'}" (${x.change == null ? '–' : (x.change > 0 ? '+' : '') + x.change}") · water ${x.water == null ? '–' : x.water.toFixed(2)}" · ${x.temp ?? '–'}°F`)}">
      <div class="area"><i style="height:${Math.max(2, 100 * x.gain / max)}%">${x.gain ? `<span class="bv">${x.gain}</span>` : ''}</i></div><span class="bd">${dow(x.date)[0]}<br>${dom(x.date)}</span></div>`).join('')}</div>
  `;
  $('observed-info').innerHTML = `<p>New snow here is the rise in measured depth at the ${esc(R.snotel.name)} SNOTEL (${ft(R.snotel.ft)} ft, ${R.snotel.km < 1 ? `at ${esc(R.name)}` : `${R.snotel.km} km from ${esc(R.name)}'s forecast point`}), midnight to midnight. Settling makes this read a little low in big storms.</p>`;
}

const NWS_OFFICE = { SLC: 'Salt Lake City', REV: 'Reno' };
function renderNws(data) {
  const al = data.alerts?.features || [];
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

// The method write-up, with this resort's point, sensor and which corrections it has
function methodHtml() {
  const n = esc(R.name), st = `${esc(R.snotel.name)} SNOTEL`, pf = `${ft(R.point.ft)} ft`, alta = R.id === 'alta';
  const where = alta ? `${n}'s forecast point (${R.point.lat}, ${R.point.lon}, ${pf})`
    : `${n}'s forecast point (${R.point.lat}, ${R.point.lon}, ${pf}: on the mountain, halfway between the ${ft(R.base_ft)} ft base and ${ft(R.peak_ft)} ft peak)`;
  // Brighton's and Palisades Tahoe's own SNOTELs sit over 1 km from the forecast point; Solitude borrows Brighton's
  const near = R.snotel.km < 1 ? `at ${n}` : R.snotel.name === R.name ? `on ${n}, ${R.snotel.km} km from the forecast point`
    : `${R.snotel.km} km from the forecast point; ${n} has no SNOTEL of its own`;
  return `<ol>
    <li><b>Water.</b> Hourly precipitation from four weather models for ${where}, via <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a>.</li>
    <li><b>${n} correction.</b> The models smooth the mountains into blobs and miss how much falls at ${n}. For the winters of <span id="method-seasons"></span> (Nov 15 – Apr 15) we compared what each model forecast 1 to 7 days ahead with what fell at the ${st} (${ft(R.snotel.ft)} ft, ${near}), and multiply each model's water by its factor for that lead day (days 8–15 use day 7):
      <div class="scroll-x"><table class="ftable"><thead><tr><th>Model</th><th>1 day out</th><th>2</th><th>3</th><th>4</th><th>5</th><th>6</th><th>7</th></tr></thead><tbody id="method-factors"></tbody></table></div>
      Models with smaller day-to-day error after correction get more weight in the blend (hover a factor for details). Rerun <code>tools/calibrate.py ${R.id}</code> to refresh.</li>
    <li><b>Storm direction.</b> ${alta ? 'Alta does best in northwest flow and the models know it least well.' : 'How much falls depends on the storm direction, which the models handle least well.'} Each day is labelled by its 700 mb (about 10,000 ft) wind: NW, W, SW or other. Over the same two winters each model's misses were split by that label, and its water is scaled again for the day's direction. Directions with few wet days are pulled toward no change:
      <div class="scroll-x"><table class="ftable"><thead><tr><th>Model</th><th>NW</th><th>W</th><th>SW</th><th>Other</th></tr></thead><tbody id="method-direction"></tbody></table></div></li>
    <li><b>Temperature.</b> Each model's temperature is compared with the ${st} sensor in 3-hour blocks of the day. The miss swings with the season and with snow on the ground, so ${alta
      ? 'the correction averages two measures: a table by calendar month from every month since March 2024, and a rolling bias from the last 14 days, re-measured each morning for each lead day'
      : 'the correction uses a table by calendar month from every month since March 2024 (the nightly job that adds a rolling 14-day bias runs for Alta only)'}. For this month, 1 day out:
      <div class="scroll-x"><table class="ftable"><thead><tr><th>Model</th><th>12–3a</th><th>3–6a</th><th>6–9a</th><th>9a–12p</th><th>12–3p</th><th>3–6p</th><th>6–9p</th><th>9p–12a</th></tr></thead><tbody id="method-temp"></tbody></table></div>
      <span id="method-temp-note"></span> In hours when a model has precipitation its correction also gets a storm-hour adjustment (<span id="method-wet">–</span>): the sensor reads closer to the models while it snows than on clear nights, and those are the hours that decide rain or snow. The corrected temperature feeds the rain/snow split and the snow ratio. The sensor sits at ${ft(R.snotel.ft)} ft, so this assumes each model's miss is the same at ${pf}.${alta ? ' The <a href="scorecard.html">scorecard</a> tracks whether it helps.' : ''}</li>
    <li><b>Wind.</b> <span id="method-wind">${alta ? "No SNOTEL near Alta measures wind, so the nightly scorecard worker saves Hidden Peak's readings and learns the correction from them."
      : "Not corrected: SNOTELs don't measure wind, and the Hidden Peak correction is learned against Alta's forecast only. Wind here is the plain model blend, which reads light for ridgetops."}</span></li>
    ${R.id === 'palisades' ? `<li><b>Rain or snow.</b> From the temperature at ${pf}: all snow at 32°F or colder, all rain at 37.4°F or warmer, a straight line between (Jennings et al. 2018). The bars and blocks are blue when at least 85% of the water falls as snow, green when at most 15% does, purple in between, and orange for any 6"+ day.</li>
    <li><b>Snow ratio.</b> Kuchera method: 12:1 at about 29°F, heavier above, lighter below, from the warmer of the ${pf} and 700 mb temperatures. (The Utah resorts use Alta's measured ratios instead; there's no matching record here yet.)</li>`
    : `<li><b>Snow per inch of water.</b> Measured at Alta, not a formula: the NWS co-op station at Alta Guard (8,710 ft) records new snow and water every day at 6 pm, and the Atwater SNOTEL next to it records the temperature hour by hour. Over every day with 0.20"+ of water since October 2022 (<span id="method-ratio-days">–</span> days), the snow per inch of water by the temperature while it fell:
      <div class="scroll-x"><table class="ftable"><thead><tr><th>°F</th><th>Snow per inch of water</th></tr></thead><tbody id="method-ratio"></tbody></table></div>
      Rain counts as no snow, so this covers rain or snow and how dense the snow is in one step; in between the table the ratio runs in a straight line. The water is matched to the ${st} at ${ft(R.snotel.ft)} ft, so the temperature is taken at that height too (${pf} plus <span id="method-ratio-offset">–</span>°F). The formula used before (Kuchera) gave 60% more snow than Alta measured when the last two winters were replayed; this gives 7% less (<code>tools/backtest_snow.mjs</code>).</li>
    <li><b>Rain mix.</b> The bars and blocks are blue when at least 85% of the water falls as snow (all snow at 32°F or colder, all rain at 37.4°F or warmer, a straight line between, Jennings et al. 2018), green when at most 15% does, purple in between, and orange for any 6"+ day. A purple day shows its likely range rather than one number.</li>`}
    <li><b>Days ${ENSEMBLE_FROM_DAY}–15.</b> A single model run is mostly noise that far out, and its correction grows with lead time, so one run's extreme storm could triple into a day the other runs don't support. From day ${ENSEMBLE_FROM_DAY} the snow and water are the average of all 82 ensemble runs (corrected as below, using day 7's correction past day 7) rather than the four-model blend. The model table still shows each model's own run.</li>
    <li><b>Odds and ranges.</b> The same steps run on all 82 runs of the ECMWF (51) and GFS (31) ensembles, each corrected with its parent model's factor (the GFS ensemble keeps one grid throughout, so its factor is held at the day-4 value). "Likely range" takes how spread out the middle half of those runs is and centres it on the blend, then widens it for temperature: the forecast is run ${TEMP_SPREAD_F}°F warmer and colder (the middle half of how far off the corrected temperature was in storm hours at Atwater over the last two winters). Cold storms barely move; storms near freezing can swing from mostly rain to all snow. Chance figures are the share of runs that hit the mark.</li>
    <li><b>Everything else</b> (temperature, feels like, humidity, wind, cloud, freezing level) is the weighted blend of the four models. Snow level comes from the NWS forecast grid (${esc(R.nws)}) and runs out after about 7 days.</li>
  </ol>
  <p>Sources: Open-Meteo forecast, ensemble and previous-runs APIs (NOAA, ECMWF, Environment Canada models) · NWS api.weather.gov (snow level, forecast snow, alerts, forecast discussion) · NRCS SNOTEL ${esc(R.snotel.triplet.split(':')[0])} ${esc(R.snotel.name)} · base and peak heights and opening day: ${R.id === 'palisades' ? 'the resort\'s mountain statistics page and ABC7 News' : 'Ski Utah'}. The forecast numbers never come from OpenSnow or the resort; the cams are the resort's own.</p>`;
}

function renderMethod(b, data) {
  $('method').innerHTML = methodHtml();
  const c = data.calib;
  if (!c) { $('method').insertAdjacentHTML('afterbegin', `<p class="warn">This resort's calibration file is missing, so its water isn't corrected.</p>`); return; }
  const leads = Object.keys(c.factors[MODELS[0].id]);
  $('method-factors').innerHTML = MODELS.map(m => `<tr><th><i class="key" style="background:${m.color}"></i>${m.name}</th>
    ${leads.map(n => `<td title="${c.totals[m.id][n].forecast}&quot; forecast vs ${c.totals[m.id][n].observed}&quot; measured over ${c.totals[m.id][n].days} days · blend weight ${Math.round(100 * c.blend_weights[m.id][n])}%">×${c.factors[m.id][n].toFixed(2)}</td>`).join('')}</tr>`).join('');
  $('method-seasons').textContent = c.seasons.map(s => s.slice(0, 4) + '–' + s.slice(16, 18)).join(' and ');
  if (c.snow_ratio && $('method-ratio')) {
    $('method-ratio').innerHTML = c.snow_ratio.knots.map(([t, r]) => `<tr><td>${Math.round(t)}</td><td>${r.toFixed(1)}</td></tr>`).join('');
    $('method-ratio-days').textContent = c.snow_ratio.days.reduce((a, n) => a + n, 0);
    $('method-ratio-offset').textContent = c.snow_ratio.offset_f.toFixed(1);
  }
  const pct = v => v == null ? '–' : `${v >= 1 ? '+' : '−'}${Math.abs(Math.round((v - 1) * 100))}%`;
  if (c.direction_multipliers) {
    $('method-direction').innerHTML = MODELS.map(m => `<tr><th><i class="key" style="background:${m.color}"></i>${m.name}</th>
      ${['NW', 'W', 'SW', 'other'].map(sct => {
        const det = c.direction_detail[m.id][sct];
        return `<td title="${det.wet_days} wet days; unshrunk ${pct(det.raw)}">${pct(c.direction_multipliers[m.id][sct])}</td>`;
      }).join('')}</tr>`).join('');
  }
  if (c.temperature_bias_month_3h) {
    // Combined correction now in use for each 3-hour MST block, 1 day out
    const month = +b.today.slice(5, 7), roll = data.corrections?.temperature?.bias;
    const sg = v => v == null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
    $('method-temp').innerHTML = MODELS.map(m => `<tr><th><i class="key" style="background:${m.color}"></i>${m.name}</th>
      ${[0, 1, 2, 3, 4, 5, 6, 7].map(k => {
        const a = c.temperature_bias_month_3h[m.id][month][k], r = roll?.[m.id]?.[1]?.[k];
        return `<td title="month table ${sg(a)} · last 14 days ${sg(r)}">${sg(r == null ? a : (a + r) / 2)}</td>`;
      }).join('')}</tr>`).join('');
    const wa = c.temperature_wet_adjust;
    if (wa) $('method-wet').textContent = MODELS.map(m => `${m.name} ${sg(wa[m.id]?.adjust ?? 0)}`).join(', ') + ', from November–April storm hours';
    $('method-temp-note').textContent = roll
      ? `Hover a cell for its two parts. Blocks are Mountain Standard Time; add an hour while daylight saving is on.`
      : R.id === 'alta' ? `Only the month table is in use here (the rolling part comes from the deployed site's nightly job). Blocks are Mountain Standard Time.`
      : `Blocks are Mountain Standard Time; add an hour while daylight saving is on.`;
  }
  const w = b.windFactor || data.corrections?.wind;
  if (w) $('method-wind').textContent = w.active
    ? `Forecast wind is scaled ×${w.speed.toFixed(2)} and gusts ×${w.gust.toFixed(2)}, learned from ${w.days} days of Hidden Peak (11,000 ft) readings vs what was forecast 1–7 days earlier, so it reads as upper-mountain wind.`
    : `Learning: ${w.days} of ${w.needDays} days of Hidden Peak (11,000 ft) readings matched so far; the correction switches on by itself after that. Until then wind is the uncorrected model blend.`;
}

// ---------- resort header, opening day, cams ----------
function renderHeader() {
  document.title = `${R.name} Snow Forecast`;
  $('rname').textContent = R.name;
  const alta = R.id === 'alta';
  $('badge').innerHTML = resortBadge(R);
  $('obs-where').textContent = `· ${R.snotel.name} SNOTEL${R.snotel.km < 1 ? `, ${R.name}` : `, ${R.snotel.km} km away`}`;
  $('summary-hint').innerHTML = `Bars are the ${esc(R.name)} blend, coloured by what falls. Each day runs 6 pm the night before to 6 pm${R.tz === 'America/Los_Angeles' ? ' Pacific time, as are all times on this page' : ''}. Swipe the chart for days 6–15 and tap a day for its likely range and the chance of ${POWDER_IN}"+; Day &amp; night has the range for each 12 hours. Last 24 h is the rise in snow depth at the ${esc(R.snotel.name)} SNOTEL.${alta ? ' <a href="scorecard.html">How accurate has it been? Scorecard →</a>' : ''}`;
  $('models-hint').textContent = `Running total of snow at ${R.name} by model, after each model's ${R.name} correction. The grey band covers the middle 80% of the 82 ensemble runs' running totals.`;
  const today = localKey(new Date(), R.tz).slice(0, 10);
  $('opening').innerHTML = R.opening && R.opening > today
    ? `<span class="pill warn" title="Announced opening day">Opens ${new Date(R.opening + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>`
    : R.opening ? '' : '<span class="pill">Opening TBA</span>';
  renderCams();
}

// YouTube cams load as a still frame and only start the player when tapped, so the page stays light
function renderCams() {
  const c = R.cams;
  const yt = c.youtube.map(v => `<button class="cam" data-yt="${esc(v.id)}" title="Play ${esc(v.name)} live">
      <img src="https://i.ytimg.com/vi/${esc(v.id)}/hqdefault_live.jpg" alt="" loading="lazy">
      <span class="cam-play" aria-hidden="true">${ICON.play}</span><span class="cam-name">${esc(v.name)}</span></button>`).join('');
  $('cams').innerHTML = `${yt ? `<div class="cam-grid">${yt}</div>` : ''}
    <a class="cam-link" href="${esc(c.page)}" target="_blank" rel="noopener"><span><b>${yt ? `More on ${esc(R.name)}'s site` : `Open ${esc(R.name)}'s live cams`}</b><small>${esc(c.label)}</small></span>${ICON.external}</a>
`;
  $('cams-info').innerHTML = `<p>${yt ? `${esc(R.name)} streams these on YouTube; they play here in YouTube's own player.`
    : `${esc(R.name)} publishes its cams as pictures on its own site rather than as a stream other apps can show, so this opens their page.`}</p>`;
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('.cam[data-yt]');
  if (!b) return;
  const f = document.createElement('iframe');
  f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.yt)}?autoplay=1&mute=1&playsinline=1`;
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  f.title = b.title;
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
  $('status').textContent = 'Loading forecast…';
  $('refresh').classList.add('spin');
  try {
    if (!R) { R = await resortById(RESORT_ID); renderHeader(); }
    const show = res => {
      const b = build(res);
      renderSummary(b, res.data); renderPeriods(b); renderHourly(b); renderModels(b);
      renderObserved(res.data); renderNws(res.data); renderMethod(b, res.data);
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
const TABS = ['snow', 'hourly', 'cams', 'report', 'models'];
function showTab(id) {
  if (!TABS.includes(id)) id = 'snow';
  document.querySelectorAll('.tabs [data-tab]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === id));
  TABS.forEach(t => { $('t-' + t).hidden = t !== id; });
  if (id === 'snow') fitStrips();
  if (id === 'hourly') centreJump();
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
