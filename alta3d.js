/* Alta in 3D: moving around, labels, taps, the way down, photos and where you are.
 * Ground, cliffs and trees: USGS 3DEP lidar. Runs, lifts and lodges: OpenStreetMap. See tools/alta3d_*.py.
 * Cliff heights and ways down are worked out on bare summer ground; snow, closures and avalanche danger
 * aren't in them. */
'use strict';
const $ = id => document.getElementById(id);
const FT = 3.28084, RAD = Math.PI / 180, DATA = 'tiles/alta3d/v1/';
const SIZES = { ground: 5683021, over: 1500000, trees: 515175, ring: 154003 };
const store = { get(k, d) { try { const v = localStorage.getItem('wbca.a3.' + k); return v ? JSON.parse(v) : d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('wbca.a3.' + k, JSON.stringify(v)); } catch { /* full or private */ } } };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Math.round(n).toLocaleString('en-US');
const FACES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], faceOf = a => FACES[Math.floor(((a + 22.5) % 360) / 45)];
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  cam: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>'), fly: svg('<path d="M7 5l12 7-12 7z"/>'), stop: svg('<path d="M7 7h10v10H7z"/>'),
  up: svg('<path d="M12 20V5M6 11l6-6 6 6"/>'), gate: svg('<path d="M5 21V5M19 21V5M5 9h14M5 14h14"/>'), close: svg('<path d="M6 6l12 12M18 6L6 18"/>'), warn: svg('<path d="M12 3.5l9 16H3z"/><path d="M12 10v4M12 17v.01"/>'), eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
};
const sign = d => `<span class="sg d${d}" aria-hidden="true"><i></i>${d === 3 ? '<i></i>' : ''}</span>`;

let S, D;                                  // the scene, and the runs, lifts and so on
const view = { x: 2150, z: 2350, y: 0, d: 3900, az: 178, tilt: 31 };   // looking south up the canyon wall, as on Alta's trail map
const VIEW0 = { ...view };
let dirty = true, W = innerWidth, H = innerHeight, scale = 1, picked = null, gps = null, anim = null, lastMove = 0;
const touch = () => { dirty = true; };

/* ---------- start ---------- */
function fail(html) { $('load').classList.remove('done'); $('load').innerHTML = `<p>${html}</p><button class="a3-btn" style="width:auto;padding:0 18px" onclick="location.reload()">Reload</button>`; }
const bitmap = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); };
(async () => {
  try { S = new Scene($('gl')); } catch (e) { console.error(e); return fail('3D graphics are off in this browser.'); }
  $('gl').addEventListener('webglcontextlost', e => { e.preventDefault(); fail('The graphics card dropped the map.'); });
  const w = new Worker('alta3d-load.js');
  const terrain = new Promise((ok, no) => { w.onerror = e => no(new Error(e.message || 'worker')); w.onmessage = ({ data }) => { if (data.error) no(new Error(data.error)); else if (data.progress != null) $('load-bar').style.width = `${data.progress * 92}%`; else { ok(data); w.terminate(); } }; });
  w.postMessage({ base: new URL(DATA, location.href).href, sizes: SIZES, max: S.max });
  try {
    const [t, light, ring, d, pics] = await Promise.all([terrain, bitmap(DATA + 'light.webp'), bitmap(DATA + 'ring.webp'), fetch(DATA + 'alta.json').then(r => r.json()), fetch('data/alta3d_photos.json').then(r => r.ok ? r.json() : []).catch(() => [])]);
    D = d; D.way = t.way; D.cliff = t.cliff; D.pics = pics;
    S.setTerrain(t, light, ring); setup();
    Object.assign(S.on, store.get('on', {})); if (S.on.photo) photoGround();
    const v = store.get('view'); if (v && isFinite(v.x + v.z + v.d + v.az + v.tilt)) Object.assign(view, v);
    view.y = S.y(view.x, view.z); chips(); resize(); paint(); requestAnimationFrame(frame); $('load-bar').style.width = '100%'; $('load').classList.add('done'); setTimeout(() => $('load').remove(), 600);
    const want = new URLSearchParams(location.search).get('run'), r = want && D.runs.find(q => q.n.toLowerCase() === want.toLowerCase()); if (r) pickRun(r, true);
    setTimeout(keepAll, 4000);
  } catch (e) { console.error(e); fail(navigator.onLine ? 'The mountain didn’t load.' : 'Open 3D once with a signal and it’s saved for offline.'); }
})();

// Everything 3D needs goes through the service worker once, which keeps it (sw.js), so all of it is there with no signal
async function keepAll() {
  if (!navigator.serviceWorker) return; await navigator.serviceWorker.ready; navigator.storage?.persist?.().catch(() => {});
  const all = ['ground.bin', 'over.bin', 'trees.bin', 'ring.bin', 'light.webp', 'ring.webp', 'photo.webp', 'alta.json', ...D.pics.flatMap(p => p.pics.map(q => 'photos/' + q.f))];
  for (const f of all) try { if (!await caches.match(DATA + f)) await (await fetch(DATA + f)).arrayBuffer(); } catch { /* next visit */ }
}

const RUNC = [[18, 161, 80], [31, 107, 255], [11, 15, 20], [11, 15, 20]];
function setup() {
  S.setBuildings(D.bld);
  D.runs.forEach((r, i) => { r.id = r.n || `line-${i}`; r.key = r.off ? 'off' : 'runs'; r.c = r.off ? [255, 207, 74] : RUNC[r.d]; r.w = r.t ? 22 : r.d === 3 ? 34 : 32; r.dash = r.t ? 14 : 0; });
  S.setLines('runs', D.runs.filter(r => !r.off)); S.setLines('off', D.runs.filter(r => r.off));
  // lifts: a cable from tower to tower, and the towers
  const L = [];
  for (const l of D.lifts) {
    const chair = l.k === 'chair_lift', top = chair ? 11 : 1.6, a = l.p[0], b = l.p.at(-1), len = Math.hypot(b[0] - a[0], b[1] - a[1]), along = p => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len;
    let tw = l.tw.length ? l.tw.slice().sort((p, q) => along(p) - along(q)) : null;
    if (!tw) { tw = []; for (let k = 1; k < len / 75; k++) tw.push([a[0] + (b[0] - a[0]) * k * 75 / len, a[1] + (b[1] - a[1]) * k * 75 / len]); }
    if (l.p.length > 2 && !l.tw.length) tw = l.p.slice(1, -1);
    const at = (p, up) => [p[0], S.y(...p) + up, p[1]];
    L.push({ raw: true, p: [at(a, 4), ...tw.map(p => at(p, top)), at(b, 4)], c: [28, 39, 51], w: 22 });
    if (chair && l.tw.length) for (const p of tw) L.push({ raw: true, p: [at(p, 0), at(p, top + 1)], c: [70, 84, 98], w: 26 });
  }
  for (const p of D.road) L.push({ p, c: [92, 100, 110], w: 60, up: .8 });
  S.setLines('lifts', L);
  S.setLines('edge', [{ p: D.edge, c: [179, 20, 10], w: 20, dash: 34, step: 12 }]);
  buildLabels(); loadMine();
}

/* ---------- the camera ---------- */
function place() {
  view.tilt = Math.min(89, Math.max(5, view.tilt)); view.d = Math.min(8200, Math.max(28, view.d)); view.az = (view.az % 360 + 360) % 360;
  view.x = Math.min(A3.W - 30, Math.max(30, view.x)); view.z = Math.min(A3.H - 30, Math.max(30, view.z));
  const a = view.az * RAD, p = view.tilt * RAD, at = [view.x, view.y, view.z], e = [view.x - Math.sin(a) * Math.cos(p) * view.d, view.y + Math.sin(p) * view.d, view.z + Math.cos(a) * Math.cos(p) * view.d];
  const inside = e[0] > 0 && e[2] > 0 && e[0] < A3.W && e[2] < A3.H; if (inside) e[1] = Math.max(e[1], S.y(e[0], e[2]) + Math.min(9, 2.5 + view.d * .02));
  S.camera(e, at, W, H, pad / H);
}
function resize() { W = innerWidth; H = innerHeight; touch(); }
addEventListener('resize', resize);
let slow = 0, prev = 0, lastLayout = 0, pad = 0, want0 = 0, lastPad = 0;
const cover = () => $('card').hidden || W >= 900 ? 0 : Math.max(0, H - $('card').getBoundingClientRect().top - 40);
function frame(t) {
  requestAnimationFrame(frame); const dt = Math.min(60, t - prev); prev = t;
  if (document.hidden) return;
  if (t - lastPad > 200) { lastPad = t; want0 = cover(); } if (Math.abs(want0 - pad) > .5) { pad += (want0 - pad) * Math.min(1, dt / 110); touch(); }
  if (anim) { anim(t); touch(); } else glide(dt);
  const want = S.y(view.x, view.z); if (!anim?.fly) { if (Math.abs(want - view.y) > .3) { view.y += (want - view.y) * Math.min(1, dt / 90); touch(); } }
  if (!dirty) { if (scale < 1 && t - lastMove > 260) { scale = 1; paint(); } return; }
  dirty = false; lastMove = t;
  // hold the frame rate while moving by drawing fewer pixels, then sharpen up when still
  if (dt > 30) slow++; else if (slow > 0) slow -= .5; if (slow > 6) { scale = Math.max(.5, scale - .125); slow = 0; }
  paint(); if (t - lastLayout > 140) { lastLayout = t; layout(); } moveLabels();
  clearTimeout(frame.save); frame.save = setTimeout(() => { layout(); moveLabels(); if (!anim) store.set('view', { x: +view.x.toFixed(1), z: +view.z.toFixed(1), d: +view.d.toFixed(1), az: +view.az.toFixed(1), tilt: +view.tilt.toFixed(1) }); }, 180);
}
function paint() {
  const dpr = Math.min(2, devicePixelRatio || 1) * scale, c = $('gl'), pw = Math.round(W * dpr), ph = Math.round(H * dpr);
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  place(); S.draw(pw, ph); $('needle').setAttribute('transform', `rotate(${-view.az} 12 12)`); $('tilt').textContent = view.tilt > 74 ? '3D' : '2D';
}
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
function goTo(to, ms = 1100) {
  const a = { ...view }, t0 = performance.now(), y1 = S.y(to.x ?? a.x, to.z ?? a.z), turn = ((to.az ?? a.az) - a.az + 540) % 360 - 180, far = Math.hypot((to.x ?? a.x) - a.x, (to.z ?? a.z) - a.z);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 1;
  anim = t => {
    const k = Math.min(1, Math.max(0, (t - t0) / ms)), e = ease(k); for (const q of ['x', 'z', 'tilt']) if (to[q] != null) view[q] = a[q] + (to[q] - a[q]) * e;
    if (to.az != null) view.az = a.az + turn * e; const hop = Math.min(1500, far * .35) * Math.sin(Math.PI * e); view.d = Math.exp(Math.log(a.d) + (Math.log(to.d ?? a.d) - Math.log(a.d)) * e) + hop; view.y = a.y + (y1 - a.y) * e; if (k >= 1) anim = null;
  }; anim.fly = true;
  touch();
}

/* ---------- hands: one finger moves, two zoom, turn and tilt; mouse left moves, right turns ---------- */
const pts = new Map(); let grab = null, two = null, moved = 0, downAt = 0, vel = null, lastTap = null;
const cv = $('gl');
const onPlane = (px, py, y) => { const d = S.ray(px, py), e = S.eye; if (d[1] > -.03) return null; const t = (y - e[1]) / d[1]; return t > 0 && t < 20000 ? [e[0] + d[0] * t, e[2] + d[2] * t] : null; };
const take = (px, py) => { place(); const h = S.hit(S.eye, S.ray(px, py)); return h ? { y: h[1], x: h[0], z: h[2] } : { y: view.y, ...(q => q ? { x: q[0], z: q[1] } : { x: view.x, z: view.z })(onPlane(px, py, view.y)) }; };
function drag(px, py) { if (!grab) return; place(); const q = onPlane(px, py, grab.y); if (!q) return; let dx = grab.x - q[0], dz = grab.z - q[1]; const m = Math.hypot(dx, dz), cap = view.d * .4; if (m > cap) { dx *= cap / m; dz *= cap / m; } view.x += dx; view.z += dz; touch(); }
function glide(dt) { if (!vel) return; const k = Math.exp(-dt / 260); view.x += vel.x * dt; view.z += vel.z * dt; vel.x *= k; vel.z *= k; if (Math.hypot(vel.x, vel.z) < view.d * 8e-6) vel = null; touch(); }
function zoomAt(px, py, k) { const g = take(px, py); view.d = Math.min(8200, Math.max(28, view.d * k)); grab = g; drag(px, py); grab = null; touch(); }
const pair = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
cv.addEventListener('pointerdown', e => {
  if (!S?.ready) return; if (anim) { anim = null; stopFly(); } vel = null; try { cv.setPointerCapture(e.pointerId); } catch { /* made-up pointer */ }
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button || (e.ctrlKey ? 2 : 0) });
  if (pts.size === 1) { moved = 0; downAt = e.timeStamp; grab = take(e.clientX, e.clientY); grab.t = e.timeStamp; } else if (pts.size === 2) { two = { ...pair(), mode: null, s: pair(), g: take(pair().x, pair().y) }; grab = null; moved = 99; }
});
cv.addEventListener('pointermove', e => {
  const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (pts.size === 1) {
    moved += Math.hypot(dx, dy); if (moved < 5) return; follow(false);
    if (p.b === 2) { view.az += dx * .32; view.tilt += dy * .25; touch(); return; }
    const x0 = view.x, z0 = view.z; if (!grab) grab = take(p.x, p.y); drag(p.x, p.y); const dt = Math.max(4, e.timeStamp - (grab.t || e.timeStamp)); grab.t = e.timeStamp; vel = null; grab.v = { x: (view.x - x0) / dt * .6 + (grab.v?.x || 0) * .4, z: (view.z - z0) / dt * .6 + (grab.v?.z || 0) * .4 };
  } else if (pts.size === 2 && two) {
    const n = pair(), turn = ((n.a - two.a) * 180 / Math.PI + 540) % 360 - 180;
    if (!two.mode) { const dd = Math.abs(n.d - two.s.d), da = Math.abs(((n.a - two.s.a) * 180 / Math.PI + 540) % 360 - 180) * n.d / 90, my = Math.abs(n.y - two.s.y); if (Math.max(dd, da, my) < 9) return; two.mode = my > dd * 1.3 && my > da * 1.3 ? 'tilt' : 'zoom'; two.g = take(n.x, n.y); }
    if (two.mode === 'tilt') { view.tilt += (n.y - two.y) * .28; view.az += (n.x - two.x) * .12; } else { view.d *= two.d / Math.max(20, n.d); view.az -= turn; grab = two.g; drag(n.x, n.y); grab = null; }
    Object.assign(two, n); follow(false); touch();
  }
});
const lift = e => {
  const p = pts.get(e.pointerId); if (!p) return; pts.delete(e.pointerId);
  if (pts.size === 1) { two = null; grab = null; return; }
  if (pts.size) return; two = null;
  if (moved < 6 && e.type === 'pointerup') {
    if (p.b !== 2 && e.timeStamp - downAt < 600) { if (lastTap && e.timeStamp - lastTap.t < 300 && Math.hypot(lastTap.x - e.clientX, lastTap.y - e.clientY) < 30) { clearTimeout(lastTap.w); lastTap = null; const g = take(e.clientX, e.clientY); goTo({ x: g.x, z: g.z, d: view.d * .45 }, 500); } else { const x = e.clientX, y = e.clientY; lastTap = { t: e.timeStamp, x, y, w: setTimeout(() => tap(x, y), 240) }; } }
  } else if (grab?.v && e.timeStamp - grab.t < 60) vel = grab.v;
  grab = null;
};
cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift); cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); if (!S?.ready) return; if (anim) { anim = null; stopFly(); } follow(false); const u = e.deltaMode ? 20 : 1; if (e.shiftKey) { view.az += (e.deltaX || e.deltaY) * u * .1; touch(); } else zoomAt(e.clientX, e.clientY, Math.exp(Math.max(-120, Math.min(120, e.deltaY * u)) * (e.ctrlKey ? .01 : .0022))); }, { passive: false });
for (const g of ['gesturestart', 'gesturechange']) addEventListener(g, e => e.preventDefault());
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('shot').hidden) closeShot(); else if (!$('find').hidden) closeFind(); else clearPick(); return; }
  if (e.target !== cv && e.target !== document.body) return; const s = view.d * .06, a = view.az * RAD, go = (f, r) => { view.x += Math.sin(a) * f + Math.cos(a) * r; view.z += -Math.cos(a) * f + Math.sin(a) * r; };
  const k = { ArrowUp: () => e.shiftKey ? view.tilt -= 3 : go(s, 0), ArrowDown: () => e.shiftKey ? view.tilt += 3 : go(-s, 0), ArrowLeft: () => e.shiftKey ? view.az -= 5 : go(0, -s), ArrowRight: () => e.shiftKey ? view.az += 5 : go(0, s), '+': () => view.d *= .85, '=': () => view.d *= .85, '-': () => view.d *= 1.18 }[e.key]; if (k) { e.preventDefault(); k(); touch(); }
});
$('north').onclick = () => goTo({ az: 0 }, 600);
$('tilt').onclick = () => goTo({ tilt: view.tilt > 74 ? 34 : 88 }, 700);

/* ---------- labels ---------- */
let LB = [];
const meas = document.createElement('canvas').getContext('2d'); meas.font = '750 12.5px -apple-system, "Segoe UI", Roboto, sans-serif';
function mk(cls, text, o) { const el = document.createElement('div'); el.className = 'lb ' + cls; if (o.html) el.innerHTML = o.html; else el.textContent = text; $('labels').append(el); const l = { el, w: o.w || meas.measureText(text).width + 24, h: o.h || 19, ...o }; LB.push(l); return l; }
const pin = (at, real, o) => mk(`pin${real ? ' real' : ''}`, '', { html: I.cam, w: 28, h: 28, at: [at], pr: real ? 700 : 250, max: real ? 4200 : 950, pin: true, ...o });
const spot = (x, z, up = 2) => [x, S.y(x, z) + up, z];
function buildLabels() {
  $('labels').innerHTML = ''; LB = [];
  for (const s of D.spots) mk({ peak: 'peak', saddle: 'peak pass', lake: 'lake', closed: 'closed' }[s.k], s.k === 'closed' ? `${s.n} · Closed` : s.n, { at: [spot(...s.c, 6)], pr: s.k === 'peak' ? 900 : s.k === 'closed' ? 800 : 420, max: s.k === 'peak' ? 12000 : s.k === 'closed' ? 3600 : 3000, h: s.k === 'peak' ? 27 : 18, spot: s });
  for (const l of D.lifts) if (l.alta && l.k === 'chair_lift' && l.n) { const m = l.p[l.p.length >> 1], a = l.p[0], b = l.p.at(-1), q = l.p.length === 2 ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : m, lo = S.y(...a) < S.y(...b) ? a : b; mk('lift', l.n, { at: [spot(...q, 13), spot(...lo, 8)], pr: 850, max: 7000, lift: l }); }
  for (const a of D.areas) mk('area', a.n, { at: [spot(...a.c, 5)], pr: 640, max: 4300, area: a, w: meas.measureText(a.n.toUpperCase()).width * 1.14 + 8 });
  D.runs.forEach(r => {
    const P = r.pts, k = f => { const p = P[Math.round((P.length - 1) * f)]; return [p[0], p[1] + 2, p[2]]; };
    if (r.n) r.label = mk(`run d${r.d}${r.off ? ' off' : ''}`, r.n, { at: [k(.5), k(.3), k(.72)], pr: 300 + Math.min(200, r.len / 25) + (r.off ? 60 : 0), max: 2100 + Math.min(2600, r.len * .8), run: r });
    const real = picsOf(r.id).length; if (r.n && (r.d > 1 || r.off || r.t || real)) pin(k(0), real, { run: r });
  });
  for (const p of D.pics) if (p.at) pin(spot(...p.at, 3), true, { place: p, ...(p.gates && { pr: 760 }) });
  for (const p of here) pin(spot(...p.at, 3), true, { place: p });
  for (const [x, z, ft] of D.cliffs) mk('cliff', `${ft} ft`, { at: [spot(x, z, 1.5)], pr: 120 + Math.min(120, ft), max: 260 + Math.min(1100, ft * 7), cliff: true, w: 40, h: 16 });
}
// which labels fit: nearest and most important first, none on top of another, none behind a ridge
function layout() {
  if (!S?.ready) return; const cand = [], e = S.eye;
  for (const l of LB) {
    l.p = null; if (l.run && !S.on.runs && !(picked && picked === l.run) || l.cliff && !S.on.cliff) continue;
    const sel = picked && l.run === picked && !l.pin;
    for (const a of l.at) { const d = Math.hypot(a[0] - e[0], a[1] - e[1], a[2] - e[2]); if (d > l.max * (sel ? 9 : 1)) continue; const s = S.project(a); if (!s || s[0] < 6 || s[1] < 50 || s[0] > W - 6 || s[1] > H - Math.max(60, want0 + 34)) continue; cand.push([l, a, s, (sel ? 5000 : l.pr) * (1.15 - .5 * d / (l.max * (sel ? 9 : 1)))]); break; }
  }
  cand.sort((a, b) => b[3] - a[3]); const boxes = []; let cl = 0, n = 0;
  for (const [l, a, s] of cand) {
    if (n > 70) break; if (l.cliff && cl > 22) continue;
    const c = l.pin ? [s[0] - l.w / 2, s[1] - l.h - 4, s[0] + l.w / 2, s[1] - 4] : [s[0] - l.w / 2, s[1] - l.h / 2 - (l.spot ? l.h / 2 : 0), s[0] + l.w / 2, s[1] + l.h / 2 - (l.spot ? l.h / 2 : 0)];
    if (boxes.some(b => c[0] < b[2] + 3 && c[2] > b[0] - 3 && c[1] < b[3] + 2 && c[3] > b[1] - 2)) continue; if (!S.sees(a, 4)) continue;
    boxes.push(c); l.p = a; l.box = c; n++; if (l.cliff) cl++;
  }
  for (const l of LB) { const on = !!l.p; if (on !== l.on) { l.on = on; l.el.classList.toggle('on', on); } l.el.classList.toggle('sel', !!picked && l.run === picked && !l.pin); }
}
function moveLabels() {
  for (const l of LB) if (l.p) { const s = S.project(l.p); if (!s) { l.el.classList.remove('on'); l.on = false; continue; } const y = l.pin ? s[1] - l.h - 4 : s[1] - l.h / 2 - (l.spot ? l.h / 2 : 0); l.box = [s[0] - l.w / 2, y, s[0] + l.w / 2, y + l.h]; l.el.style.transform = `translate(${s[0].toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`; }
  for (const m of marks) { const s = S.project(m.p()); m.el.classList.toggle('on', !!s && m.show()); if (s) m.el.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px) translate(-50%, -50%)`; }
}
const marks = []; let tapPt = null;
const marker = (cls, p, show) => { const el = document.createElement('div'); el.className = 'lb ' + cls; $('labels').after(el); el.style.pointerEvents = 'none'; el.style.position = 'fixed'; el.style.zIndex = 2; marks.push({ el, p, show }); };
marker('tap', () => tapPt, () => !!tapPt); marker('here', () => gps.p, () => !!gps?.p);
marks.forEach(m => { const p = m.p; m.p = () => m.show() ? p() : [0, -9999, 0]; });

/* ---------- taps ---------- */
function tap(x, y) {
  const l = LB.filter(q => q.p && q.box && (q.run || q.place) && x > q.box[0] - 5 && x < q.box[2] + 5 && y > q.box[1] - 6 && y < q.box[3] + 6).sort((a, b) => b.pr - a.pr)[0];
  if (l?.place) return pickPlace(l.place, true);
  if (l?.run) return pickRun(l.run, false, l.pin);
  const h = S.hit(S.eye, S.ray(x, y)); let best = null, bd = 13;
  if (S.on.runs) for (const r of D.runs) for (let i = 1; i < r.pts.length; i++) { const a = S.project(r.pts[i - 1]), b = S.project(r.pts[i]); if (!a || !b || a[2] > (h ? h[3] : 9e9) + 60) continue; const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(a[0] + vx * t - x, a[1] + vy * t - y); if (d < bd) { bd = d; best = r; } }
  if (best) return pickRun(best); if (h && h[0] > 4 && h[2] > 4 && h[0] < A3.W - 4 && h[2] < A3.H - 4) pickPoint(h[0], h[2]); else clearPick();
}
function clearPick() { picked = null; S.pick = null; S.focus = false; tapPt = null; S.setLines('way', []); $('card').hidden = true; stopFly(); layout(); moveLabels(); touch(); }

const cell = (x, z) => Math.min(2239, Math.max(0, z / 2 | 0)) * 2400 + Math.min(2399, Math.max(0, x / 2 | 0));
const STEP = [-2400, -2399, 1, 2401, 2400, 2399, -1, -2401];
// The way down worked out ahead of time (tools/alta3d_terrain.py): follow it cell by cell to a lift or the road
function wayDown(x, z) {
  let i = cell(x, z), c = D.way[i] & 15;
  if (c > 9) { let best = 1e9; for (let r = -3; r <= 3; r++) for (let q = -3; q <= 3; q++) { const j = i + r * 2400 + q, w = D.way[j] & 15; if (w <= 9 && r * r + q * q < best && Math.abs(S.y((j % 2400) * 2 + 1, (j / 2400 | 0) * 2 + 1) - S.y(x, z)) < 4) { best = r * r + q * q; i = j; } } c = D.way[i] & 15; }
  if (c === 9) return { stuck: true }; if (c > 9) return null;
  const p = [[x, z]]; for (let n = 0; n < 9000; n++) { c = D.way[i] & 15; p.push([(i % 2400) * 2 + 1, (i / 2400 | 0) * 2 + 1]); if (c > 7) break; i += STEP[c]; }
  if (c !== 8) return null;
  for (let k = 0; k < 6; k++) for (let j = 1; j < p.length - 1; j++) { p[j][0] = (p[j - 1][0] + 2 * p[j][0] + p[j + 1][0]) / 4; p[j][1] = (p[j - 1][1] + 2 * p[j][1] + p[j + 1][1]) / 4; }
  const q = p.filter((_, j) => j % 3 === 0 || j === p.length - 1); let len = 0, max = 0; for (let j = 0; j < q.length; j++) { if (j) len += Math.hypot(q[j][0] - q[j - 1][0], q[j][1] - q[j - 1][1], S.y(...q[j]) - S.y(...q[j - 1])); max = Math.max(max, S.tilt(q[j][0], q[j][1], 5).deg); }
  const end = q.at(-1); let to = 'Road', td = 90; for (const l of D.lifts) if (l.alta) for (const e of [l.p[0], l.p.at(-1)]) { const d = Math.hypot(e[0] - end[0], e[1] - end[1]); if (d < td) { td = d; to = l.n; } }
  return { p: q, len, max, vert: S.y(x, z) - S.y(...end), to };
}
// Straight down from here: the first cliff of 10 ft or more, how tall and how far
function cliffBelow(x, z) {
  let d = 0, px = x, pz = z, vx = 0, vz = 0;
  for (let i = 0; i < 160 && d < 260; i++) {
    const c = D.cliff[cell(px, pz)] * 2; if (c >= 10) { let h = c; for (let r = -3; r <= 3; r++) for (let q = -3; q <= 3; q++) h = Math.max(h, D.cliff[cell(px + q * 2, pz + r * 2)] * 2); return { ft: Math.round(h / 5) * 5, far: d }; }
    const t = S.tilt(px, pz, 2.5), l = Math.hypot(t.gx, t.gz); if (l < .17) return null; vx = vx * .4 - t.gx / l * .6; vz = vz * .4 - t.gz / l * .6; const m = Math.hypot(vx, vz) || 1; px += vx / m * 1.6; pz += vz / m * 1.6; d += 1.6 * Math.sqrt(1 + l * l);
    if (px < 2 || pz < 2 || px > A3.W - 2 || pz > A3.H - 2) return null;
  }
  return null;
}
const tile = (v, l, c = '') => `<div class="${c}"><b>${v}</b><span>${l}</span></div>`;
const steep = d => d >= 45 ? 'bad' : d >= 35 ? 'mid' : '';
const head = (h, sub = '', d = null, off = false) => `<header>${d == null ? '' : sign(d)}<h2>${esc(h)}${sub ? `<small${off ? ' class="off"' : ''}>${esc(sub)}</small>` : ''}</h2><button class="a3-btn x" data-a="close" aria-label="Close">${I.close}</button></header>`;
function pointHtml(x, z, title) {
  const t = S.tilt(x, z), w = wayDown(x, z), c = cliffBelow(x, z), here = D.cliff[cell(x, z)] * 2, inA = D.way[cell(x, z)] & 16;
  S.setLines('way', w?.p ? [{ p: w.p, c: [0, 232, 190], w: 46, step: 6, up: 1.4 }] : []);
  const al = here >= 10 ? `<div class="a3-alert">${I.warn}${here} ft cliff</div>` : w?.stuck ? `<div class="a3-alert magenta">${I.warn}No way down</div>` : c ? `<div class="a3-alert">${I.warn}${c.ft} ft cliff · ${num(c.far * FT)} ft below</div>` : '';
  const ft = num((S.y(x, z) + A3.Z0) * FT) + ' ft', len = w?.p ? w.len * FT : 0;
  return head(title || ft, title ? ft : inA ? '' : 'Outside Alta') + al
    + `<div class="a3-tiles">${tile(`${Math.round(t.deg)}°`, t.deg < 4 ? 'Here' : `Here · ${faceOf(t.face)}`, steep(t.deg))}${tile(w?.p ? `${Math.round(w.max)}°` : '–', 'Steepest', w?.p ? steep(w.max) || 'good' : '')}${tile(w?.p ? len > 5280 ? `${(len / 5280).toFixed(1)} mi` : `${num(len)} ft` : '–', 'Way down')}${tile(w?.p ? `${num(Math.max(0, w.vert * FT))} ft` : '–', 'Drop')}</div>`
    + `<div class="a3-acts">${w?.p ? `<button class="go" data-a="flyway">${I.fly}Down to ${esc(w.to)}</button>` : ''}<button class="cam" data-a="snap" aria-label="Add a photo">${I.cam}</button></div>`;
}
function pickPoint(x, z) { snapFor = { at: [x, z] }; picked = null; S.pick = null; S.focus = false; tapPt = spot(x, z, .5); follow(false); mini(false); const c = $('card'); c.innerHTML = pointHtml(x, z); c.hidden = false; layout(); touch(); }

/* ---------- a run ---------- */
const picsOf = id => [...(mine.get(id) || []), ...D.pics.filter(p => p.runs?.includes(id) || p.n === id && p.at).flatMap(p => p.pics)];
const srcOf = p => p.blob ? (p.src ||= URL.createObjectURL(p.blob)) : p.src || DATA + 'photos/' + p.f;
const strip = l => `<div class="a3-pics${l.length > 1 ? ' many' : ''}">${l.map((p, i) => `<button class="a3-pic" data-a="shot" data-i="${i}"><img alt="${esc(p.t || '')}" src="${srcOf(p)}" draggable="false"><em>${esc(p.t || (p.blob ? 'Mine' : ''))}</em></button>`).join('')}</div>`;
let shown = [];
function profile(r) {
  // pitch along the line over 20 m, the way `max` is measured (tools/alta3d_pack.py)
  const P = r.pts, n = 90, y = [], g = [], s0 = [0]; for (let i = 1; i < P.length; i++) s0.push(s0[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2]));
  const L = s0.at(-1), yAt = q => { q = Math.max(0, Math.min(L, q)); let i = 1; while (i < s0.length - 1 && s0[i] < q) i++; return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (q - s0[i - 1]) / Math.max(1e-6, s0[i] - s0[i - 1]); };
  for (let i = 0; i <= n; i++) { const q = i / n * L, a = Math.max(0, Math.min(L - 20, q - 10)), b = Math.min(L, a + 20); y.push(yAt(q)); g.push(Math.atan((yAt(a) - yAt(b)) / Math.max(1, b - a)) / RAD); }
  const lo = Math.min(...y), hi = Math.max(...y, lo + 30), X = i => i / n * 300, Y = v => 50 - (v - lo) / (hi - lo) * 44; let s = '';
  for (let i = 0; i < n; i++) s += `<path d="M${X(i).toFixed(1)} 54V${Y(y[i]).toFixed(1)}L${X(i + 1).toFixed(1)} ${Y(y[i + 1]).toFixed(1)}V54z" fill="${g[i] >= 45 ? '#b0008a' : g[i] >= 40 ? '#e0301e' : g[i] >= 35 ? '#ff7a1a' : g[i] >= 30 ? '#ffc400' : g[i] >= 20 ? '#4aa3ff' : '#2bb673'}"/>`;
  return `<svg class="a3-prof" viewBox="0 0 300 54" preserveAspectRatio="none" aria-hidden="true">${s}</svg>`;
}
// Gates: the runs behind each, and the mapped lines that lead there from it
const gatesOf = id => { for (const want of [g => g.to.some(t => t[1] === id || t[2] === id), g => g.way.some(w => w.replace(/^-/, '') === id)]) { const l = D.pics.flatMap((p, i) => { const g = p.gates?.findIndex(want) ?? -1; return g < 0 ? [] : [{ p, g, i, ...p.gates[g] }]; }); if (l.length) return l; } return []; };
const goal = id => D.pics.flatMap(p => p.gates || []).flatMap(g => g.to).find(t => t[2] && (t[1] === id || t[2] === id)), isHike = id => goal(id)?.[2] === id;
function wayIn(p, way) {
  const near = (l, a) => { let k = 0, best = 1e9; l.forEach((q, i) => { const d = Math.hypot(q[0] - a[0], q[1] - a[1]); if (d < best) { best = d; k = i; } }); return k; };
  let q = []; for (const n of way) { const r = D.runs.find(r => r.id === n.replace(/^-/, '')); if (!r) continue; const l = n[0] === '-' ? [...r.p].reverse() : r.p; q = [...(q.length ? q.slice(0, near(q, l[0]) + 1) : []), ...l]; }
  return q.length ? [p.at, ...q.slice(near(q, p.at) + 1)] : null;
}
function pickRun(r, fly = true, photo = false) {
  stopFly(); picked = r; S.pick = r; tapPt = null; S.setLines('way', []); follow(false);
  mini(false); snapFor = { id: r.id }; shown = picsOf(r.id); const via = gatesOf(r.id); for (const v of via) if (v.to.length < 4) shown = [...shown, v.p.pics[v.pic]]; if (photo && !shown.length) shown = [{ src: view3d(r), t: '3D' }];
  const c = $('card'), len = r.len > 5280 ? `${(r.len / 5280).toFixed(1)} mi` : `${num(r.len)} ft`;
  c.innerHTML = head(r.n || 'Unnamed line', r.off ? 'Not on the trail map' : r.t && !/travers/i.test(r.n) ? 'Traverse' : r.g ? 'Groomed' : '', r.d, r.off)
    + (shown.length ? strip(shown) : '') + (via.length ? `<div class="a3-to">${via.map(v => `<button data-a="gate" data-p="${v.i}" data-g="${v.g}">${I.gate}${esc(v.n)} ${v.p.kind}</button>`).join('')}${goal(r.id)?.[1] === r.id ? `<button data-a="to" data-id="${esc(goal(r.id)[2])}">${I.up}Hike</button>` : ''}</div>` : '')
    + (goal(r.id)?.[3] ? `<div class="a3-alert">${I.warn}${esc(goal(r.id)[3])}</div>` : '')
    + `<div class="a3-tiles">${tile(len, 'Length')}${tile(`${num(Math.max(0, r.vert))} ft`, isHike(r.id) ? 'Climb' : 'Drop')}${tile(`${r.max}°`, 'Steepest', steep(r.max))}${tile(r.cliff ? `${r.cliff[0]} ft` : 'None', 'Cliff beside', r.cliff ? 'bad' : 'good')}</div>${shown.length ? '' : profile(r)}`
    + `<div class="a3-acts"><button class="go" data-a="fly">${I.fly}Fly it</button><button data-a="eye">${I.eye}Entrance</button><button class="cam" data-a="snap" aria-label="Add a photo">${I.cam}</button></div>`;
  c.hidden = false; if (fly) frameRun(r); layout(); moveLabels(); touch();
}
// a gate, a landmark or a photo of mine, with no line of its own
let atGate = null;
function pickPlace(p, fly = false, g = p.gates ? p.gates.length - 1 : 0) {
  stopFly(); mini(false); picked = null; S.pick = null; S.setLines('way', []); follow(false); tapPt = null; snapFor = p.id ? { at: p.at } : { id: p.n }; shown = p.id ? [p] : picsOf(p.n);
  atGate = p; const gate = p.gates?.[g]; if (gate) shown = [...shown.filter(q => !p.pics.includes(q)), p.pics[gate.pic], ...p.pics.filter((_, i) => i !== gate.pic)]; const way = gate && wayIn(p, gate.way); if (way) { S.setLines('way', [{ p: way, c: [0, 232, 190], w: 46, step: 6, up: 1.4 }]); const a = way[0], b = way.at(-1); if (fly) goTo({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, d: Math.hypot(b[0] - a[0], b[1] - a[1]) * (W < H ? 2 : 1.5), az: Math.atan2(b[0] - a[0], -(b[1] - a[1])) / RAD, tilt: 42 }); } else if (p.look && fly) { const [x, z, d, az, tilt] = p.look; goTo({ x, z, d: d * (W < H ? 1.35 : 1), az, tilt }); }
  const c = $('card'); c.innerHTML = head(p.n || 'My photo', gate?.tip || `${num((S.y(...p.at) + A3.Z0) * FT)} ft`) + strip(shown)
    + (gate ? `<div class="a3-gates">${p.gates.map((q, i) => `<div${i === g ? ' class="on"' : ''}>${p.gates.length > 1 ? `<button data-a="gate" data-g="${i}" aria-pressed="${i === g}">${esc(q.n)}</button>` : ''}<div>${q.to.map(t => `<button data-a="to" data-id="${esc(t[1])}">${esc(t[0])}${t[2] ? I.up : ''}</button>`).join('')}</div></div>`).join('')}</div>` : '') + (gate?.warn ? `<div class="a3-alert">${I.warn}${esc(gate.warn)}</div>` : '')
    + `<div class="a3-acts">${way ? `<button class="go" data-a="flyway">${I.fly}Fly it</button>` : `<button class="go" data-a="spot" data-x="${p.at[0]}" data-z="${p.at[1]}">Way down</button>`}<button class="cam" data-a="snap" aria-label="Add a photo">${I.cam}</button></div>`; c.hidden = false; layout(); moveLabels(); touch();
}
// an area: its edge, and the gate or hike that leads there
function showArea(a) {
  const p = D.pics.find(p => p.gates?.some(g => g.to.some(t => t[1] === a.n))); if (p) pickPlace(p, false, p.gates.findIndex(g => g.to.some(t => t[1] === a.n))); else clearPick();
  S.setLines('way', [{ p: [...a.p, a.p[0]], c: [0, 232, 190], w: 40, up: 1.4 }]); for (const b of document.querySelectorAll('#card [data-a="to"]')) b.setAttribute('aria-pressed', b.dataset.id === a.n);
  const X = a.p.map(q => q[0]), Z = a.p.map(q => q[1]), t = S.tilt(...a.c, 60); goTo({ x: (Math.min(...X) + Math.max(...X)) / 2, z: (Math.min(...Z) + Math.max(...Z)) / 2, d: Math.max(500, Math.hypot(Math.max(...X) - Math.min(...X), Math.max(...Z) - Math.min(...Z)) * (W < H ? 2.1 : 1.4)), az: t.face + 180, tilt: 36 });
}
function frameRun(r) {
  const P = r.pts; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  const a = P[0], b = P.at(-1), up = Math.atan2(a[0] - b[0], -(a[2] - b[2])) / RAD, big = Math.max(x1 - x0, z1 - z0, (a[1] - b[1]) * 1.3);
  goTo({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, d: Math.max(260, big * (W < H ? 2.7 : 1.9)), az: up, tilt: 34 });
}
// From the snow at the top of a line, looking down it
function entrance(r) { const P = r.pts, a = P[0], k = P.findIndex(p => Math.hypot(p[0] - a[0], p[2] - a[2]) > 45), b = P[k < 0 ? P.length - 1 : k], az = Math.atan2(b[0] - a[0], -(b[2] - a[2])) / RAD; return { x: b[0], z: b[2], az, d: Math.max(30, Math.hypot(b[0] - a[0], b[2] - a[2], b[1] - a[1]) + 16), tilt: Math.max(9, Math.min(60, Math.atan2(a[1] - b[1] + 9, Math.hypot(b[0] - a[0], b[2] - a[2]) + 14) / RAD)) }; }
// no photo yet: the same place in 3D, drawn once off to the side
function view3d(r) {
  const v = { ...view }, k = S.pick, gl = $('gl'), w0 = W, h0 = H, p0 = pad, pw = gl.width, ph = gl.height, o = document.createElement('canvas'); o.width = 900; o.height = 420;
  Object.assign(view, entrance(r)); view.y = S.y(view.x, view.z); W = 450; H = 210; pad = 0; S.pick = null; gl.width = 900; gl.height = 420; place(); S.draw(900, 420); o.getContext('2d').drawImage(gl, 0, 0);
  W = w0; H = h0; pad = p0; S.pick = k; Object.assign(view, v); gl.width = pw; gl.height = ph; paint(); return o.toDataURL('image/jpeg', .85);
}
let flying = false;
const mini = on => $('card').classList.toggle('mini', on);
function stopFly() { if (!flying) return; flying = false; mini(false); anim = null; const b = document.querySelector('[data-a="fly"],[data-a="flyway"]'); if (b?.dataset.was) b.innerHTML = b.dataset.was; }
function flyLine(P, btn) {
  if (flying) return stopFly(); const s = [0]; for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2])); const L = s.at(-1);
  const at = q => { q = Math.max(0, Math.min(L, q)); let i = 1; while (i < s.length - 1 && s[i] < q) i++; const f = (q - s[i - 1]) / Math.max(1e-6, s[i] - s[i - 1]), a = P[i - 1], b = P[i]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; };
  const mean = (q, w) => { const a = [0, 0, 0]; for (let k = -3; k <= 3; k++) { const p = at(q + k * w); a[0] += p[0] / 7; a[1] += p[1] / 7; a[2] += p[2] / 7; } return a; };
  btn.dataset.was = btn.innerHTML; btn.innerHTML = `${I.stop}Stop`; flying = true; mini(true); const ms = Math.min(45000, Math.max(9000, L / 22 * 1000)), t0 = performance.now() + 1300, v0 = { ...view }; let az = null;
  const pose = q => { const a = mean(q, 10), b = mean(Math.min(L, q + 70), 14), t = Math.atan2(b[0] - a[0], -(b[2] - a[2])) / RAD; return { x: a[0], z: a[2], y: a[1] + 3, az: q > L - 25 && az != null ? az : t, d: 62, tilt: 24 }; };
  const p0 = pose(0); az = p0.az;
  anim = t => {
    if (t < t0) { const e = ease(Math.max(0, 1 - (t0 - t) / 1300)); for (const k of ['x', 'z', 'y', 'tilt']) view[k] = v0[k] + (p0[k] - v0[k]) * e; view.d = Math.exp(Math.log(v0.d) + (Math.log(p0.d) - Math.log(v0.d)) * e); view.az = v0.az + ((p0.az - v0.az + 540) % 360 - 180) * e; return; }
    const k = Math.min(1, (t - t0) / ms), p = pose(k * L); az += ((p.az - az + 540) % 360 - 180) * .045; Object.assign(view, p, { az }); if (k >= 1) stopFly();
  }; anim.fly = true; touch();
}
$('card').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) { if (!flying) mini(false); return; } const a = b.dataset.a;
  if (a === 'close') clearPick(); else if (a === 'fly') flyLine(isHike(picked.id) ? [...picked.pts].reverse() : picked.pts, b); else if (a === 'flyway') { const l = S.lines.way?.list[0]; if (l) flyLine(l.pts, b); }
  else if (a === 'eye') { stopFly(); mini(true); goTo(entrance(picked), 1500); } else if (a === 'snap') $('snap').click();
  else if (a === 'gate') { pickPlace(D.pics[b.dataset.p] || atGate, true, +b.dataset.g); } else if (a === 'to') { const r = D.runs.find(r => r.id === b.dataset.id); if (r) pickRun(r, true); else showArea(D.areas.find(q => q.n === b.dataset.id)); }
  else if (a === 'shot') openShot(+b.dataset.i); else if (a === 'spot') { goTo({ x: +b.dataset.x, z: +b.dataset.z, d: Math.min(view.d, 600) }); pickPoint(+b.dataset.x, +b.dataset.z); }
});

/* ---------- photos, full screen: tap the sides or swipe for the next ---------- */
let at = 0, sx = null;
function openShot(i) {
  at = (i + shown.length) % shown.length; const p = shown[at], s = $('shot'); s.querySelector('img').src = srcOf(p); s.querySelector('img').alt = p.t || '';
  const cap = [esc(p.t || (p.blob ? new Date(p.when).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '')), p.by && `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.by)}</a>`, p.lic && (/^http/.test(p.lu) ? `<a href="${esc(p.lu)}" target="_blank" rel="noopener">${esc(p.lic)}</a>` : esc(p.lic)), shown.length > 1 && `${at + 1}/${shown.length}`];
  s.querySelector('span').innerHTML = cap.filter(Boolean).join(' · '); $('shot-del').hidden = !p.blob; $('shot-del').textContent = 'Delete'; s.hidden = false;
}
const closeShot = () => { $('shot').hidden = true; };
$('shot').addEventListener('pointerdown', e => { sx = e.clientX; });
$('shot').addEventListener('click', e => {
  if (e.target.closest('a')) return; if (e.target.closest('#shot-del')) return dropMine(e.target.closest('#shot-del')); if (e.target.closest('button') || shown.length < 2 && !e.target.closest('span')) return closeShot();
  const d = e.clientX - (sx ?? e.clientX); openShot(at + (Math.abs(d) > 40 ? (d < 0 ? 1 : -1) : e.clientX < W / 3 ? -1 : 1));
});

/* ---------- my photos: kept on this phone only, on a run or at a spot ---------- */
const mine = new Map(), here = []; let db = null, snapFor = null;
const openDb = () => db ||= new Promise((ok, no) => { const r = indexedDB.open('alta3d-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, f) => { const st = (await openDb()).transaction('photos', mode).objectStore('photos'), q = f(st); return new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); };
const keep = p => { if (p.at) here.unshift(p); else mine.set(p.run, [p, ...(mine.get(p.run) || [])]); };
const relabel = () => { buildLabels(); layout(); moveLabels(); touch(); };
async function loadMine() { try { const l = await tx('readonly', s => s.getAll()); l.forEach(keep); if (l.length) relabel(); } catch { /* private window: photos last until it closes */ } }
$('snap').onchange = async e => {
  const f = e.target.files[0], to = snapFor; e.target.value = ''; if (!f || !to) return;
  try {
    const b = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const p = { ...(to.at ? { at: to.at } : { run: to.id }), blob: await new Promise(ok => c.toBlob(ok, 'image/jpeg', .82)), when: Date.now() };
    try { p.id = await tx('readwrite', s => s.add({ ...p })); navigator.storage?.persist?.(); } catch { p.id = -Date.now(); /* kept until the page closes */ }
    keep(p); relabel(); if (snapFor !== to) return;      // they've moved on
    const r = D.runs.find(q => q.id === to.id), pl = D.pics.find(q => q.at && q.n === to.id); if (to.at) pickPlace(p); else if (r) pickRun(r, false, true); else if (pl) pickPlace(pl);
  } catch (err) { console.error(err); note('Photo didn’t save'); }
};
async function dropMine(b) {
  if (b.textContent !== 'Delete?') { b.textContent = 'Delete?'; return; }
  const p = shown[at]; try { await tx('readwrite', s => s.delete(p.id)); } catch { /* never saved */ }
  if (p.at) here.splice(here.indexOf(p), 1); else mine.set(p.run, mine.get(p.run).filter(q => q !== p)); closeShot(); relabel(); clearPick();
}

/* ---------- layers ---------- */
const CHIPS = [['cliff', 'Cliffs', '#d3180f'], ['below', 'Above a cliff', '#ff8a10'], ['stuck', 'No way down', '#e000c0'], ['slope', 'Slope', '#ffcf00'], ['runs', 'Runs', '#1f6bff'], ['trees', 'Trees', '#2c7a55'], ['topo', 'Contours', '#8a5a2a'], ['photo', 'Photo', '#9fb4c8']];
function chips() {
  $('chips').innerHTML = CHIPS.map(([k, n, c]) => `<button data-k="${k}" aria-pressed="${!!S.on[k]}" style="--k:${c}"><i></i>${n}</button>`).join('');
  document.querySelector('.slope-key')?.remove(); if (S.on.slope) $('chips').insertAdjacentHTML('beforebegin', `<div class="slope-key" aria-label="Slope">${[['27', '#f2e600'], ['30', '#ff9900'], ['35', '#ff2200'], ['40', '#b0008a'], ['45', '#5a00a0'], ['50°+', '#141414']].map(([t, c]) => `<span style="background:${c}">${t}${t.endsWith('+') ? '' : '°'}</span>`).join('')}</div>`);
}
$('chips').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; const k = b.dataset.k; S.on[k] = !S.on[k]; if (k === 'photo' && S.on.photo) photoGround(); store.set('on', S.on); b.setAttribute('aria-pressed', S.on[k]); if (k === 'slope') { const x = $('chips').scrollLeft; chips(); $('chips').scrollLeft = x; } layout(); moveLabels(); touch(); };
let photoAsked = false; function photoGround() { if (photoAsked) return; photoAsked = true; bitmap(DATA + 'photo.webp').then(b => { S.setPhoto(b); touch(); }).catch(() => { photoAsked = false; S.on.photo = false; chips(); touch(); }); }

/* ---------- find ---------- */
let filt = 'all';
const FILT = [['all', 'All'], ['off', 'Not on the trail map'], ['steep', '45°+'], ['pic', 'Photos'], ['lift', 'Lifts'], ['peak', 'Peaks']];
function findList() {
  const q = $('find-q').value.trim().toLowerCase(), seen = new Set(), rows = [];
  if (!['lift', 'peak'].includes(filt)) for (const r of D.runs) { if (!r.n || seen.has(r.n) || filt === 'off' && !r.off || filt === 'steep' && r.max < 45 || filt === 'pic' && !picsOf(r.id).length) continue; seen.add(r.n); rows.push([r.n, `<button data-r="${D.runs.indexOf(r)}">${sign(r.d)}<span>${esc(r.n)}</span>${r.off ? '<span class="new">Off map</span>' : ''}<small>${r.max}°</small></button>`]); }
  if (filt === 'all' || filt === 'pic') D.pics.forEach((p, i) => { if (p.at) rows.push([p.n, `<button data-c="pic" data-i="${i}"><span class="k cam">${I.cam}</span><span>${esc(p.n)}</span></button>`]); });
  if (filt === 'all') D.areas.forEach((a, i) => rows.push([a.n, `<button data-c="area" data-i="${i}">${sign(a.d)}<span>${esc(a.n)}</span><small>Area</small></button>`]));
  if (filt === 'all' || filt === 'lift') D.lifts.forEach((l, i) => { if (l.alta && l.n) rows.push([l.n, `<button data-c="lift" data-i="${i}"><span class="k">↑</span><span>${esc(l.n)}</span><small>Lift</small></button>`]); });
  if (filt === 'all' || filt === 'peak') D.spots.forEach((s, i) => rows.push([s.n, `<button data-c="spot" data-i="${i}"><span class="k">▲</span><span>${esc(s.n)}</span><small>${s.ft ? num(s.ft) + ' ft' : ''}</small></button>`]));
  $('find-f').innerHTML = FILT.map(([k, n]) => `<button data-f="${k}" aria-pressed="${k === filt}">${n}</button>`).join('');
  $('find-list').innerHTML = rows.filter(r => r[0].toLowerCase().replace(/[^a-z0-9 ]/g, '').includes(q.replace(/[^a-z0-9 ]/g, ''))).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).map(r => r[1]).join('') || '<button disabled><span class="k">–</span><span>Nothing found</span></button>';
}
const closeFind = () => { $('find').hidden = true; $('find-btn').focus(); };
$('find-btn').onclick = () => { if (!D) return; $('find').hidden = false; findList(); if (matchMedia('(pointer: fine)').matches) $('find-q').focus(); };
$('find-close').onclick = closeFind; $('find-q').oninput = findList; $('find-f').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { filt = b.dataset.f; findList(); $('find-list').scrollTop = 0; } };
$('find-list').onclick = e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; closeFind(); if (b.dataset.r) return pickRun(D.runs[b.dataset.r], true);
  const i = +b.dataset.i; clearPick();
  if (b.dataset.c === 'pic') { const p = D.pics[i]; pickPlace(p, true); if (!p.gates) goTo({ x: p.at[0], z: p.at[1], d: 420, tilt: 30 }); } else if (b.dataset.c === 'spot') { const s = D.spots[i]; goTo({ x: s.c[0], z: s.c[1], d: 900, tilt: 28 }); } else if (b.dataset.c === 'area') showArea(D.areas[i]); else { const l = D.lifts[i], a = l.p[0], z = l.p.at(-1); goTo({ x: (a[0] + z[0]) / 2, z: (a[1] + z[1]) / 2, d: Math.max(500, Math.hypot(a[0] - z[0], a[1] - z[1]) * 1.6), tilt: 32 }); }
};

/* ---------- where I am ---------- */
function utm(lon, lat) {   // WGS84 to UTM 12N, metres
  const a = 6378137, f = 1 / 298.257223563, k = .9996, e2 = f * (2 - f), p = lat * RAD, l = (lon + 111) * RAD, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p) ** 2, ep = e2 / (1 - e2), C = ep * c * c, A = l * c, N = a / Math.sqrt(1 - e2 * s * s);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p) - 35 * e2 ** 3 / 3072 * Math.sin(6 * p));
  return [500000 + k * N * (A + (1 - t + C) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * C - 58 * ep) * A ** 5 / 120), k * (M + N * Math.tan(p) * (A * A / 2 + (5 - t + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * t + t * t + 600 * C - 330 * ep) * A ** 6 / 720))];
}
let watch = null, tracking = false;
function follow(on) { if (tracking === on) return; tracking = on; $('me').setAttribute('aria-pressed', on); }
function onFix(p) {
  const [e, n] = utm(p.coords.longitude, p.coords.latitude), x = e - A3.E0, z = A3.N1 - n, first = !gps;
  if (x < 0 || z < 0 || x > A3.W || z > A3.H) { follow(false); note('Not at Alta'); navigator.geolocation.clearWatch(watch); watch = null; gps = null; return; }
  gps = { x, z, p: spot(x, z, 1) }; if (tracking) { goTo({ x, z, ...(first ? { d: Math.min(view.d, 420), tilt: 40 } : {}) }, first ? 1300 : 700); snapFor = { at: [x, z] }; $('card').innerHTML = pointHtml(x, z, 'You'); $('card').hidden = false; picked = null; S.pick = null; tapPt = null; }
  touch();
}
function note(t) { const c = $('card'); c.innerHTML = head(t); c.hidden = false; }
$('me').onclick = () => {
  if (tracking) return follow(false); if (!navigator.geolocation) return note('No location'); follow(true);
  if (watch == null) watch = navigator.geolocation.watchPosition(onFix, () => { follow(false); watch = null; note('Location is off'); }, { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 }); else if (gps) { goTo({ x: gps.x, z: gps.z, d: Math.min(view.d, 420) }); snapFor = { at: [gps.x, gps.z] }; $('card').innerHTML = pointHtml(gps.x, gps.z, 'You'); $('card').hidden = false; }
};
document.querySelectorAll('.a3-find [data-icon="close"], .a3-shot [data-icon="close"]').forEach(i => { if (!i.innerHTML) i.innerHTML = I.close; });
