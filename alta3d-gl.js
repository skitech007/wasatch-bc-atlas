/* Alta in 3D: the drawing (WebGL 2, no library).
 * World: x metres east, z metres south from UTM 12N 444700 E, 4494480 N; y metres above 2470 m.
 * Ground mesh: squares of 320 m split down to 40 m near the eye, heights read from a 2 m texture, light
 * from 1 m normals. Trees are the real ones (lidar), thinned with distance. True scale, not stretched. */
'use strict';
const A3 = {
  W: 4800, H: 4480, Z0: 2470, HQ: 0.05, E0: 444700, N1: 4494480,
  RING: { x: -8700, z: -6920, w: 22400, h: 20160, n: 320, m: 288 },
};

/* ---------- small matrix kit (column major) ---------- */
const M4 = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
  persp(fov, asp, n, f, up = 0) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[9] = -up; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
  look(e, t) {
    let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2]; let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = zz, xz = -zx; l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;           // up is (0,1,0)
    const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
    return new Float32Array([xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
  },
};

const GLSL_HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
uniform mat4 uVP; uniform vec3 uEye;
const vec2 AREA = vec2(4800., 4480.);
const vec3 SUN = vec3(.7501, .5878, -.3031);`;
const GLSL_H = `
uniform usampler2D uH;
float hAt(vec2 p) {
  vec2 q = clamp(p * .5 - .5, vec2(0.), vec2(2398.99, 2238.99)); ivec2 i = ivec2(q); vec2 f = q - vec2(i);
  float a = float(texelFetch(uH, i, 0).r), b = float(texelFetch(uH, i + ivec2(1, 0), 0).r), c = float(texelFetch(uH, i + ivec2(0, 1), 0).r), d = float(texelFetch(uH, i + ivec2(1, 1), 0).r);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * .05;
}`;
const GLSL_AIR = `
vec3 airCol(vec3 dir) { float t = clamp(dir.y * 2.2 + .12, 0., 1.); return mix(vec3(.80, .88, .955), vec3(.30, .52, .82), pow(t, .75)); }
vec3 air(vec3 c, vec3 p) { vec3 v = p - uEye; float d = length(v); return mix(c, vec3(.78, .865, .95), 1. - exp(-pow(d / 15000., 1.5))); }
float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec3 lit(vec3 alb, float dif, float sun, float sky) { vec3 c = alb * (vec3(1.12, 1.03, .90) * dif * sun + vec3(.40, .52, .74) * (.25 + .75 * sky)); return 1. - exp(-c * 1.55); }`;

const SHADERS = {
  ground: [`${GLSL_HEAD}${GLSL_H}
layout(location=0) in vec3 aG; layout(location=1) in vec3 aT; out vec3 vP;
void main() { vec2 p = min(aT.xy + aG.xy * aT.z, AREA); float y = hAt(p) - aG.z * (aT.z * .09 + 2.); vP = vec3(p.x, y, p.y); gl_Position = uVP * vec4(vP, 1.); }`,
  `${GLSL_HEAD}${GLSL_AIR}
in vec3 vP; out vec4 o;
uniform sampler2D uN, uL, uO, uPic;
uniform float uCliff, uBelow, uStuck, uSlope, uTopo, uPhoto, uTrees, uFocus;
vec3 slopeCol(float s) { return s < 27. ? vec3(-1.) : s < 30. ? vec3(.95, .90, 0.) : s < 35. ? vec3(1., .6, 0.) : s < 40. ? vec3(1., .13, 0.) : s < 45. ? vec3(.69, 0., .54) : s < 50. ? vec3(.35, 0., .63) : vec3(.08); }
void main() {
  vec2 uv = vP.xz / AREA; vec3 v = vP - uEye; float d = length(v);
  vec2 nn = (texture(uN, uv).rg * 255. - 128.) / 127.; vec3 n = vec3(nn.x, sqrt(max(.02, 1. - dot(nn, nn))), nn.y);
  vec4 L = texture(uL, uv), O = texture(uO, uv);
  float slope = degrees(acos(clamp(n.y, 0., 1.))), near = 1. - smoothstep(250., 1400., d);
  float g1 = noise(vP.xz * .9), g2 = noise(vec2(vP.x + vP.z * .7, vP.y * 2.2) * .55), g3 = noise(vP.xz * .06);
  // snow, wind-textured close up; rock where it's too steep to hold any
  vec2 w1 = vP.xz * vec2(.16, .34), w2 = vP.xz * vec2(1.1, 2.3); float by = 1. - smoothstep(60., 320., d);
  vec3 q = normalize(n + near * .22 * vec3(noise(w1) - .5, 0., noise(w1.yx + 9.) - .5) + by * .16 * vec3(noise(w2) - .5, 0., noise(w2.yx + 4.) - .5));
  float dif = max(0., dot(q, SUN));
  vec3 snow = lit(vec3(.95, .975, 1.), dif, L.g, L.r);
  float rk = smoothstep(47., 58., slope + (g2 - .5) * 16. * near + (g3 - .5) * 6.); rk = max(rk, smoothstep(2., 9., O.r * 255.) * smoothstep(42., 54., slope) * .85);
  vec3 stone = mix(vec3(.30, .285, .28), vec3(.50, .465, .43), g2) * (.72 + .5 * g1);
  vec3 c = mix(snow, lit(stone, max(0., dot(n, SUN)), L.g, L.r), rk);
  // forest too far away to draw tree by tree
  float px = d * .0016, sp = mix(smoothstep(.38, .62, noise(vP.xz * .30) * .6 + noise(vP.zx * .13 + 5.) * .4), .55, smoothstep(1.2, 4., px));
  float far = mix(.06, .72, smoothstep(900., 3600., d)) * uTrees;
  c = mix(c, lit(vec3(.10, .17, .145), dif * .7 + .15, L.g, .9), smoothstep(.05, 1., L.b) * sp * 1.35 * far * (1. - uPhoto));
  if (uPhoto > .5) c = texture(uPic, uv).rgb * (.82 + .36 * dif);
  c = mix(c, vec3(dot(c, vec3(.33))), uFocus * .5);
  if (uSlope > .5) { vec3 s = slopeCol(slope); if (s.x >= 0.) c = mix(c, s * (.55 + .6 * dot(c, vec3(.33))), .58); }
  float cl = O.r * 255., cm = smoothstep(1., 3.6, cl), hold = mix(.52, 1., smoothstep(70., 480., d));   // lighter up close, so the rock shows
  // above a cliff: orange, striped close up
  float st = mix(1., smoothstep(.30, .42, abs(fract((vP.x + vP.z) * .11) - .5) * 2.) , near * .55);
  c = mix(c, vec3(1., .52, .05) * (.45 + .6 * dot(c, vec3(.33))), smoothstep(.12, .62, O.g) * .66 * hold * st * uBelow * (1. - cm));
  c = mix(c, vec3(.93, 0., .80) * (.5 + .55 * dot(c, vec3(.33))), smoothstep(.3, .7, O.b) * .62 * hold * uStuck);
  c = mix(c, mix(vec3(1., .16, .10), vec3(.62, 0., .05), smoothstep(8., 60., cl)) * (.5 + .75 * dot(c, vec3(.33))), cm * .74 * hold * uCliff);
  if (uTopo > .5) {
    float ft = (vP.y + 2470.) * 3.28084, w = fwidth(ft);
    float a = abs(fract(ft / 40. - .5) - .5) * 40. / w, b = abs(fract(ft / 200. - .5) - .5) * 200. / w;
    c = mix(c, vec3(.36, .20, .06), max((1. - smoothstep(.4, 1.3, a)) * .42 * (1. - smoothstep(9., 22., w)), (1. - smoothstep(.7, 1.9, b)) * .72 * (1. - smoothstep(50., 110., w))));
  }
  o = vec4(air(c, vP), 1.);
}`],
  ring: [`${GLSL_HEAD}
layout(location=0) in vec3 aP; layout(location=1) in vec3 aNo; out vec3 vP; out vec3 vN;
void main() { vP = aP; vN = aNo; gl_Position = uVP * vec4(aP, 1.); }`,
  `${GLSL_HEAD}${GLSL_AIR}
in vec3 vP; in vec3 vN; out vec4 o; uniform sampler2D uPic; uniform vec4 uR; uniform float uPhoto;
void main() {
  if (vP.x > 0. && vP.x < AREA.x && vP.z > 0. && vP.z < AREA.y) discard;
  vec3 t = texture(uPic, (vP.xz - uR.xy) / uR.zw).rgb, n = normalize(vN); float l = dot(t, vec3(.35, .4, .25)), s = degrees(acos(n.y));
  float dif = max(0., dot(n, SUN)), wood = 1. - smoothstep(.34, .60, l), g = noise(vP.xz * .03);
  vec3 c = mix(lit(vec3(.95, .975, 1.), dif, 1., .8), lit(vec3(.13, .20, .175), dif * .7 + .15, 1., .9), wood * .8);
  c = mix(c, lit(vec3(.40, .375, .36), dif, 1., .8), smoothstep(40., 52., s + g * 10.) * .75);
  o = vec4(air(uPhoto > .5 ? t * (.82 + .36 * dif) : c, vP), 1.);
}`],
  sky: [`${GLSL_HEAD}
layout(location=0) in vec2 aP; out vec3 vD; uniform mat4 uInv;
void main() { vec4 a = uInv * vec4(aP, 1., 1.); vD = a.xyz / a.w - uEye; gl_Position = vec4(aP, .99999, 1.); }`,
  `${GLSL_HEAD}${GLSL_AIR}
in vec3 vD; out vec4 o; void main() { vec3 d = normalize(vD); o = vec4(airCol(d) + pow(max(0., dot(d, SUN)), 220.) * .5, 1.); }`],
  tree: [`${GLSL_HEAD}${GLSL_H}
layout(location=0) in vec3 aV; layout(location=1) in vec3 aNo; layout(location=2) in vec2 aXZ; layout(location=3) in float aHt;
uniform float uFade; out vec3 vP; out vec3 vN; out float vT; out float vR;
void main() {
  vec2 p = aXZ * .1; float h = aHt * .2, y = hAt(p); vec3 b = vec3(p.x, y, p.y);
  float r = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453), d = distance(b, uEye), k = 1. - smoothstep(uFade * .82, uFade, d);
  float w = (.135 * h + .42) * (.85 + .35 * r) * k; h *= mix(.6, 1., k); float a = r * 6.283; mat2 m = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec2 q = m * aV.xz; vP = b + vec3(q.x * w, aV.y * h - .3, q.y * w); vec2 nq = m * aNo.xz; vN = vec3(nq.x, aNo.y, nq.y); vT = aV.y; vR = r;
  gl_Position = uVP * vec4(vP, 1.);
}`,
  `${GLSL_HEAD}${GLSL_AIR}
in vec3 vP; in vec3 vN; in float vT; in float vR; out vec4 o; uniform sampler2D uL; uniform float uFocus;
void main() {
  vec3 n = normalize(vN); float dif = max(0., dot(n, SUN)); vec4 L = texture(uL, vP.xz / AREA);
  vec3 a = mix(vec3(.055, .115, .095), vec3(.12, .20, .15), vR) * (.65 + .6 * vT);
  float s = smoothstep(.42, .60, fract(vT * 3.02 + vR * .2)) * .62 + smoothstep(.86, 1., vT) * .4; a = mix(a, vec3(.88, .93, .99), clamp(s * (.55 + .5 * vR), 0., .85));
  vec3 c = lit(a, dif * .85 + .1, mix(.35, 1., L.g), .75); c = mix(c, vec3(dot(c, vec3(.33))), uFocus * .5);
  o = vec4(air(c, vP), 1.);
}`],
  solid: [`${GLSL_HEAD}
layout(location=0) in vec3 aP; layout(location=1) in vec3 aNo; layout(location=2) in vec3 aC; out vec3 vP; out vec3 vN; out vec3 vC;
void main() { vP = aP; vN = aNo; vC = aC; gl_Position = uVP * vec4(aP, 1.); }`,
  `${GLSL_HEAD}${GLSL_AIR}
in vec3 vP; in vec3 vN; in vec3 vC; out vec4 o;
void main() { vec3 n = normalize(vN); float win = step(.5, 1. - n.y) * step(.55, fract(vP.y / 3.)) * step(.5, fract((vP.x + vP.z) / 2.6)); vec3 a = mix(vC, vec3(.16, .2, .26), win * .7); o = vec4(air(lit(a, max(0., dot(n, SUN)), 1., .8), vP), 1.); }`],
  // Lines a set number of pixels wide. Each point slides toward the eye, which leaves it where it is on
  // screen but in front of the trees it runs through; a ridge still hides it.
  line: [`${GLSL_HEAD}
layout(location=0) in vec2 aQ; layout(location=1) in vec3 aA; layout(location=2) in vec3 aB; layout(location=3) in vec4 aCol; layout(location=4) in vec4 aS; layout(location=5) in vec2 aD;
uniform vec2 uRes; uniform float uPx, uCase, uLift; out vec4 vC; out float vD; flat out float vDash; out float vE;
vec3 pull(vec3 p) { vec3 v = uEye - p; float d = length(v); return p + v / d * min(uLift, d * .3); }
void main() {
  float d = distance(uEye, (aA + aB) * .5); vec4 a = uVP * vec4(pull(aA), 1.), b = uVP * vec4(pull(aB), 1.); const float N = .6;
  if (a.w < N && b.w < N) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (a.w < N) a = mix(a, b, (N - a.w) / (b.w - a.w)); if (b.w < N) b = mix(b, a, (N - b.w) / (a.w - b.w));
  vec2 s = (b.xy / b.w - a.xy / a.w) * uRes; float l = length(s); s = l > 1e-4 ? s / l : vec2(1., 0.); vec2 n = vec2(-s.y, s.x);
  float w = (aS.x * 255. * .1 * clamp(1500. / d, .62, 1.5) + uCase) * uPx; vec4 p = aQ.x < .5 ? a : b;
  p.xy += (n * aQ.y + s * (aQ.x * 2. - 1.) * .45) * w / uRes * p.w; gl_Position = p;
  vC = aCol; vD = mix(aD.x, aD.y, aQ.x); vDash = aS.y * 255.; vE = d;
}`,
  `${GLSL_HEAD}
in vec4 vC; in float vD; flat in float vDash; in float vE; out vec4 o; uniform vec4 uTint;
void main() { if (vDash > .5) { float k = max(vDash, vE * .012); if (fract(vD / k) > .58) discard; } o = mix(vC, vec4(uTint.rgb, vC.a), uTint.a); }`],
};

class Scene {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl');
    this.c = canvas; this.gl = gl; this.P = {};
    for (const [k, [v, f]] of Object.entries(SHADERS)) this.P[k] = this.program(v, f, k);
    this.on = { cliff: true, below: true, stuck: true, slope: false, topo: false, trees: true, runs: true, photo: false };
    this.max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.enable(gl.DEPTH_TEST);
  }
  program(vs, fs, name) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(p, sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getShaderInfoLog(sh)}`); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  }
  tex(w, h, internal, format, type, data, { mip = true, nearest = false } = {}) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (data instanceof ImageBitmap) gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, type, data); else gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mip && !nearest) { gl.generateMipmap(gl.TEXTURE_2D); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4); }
    return t;
  }
  vbo(data, target) { const gl = this.gl, b = gl.createBuffer(); gl.bindBuffer(target || gl.ARRAY_BUFFER, b); gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; }
  attr(loc, n, type, norm, stride, off, div = 0) { const gl = this.gl; gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, norm, stride, off); gl.vertexAttribDivisor(loc, div); }

  /* ---------- the ground, trees and mountains around, from the loader ---------- */
  setTerrain(d, light, ringPic) {
    const gl = this.gl; this.h2 = d.h2; this.lo = d.lo; this.hi = d.hi;
    this.tH = this.tex(2400, 2240, gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, d.h2, { nearest: true });
    this.tN = this.tex(d.nw, d.nh, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, d.nrm);
    const n = d.cliff.length, o = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { o[i * 4] = d.cliff[i]; o[i * 4 + 1] = d.below[i]; o[i * 4 + 2] = (d.way[i] & 15) === 9 ? 255 : 0; o[i * 4 + 3] = 255; }
    this.tO = this.tex(2400, 2240, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, o);
    this.tL = this.tex(0, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, light);
    this.tR = this.tex(0, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, ringPic);
    this.tPic = this.tex(1, 1, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([230, 236, 245]), { mip: false });

    // one 32 x 32 square with a skirt that hides the seams between sizes
    const N = 32, v = [], ix = [], id = (x, y) => y * (N + 1) + x;
    for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) v.push(x / N, y / N, 0);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) ix.push(id(x, y), id(x, y + 1), id(x + 1, y), id(x + 1, y), id(x, y + 1), id(x + 1, y + 1));
    const rim = []; for (let i = 0; i < N; i++) rim.push([i, 0]); for (let i = 0; i < N; i++) rim.push([N, i]); for (let i = N; i > 0; i--) rim.push([i, N]); for (let i = N; i > 0; i--) rim.push([0, i]);
    const base = v.length / 3; rim.forEach(([x, y]) => v.push(x / N, y / N, 1));
    rim.forEach(([x, y], i) => { const j = (i + 1) % rim.length, a = id(x, y), b = id(...rim[j]); ix.push(a, b, base + i, b, base + j, base + i); });
    this.gN = ix.length; this.vaG = gl.createVertexArray(); gl.bindVertexArray(this.vaG);
    this.vbo(new Float32Array(v)); this.attr(0, 3, gl.FLOAT, false, 0, 0);
    this.bT = gl.createBuffer(); this.tiles = new Float32Array(3 * 2400); gl.bindBuffer(gl.ARRAY_BUFFER, this.bT); gl.bufferData(gl.ARRAY_BUFFER, this.tiles.byteLength, gl.DYNAMIC_DRAW); this.attr(1, 3, gl.FLOAT, false, 0, 0, 1);
    this.vbo(new Uint16Array(ix), gl.ELEMENT_ARRAY_BUFFER);

    // trees
    const SQ = 840, cnt = new Uint16Array(d.trees.buffer, 0, SQ); let T = 0; this.sq = [];
    for (let i = 0; i < SQ; i++) { this.sq.push([T, cnt[i]]); T += cnt[i]; }
    const px = new Uint16Array(d.trees.buffer, SQ * 2, T), pz = new Uint16Array(d.trees.buffer, SQ * 2 + T * 2, T), ph = new Uint8Array(d.trees.buffer, SQ * 2 + T * 4, T);
    const inst = new Uint8Array(T * 6), dv = new DataView(inst.buffer); for (let i = 0; i < T; i++) { dv.setUint16(i * 6, px[i], true); dv.setUint16(i * 6 + 2, pz[i], true); dv.setUint8(i * 6 + 4, ph[i]); }
    this.bTree = this.vbo(inst); this.nTrees = T;
    const cone = tiers => { const o = []; for (const [y0, y1, r, k] of tiers) for (let i = 0; i < k; i++) { const a = i / k * 6.2832, b = (i + 1) / k * 6.2832, m = (a + b) / 2, up = r / (y1 - y0) * .16; const nm = x => { const l = Math.hypot(1, up); return [Math.cos(x) / l, up / l, Math.sin(x) / l]; }; o.push(Math.cos(a) * r, y0, Math.sin(a) * r, ...nm(a), 0, y1, 0, ...nm(m), Math.cos(b) * r, y0, Math.sin(b) * r, ...nm(b)); } return new Float32Array(o); };
    this.cones = [cone([[.04, .52, 1, 7], [.30, .78, .76, 7], [.56, 1, .5, 6]]), cone([[.04, .66, 1, 5], [.42, 1, .64, 4]]), cone([[.02, 1, .92, 4]])].map(g => {
      const va = gl.createVertexArray(); gl.bindVertexArray(va); this.vbo(g); this.attr(0, 3, gl.FLOAT, false, 24, 0); this.attr(1, 3, gl.FLOAT, false, 24, 12);
      return { va, n: g.length / 6 };
    });

    // the mountains around: a plain mesh with the aerial photo's light and dark
    const R = A3.RING, rh = new Uint16Array(d.ring.buffer, 0, R.n * R.m), sx = R.w / R.n, sz = R.h / R.m, rv = new Float32Array(R.n * R.m * 6), y = (i, j) => rh[Math.min(R.m - 1, Math.max(0, j)) * R.n + Math.min(R.n - 1, Math.max(0, i))] / 4 - A3.Z0;
    for (let j = 0, o = 0; j < R.m; j++) for (let i = 0; i < R.n; i++, o += 6) { const gx = (y(i + 1, j) - y(i - 1, j)) / (2 * sx), gz = (y(i, j + 1) - y(i, j - 1)) / (2 * sz), l = Math.hypot(gx, 1, gz); rv.set([R.x + (i + .5) * sx, y(i, j), R.z + (j + .5) * sz, -gx / l, 1 / l, -gz / l], o); }
    const ri = new Uint32Array((R.n - 1) * (R.m - 1) * 6); for (let j = 0, o = 0; j < R.m - 1; j++) for (let i = 0; i < R.n - 1; i++, o += 6) { const a = j * R.n + i; ri.set([a, a + R.n, a + 1, a + 1, a + R.n, a + R.n + 1], o); }
    this.vaR = gl.createVertexArray(); gl.bindVertexArray(this.vaR); this.vbo(rv); this.attr(0, 3, gl.FLOAT, false, 24, 0); this.attr(1, 3, gl.FLOAT, false, 24, 12); this.vbo(ri, gl.ELEMENT_ARRAY_BUFFER); this.rN = ri.length;
    this.vaS = gl.createVertexArray(); gl.bindVertexArray(this.vaS); this.vbo(new Float32Array([-1, -1, 3, -1, -1, 3])); this.attr(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null); this.lines = {}; this.ready = true;
  }
  setPhoto(bmp) { const gl = this.gl; this.tPic = this.tex(0, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, bmp); }

  /* ---------- heights on the page side ---------- */
  y(x, z) {
    const q = Math.min(2398.99, Math.max(0, x * .5 - .5)), r = Math.min(2238.99, Math.max(0, z * .5 - .5)), i = q | 0, j = r | 0, f = q - i, g = r - j, o = j * 2400 + i, h = this.h2;
    return ((h[o] * (1 - f) + h[o + 1] * f) * (1 - g) + (h[o + 2400] * (1 - f) + h[o + 2401] * f) * g) * A3.HQ;
  }
  // slope and the way it faces, over `s` metres
  tilt(x, z, s = 4) { const gx = (this.y(x + s, z) - this.y(x - s, z)) / (2 * s), gz = (this.y(x, z + s) - this.y(x, z - s)) / (2 * s); return { deg: Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI, face: (Math.atan2(-gx, gz) * 180 / Math.PI + 360) % 360, gx, gz }; }
  // where a ray meets the ground
  hit(o, d, far = 16000) {
    let t = 0, p = 0;
    for (let i = 0; i < 900 && t < far; i++) {
      const x = o[0] + d[0] * t, y = o[1] + d[1] * t, z = o[2] + d[2] * t;
      if (x < -50 || z < -50 || x > A3.W + 50 || z > A3.H + 50) { if (t > 0 && (d[0] * (x - A3.W / 2) + d[2] * (z - A3.H / 2)) > 0) return null; p = t; t += 25; continue; }
      const dh = y - this.y(x, z);
      if (dh <= 0) { let a = p, b = t; for (let k = 0; k < 18; k++) { const m = (a + b) / 2; if (o[1] + d[1] * m - this.y(o[0] + d[0] * m, o[2] + d[2] * m) > 0) a = m; else b = m; } return [o[0] + d[0] * b, o[1] + d[1] * b, o[2] + d[2] * b, b]; }
      p = t; t += Math.max(1.2, dh * .5);
    }
    return null;
  }
  sees(p, up = 6) { const e = this.eye, dx = p[0] - e[0], dy = p[1] + up - e[1], dz = p[2] - e[2], L = Math.hypot(dx, dy, dz), n = Math.min(90, Math.max(12, L / 25 | 0)); for (let i = 1; i < n; i++) { const t = i / n; if (L * (1 - t) < 25) break; if (e[1] + dy * t < this.y(e[0] + dx * t, e[2] + dz * t) - 1) return false; } return true; }

  /* ---------- lines and buildings ---------- */
  // list: { p: [[x, z] or [x, z, height above ground]], c: [r, g, b], w: tenths of a pixel, dash: metres }
  setLines(key, list) {
    const gl = this.gl; let n = 0; const segs = [];
    for (const l of list) {
      const pts = l.raw ? l.p : this.drape(l.p, l.step || 6, l.up ?? 1.2); l.from = n; let s = 0;
      for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); segs.push([a, b, l, s, s + d]); s += d; n++; }
      l.cnt = n - l.from; l.pts = pts;
    }
    const b = new ArrayBuffer(n * 40), f = new Float32Array(b), u = new Uint8Array(b);
    segs.forEach(([p, q, l, s, e], i) => { f.set(p, i * 10); f.set(q, i * 10 + 3); u.set([...l.c, 255, l.w, l.dash || 0, 0, 0], i * 40 + 24); f[i * 10 + 8] = s; f[i * 10 + 9] = e; });
    const old = this.lines[key]; if (old) { gl.deleteBuffer(old.b); gl.deleteVertexArray(old.va); }
    if (!n) { delete this.lines[key]; return; }
    const va = gl.createVertexArray(); gl.bindVertexArray(va);
    if (!this.bQ) this.bQ = this.vbo(new Float32Array([0, -.5, 1, -.5, 0, .5, 1, .5])); gl.bindBuffer(gl.ARRAY_BUFFER, this.bQ); this.attr(0, 2, gl.FLOAT, false, 0, 0);
    const vb = this.vbo(b); this.attr(1, 3, gl.FLOAT, false, 40, 0, 1); this.attr(2, 3, gl.FLOAT, false, 40, 12, 1); this.attr(3, 4, gl.UNSIGNED_BYTE, true, 40, 24, 1); this.attr(4, 4, gl.UNSIGNED_BYTE, true, 40, 28, 1); this.attr(5, 2, gl.FLOAT, false, 40, 32, 1);
    gl.bindVertexArray(null); this.lines[key] = { va, n, b: vb, list };
  }
  drape(p, step, up) {
    const o = [];
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = i ? 1 : 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; o.push([x, this.y(x, z) + up, z]); } }
    return o;
  }
  setBuildings(list) {
    const gl = this.gl, v = [], tri = (a, b, c, n, col) => { for (const p of [a, b, c]) v.push(...p, ...n, ...col); };
    const wall = [[.42, .31, .23], [.50, .40, .31], [.36, .30, .27]], roof = [.94, .97, 1];
    list.forEach((b, i) => {
      const p = b.p, col = wall[i % 3]; let area = 0; for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; area += p[k][0] * q[1] - q[0] * p[k][1]; }
      const ring = area > 0 ? p : p.slice().reverse(), lo = Math.min(...ring.map(q => this.y(...q))) - 2, hi = Math.max(...ring.map(q => this.y(...q))) * .5 + (lo + 2) * .5 + Math.max(3, b.h);
      for (let k = 0; k < ring.length; k++) { const a = ring[k], c = ring[(k + 1) % ring.length], dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz) || 1, n = [dz / l, 0, -dx / l]; tri([a[0], lo, a[1]], [a[0], hi, a[1]], [c[0], lo, c[1]], n, col); tri([c[0], lo, c[1]], [a[0], hi, a[1]], [c[0], hi, c[1]], n, col); }
      // roof: clip ears
      const idx = ring.map((_, k) => k), cr = (a, b_, c) => (b_[0] - a[0]) * (c[1] - a[1]) - (b_[1] - a[1]) * (c[0] - a[0]);
      for (let guard = 0; idx.length > 2 && guard < 500; guard++) {
        let cut = false;
        for (let k = 0; k < idx.length; k++) {
          const A = ring[idx[(k + idx.length - 1) % idx.length]], B = ring[idx[k]], C = ring[idx[(k + 1) % idx.length]];
          if (cr(A, B, C) <= 0 && idx.length > 3) continue;
          if (idx.some(j => { const q = ring[j]; return q !== A && q !== B && q !== C && cr(A, B, q) > 0 && cr(B, C, q) > 0 && cr(C, A, q) > 0; })) continue;
          tri([A[0], hi, A[1]], [C[0], hi, C[1]], [B[0], hi, B[1]], [0, 1, 0], roof); idx.splice(k, 1); cut = true; break;
        }
        if (!cut) break;
      }
    });
    this.vaB = gl.createVertexArray(); gl.bindVertexArray(this.vaB); this.vbo(new Float32Array(v)); this.attr(0, 3, gl.FLOAT, false, 36, 0); this.attr(1, 3, gl.FLOAT, false, 36, 12); this.attr(2, 3, gl.FLOAT, false, 36, 24); gl.bindVertexArray(null); this.bN = v.length / 9;
  }

  /* ---------- a frame ---------- */
  // `up`: how far the middle of the picture is raised, as a share of half the height (a card covers the bottom)
  camera(eye, at, w, h, up = 0, fov = .82) {
    const d = Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]), agl = Math.max(2, eye[1] - this.y(eye[0], eye[2]));
    this.eye = eye; this.fov = fov; this.up = up; this.size = [w, h];
    this.vp = M4.mul(M4.persp(fov, w / h, Math.max(.6, Math.min(30, agl * .12, d * .1)), 34000, up), M4.look(eye, at));
    // the ray through a screen point needs the camera's axes
    const f = [(at[0] - eye[0]) / d, (at[1] - eye[1]) / d, (at[2] - eye[2]) / d], rl = Math.hypot(f[0], f[2]) || 1, r = [-f[2] / rl, 0, f[0] / rl];
    this.ax = { f, r, u: [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]] };
  }
  ray(px, py) { const { f, r, u } = this.ax, [w, h] = this.size, t = Math.tan(this.fov / 2), a = (px / w * 2 - 1) * t * w / h, b = (1 - py / h * 2 - this.up) * t, d = [0, 1, 2].map(i => f[i] + r[i] * a + u[i] * b), l = Math.hypot(...d); return d.map(x => x / l); }
  project(p) { const m = this.vp, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; if (w < .5) return null; return [((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w + 1) / 2 * this.size[0], (1 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) / 2 * this.size[1], w]; }
  planes() { const m = this.vp, o = []; for (const [i, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) o.push([m[3] + s * m[i], m[7] + s * m[4 + i], m[11] + s * m[8 + i], m[15] + s * m[12 + i]]); return o; }
  inView(pl, x0, y0, z0, x1, y1, z1) { for (const p of pl) if (p[0] * (p[0] > 0 ? x1 : x0) + p[1] * (p[1] > 0 ? y1 : y0) + p[2] * (p[2] > 0 ? z1 : z0) + p[3] < 0) return false; return true; }
  span(x, z, s) { let lo = 65535, hi = 0; const a = x / 40, b = z / 40, k = s / 40; for (let j = b; j < b + k && j < 112; j++) for (let i = a; i < a + k && i < 120; i++) { const q = j * 120 + i; if (this.lo[q] < lo) lo = this.lo[q]; if (this.hi[q] > hi) hi = this.hi[q]; } return [lo * A3.HQ, hi * A3.HQ]; }
  draw(pw, ph, { coarse = 1 } = {}) {
    const gl = this.gl, { P, on, eye } = this, pl = this.planes(); gl.viewport(0, 0, pw, ph);
    const use = p => { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.uVP, false, this.vp); gl.uniform3fv(p.u.uEye, eye); return p.u; };
    const bind = (u, i, t) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u, i); };
    gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);

    // ground squares in view, split while they're near
    let n = 0; const T = this.tiles, split = 1.9 / coarse;
    const add = (x, z, s) => {
      if (x >= A3.W || z >= A3.H) return;
      const [lo, hi] = this.span(x, z, s); if (!this.inView(pl, x, lo - 30, z, x + s, hi + 2, z + s)) return;
      const dx = Math.max(x - eye[0], 0, eye[0] - x - s), dz = Math.max(z - eye[2], 0, eye[2] - z - s), dy = Math.max(eye[1] - hi, 0);
      if (s > 40 && Math.hypot(dx, dy, dz) < s * split) { const h = s / 2; add(x, z, h); add(x + h, z, h); add(x, z + h, h); add(x + h, z + h, h); } else if (n < 2400) { T[n * 3] = x; T[n * 3 + 1] = z; T[n * 3 + 2] = s; n++; }
    };
    for (let z = 0; z < A3.H; z += 320) for (let x = 0; x < A3.W; x += 320) add(x, z, 320);
    let u = use(P.ground); bind(u.uH, 0, this.tH); bind(u.uN, 1, this.tN); bind(u.uL, 2, this.tL); bind(u.uO, 3, this.tO); bind(u.uPic, 4, this.tPic);
    for (const [k, v] of [['uCliff', on.cliff], ['uBelow', on.below], ['uStuck', on.stuck], ['uSlope', on.slope], ['uTopo', on.topo], ['uPhoto', on.photo], ['uTrees', on.trees], ['uFocus', this.focus]]) gl.uniform1f(u[k], v ? 1 : 0);
    gl.bindVertexArray(this.vaG); gl.bindBuffer(gl.ARRAY_BUFFER, this.bT); gl.bufferSubData(gl.ARRAY_BUFFER, 0, T, 0, n * 3); gl.drawElementsInstanced(gl.TRIANGLES, this.gN, gl.UNSIGNED_SHORT, 0, n); this.nTiles = n;

    u = use(P.ring); bind(u.uPic, 0, this.tR); gl.uniform4f(u.uR, A3.RING.x, A3.RING.z, A3.RING.w, A3.RING.h); gl.uniform1f(u.uPhoto, on.photo ? 1 : 0); gl.bindVertexArray(this.vaR); gl.drawElements(gl.TRIANGLES, this.rN, gl.UNSIGNED_INT, 0);
    if (this.bN) { use(P.solid); gl.bindVertexArray(this.vaB); gl.drawArrays(gl.TRIANGLES, 0, this.bN); }
    if (on.trees && !on.photo) this.drawTrees(use, bind, pl, coarse);
    u = use(P.sky); gl.uniformMatrix4fv(u.uInv, false, invert(this.vp)); gl.bindVertexArray(this.vaS); gl.drawArrays(gl.TRIANGLES, 0, 3);

    // lines: a pale edge first, then the colour
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); u = use(P.line); const px = ph / this.size[1];
    gl.uniform2f(u.uRes, pw / 2, ph / 2); gl.uniform1f(u.uPx, px);
    const pass = (l, from, cnt, edge, tint, lift) => { gl.bindVertexArray(l.va); gl.bindBuffer(gl.ARRAY_BUFFER, l.b); const o = from * 40; gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, o); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, o + 12); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 40, o + 24); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 40, o + 28); gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 40, o + 32); gl.uniform1f(u.uCase, edge); gl.uniform4fv(u.uTint, tint); gl.uniform1f(u.uLift, lift); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cnt); };
    const L = this.lines, none = [0, 0, 0, 0], white = [1, 1, 1, 1], dark = [.03, .06, .1, 1];
    if (L.edge) pass(L.edge, 0, L.edge.n, 0, none, 14);
    if (L.lifts) pass(L.lifts, 0, L.lifts.n, 0, none, 6);
    if (L.runs && on.runs) { pass(L.runs, 0, L.runs.n, 2, white, 26); pass(L.runs, 0, L.runs.n, 0, none, 26); }
    if (L.off && on.runs) { pass(L.off, 0, L.off.n, 2.6, dark, 26); pass(L.off, 0, L.off.n, 0, none, 26); }
    if (this.pick && L[this.pick.key]) { const k = this.pick, l = L[k.key]; pass(l, k.from, k.cnt, 9, [1, .81, .29, 1], 30); pass(l, k.from, k.cnt, 4, dark, 30); pass(l, k.from, k.cnt, 1, none, 30); }
    if (L.way) { pass(L.way, 0, L.way.n, 3.4, dark, 30); pass(L.way, 0, L.way.n, 0, none, 30); }
    gl.depthMask(true); gl.bindVertexArray(null);
  }
  drawTrees(use, bind, pl, coarse) {
    const gl = this.gl, eye = this.eye, u = use(this.P.tree), FADE = 4200 / coarse; bind(u.uH, 0, this.tH); bind(u.uL, 1, this.tL); gl.uniform1f(u.uFade, FADE); gl.uniform1f(u.uFocus, this.focus ? 1 : 0);
    const by = [[], [], []]; let drawn = 0;
    for (let i = 0; i < this.sq.length; i++) {
      const [from, cnt] = this.sq[i]; if (!cnt) continue;
      const x = i % 30 * 160, z = (i / 30 | 0) * 160, [lo, hi] = this.span(x, z, 160); if (!this.inView(pl, x - 4, lo, z - 4, x + 164, hi + 34, z + 164)) continue;
      const d = Math.hypot(Math.max(x - eye[0], 0, eye[0] - x - 160), Math.max(eye[1] - hi, 0), Math.max(z - eye[2], 0, eye[2] - z - 160)); if (d > FADE) continue;
      const k = Math.ceil(cnt * Math.min(1, Math.max(.22, 1150 / coarse / Math.max(1, d)))); by[d < 170 / coarse ? 0 : d < 700 / coarse ? 1 : 2].push([from, k]); drawn += k;
    }
    by.forEach((list, i) => { if (!list.length) return; const c = this.cones[i]; gl.bindVertexArray(c.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.bTree); for (const [from, k] of list) { this.attr(2, 2, gl.UNSIGNED_SHORT, false, 6, from * 6, 1); this.attr(3, 1, gl.UNSIGNED_BYTE, false, 6, from * 6 + 4, 1); gl.drawArraysInstanced(gl.TRIANGLES, 0, c.n, k); } });
    this.treesDrawn = drawn;
  }
}
function invert(m) {
  const a = Array.from(m), o = new Float32Array(16), n = 4, b = Array.from({ length: 16 }, (_, i) => +(i % 5 === 0));   // Gauss-Jordan
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[c * 4 + r]) > Math.abs(a[c * 4 + p])) p = r;
    for (let k = 0; k < n; k++) { [a[k * 4 + c], a[k * 4 + p]] = [a[k * 4 + p], a[k * 4 + c]]; [b[k * 4 + c], b[k * 4 + p]] = [b[k * 4 + p], b[k * 4 + c]]; }
    const d = a[c * 4 + c]; for (let k = 0; k < n; k++) { a[k * 4 + c] /= d; b[k * 4 + c] /= d; }
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[c * 4 + r]; for (let k = 0; k < n; k++) { a[k * 4 + r] -= f * a[k * 4 + c]; b[k * 4 + r] -= f * b[k * 4 + c]; } }
  }
  o.set(b); return o;
}
