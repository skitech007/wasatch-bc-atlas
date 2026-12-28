/* Alta in 3D: fetches and unpacks the terrain (tiles/alta3d/, made by tools/alta3d_pack.py) off the main thread.
 * The ground is 1 m, 16 bit, 5 cm a step; every metre is stored as its miss from a plane through three
 * neighbours already read. Out go a 2 m height grid for the mesh and taps, and 1 m normals for the light. */
'use strict';
const W = 4800, H = 4480, W2 = W / 2, H2 = H / 2;

let total = 0, got = 0;
async function load(url, size) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  if (!r.body) { got += size; postMessage({ progress: got / total }); return r.arrayBuffer(); }
  const parts = []; let n = 0;
  for (const rd = r.body.getReader(); ;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); n += value.length; got += value.length;
    postMessage({ progress: Math.min(1, got / total) });
  }
  const b = new Uint8Array(n); let o = 0;
  for (const p of parts) { b.set(p, o); o += p.length; }
  return b.buffer;
}
const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

function ground(first, z) {
  // z: one zigzag byte a cell, then the values that didn't fit a byte
  const n = W * H, h = new Uint16Array(n), big = new DataView(z.buffer, n);
  let e = 0;
  const miss = i => { let v = z[i]; if (v === 255) { v = big.getUint16(e, true); e += 2; } return v & 1 ? -((v + 1) >> 1) : v >> 1; };
  miss(0); h[0] = first;
  for (let c = 1; c < W; c++) h[c] = h[c - 1] + miss(c);
  for (let r = 1, i = W; r < H; r++) {
    h[i] = h[i - W] + miss(i); i++;
    for (let c = 1; c < W; c++, i++) h[i] = h[i - 1] + h[i - W] - h[i - W - 1] + miss(i);
  }
  return h;
}

self.onmessage = async ({ data: { base, sizes, max } }) => {
  try {
    total = sizes.ground + sizes.over + sizes.trees + sizes.ring;
    const [gb, ob, tb, rb] = await Promise.all([load(base + 'ground.bin', sizes.ground), load(base + 'over.bin', sizes.over), load(base + 'trees.bin', sizes.trees), load(base + 'ring.bin', sizes.ring)]);
    const [gz, over, trees, ring] = await Promise.all([inflate(new Uint8Array(gb, 8)), inflate(ob), inflate(tb), inflate(rb)]);
    const h = ground(new DataView(gb).getUint32(0, true), gz);

    // 2 m heights
    const h2 = new Uint16Array(W2 * H2);
    for (let r = 0, o = 0; r < H2; r++) for (let c = 0; c < W2; c++, o++) { const i = 2 * r * W + 2 * c; h2[o] = (h[i] + h[i + 1] + h[i + W] + h[i + W + 1] + 2) >> 2; }

    // normals (east, south) as bytes; every second metre on a graphics chip that can't take 4800 across
    const st = max >= W ? 1 : 2, nw = W / st, nh = H / st, nrm = new Uint8Array(nw * nh * 2);
    const k = 0.05 / 8;                                          // Horn's sums over 8 m, 5 cm a step
    for (let r = 0, o = 0; r < nh; r++) {
      const y = Math.min(H - 2, Math.max(1, r * st));
      for (let c = 0; c < nw; c++, o += 2) {
        const x = Math.min(W - 2, Math.max(1, c * st)), i = y * W + x;
        const a = h[i - W - 1], b = h[i - W], d = h[i - W + 1], f = h[i - 1], g = h[i + 1], p = h[i + W - 1], q = h[i + W], s = h[i + W + 1];
        const gx = ((d + 2 * g + s) - (a + 2 * f + p)) * k, gz_ = ((p + 2 * q + s) - (a + 2 * b + d)) * k, l = 127 / Math.sqrt(1 + gx * gx + gz_ * gz_);
        nrm[o] = 128.5 - gx * l; nrm[o + 1] = 128.5 - gz_ * l;
      }
    }

    // 2 m layers: cliff height (2 ft a step), below a cliff (row by row differences), way down
    const n = W2 * H2, cliff = over.slice(0, n), below = over.slice(n, 2 * n), way = over.slice(2 * n, 3 * n);
    for (let r = 0, i = 0; r < H2; r++) { let v = 0; for (let c = 0; c < W2; c++, i++) below[i] = v = (v + below[i]) & 255; }

    // lowest and highest ground in each 40 m square, for what's in view
    const lo = new Uint16Array(120 * 112).fill(65535), hi = new Uint16Array(120 * 112);
    for (let r = 0, i = 0; r < H2; r++) for (let c = 0; c < W2; c++, i++) { const q = ((r / 20) | 0) * 120 + ((c / 20) | 0), v = h2[i]; if (v < lo[q]) lo[q] = v; if (v > hi[q]) hi[q] = v; }

    const out = { h2, nrm, nw, nh, cliff, below, way, trees, ring, lo, hi };
    postMessage(out, [h2.buffer, nrm.buffer, cliff.buffer, below.buffer, way.buffer, trees.buffer, ring.buffer, lo.buffer, hi.buffer]);
  } catch (e) {
    postMessage({ error: String(e && e.message || e) });
  }
};
