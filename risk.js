// Avalanche sheet on the backcountry map: today's UAC Salt Lake rating, the last 7 days, four
// numbers that are red flags when they cross avalanche.org's lines, the link to the full UAC
// forecast, and UAC's own YouTube videos.
//
// Sources: danger and history from the Utah Avalanche Center via /api/avalanche (avalanche.org public
// API). New snow: Atwater SNOTEL, the latest day's rise in depth. Wind: NWS station HDP (Hidden Peak,
// 11,000 ft), hours at FLAGS.windMph+ saved nightly by the worker. Today's snow and high: the Alta
// forecast blend (forecast-data.js), 9,895 ft, 6 pm-6 pm. Thresholds and their sources: avalanche.js.

// First sentence of the travel advice on the North American Public Avalanche Danger Scale (avalanche.org)
const TRAVEL_ADVICE = [
  null,
  'Generally safe avalanche conditions.',
  'Heightened avalanche conditions on specific terrain features.',
  'Dangerous avalanche conditions.',
  'Very dangerous avalanche conditions.',
  'Avoid all avalanche terrain.',
];
// UAC's YouTube channel; UU… is the channel's uploads playlist (its id with UC swapped for UU)
const UAC_YOUTUBE = 'https://www.youtube.com/@UtahAvalancheCenter';
const UAC_UPLOADS = 'UUUWI0rsRTgGKvqFVETvyOsA';

const risk = { avy: null, avyErr: null, fc: null };

// Alta forecast, shared with the route checks (Plan tab)
let fcPromise = null;
function altaForecast() {
  fcPromise ||= fetchAll(false).then(raw => ({ raw, b: build(raw) })).catch(e => { fcPromise = null; throw e; });
  return fcPromise;
}
async function altaToday() {
  try {
    const { b } = await altaForecast();
    const p = b.periods.find(x => x.isDay && x.date === b.today) || b.periods.find(x => x.isDay);
    return { highF: p?.tempF ?? null, fz: p?.fz ?? null, snow: b.days[0]?.snow ?? 0 };
  } catch { return null; }
}
globalThis.altaToday = altaToday;

// Today's forecast: snow, water, rain (water not falling as snow) and the daytime high
function forecastToday(b) {
  const d = b.days[0];
  if (!d) return null;
  const hs = b.allHours.filter(h => skiDay(h.t) === d.date);
  const rain = hs.reduce((s, h) => s + (h.water || 0) * (1 - (h.frac ?? 1)), 0);
  const day = b.periods.find(p => p.isDay && p.date === d.date);
  return { snow: d.snow ?? 0, water: d.water ?? 0, rain, high: day?.tempF ?? null };
}

const $r = id => document.getElementById(id);
const escR = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const compass8 = deg => deg == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
const chipStyle = lvl => { const g = DANGER[lvl]; return g ? `background:${g.color};color:${g.ink}${g.border ? `;box-shadow:inset 0 0 0 2px ${g.border}` : ''}` : ''; };

async function loadRisk() {
  risk.avy = null; risk.avyErr = null;
  try { risk.avy = await fetchAvalanche(); } catch (e) { risk.avyErr = e.message; }
  try { risk.fc = await altaForecast(); } catch { risk.fc = null; }
  paintButton();
  renderRisk();
}

function paintButton() {
  const el = $r('avy-level');
  const lvl = risk.avy?.zone?.level;
  if (DANGER[lvl]) { el.textContent = `${lvl} ${DANGER[lvl].name}`; el.style.cssText = chipStyle(lvl); }
  else { el.textContent = risk.avyErr ? 'Offline' : 'No rating'; el.style.cssText = ''; }
}

function renderRisk() {
  const body = $r('avy-body');
  if (!body || $r('avy-sheet').hidden) return;
  const z = risk.avy?.zone, lvl = z?.level, g = DANGER[lvl];
  let h = g
    ? `<div class="avy-hero" style="${chipStyle(lvl)}"><span class="avy-num">${lvl}</span><span class="avy-name">${g.name}</span><span class="avy-adv">${TRAVEL_ADVICE[lvl]}</span></div>`
    : `<div class="avy-hero none"><span class="avy-num">–</span><span class="avy-name">${risk.avyErr ? 'Offline' : 'No rating'}</span><span class="avy-adv">Salt Lake zone</span></div>`;
  if (z?.warning) h += `<div class="avy-warn">${ICON.alert}<b>Avalanche warning</b></div>`;

  const hist = (risk.avy?.history || []).slice(-7);
  if (hist.length) h += `<div class="avy-week">${hist.map((d, i) => `<div class="${i === hist.length - 1 ? 'today' : ''}"><i style="${chipStyle(d.rating)}">${d.rating ?? '–'}</i><span>${dow(d.date).slice(0, 2)}</span></div>`).join('')}</div>`;

  // four numbers, orange when they cross the red-flag line
  const tile = (hot, v, label) => `<div class="avy-stat${hot ? ' hot' : ''}"><b>${v}</b><span>${label}</span></div>`;
  const last = snotelDaily(risk.fc?.raw?.data?.snotel).at(-1);
  const w = [...(risk.avy?.wind || [])].reverse().find(x => x.hours > 0);
  const f0 = risk.fc ? forecastToday(risk.fc.b) : null;
  const tiles = [
    last ? tile(last.gain >= FLAGS.newSnowIn || last.water >= FLAGS.waterIn, `${last.gain}"`, 'New snow 24 h') : '',
    w ? tile(w.loadingHours >= 3, `${w.loadingHours} h${w.loadingHours && w.loadingDir != null ? ` <small>${compass8(w.loadingDir)}</small>` : ''}`, `Wind ${FLAGS.windMph}+ mph`) : '',
    f0 ? tile(f0.snow >= FLAGS.newSnowIn || f0.water >= FLAGS.waterIn, `${Math.round(f0.snow)}"`, 'Snow today') : '',
    f0 && f0.rain >= 0.05 ? tile(true, `${f0.rain.toFixed(2)}"`, 'Rain today')
      : f0 ? tile(f0.high != null && f0.high > 32, f0.high == null ? '–' : `${Math.round(f0.high)}°`, 'High today') : '',
  ].join('');
  if (tiles) h += `<div class="avy-stats">${tiles}</div>`;

  h += `<a class="cta primary" href="${escR(z?.link || UAC_SALT_LAKE)}" target="_blank" rel="noopener">Full UAC forecast ${ICON.external}</a>`;
  h += `<button class="cta" data-act="safe">${ICON.mountain}Low-angle terrain</button>`;
  body.innerHTML = h;
  body.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    closeAvalanche();
    if (b.dataset.act === 'safe') { setMode('safe'); if (map.getZoom() < 12) map.easeTo({ zoom: 12.5 }); }
  });
}

// UAC's latest videos, in YouTube's own player; built the first time the sheet opens
function loadVideos() {
  const box = $r('uac-yt');
  if (!box || box.firstChild) return;
  const f = document.createElement('iframe');
  f.src = `https://www.youtube-nocookie.com/embed/videoseries?list=${UAC_UPLOADS}&playsinline=1&rel=0`;
  f.title = 'Utah Avalanche Center videos';
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  f.loading = 'lazy';
  box.appendChild(f);
}

function openAvalanche() {
  $r('avy-sheet').hidden = false;
  document.documentElement.classList.add('avy-open');
  renderRisk();
  loadVideos();
  $r('avy-close').focus();
}
function closeAvalanche() {
  $r('avy-sheet').hidden = true;
  document.documentElement.classList.remove('avy-open');
  if (location.hash === '#avalanche') history.replaceState(null, '', location.pathname);
  $r('avy-btn').focus();
}
globalThis.openAvalanche = openAvalanche;

$r('avy-btn').onclick = openAvalanche;
$r('avy-close').onclick = closeAvalanche;
$r('avy-sheet').addEventListener('click', e => { if (e.target.id === 'avy-sheet') closeAvalanche(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$r('avy-sheet').hidden) closeAvalanche(); });
$r('uac-yt-link').href = UAC_YOUTUBE;
loadRisk();
if (location.hash === '#avalanche') openAvalanche();
