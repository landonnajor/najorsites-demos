// 619 Brickell by Nobu: spec walkthrough viewer. Units are feet, +X east (bay), -Z north, +Y up.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const Q = new URLSearchParams(location.search);
const CAPTURE = Q.get('capture') === '1';
const { PI, sin, cos, abs, min, max, floor, hypot, atan2 } = Math;
const TAU = PI * 2, DEG = PI / 180;
const clamp = (v, a = 0, b = 1) => min(b, max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// ───────────────────────── renderer ─────────────────────────
const canvas = document.getElementById('view');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: CAPTURE, powerPreference: 'high-performance' });
} catch (e) {
  document.body.insertAdjacentHTML('beforeend', '<div class="fatal">This walkthrough needs WebGL, which is not available in this browser.</div>');
  throw e;
}
renderer.setPixelRatio(CAPTURE ? 1 : min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const MAXA = min(8, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 90000);

// ───────────────────────── geometry helpers ─────────────────────────
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const M4 = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), typeof s === 'number' ? V3(s, s, s) : V3(...s));

// Project UVs in feet per triangle, so every texture keeps its real-world scale.
function boxUV(g) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  const a = V3(), b = V3(), c = V3(), n = V3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.copy(b).sub(a).cross(c.clone().sub(a));
    const x = abs(n.x), y = abs(n.y), z = abs(n.z);
    [a, b, c].forEach((v, k) => {
      const o = (i + k) * 2;
      if (y >= x && y >= z) { uv[o] = v.x; uv[o + 1] = v.z; } else if (x >= z) { uv[o] = v.z; uv[o + 1] = v.y; } else { uv[o] = v.x; uv[o + 1] = v.y; }
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
// Collects geometry per material and emits one merged mesh for each.
class Batch {
  constructor() { this.m = new Map(); }
  add(mat, geo, m = null, keepUV = false) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!keepUV || !g.attributes.uv) boxUV(g);
    if (m) g.applyMatrix4(m);
    if (!this.m.has(mat)) this.m.set(mat, []);
    this.m.get(mat).push(g);
    return this;
  }
  geos() {
    const out = [];
    for (const [mat, list] of this.m) {
      const g = new THREE.BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
        const arr = new Float32Array(list.reduce((s, x) => s + x.attributes[name].count * size, 0));
        let o = 0;
        for (const x of list) { arr.set(x.attributes[name].array, o); o += x.attributes[name].array.length; }
        g.setAttribute(name, new THREE.BufferAttribute(arr, size));
      }
      out.push([mat, g]);
    }
    return out;
  }
  flush(parent) {
    const meshes = [];
    for (const [mat, g] of this.geos()) {
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = !mat.userData.noCast; mesh.receiveShadow = !mat.userData.noReceive;
      if (mat.transparent) mesh.renderOrder = 2;
      parent.add(mesh); meshes.push(mesh);
    }
    return meshes;
  }
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, n = 24) => new THREE.CylinderGeometry(rt, rb, h, n);
const lathe = (pts, n = 32) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), n);
const tube = (pts, r, n = 24, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => V3(...p)), closed), n, r, 8, closed);
function rbox(w, h, d, r = .1, seg = 3) {
  r = min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
  const k = seg * 2 + 1, g = new THREE.BoxGeometry(1, 1, 1, k, k, k).toNonIndexed();
  const p = g.attributes.position, nn = g.attributes.normal, v = V3(), bx = w / 2 - r, by = h / 2 - r, bz = d / 2 - r;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const sx = Math.sign(v.x), sy = Math.sign(v.y), sz = Math.sign(v.z);
    // expand the middle grid cell to the full flat face
    const e = c => abs(c) <= .5 / k + 1e-6 ? 0 : Math.sign(c) * (abs(c) - .5 / k) / (.5 - .5 / k);
    const q = V3(e(v.x), e(v.y), e(v.z)); q.normalize();
    nn.setXYZ(i, q.x, q.y, q.z);
    p.setXYZ(i, sx * bx + q.x * r, sy * by + q.y * r, sz * bz + q.z * r);
  }
  return g;
}
function pillow(w, h, t) {
  const g = new THREE.SphereGeometry(1, 28, 18), p = g.attributes.position, s = (v, e) => Math.sign(v) * abs(v) ** e;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, s(p.getX(i), .52) * w / 2, s(p.getY(i), .52) * h / 2, p.getZ(i) * t / 2);
  g.computeVertexNormals(); return g;
}
const rrect = (w, h, r, n = 4, cy = h / 2) => { // CCW profile, centred on o
  const out = [];
  [[w / 2 - r, -h / 2 + r, -PI / 2], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, PI / 2], [-w / 2 + r, -h / 2 + r, PI]].forEach(([x, y, a]) => {
    for (let i = 0; i <= n; i++) out.push([x + r * cos(a + i / n * PI / 2), y + r * sin(a + i / n * PI / 2) + cy]);
  });
  return out;
};
const shapeOf = (pts, sgn = -1) => new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], sgn * p[1])));
const flat = (pts, y = 0) => new THREE.ShapeGeometry(shapeOf(pts)).rotateX(-PI / 2).translate(0, y, 0);
const flatDown = (pts, y = 0) => new THREE.ShapeGeometry(shapeOf(pts, 1)).rotateX(PI / 2).translate(0, y, 0);
const rrPlan = (w, d, r, n = 6) => rrect(w, d, r, n, 0);

function pathFrames(path, closed) {
  const n = path.length;
  return path.map((p, i) => {
    const a = path[closed ? (i + n - 1) % n : max(0, i - 1)], b = path[closed ? (i + 1) % n : min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const l = hypot(tx, tz) || 1; tx /= l; tz /= l;
    return { x: p[0], z: p[1], tx, tz, nx: tz, nz: -tx };
  });
}
// Sweep an open profile [offset, y] along a plan path. Clockwise paths face outward.
function sweep(path, profile, closed = false) {
  const F = pathFrames(path, closed), P = [], N = [], U = [], I = [], np = profile.length - 1;
  const segN = []; for (let j = 0; j < np; j++) { const a = profile[j], b = profile[j + 1], l = hypot(b[0] - a[0], b[1] - a[1]) || 1; segN.push([(b[1] - a[1]) / l, -(b[0] - a[0]) / l]); }
  const avg = (a, b) => { if (!b || a[0] * b[0] + a[1] * b[1] < .55) return a; const x = a[0] + b[0], y = a[1] + b[1], l = hypot(x, y); return [x / l, y / l]; };
  const rows = closed ? F.length + 1 : F.length; let len = 0, prev = null;
  for (let i = 0; i < rows; i++) {
    const f = F[i % F.length]; if (prev) len += hypot(f.x - prev.x, f.z - prev.z); prev = f; let v = 0;
    for (let j = 0; j < np; j++) {
      const a = profile[j], b = profile[j + 1], dl = hypot(b[0] - a[0], b[1] - a[1]);
      [[a, avg(segN[j], segN[j - 1]), v], [b, avg(segN[j], segN[j + 1]), v + dl]].forEach(([q, n, vv]) => {
        P.push(f.x + f.nx * q[0], q[1], f.z + f.nz * q[0]); N.push(f.nx * n[0], n[1], f.nz * n[0]); U.push(len, vv);
      }); v += dl;
    }
  }
  const w = np * 2;
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < np; j++) { const a = i * w + j * 2, d = a + 1, b = a + w, c = b + 1; I.push(a, d, b, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
  return g;
}
// Sweep a closed profile with softly rounded ends: upholstery, tubs, chair backs.
function softSweep(path, prof, e = .15) {
  const F = pathFrames(path, false), m = prof.length, P = [], I = [], st = [];
  const cx = prof.reduce((s, p) => s + p[0], 0) / m, cy = prof.reduce((s, p) => s + p[1], 0) / m;
  const hw = max(...prof.map(p => abs(p[0] - cx))), hh = max(...prof.map(p => abs(p[1] - cy))), K = 4;
  for (let k = 0; k < K; k++) { const a = k / K * PI / 2; st.push([F[0], -e * cos(a), e * (1 - sin(a))]); }
  F.forEach(f => st.push([f, 0, 0]));
  for (let k = K - 1; k >= 0; k--) { const a = k / K * PI / 2; st.push([F.at(-1), e * cos(a), e * (1 - sin(a))]); }
  for (const [f, along, inset] of st) for (const q of prof) {
    const o = cx + (q[0] - cx) * max(.02, 1 - inset / hw), y = cy + (q[1] - cy) * max(.02, 1 - inset / hh);
    P.push(f.x + f.tx * along + f.nx * o, y, f.z + f.tz * along + f.nz * o);
  }
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, d = i * m + (j + 1) % m, b = a + m, c = d + m; I.push(a, d, b, b, d, c); }
  const last = (st.length - 1) * m;
  for (let j = 1; j < m - 1; j++) { I.push(0, j + 1, j); I.push(last, last + j, last + j + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}
const arc = (r, a0, a1, n = 20, cx = 0, cz = 0) => Array.from({ length: n + 1 }, (_, i) => { const a = mix(a0, a1, i / n); return [cx + r * sin(a), cz - r * cos(a)]; });
const spline = (pts, n, closed = false) => new THREE.CatmullRomCurve3(pts.map(p => V3(p[0], 0, p[1])), closed, 'centripetal').getSpacedPoints(n).slice(0, closed ? n : n + 1).map(p => [p.x, p.z]);

// ───────────────────────── procedural textures ─────────────────────────
const perm = (() => { const r = rng(619), a = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = floor(r() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return Float32Array.from({ length: 65536 }, () => r()); })();
function vnoise(x, y, px, py) { // tileable value noise
  const xi = floor(x), yi = floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const w = (a, p) => ((a % p) + p) % p, h = (a, b) => perm[(w(a, px) * 157 + w(b, py) * 7919 + px * 13) & 65535];
  return mix(mix(h(xi, yi), h(xi + 1, yi), u), mix(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
}
const fbm = (x, y, p, o = 5, q = p) => { let s = 0, a = .5, t = 0; for (let i = 0; i < o; i++) { s += a * vnoise(x * p, y * q, p, q); t += a; a *= .5; p *= 2; q *= 2; } return s / t; };
const mkCanvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function tex(c, size = 1, srgb = true, sizeV = size) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / size, 1 / sizeV); t.anisotropy = MAXA;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
function pixels(w, h, fn) {
  const c = mkCanvas(w, h), x = c.getContext('2d'), d = x.createImageData(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = (j * w + i) * 4, v = fn(i / w, j / h, i, j); d.data[o] = v[0]; d.data[o + 1] = v[1]; d.data[o + 2] = v[2]; d.data[o + 3] = v[3] ?? 255; }
  x.putImageData(d, 0, 0); return c;
}
function normalFrom(w, h, height, k = 2) {
  const H = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = height(i / w, j / h);
  return pixels(w, h, (u, v, i, j) => { const dx = (H[j * w + (i + 1) % w] - H[j * w + (i + w - 1) % w]) * k, dy = (H[((j + 1) % h) * w + i] - H[((j + h - 1) % h) * w + i]) * k, l = 1 / hypot(dx, dy, 1); return [(-dx * l * .5 + .5) * 255, (dy * l * .5 + .5) * 255, (l * .5 + .5) * 255]; });
}
const lerp3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const T = {};
T.marble = tex(pixels(768, 768, (u, v) => {
  const w = fbm(u, v, 3, 5), w2 = fbm(v, u, 5, 5);
  const a = 1 - abs(sin((u * 2 + v * 3 + w * 1.5) * PI)), b = 1 - abs(sin((u * 5 - v * 2 + w2 * 2.2 + w) * PI));
  const vein = clamp(a ** 9 * (.25 + w2 * 1.1) + b ** 26 * .5 * w), cloud = clamp((w - .42) * 1.1) * .35;
  return lerp3([246, 244, 240], [128, 126, 126], clamp(vein * .95 + cloud * .4));
}), 5);
const plank = (n, tones) => { const r = rng(n), off = Array.from({ length: 16 }, () => [r(), r(), r()]); return (u, v) => { const row = floor(v * 8), o = off[row], uu = (u + o[0]) % 1, col = floor(uu * 1.999), seed = (o[1] + col * .37) % 1; return { row, seed, fu: uu * 2 % 1, fv: v * 8 % 1, uu }; }; };
const plankAt = plank(7);
T.oak = tex(pixels(1024, 1024, (u, v) => {
  const p = plankAt(u, v), g = fbm(u + p.seed, v, 3, 5, 90), ring = sin((fbm(u + p.seed, v, 2, 3, 14) * 9 + p.fv * 2) * 5) * .5 + .5;
  const edge = min(p.fv, 1 - p.fv) < .012 || min(p.fu, 1 - p.fu) < .0016;
  const t = clamp(.12 + g * .5 + ring * .16 + (p.seed - .5) * .34);
  return lerp3([226, 207, 181], [181, 152, 118], t).map(c => c * (edge ? .72 : 1));
}), 5.4 * 2, true, 5.4);
const wood = (a, b) => pixels(512, 512, (u, v) => { const g = fbm(u, v, 60, 4, 2), w = sin((fbm(u, v, 4, 2, 1) * 1.6 + u * 11) * TAU) * .5 + .5; return lerp3(a, b, clamp(g * .8 + w * .13)); });
T.millwork = tex(wood([205, 176, 142], [160, 127, 93]), 3);
T.walnut = tex(wood([137, 98, 68], [92, 62, 42]), 2.5);
T.fluteN = tex(normalFrom(128, 8, u => abs(sin(u * 4 * PI)) ** .6, 22), 1, false);
T.metal = tex(pixels(256, 256, (u, v) => { const g = fbm(u, v, 120, 3, 2) * 14 - 7; return [208 + g, 188 + g, 160 + g]; }), 2);
T.travertine = tex(pixels(1024, 1024, (u, v) => {
  const g = fbm(u, v, 2, 5, 26), s = fbm(u, v, 40, 2, 90), j = min(u * 2 % 1, 1 - u * 2 % 1) < .0028 || min(v * 4 % 1, 1 - v * 4 % 1) < .005;
  return lerp3([233, 224, 211], [204, 191, 173], clamp(g * 1.2 - .2 + (s > .72 ? .2 : 0))).map(c => c * (j ? .82 : 1));
}), 8);
T.boucleN = tex(normalFrom(256, 256, (u, v) => fbm(u, v, 48, 2) * .8 + fbm(u, v, 9, 2) * .3, 2), .8, false);
T.linenN = tex(normalFrom(128, 128, (u, v) => sin(u * TAU * 24) * .25 + sin(v * TAU * 24) * .25 + fbm(u, v, 16, 2), 1.2), .7, false);
T.rug = tex(pixels(768, 768, (u, v) => {
  const w = fbm(u, v, 4, 3), l = abs(sin((v * 5 + w * 1.4) * PI)) < .035 || abs(sin((u * 3 + w * 1.1 + v) * PI)) < .02, n = fbm(u, v, 160, 2);
  return lerp3([222, 212, 196], [188, 174, 153], clamp(n * .6 + (w > .56 ? .25 : 0) + (l ? .45 : 0)));
}), 10);
T.art = tex((() => { const c = mkCanvas(512, 512), x = c.getContext('2d'), r = rng(5); x.fillStyle = '#e8e3d6'; x.fillRect(0, 0, 512, 512); for (let j = 0; j < 30; j++) for (let i = 0; i < 26; i++) { const t = clamp(.5 + .5 * sin(j * .33 + r() * .9)), q = lerp3([222, 220, 205], [92, 118, 88], t); x.fillStyle = `rgb(${q.map(floor)})`; x.save(); x.translate(i * 20 + 10, j * 17 + 9); x.rotate((r() - .5) * .16); x.fillRect(-8.5, -7, 17, 13.5); x.restore(); } return c; })(), 1);

// Tower curtain wall atlas: 32 bay-wide panels with varied drapery and depth.
const PANELS = 32;
function panelAtlas(night) {
  const c = mkCanvas(2048, 160), x = c.getContext('2d'), r = rng(41);
  for (let i = 0; i < PANELS; i++) {
    const X = i * 64, k = r(), lit = r() < .55, g = x.createLinearGradient(0, 0, 0, 160);
    if (night) { x.fillStyle = '#000'; x.fillRect(X, 0, 64, 160); if (lit) { g.addColorStop(0, '#ffd9a0'); g.addColorStop(.35, '#c98f52'); g.addColorStop(1, '#4a2f18'); x.globalAlpha = .45 + r() * .55; x.fillStyle = g; x.fillRect(X, 0, 64, 160); x.globalAlpha = 1; } else r(); continue; }
    g.addColorStop(0, '#7f929c'); g.addColorStop(.5, '#5c717d'); g.addColorStop(1, '#6f726e'); x.fillStyle = g; x.fillRect(X, 0, 64, 160); r();
    if (k < .4) { const w = k < .1 ? 64 : 18 + r() * 26, s = r() < .5 ? X : X + 64 - w; x.fillStyle = '#b5b1a7'; x.fillRect(s, 0, w, 160); x.fillStyle = 'rgba(120,108,92,.22)'; for (let q = 0; q < w; q += 6) x.fillRect(s + q, 0, 2.5, 160); }
  }
  return c;
}
T.panels = tex(panelAtlas(false), 1); T.panelsE = tex(panelAtlas(true), 1);

function facadeTex(kind, night) {
  const c = mkCanvas(512, 512), x = c.getContext('2d'), r = rng(90 + kind);
  const S = [['#d9d0c1', '#5f7380'], ['#e7e4dd', '#78909c'], ['#a9b6ba', '#7e959f'], ['#b7a68e', '#7a7468'], ['#cfc9bf', '#66797f']][kind];
  x.fillStyle = night ? '#000' : S[0]; x.fillRect(0, 0, 512, 512);
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const X = i * 64, Y = j * 64, [px, py, w, h] = [[9, 14, 46, 38], [0, 20, 64, 34], [2, 5, 60, 54], [5, 18, 54, 34], [16, 10, 32, 46]][kind], q = r(), lit = r() < .42;
    if (night) { if (lit) { x.fillStyle = q < .7 ? '#ffc98a' : '#dfe9ff'; x.globalAlpha = .2 + q * .7; x.fillRect(X + px, Y + py, w, h); x.globalAlpha = 1; } continue; }
    x.fillStyle = S[1]; x.fillRect(X + px, Y + py, w, h);
    x.fillStyle = `rgba(${q < .5 ? '235,240,240' : '40,55,66'},${.03 + r() * .11})`; x.fillRect(X + px, Y + py, w, h);
    if (kind === 1) { x.fillStyle = 'rgba(255,255,255,.55)'; x.fillRect(X, Y + 44, 64, 10); }
    x.fillStyle = 'rgba(60,60,60,.25)'; x.fillRect(X + px + w / 2 - 1, Y + py, 2, h);
  }
  return c;
}
T.frond = tex((() => { const c = mkCanvas(512, 256), x = c.getContext('2d'), r = rng(3); x.lineCap = 'round'; for (let i = 0; i < 58; i++) { const t = i / 58, X = 8 + t * 470, L = 122 * sin(PI * (.14 + .8 * t)) ** .7; for (const s of [-1, 1]) { x.strokeStyle = `hsl(${76 + r() * 24},${34 + r() * 14}%,${27 + r() * 17}%)`; x.lineWidth = 6.5; x.beginPath(); x.moveTo(X, 128); x.quadraticCurveTo(X + L * .3, 128 + s * L * .6, X + L * .55, 128 + s * L); x.stroke(); } } x.strokeStyle = '#8f8a52'; x.lineWidth = 5; x.beginPath(); x.moveTo(0, 128); x.lineTo(490, 128); x.stroke(); return c; })(), 1);
T.leaf = tex((() => { const c = mkCanvas(256), x = c.getContext('2d'), r = rng(8); for (let i = 0; i < 95; i++) { x.save(); x.translate(26 + r() * 204, 26 + r() * 204); x.rotate(r() * TAU); x.fillStyle = `hsl(${78 + r() * 34},${28 + r() * 18}%,${24 + r() * 22}%)`; x.beginPath(); x.ellipse(0, 0, 20, 8, 0, 0, TAU); x.fill(); x.restore(); } return c; })(), 1);
T.waterN = tex(normalFrom(512, 512, (u, v) => fbm(u, v, 5, 6, 8), 9), 1, false);
T.ground = tex(pixels(512, 512, (u, v) => { const a = fbm(u, v, 8, 5), b = fbm(u, v, 40, 3); return lerp3([176, 173, 163], [140, 146, 124], clamp((a - .4) * 2 + b * .3)); }), 900);
T.grass = tex(pixels(256, 256, (u, v) => lerp3([122, 142, 84], [84, 110, 62], clamp(fbm(u, v, 8, 5) * 1.3 - .15))), 60);

// ───────────────────────── materials ─────────────────────────
const std = o => { const u = o.userData, m = new THREE.MeshStandardMaterial({ ...o, userData: {} }); if (u) m.userData = u; return m; };
const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnv = pmrem.fromScene(new RoomEnvironment(), .04).texture;
const occl = { map: { value: null }, size: { value: new THREE.Vector2(72, 56) }, pad: { value: 4 }, amb: { value: 1 } };
const interiorMats = [];
// Interior materials: neutral room environment, plus a plan-space occlusion map that
// darkens corners and furniture contact and lets ambient light fall off away from the glass.
function inMat(o) {
  const m = std({ envMap: roomEnv, envMapIntensity: .5, ...o }); interiorMats.push(m); m.userData.env0 = m.envMapIntensity;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uOcc: occl.map, uOccS: occl.size, uOccP: occl.pad, uAmb: occl.amb });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vU; varying vec3 vUN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvU=position; vUN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vU; varying vec3 vUN; uniform sampler2D uOcc; uniform vec2 uOccS; uniform float uOccP,uAmb;')
      .replace('#include <aomap_fragment>', `
      vec3 oc = texture2D(uOcc,(vU.xz+uOccP)/uOccS).rgb;
      float ao = mix(.62,1.,smoothstep(0.,1.5,vU.y))*mix(.8,1.,smoothstep(0.,1.3,10.-vU.y));
      if (vUN.y>.7 && vU.y<.2) ao = oc.r; else if (vUN.y<-.7 && vU.y>9.) ao = oc.g;
      float amb = ao*mix(.68,1.12,oc.b)*uAmb;
      reflectedLight.indirectDiffuse*=amb; reflectedLight.indirectSpecular*=mix(.5,1.,ao)*min(uAmb,1.);`);
  };
  return m;
}
// Real glass blending: reflections are added on top, the tint only attenuates what is behind.
function glassMat({ tint = '#dfeeee', alpha = .08, env = null, k = 1 }) {
  const m = new THREE.MeshPhysicalMaterial({ color: '#000000', roughness: .03, metalness: 0, ior: 1.5, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, envMapIntensity: k });
  if (env) m.envMap = env;
  const tc = { value: new THREE.Color(tint) };
  m.onBeforeCompile = s => { s.uniforms.uTint = tc; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uTint;').replace('#include <aomap_fragment>', 'reflectedLight.directSpecular*=0.;').replace('#include <premultiplied_alpha_fragment>', `float gf=pow(1.-abs(dot(normal,normalize(vViewPosition))),5.); float ga=${alpha.toFixed(3)}+.35*gf; gl_FragColor=vec4(gl_FragColor.rgb+uTint*${(alpha * .35).toFixed(3)}, ga);`); };
  m.customProgramCacheKey = () => 'glass' + alpha; m.userData = { noCast: true, noReceive: true }; return m;
}
const mat = {
  // exterior
  fascia: std({ color: '#dfcdb0', metalness: .16, roughness: .38 }),
  screen: std({ color: '#eadfcd', metalness: .3, roughness: .4, side: THREE.DoubleSide }), // podium metal screen
  soffit: std({ color: '#ece3d6', roughness: .95, envMap: roomEnv, envMapIntensity: .42 }),
  deck: std({ map: T.travertine, roughness: .8, envMap: roomEnv, envMapIntensity: .5 }),
  mull: std({ color: '#8f8470', metalness: .55, roughness: .42 }),
  curtain: std({ map: T.panels, emissiveMap: T.panelsE, emissive: '#ffffff', emissiveIntensity: 0, metalness: .42, roughness: .1, envMapIntensity: 1.2 }),
  rail: glassMat({ tint: '#cfe4e6', alpha: .14 }),
  railMetal: std({ color: '#cbb998', metalness: .6, roughness: .38, envMap: roomEnv, envMapIntensity: .8 }),
  party: std({ color: '#e2d8c9', roughness: .9, envMap: roomEnv, envMapIntensity: .4 }),
  frond: std({ map: T.frond, alphaTest: .42, side: THREE.DoubleSide, roughness: .75 }),
  leaf: std({ map: T.leaf, alphaTest: .45, side: THREE.DoubleSide, roughness: .8 }),
  trunk: std({ color: '#a08d74', roughness: .95 }),
  concrete: std({ color: '#d3cdc2', roughness: .85 }),
  road: std({ color: '#7d7f80', roughness: .95 }),
  pave: std({ color: '#d9cfc0', roughness: .9 }),
  pool: std({ color: '#4fb6c6', roughness: .06, metalness: .1 }),
  // interior
  plaster: inMat({ color: '#f3ebde', roughness: .92 }),
  ceiling: inMat({ color: '#f7f1e7', roughness: .95 }),
  oak: inMat({ map: T.oak, roughness: .5 }),
  marble: inMat({ map: T.marble, roughness: .16, envMapIntensity: .6 }),
  mill: inMat({ map: T.millwork, roughness: .52 }),
  flute: inMat({ map: T.millwork, normalMap: T.fluteN, roughness: .5 }),
  walnut: inMat({ map: T.walnut, roughness: .45 }),
  champ: inMat({ map: T.metal, metalness: .85, roughness: .3, envMapIntensity: .95 }),
  steel: inMat({ color: '#c7c9c8', metalness: .85, roughness: .24, envMapIntensity: .95 }),
  smoke: inMat({ color: '#4b4744', metalness: .25, roughness: .12, envMapIntensity: .8 }),
  boucle: inMat({ color: '#ebe3d6', normalMap: T.boucleN, roughness: 1 }),
  sand: inMat({ color: '#cdbda6', normalMap: T.boucleN, roughness: 1 }),
  linen: inMat({ color: '#f4f0e8', normalMap: T.linenN, roughness: .95 }),
  throwF: inMat({ color: '#a38a6d', normalMap: T.linenN, roughness: 1 }),
  leather: inMat({ color: '#a2673f', roughness: .5 }),
  curtainF: inMat({ color: '#efe8dc', normalMap: T.linenN, roughness: 1, side: THREE.DoubleSide }),
  rug: inMat({ map: T.rug, roughness: 1 }),
  art: inMat({ map: T.art, roughness: .9 }),
  ceramic: inMat({ color: '#f8f6f2', roughness: .14, envMapIntensity: .7 }),
  cap: std({ color: '#b79f7e', roughness: .9 }),
  greenIn: inMat({ color: '#5f7d45', roughness: .55, side: THREE.DoubleSide }),
  terrace: inMat({ map: T.travertine, color: '#e4dbcd', roughness: .62 }),
  glow: new THREE.MeshBasicMaterial({ color: '#ffe3b8' }),
  alabaster: std({ color: '#f4eadb', emissive: '#ffdca8', emissiveIntensity: .6, roughness: .4 }),
  glass: glassMat({ alpha: .05, k: .6 }),
  glassIn: glassMat({ tint: '#e6f0ee', alpha: .1, env: roomEnv, k: .6 }),
  amber: glassMat({ tint: '#e0b680', alpha: .2, env: roomEnv, k: .8 }),
};
T.marble.repeat.set(1 / 5, 1 / 5);
mat.fascia.side = THREE.DoubleSide;
mat.glow.userData = { noCast: true, noReceive: true };
mat.alabaster.userData.noCast = true;
mat.curtain.onBeforeCompile = s => { // shuffle panels between floors
  s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
  #ifdef USE_INSTANCING
  float hs=floor(fract(sin(instanceMatrix[3].y*12.9898)*4375.85)*${PANELS}.)/${PANELS}.; vMapUv.x+=hs; vEmissiveMapUv.x+=hs;
  #endif`);
};

// ───────────────────────── tower ─────────────────────────
const FF = 11.47, Y0 = 8, FLOORS = 75, FEATURED = 52;
const levelY = n => Y0 + (n - 1) * FF;
const PS = 6.51, PC = [1090, 595];                     // plate drawing: px per foot, centre
const plate = (x, y) => [(x - PC[0]) / PS, (y - PC[1]) / PS];
const US = 20.4;                                       // unit drawing: px per foot, from the printed room dimensions
const U = (x, y) => [(x - 129) / US, (y - 194) / US];
const ROT = 12.9 * DEG;
const unitOrigin = (() => { const a = plate(1500, 443), b = U(1404, 1100); return [a[0] - (b[0] * cos(ROT) - b[1] * sin(ROT)), a[1] - (b[0] * sin(ROT) + b[1] * cos(ROT))]; })();
const unitToWorld2 = ([x, z]) => [unitOrigin[0] + x * cos(ROT) - z * sin(ROT), unitOrigin[1] + x * sin(ROT) + z * cos(ROT)];
const uw = (px, py, h = 0) => { const p = unitToWorld2(U(px, py)); return V3(p[0], levelY(FEATURED) + h, p[1]); };

// Outer balcony edge and curved north facade, traced from the published CD plan.
const BALCONY = [[497, 231], [520, 225], [545, 217], [570, 206], [590, 197], [607, 194], [625, 196], [642, 202], [710, 238], [781, 283], [850, 333], [918, 389], [989, 451], [1057, 522], [1126, 601], [1196, 690], [1265, 796], [1317, 888], [1369, 996], [1404, 1083]];
const NORTH = [[129, 283], [200, 267], [270, 254], [340, 244], [410, 237], [479, 232]];

const TOP = [[1120, 102]], EAST = [[1460, 585], [1438, 615], [1424, 645], [1416, 675], [1413, 705], [1416, 740], [1422, 775], [1423, 810], [1415, 850], [1392, 895], [1350, 945], [1290, 995], [1220, 1035], [1140, 1065], [1060, 1083], [985, 1090], [920, 1086], [862, 1078]];
const WEST = [[669, 665], [680, 645], [700, 615], [725, 590], [745, 560], [758, 530], [764, 505], [766, 470], [763, 430], [754, 390], [747, 353], [747, 325], [752, 300], [764, 276], [800, 235], [850, 195], [910, 160], [980, 130], [1040, 114], [1078, 107]];
const NE = { 1: [[1164, 99], [1220, 101], [1276, 106], [1312, 114], [1350, 125], [1382, 127], [1400, 132], [1420, 152], [1452, 215], [1480, 290], [1498, 370], [1507, 440], [1503, 490], [1487, 545]], 2: [[1164, 99], [1220, 101], [1276, 106], [1350, 125], [1390, 139], [1420, 152], [1455, 158], [1470, 168], [1490, 215], [1508, 290], [1517, 370], [1515, 440], [1506, 500], [1488, 548]], 3: [[1164, 99], [1220, 101], [1276, 106], [1350, 125], [1418, 152], [1478, 183], [1510, 193], [1524, 208], [1534, 260], [1538, 330], [1532, 410], [1517, 480], [1492, 543]] };
const SW = { 0: [[848, 1068], [838, 1048], [815, 1020], [770, 965], [725, 895], [690, 820], [668, 765], [660, 722]], 1: [[820, 1070], [785, 1060], [770, 1045], [758, 1010], [718, 930], [685, 845], [666, 775], [660, 722]], 2: [[820, 1070], [760, 1055], [722, 1043], [712, 1025], [705, 985], [685, 915], [668, 840], [661, 770], [659, 722]], 3: [[780, 1060], [718, 1042], [668, 1026], [657, 1010], [655, 975], [645, 900], [642, 840], [645, 770], [653, 705]] };
const P = l => l.map(p => plate(...p));
function outline(k) {
  const ne = k === 0 ? [...NORTH, ...BALCONY].map(p => unitToWorld2(U(...p))).concat(P([[1501, 480], [1494, 520], [1480, 555]])) : P(NE[k]);
  return spline([...P(TOP), ...ne, ...P(EAST), ...P(SW[k]), ...P(WEST)], 260, true);
}
const STEPS = P([[1276, 106], [1262, 168], [1381, 195], [1357, 296], [1442, 317], [1419, 424], [1455, 433], [1428, 553], [1364, 538], [1339, 647], [1314, 755], [1376, 770], [1349, 886], [1283, 871], [1259, 977], [1177, 959], [1155, 1044], [1053, 1019], [1037, 1085]]);
const rot2 = (pts, a) => pts.map(([x, z]) => [x * cos(a) - z * sin(a), x * sin(a) + z * cos(a)]);
const nearest = (path, p) => path.reduce((b, q, i) => { const d = hypot(q[0] - p[0], q[1] - p[1]); return d < b[1] ? [i, d] : b; }, [0, 1e9])[0];
const nearestD = (path, p) => path.reduce((b, q) => min(b, hypot(q[0] - p[0], q[1] - p[1])), 1e9);
const slice = (path, a, b) => { const o = []; for (let i = a; ; i = (i + 1) % path.length) { o.push(path[i]); if (i === b) break; } return o; };
const inset = (path, d, closed = true) => pathFrames(path, closed).map(f => [f.x - f.nx * d, f.z - f.nz * d]);
// Slab edge: flat soffit return, a true half-round bullnose, and a low curb behind the rail.
const EDGE = [[-3, -1.12], [-1.7, -1.17], ...Array.from({ length: 11 }, (_, i) => { const a = (i / 10 - .5) * PI; return [-.75 + .81 * cos(a), -.36 + .82 * sin(a)]; }), [-.8, 0]];
const BALCONY_D = 6.9; // clear depth to the glass; meets the end of Residence CD's south wall
// Glass line behind the balconies: one continuous curve parallel to the slab edge, easing out to the facade at both ends.
function setback(O, a, z) {
  const run = slice(O, a, z), F = pathFrames(run, false), len = [0];
  for (let i = 1; i < run.length; i++) len.push(len[i - 1] + hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]));
  const L = len.at(-1), depth = i => mix(.95, BALCONY_D, smooth(0, 15, min(len[i], L - len[i])));
  // an offset folds over itself at tight corners: drop the folded points, then relax the join
  let p = F.map((f, i) => [f.x - f.nx * depth(i), f.z - f.nz * depth(i)]).filter((q, i) => nearestD(O, q) > depth(i) - .25);
  p = respace(p, 1.5);
  for (let k = 0; k < 14; k++) p = p.map((q, i) => i && i < p.length - 1 ? [(p[i - 1][0] + 2 * q[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * q[1] + p[i + 1][1]) / 4] : q);
  return p;
}

const tower = new THREE.Group(); scene.add(tower);
const lowerGroup = new THREE.Group(), upperGroup = new THREE.Group(), restOf52 = new THREE.Group();
tower.add(lowerGroup, upperGroup, restOf52);
const cutMeshes = []; // [mesh, count at or below the featured level, full count]
const panelR = rng(17);
function glassRun(b, path, h, y0 = 0, step = 4.6, corner = true) {
  const F = path;
  for (let i = 0; i < F.length - 1; i++) {
    const [ax, az] = F[i], [bx, bz] = F[i + 1], L = hypot(bx - ax, bz - az), n = max(1, Math.round(L / step)), ry = atan2(-(bz - az), bx - ax);
    for (let k = 0; k < n; k++) {
      const m = (k + .5) / n, g = new THREE.PlaneGeometry(L / n, h), c = floor(panelR() * PANELS), uv = g.attributes.uv;
      for (let q = 0; q < 4; q++) uv.setX(q, (c + .03 + uv.getX(q) * .94) / PANELS);
      b.add(mat.curtain, g, M4(mix(ax, bx, m), y0 + h / 2, mix(az, bz, m), ry + PI), true);
      if (k || corner || i) b.add(mat.mull, box(.17, h, .4), M4(mix(ax, bx, k / n), y0 + h / 2, mix(az, bz, k / n), ry));
    }
    b.add(mat.mull, box(L, .3, .3), M4((ax + bx) / 2, y0 + h - .15, (az + bz) / 2, ry));
  }
}
const respace = (path, step) => { let L = 0; for (let i = 1; i < path.length; i++) L += hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); return new THREE.CatmullRomCurve3(path.map(p => V3(p[0], 0, p[1]))).getSpacedPoints(max(2, Math.round(L / step))).map(p => [p.x, p.z]); };
function railRun(b, path, post = 5.2, mats = [mat.rail, mat.railMetal]) {
  b.add(mats[0], sweep(path, [[0, .2], [0, 3.42]]));
  b.add(mats[1], sweep(path, [[-.07, 3.4], [.07, 3.4], [.07, 3.5], [-.07, 3.5], [-.07, 3.4]]));
  respace(path, post).forEach((p, i, a) => { const q = a[min(i + 1, a.length - 1)], o = a[max(i - 1, 0)]; b.add(mats[1], box(.12, 3.4, .22), M4(p[0], 1.7, p[1], atan2(-(q[1] - o[1]), q[0] - o[0]))); });
}
function slabBatch(b, path, y = 0) {
  b.add(mat.fascia, sweep(spline(path, 400, true), EDGE, true).translate(0, y, 0), null, true);
  b.add(mat.deck, flat(inset(path, .55), y)); b.add(mat.soffit, flatDown(inset(path, 2.6), y - 1.12));
}
const PARTY = [[1493, 441], [1411, 663], [1385, 894]]; // where residence party walls meet the slab edge
function floorKit(k, twist, opt = {}) {
  const O = rot2(outline(k), twist), S = rot2(STEPS, twist), a = nearest(O, S[0]), z = nearest(O, S.at(-1)), G = setback(O, a, z);
  const slab = new Batch(), skin = new Batch(); slabBatch(slab, O);
  const west = respace(inset(slice(O, z, opt.omit ? nearest(O, plate(1164, 99)) : a), .95, false), 4.6);
  glassRun(skin, respace(opt.omit ? G.slice(nearest(G, unitToWorld2(U(1263, 1100)))) : G, 4.6), FF - 1.1); glassRun(skin, west, FF - 1.1);
  railRun(skin, inset(slice(O, opt.omit ? nearest(O, plate(1500, 443)) : a, z), .42, false));
  PARTY.forEach((v, i) => { if (opt.omit && !i) return; const e = nearest(O, rot2([plate(...v)], twist)[0]), p = inset(O, 1.1)[e], q = G[nearest(G, p)], L = hypot(q[0] - p[0], q[1] - p[1]); skin.add(mat.party, box(L, FF - 1.1, .5), M4((p[0] + q[0]) / 2, (FF - 1.1) / 2, (p[1] + q[1]) / 2, atan2(-(q[1] - p[1]), q[0] - p[0]))); });
  return { O, S, slab, skin };
}
function instance(batch, levels, parent) {
  for (const [m, g] of batch.geos()) {
    const im = new THREE.InstancedMesh(g, m, levels.length);
    levels.forEach((n, i) => im.setMatrixAt(i, M4(0, levelY(n), 0)));
    im.castShadow = !m.userData.noCast; im.receiveShadow = !m.userData.noReceive; if (m.transparent) im.renderOrder = 2;
    im.computeBoundingSphere(); parent.add(im);
    cutMeshes.push([im, levels.filter(n => n <= FEATURED).length, levels.length]);
  }
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// Stacked cassettes: the bay-facing corner turns a little further with each collection.
const BLOCKS = [{ k: 3, a: 1, b: 12 }, { k: 2, a: 15, b: 28 }, { k: 1, a: 31, b: 43 }, { k: 0, a: 46, b: 59 }, { k: 0, a: 62, b: 73, twist: -5 * DEG }];
const planterSpots = [];
let crownOutline;
BLOCKS.forEach((B, i) => {
  const kit = floorKit(B.k, B.twist || 0), lv = range(B.a, B.b), grp = B.a > FEATURED ? upperGroup : lowerGroup;
  instance(kit.slab, [...lv, B.b + 1], grp); instance(kit.skin, lv.filter(n => n !== FEATURED), grp);
  crownOutline = kit.O;
  if (i < BLOCKS.length - 1) { // recessed double-height garden break
    const b = new Batch(), y = levelY(B.b + 1), core = inset(kit.O, 9).filter((_, j) => j % 4 === 0); core.push(core[0]);
    glassRun(b, core, FF * 2 - 1, 0, 6);
    railRun(b, inset([...kit.O, kit.O[0]], .5, false), 6);
    const m = new THREE.Group(); m.position.y = y; b.flush(m); grp.add(m); if (B.b + 1 > FEATURED) upperGroup.add(m);
    kit.O.forEach((p, j) => { if (j % 3 === 0 && (j % 60 < 34)) { const q = inset(kit.O, 3.2)[j]; planterSpots.push([q[0], y, q[1], B.b + 1 > FEATURED, j]); } });
  }
});
{ // the featured level: everything except Residence CD, which is modelled in full
  const kit = floorKit(0, 0, { omit: true }); restOf52.position.y = levelY(FEATURED); kit.skin.flush(restOf52);
  // crown: open mechanical screen under a rounded halo ring
  const b = new Batch(), h = FF * 2 - .6, core = inset(crownOutline, 11).filter((_, j) => j % 4 === 0); core.push(core[0]);
  glassRun(b, core, FF * 1.3, 0, 6);
  inset(crownOutline, 1.1).forEach((p, i, a) => { const q = a[(i + 1) % a.length]; b.add(mat.fascia, box(.35, h, 1.3), M4(p[0], h / 2, p[1], atan2(-(q[1] - p[1]), q[0] - p[0]))); });
  b.add(mat.fascia, sweep(crownOutline, [[-2, h - .6], [-.4, h - .5], [.2, h + .4], [.25, h + 1.8], [-.1, h + 2.9], [-1.2, h + 3.4], [-3, h + 3.4]], true), null, true);
  const ringO = inset(crownOutline, 2.9), hole = Array.from({ length: 64 }, (_, i) => rot2([[40 * cos(i / 64 * TAU) + 6, 26 * sin(i / 64 * TAU) - 26]], .2)[0]);
  for (const [fn, y, s, m] of [[g => g.rotateX(-PI / 2), h + 3.38, -1, mat.fascia], [g => g.rotateX(PI / 2), h - .58, 1, mat.soffit]]) { const sh = shapeOf(ringO, s); sh.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p[0], s * p[1])))); b.add(m, fn(new THREE.ShapeGeometry(sh)).translate(0, y, 0)); }
  b.add(mat.fascia, sweep([...hole].reverse(), [[0, h - .6], [0, h + 3.4]], true), null, true);
  const g = new THREE.Group(); g.position.y = levelY(74); b.flush(g); upperGroup.add(g);
}

// ───────────────────────── Residence CD ─────────────────────────
const unit = new THREE.Group(); unit.position.set(unitOrigin[0], levelY(FEATURED), unitOrigin[1]); unit.rotation.y = -ROT; scene.add(unit);
const roof = new THREE.Group(), caps = new THREE.Group(); unit.add(roof, caps);
const B = new Batch(), R = new Batch(), CAP = new Batch();
const H = 10, FY = .06, foot = [], walls = [], collide = [];
const at = (px, py, y = 0, ry = 0, rx = 0, rz = 0, s = 1) => { const [x, z] = U(px, py); return M4(x, y, z, ry, rx, rz, s); };
const face = deg => atan2(cos(deg * DEG), sin(deg * DEG)); // local +Z points along a plan heading (0 = right, 90 = down)
const rectM = (x0, y0, x1, y1) => ({ w: (x1 - x0) / US, d: (y1 - y0) / US, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
function block(m, x0, y0, x1, y1, h0, h1, r = 0, b = B) { const q = rectM(x0, y0, x1, y1); b.add(m, r ? rbox(q.w, h1 - h0, q.d, r) : box(q.w, h1 - h0, q.d), at(q.cx, q.cy, (h0 + h1) / 2)); }
function wall(x0, y0, x1, y1, m = mat.plaster) { block(m, x0, y0, x1, y1, 0, H); const q = rectM(x0, y0, x1, y1); CAP.add(mat.cap, box(q.w, .05, q.d), at(q.cx, q.cy, H + .03)); walls.push([x0, y0, x1, y1]); collide.push([x0, y0, x1, y1]); }
const header = (x0, y0, x1, y1, h = 8.4) => { block(mat.plaster, x0, y0, x1, y1, h, H); };
const mark = (x0, y0, x1, y1) => foot.push([x0, y0, x1, y1]);

// walls, straight from the plan
[[129, 297, 145, 516], [129, 516, 139, 939], [139, 516, 350, 532], [332, 532, 341, 574], [341, 566, 484, 574], [476, 511, 484, 566], [466, 516, 476, 525],
[254, 273, 262, 284], [254, 341, 262, 516], [476, 448, 484, 454], [139, 773, 332, 782], [244, 782, 252, 787], [244, 845, 256, 939],
[139, 912, 244, 939], [256, 931, 338, 939], [324, 853, 332, 931], [398, 931, 484, 939], [414, 853, 423, 867], [414, 926, 423, 931], [484, 861, 492, 983], [453, 939, 484, 983],
[423, 853, 850, 861], [453, 983, 463, 1115], [463, 1106, 610, 1115], [610, 1085, 1263, 1115], [600, 983, 609, 1106],
[690, 861, 698, 909], [690, 966, 698, 1085], [841, 838, 850, 909], [841, 966, 850, 1085], [841, 776, 850, 781]].forEach(w => wall(...w));
wall(476, 414, 572, 448, mat.flute); wall(841, 745, 938, 776, mat.flute); // structural piers, clad in fluted oak
[[254, 284, 262, 341], [476, 454, 484, 511], [244, 787, 252, 845], [690, 909, 698, 966], [841, 909, 850, 966], [841, 781, 850, 838], [338, 931, 398, 939], [350, 516, 466, 525], [256, 853, 324, 861], [414, 867, 423, 926]].forEach(h => header(...h));

// floors and ceiling
const northIn = NORTH.map(([x, y]) => [x, y + 7]);
const INTERIOR = [...northIn, [487, 238], [487, 440], [850, 440], [850, 767], [1128, 767], [1128, 1100], [458, 1110], [458, 935], [134, 935]];
B.add(mat.oak, flat(INTERIOR.map(p => U(...p)), FY));
R.add(mat.ceiling, flatDown([...NORTH, [496, 231], [496, 432], [862, 432], [862, 758], [1139, 758], [1139, 1112], [455, 1112], [455, 937], [131, 937]].map(p => U(...p)), H));
const tile = (x0, y0, x1, y1, m = mat.marble, h = .02) => block(m, x0, y0, x1, y1, FY, FY + h);
tile(145, 297, 254, 516); tile(139, 782, 244, 912); tile(492, 861, 690, 983); tile(463, 983, 600, 1106); tile(609, 983, 690, 1085);
const nIn = respace([...NORTH, ...BALCONY].map(p => U(...p)), 1.2);
const balconyPoly = [...inset(respace(BALCONY.map(p => U(...p)), 1.2), .62, false), U(1390, 1098), U(1128, 1098), U(1128, 767), U(850, 767), U(850, 440), U(487, 440), U(487, 236)];
B.add(mat.terrace, flat(balconyPoly, .035));

// glazing: champagne frames, thin mullions, clear panes
const fr = (x0, y0, x1, y1) => { block(mat.champ, x0, y0, x1, y1, 0, H + .36); collide.push([x0, y0, x1, y1]); };
fr(479, 234, 496, 256); fr(479, 407, 496, 414); fr(572, 428, 579, 445); fr(845, 428, 862, 452); fr(845, 591, 862, 599); fr(845, 738, 862, 745); fr(938, 755, 944, 773); fr(1115, 755, 1139, 780); fr(1122, 928, 1139, 935); fr(1122, 1083, 1139, 1089);
const track = (x0, y0, x1, y1) => { block(mat.champ, x0, y0, x1, y1, H - .25, H + .37); block(mat.champ, x0, y0, x1, y1, FY, FY + .05); };
track(481, 256, 494, 407); track(579, 430, 845, 444); track(846, 452, 861, 591); track(846, 599, 861, 738); track(944, 758, 1115, 772); track(1123, 780, 1137, 928); track(1123, 935, 1137, 1083);
function pane(x0, y0, x1, y1) { // one framed sliding or fixed leaf
  const [ax, az] = U(x0, y0), [bx, bz] = U(x1, y1), L = hypot(bx - ax, bz - az), ry = atan2(-(bz - az), bx - ax), c = (dx, y) => M4((ax + bx) / 2, 0, (az + bz) / 2, ry).multiply(M4(dx, y, 0));
  const h0 = FY + .06, h1 = H - .25, h = h1 - h0;
  B.add(mat.glass, new THREE.PlaneGeometry(L - .2, h - .2), c(0, (h0 + h1) / 2));
  for (const s of [-1, 1]) { B.add(mat.champ, box(.15, h, .13), c(s * (L / 2 - .075), (h0 + h1) / 2)); B.add(mat.champ, box(L, .12, .13), c(0, (h0 + h1) / 2 + s * (h / 2 - .06))); }
  collide.push([min(x0, x1) - 1, min(y0, y1) - 1, max(x0, x1) + 1, max(y0, y1) + 1]);
}
pane(484, 256, 484, 334); pane(489, 329, 489, 407);
pane(579, 440, 665, 440); pane(660, 435, 751, 435); pane(751, 437, 845, 437);
// living room east wall: the north bay is slid fully open and stacks behind the south bay
pane(849, 599, 849, 671); pane(854, 666, 854, 738); pane(858.5, 599, 858.5, 669);
pane(944, 768, 1032, 768); pane(1028, 763, 1115, 763);
pane(1130, 780, 1130, 856); pane(1126, 851, 1126, 928); pane(1126, 935, 1126, 1010); pane(1130, 1005, 1130, 1083);
{ // curved north curtain wall
  const c = respace(NORTH.map(p => U(p[0], p[1] + 4)), 1.4);
  B.add(mat.glass, sweep(c, [[0, .4], [0, H - .3]])); B.add(mat.champ, sweep(c, [[-.25, FY], [.12, FY], [.12, .4], [-.25, .4], [-.25, FY]])); B.add(mat.champ, sweep(c, [[-.25, H - .3], [.12, H - .3], [.12, H + .37], [-.25, H + .37]]));
  for (const [x, y] of [[133, 288], [198, 272], [268, 259], [337, 249], [407, 242]]) B.add(mat.champ, box(.2, H, .6), at(x, y, H / 2, 9 * DEG));
}
railRun(B, inset(respace(BALCONY.map(p => U(...p)), 1.3), .42, false), 5);
B.add(mat.glassIn, new THREE.PlaneGeometry((1398 - 1263) / US, 6.4), at(1330, 1098, 3.3)); block(mat.champ, 1263, 1096, 1398, 1100, 6.5, 6.62);

// doors
const leaf = (hx, hy, deg, L = 57, m = mat.mill) => { const dx = cos(deg * DEG), dy = sin(deg * DEG); B.add(m, box(L / US, 8.3, .15), at(hx + dx * L / 2, hy + dy * L / 2, 4.2, -deg * DEG)); B.add(mat.champ, box(.5, .06, .4), at(hx + dx * (L - 7), hy + dy * (L - 7), 3.3, -deg * DEG)); };
leaf(256, 285, 133, 57); leaf(476, 509, 180, 56); leaf(246, 787, 134, 56); leaf(693, 966, 223, 56); leaf(844, 966, 223, 56); leaf(852, 783, 0, 55);
leaf(338, 935, 0, 60, mat.flute);
block(mat.mill, 350, 518, 412, 521, FY, 8.4); block(mat.mill, 404, 522, 466, 525, FY, 8.4);
block(mat.mill, 262, 855, 290, 859, FY, 8.4); block(mat.mill, 291, 855, 319, 859, FY, 8.4); block(mat.mill, 416, 867, 420, 926, FY, 8.4);
// ── furniture kit ──
const kit = {
  add(list, m) { list.forEach(([mt, g, l]) => B.add(mt, g, l ? m.clone().multiply(l) : m)); },
  legs(w, d, h, m = mat.walnut, r = .06, splay = .12) { return [-1, 1].flatMap(x => [-1, 1].map(z => [m, cyl(r, r * .65, h, 10), M4(x * w, h / 2, z * d, 0, -z * splay, x * splay)])); },
  diningChair(up = mat.sand) { return [[up, rbox(1.55, .28, 1.5, .13), M4(0, 1.45, .05)], [up, softSweep(arc(.76, -1.75, 1.75, 18), rrect(.16, 1.05, .078, 3, 2.1), .1)], ...kit.legs(.58, .55, 1.35)]; },
  stool() { return [[mat.boucle, lathe([[0, 2.2], [.68, 2.2], [.8, 2.32], [.8, 2.46], [.66, 2.56], [0, 2.58]])], [mat.boucle, softSweep(arc(.8, -1.45, 1.45, 18), rrect(.2, .52, .098, 4, 3.05), .1)], ...[-.55, .55].map(x => [mat.walnut, cyl(.045, .045, .9, 8), M4(x * 1.35, 2.75, -.28)]), ...kit.legs(.52, .5, 2.25, mat.walnut, .06, .06), [mat.champ, new THREE.TorusGeometry(.72, .025, 8, 32).rotateX(PI / 2), M4(0, .75, 0)]]; },
  armchair(up = mat.boucle) { return [[up, softSweep(arc(1.12, -2.15, 2.15, 30), rrect(.42, 1.55, .2, 5, 1.5), .2)], [up, lathe([[0, .85], [.9, .85], [1.04, .98], [1.04, 1.28], [.88, 1.44], [0, 1.48]], 36)], [mat.throwF, pillow(1.25, 1, .42), M4(0, 1.92, -.52, 0, -.3)], ...kit.legs(.75, .7, .9, mat.walnut, .07, .16)]; },
  sling() { return [[mat.leather, softSweep(arc(1.05, -1.5, 1.5, 24), rrect(.17, 1.25, .08, 4, 1.7), .12)], [mat.leather, rbox(1.75, .3, 1.75, .14), M4(0, 1.2, .1, 0, -.1)], ...[-1, 1].map(s => [mat.walnut, tube([[s * 1.05, 0, .75], [s * 1.08, 1.3, .85], [s * 1.06, 1.85, .2], [s * 1.02, 1.2, -.75], [s * .98, 0, -.95]], .085, 28)])]; },
  roundTable(r, h, top = mat.marble, base = mat.champ) { return [[top, lathe([[0, h - .12], [r - .06, h - .12], [r, h - .07], [r, h - .03], [r - .04, h], [0, h]], 48)], [base, lathe([[0, 0], [r * .5, 0], [r * .5, .06], [r * .16, .16], [r * .13, h * .6], [r * .24, h - .12], [0, h - .12]], 32)]]; },
  lounge() { return [[mat.walnut, softSweep(arc(1.35, -1.9, 1.9, 30), rrect(.12, 1.5, .055, 3, 1.35), .06)], ...arc(1.43, -1.85, 1.85, 26).map(([x, z]) => [mat.mill, cyl(.05, .05, 1.5, 6), M4(x, 1.35, z)]), [mat.boucle, lathe([[0, .55], [1.1, .55], [1.27, .7], [1.27, 1.2], [1.1, 1.38], [0, 1.42]], 36)], [mat.linen, pillow(1.5, 1.15, .5), M4(0, 1.95, -.75, 0, -.28)], ...kit.legs(.8, .8, .6, mat.walnut, .08, 0)]; },
  vase(h = .9, r = .3) { return [[mat.ceramic, lathe([[0, 0], [r * .7, 0], [r, h * .35], [r * .8, h * .7], [r * .4, h * .92], [r * .46, h], [r * .36, h], [r * .3, h * .9], [0, h * .6]])]]; },
};
const leafGeo = (L, W, bend) => { const g = new THREE.PlaneGeometry(W, L, 4, 9).translate(0, L / 2, 0), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getY(i) / L, x = p.getX(i) * sin(PI * clamp(.06 + t * .94)) ** .65, a = bend * t; p.setXYZ(i, x, L * sin(a) / max(bend, .01), L * (1 - cos(a)) / max(bend, .01) + abs(x) * .28); } g.computeVertexNormals(); return g; };
function plant(px, py, h = 5, seed = 1, y = 0, pot = true) {
  const r = rng(seed), m = at(px, py, y), s = h / 5; mark(px - 18 * s, py - 18 * s, px + 18 * s, py + 18 * s);
  if (pot) kit.add([[mat.ceramic, lathe([[0, 0], [.5, 0], [.78, .5], [.85, 1.2], [.8, 1.5], [.7, 1.5], [.68, 1.35], [0, 1.35]].map(p => [p[0] * s, p[1] * s]))]], m);
  for (let i = 0; i < 13; i++) { const a = i * 2.4 + r() * .4, L = (1.6 + r() * 1.1) * s, st = (.6 + i / 13 * 1.9) * s; B.add(mat.greenIn, leafGeo(L, L * .4, .9 + r() * .6), m.clone().multiply(M4(0, 1.3 * s + st, 0, a, .18 + (1 - i / 13) * .5))); B.add(mat.greenIn, cyl(.03 * s, .045 * s, st, 6), m.clone().multiply(M4(0, 1.3 * s + st / 2, 0))); }
}
const drape = (x0, y0, x1, y1, amp = .16) => { const [ax, az] = U(x0, y0), [bx, bz] = U(x1, y1), L = hypot(bx - ax, bz - az), n = Math.ceil(L * 16); B.add(mat.curtainF, sweep(Array.from({ length: n + 1 }, (_, i) => { const t = i / n, o = amp * sin(t * L * 9); return [mix(ax, bx, t) - (bz - az) / L * o, mix(az, bz, t) + (bx - ax) / L * o]; }), [[0, FY + .04], [0, H - .06]])); };

// living: L-shaped curved sectional, coffee table, sling chairs
{
  const back = [U(796, 469)]; const c = U(622, 511), r = 42 / US; back.push(U(740, 469), U(680, 469)); for (let i = 0; i <= 10; i++) { const a = -PI / 2 - i / 10 * PI / 2; back.push([c[0] + r * cos(a), c[1] + r * sin(a)]); } back.push(U(580, 560), U(580, 600), U(580, 634));
  const bp = respace(back, .5), seat = inset(bp, -1.55, false);
  // walking right to left puts the sweep normal on the room side
  B.add(mat.boucle, softSweep(bp, rrect(.72, 1.75, .3, 6, 1.55), .3)); B.add(mat.boucle, softSweep(seat, rrect(2.5, .95, .3, 6, 1.05), .3)); B.add(mat.walnut, softSweep(inset(bp, -1.2, false), rrect(2.6, .3, .05, 2, .38), .05));
  const F = pathFrames(respace(inset(bp, -.62, false), 2.35), false); F.slice(1, -1).forEach((f, i) => B.add([mat.linen, mat.sand, mat.boucle, mat.linen, mat.throwF][i % 5], pillow(i % 3 ? 1.95 : 1.5, 1.35, .62), M4(f.x, 2.12, f.z, atan2(f.nx, f.nz), -.26)));
  mark(575, 463, 803, 525); mark(575, 525, 635, 640);
  const q = rectM(610, 490, 817, 692); B.add(mat.rug, new THREE.ExtrudeGeometry(new THREE.Shape(rrPlan(q.w, q.d, .5).map(p => new THREE.Vector2(...p))), { depth: .05, bevelEnabled: false }).rotateX(-PI / 2), at(q.cx, q.cy, FY));
  const m = at(701, 588, FY + .05); mark(672, 560, 730, 616);
  kit.add([[mat.walnut, cyl(1.15, 1.2, .55, 48), M4(0, .28, 0)], [mat.marble, lathe([[0, .55], [1.55, .55], [1.65, .66], [1.65, .95], [1.56, 1.05], [0, 1.05]], 56)]], m);
  kit.add(kit.vase(.75, .27), m.clone().multiply(M4(-.5, 1.05, -.3))); kit.add([[mat.linen, rbox(1, .1, .7, .03), M4(.55, 1.1, .3, .4)], [mat.throwF, rbox(.85, .09, .6, .03), M4(.55, 1.2, .3, .25)]], m);
  const r2 = rng(12); for (let i = 0; i < 9; i++) B.add(mat.greenIn, leafGeo(.7, .24, .9), m.clone().multiply(M4(-.5, 1.7, -.3, r2() * TAU, .3 + r2() * .4)));
  kit.add(kit.sling(), at(788, 595, FY + .05, face(205))); mark(765, 572, 812, 618); kit.add(kit.sling(), at(735, 662, FY + .05, face(240))); mark(712, 640, 758, 686);
  kit.add(kit.roundTable(.55, 1.65), at(766, 630, FY + .05));
  // alabaster ring chandelier
  B.add(mat.alabaster, new THREE.TorusGeometry(1.9, .16, 16, 72).rotateX(PI / 2), at(701, 588, 8.15)); [0, 1, 2].forEach(i => R.add(mat.champ, cyl(.015, .015, 1.75, 6), at(701, 588).multiply(M4(1.9 * sin(i * TAU / 3), 9.12, 1.9 * cos(i * TAU / 3)))));
}
// dining for eight
{
  const m = at(539, 768, FY); mark(462, 737, 617, 799);
  const top = new THREE.ExtrudeGeometry(new THREE.Shape(rrPlan(7.6, 3.05, .7, 8).map(p => new THREE.Vector2(...p))), { depth: .1, bevelEnabled: true, bevelSize: .04, bevelThickness: .03, bevelSegments: 3 }).rotateX(-PI / 2);
  kit.add([[mat.marble, top, M4(0, 2.34, 0)], ...[-2.2, 2.2].map(x => [mat.flute, lathe([[0, 0], [.75, 0], [.62, .5], [.55, 1.4], [.72, 2.3], [0, 2.3]], 40), M4(x, 0, 0)])], m);
  [486, 521, 556, 591].forEach(x => { kit.add(kit.diningChair(), at(x, 733, FY, face(90))); kit.add(kit.diningChair(), at(x, 803, FY, face(270))); mark(x - 14, 717, x + 14, 737); mark(x - 14, 799, x + 14, 818); });
  kit.add(kit.vase(1.1, .3), m.clone().multiply(M4(.3, 2.47, 0))); kit.add([[mat.walnut, lathe([[0, 0], [.35, 0], [.62, .28], [.58, .28], [.32, .06], [0, .05]]), M4(-1.3, 2.47, .1)]], m);
  [-2.2, 0, 2.2].forEach((x, i) => { const h = 6.1 + i % 2 * .35; kit.add([[mat.alabaster, lathe(Array.from({ length: 25 }, (_, i) => { const t = i / 24; return [.33 * sin(PI * t ** .55) ** .9 * (1 - t * .35) + .012 * t, t]; })), M4(x, h, 0)]], m); R.add(mat.champ, cyl(.014, .014, H - h - 1, 6), m.clone().multiply(M4(x, (H + h + 1) / 2, 0))); });
  block(mat.walnut, 500, 850.5, 602, 853, 3.1, 7.9); B.add(mat.art, new THREE.PlaneGeometry(1, 1), at(551, 850, 5.5, PI, 0, 0, [4.7, 4.5, 1]), true);
}
// kitchen: tall oak wall, range run with lit reeded uppers, marble waterfall island
{
  block(mat.mill, 139, 532, 332, 574, .3, H - .02); block(mat.smoke, 141, 534, 330, 571, FY, .3);
  [215, 266, 299].forEach(x => block(mat.walnut, x - .3, 573.6, x + .3, 574.3, .3, 8.6)); block(mat.walnut, 181, 573.6, 332, 574.3, 8.6, 8.63);
  [270, 295, 303].forEach(x => block(mat.champ, x - .7, 575, x + .7, 577, 1.6, 7.2));
  for (const [y0, y1] of [[2.9, 4.6], [4.75, 6.3]]) { block(mat.steel, 219, 574, 262, 575.6, y0, y1); block(mat.smoke, 223, 575.6, 258, 576.2, y0 + .3, y1 - .45); block(mat.champ, 223, 577, 258, 578.4, y1 - .36, y1 - .29); }
  block(mat.mill, 139, 574, 179, 773, .3, 2.88); block(mat.smoke, 139, 574, 175, 773, FY, .3); block(mat.marble, 139, 574, 182, 773, 2.88, 3.02);
  for (let y = 607; y < 770; y += 33) block(mat.walnut, 178.7, y - .3, 179.4, y + .3, .3, 2.88);
  block(mat.marble, 139, 574, 140.6, 773, 3.02, H - .02); block(mat.smoke, 145, 642, 176, 705, 3.02, 3.045); block(mat.marble, 140.6, 640, 163, 707, 5.4, H - .02);
  for (const [a, b] of [[576, 639], [708, 772]]) {
    block(mat.mill, 140.6, a, 142, b, 4.9, 8.6); block(mat.mill, 140.6, a, 160, b, 8.55, 8.65); block(mat.mill, 140.6, a, 160, b, 4.8, 4.9); block(mat.plaster, 139, a, 160, b, 8.65, H - .02);
    for (const y of [6.1, 7.35]) block(mat.mill, 142, a, 158, b, y, y + .06); for (const y of [4.92, 6.18, 7.43]) block(mat.glow, 142.3, a + 1, 143, b - 1, y, y + .05);
    for (let i = 0; i <= 3; i++) { const y = mix(a, b, i / 3); block(mat.champ, 159, y - .8, 161, y + .8, 4.8, 8.65); }
    block(mat.amber, 160, a, 160.6, b, 4.9, 8.55);
    const r = rng(a); for (const y of [4.95, 6.2, 7.45]) for (let q = a + 7; q < b - 4; q += 9) B.add(r() < .5 ? mat.ceramic : mat.champ, cyl(.16, .12, .3 + r() * .45, 14), at(150, q, y + .25));
  }
  block(mat.marble, 262, 646, 332, 773, 2.9, 3.08); block(mat.marble, 262, 646, 332, 650, FY, 2.9); block(mat.marble, 264, 650, 314, 773, FY, 2.9);
  block(mat.mill, 262, 651, 264, 772, .3, 2.86); mark(139, 574, 182, 773); mark(262, 646, 332, 773); mark(139, 532, 332, 574);
  block(mat.steel, 266, 702, 296, 740, 3.08, 3.1); block(mat.smoke, 269, 705, 293, 737, 3.1, 3.106);
  B.add(mat.champ, tube([[0, 0, 0], [0, 1, 0], [-.12, 1.35, 0], [-.42, 1.42, 0], [-.6, 1.2, 0]], .045, 24), at(300, 721, 3.08));
  kit.add([[mat.walnut, lathe([[0, 0], [.3, 0], [.55, .32], [.5, .32], [.26, .06], [0, .05]]), null]], at(302, 668, 3.08)); const r = rng(2); for (let i = 0; i < 16; i++) B.add(mat.greenIn, leafGeo(.55, .22, 1.1), at(302, 668, 3.3).multiply(M4(0, 0, 0, r() * TAU, .3 + r() * .8)));
  [670, 710, 749].forEach(y => { kit.add(kit.stool(), at(347, y, FY, face(180))); mark(332, y - 14, 360, y + 14); });
  B.add(mat.alabaster, cyl(.07, .07, 4.6, 16).rotateX(PI / 2), at(297, 710, 6.7)); [686, 734].forEach(y => { R.add(mat.champ, cyl(.015, .015, 3.25, 6), at(297, y, 8.38)); B.add(mat.champ, cyl(.1, .1, .16, 16).rotateX(PI / 2), at(297, y, 6.7)); });
}
function bed(px, py, deg, w, l, m2 = mat.sand) {
  const m = at(px, py, FY, face(deg)); // origin at the headboard, +Z toward the foot
  const L = [[mat.walnut, rbox(w + .15, .35, l, .08), M4(0, .55, l / 2)], [mat.linen, rbox(w, .85, l - .15, .25), M4(0, 1.15, l / 2 + .1)], [mat.boucle, rbox(w + .3, .62, l * .66, .2, 4), M4(0, 1.43, l * .67)], [mat.linen, rbox(w + .26, .3, .85, .14), M4(0, 1.68, l * .34)], [mat.throwF, rbox(w + .4, .66, 1.5, .18, 4), M4(0, 1.45, l * .8)]];
  const n = 7, W = w + 1.6; for (let i = 0; i < n; i++) L.push([m2, rbox(W / n - .015, 3.5, .42, .15), M4(-W / 2 + (i + .5) * W / n, 2.15, .2)]);
  for (const s of [-1, 1]) L.push([mat.linen, pillow(w * .46, 1.5, .72), M4(s * w * .245, 2.2, .82, 0, -.42)], [mat.boucle, pillow(w * .42, 1.35, .62), M4(s * w * .235, 2.12, 1.32, 0, -.5)]);
  L.push([m2, pillow(1.7, 1, .5), M4(0, 2.08, 1.8, 0, -.5)]); kit.add(L, m);
}
const nightstand = (px, py, deg) => { const m = at(px, py, FY, face(deg)); kit.add([[mat.walnut, rbox(1.35, 1.1, 1.3, .06), M4(0, 1.05, 0)], [mat.smoke, box(1, .5, 1), M4(0, .25, 0)], [mat.champ, box(.5, .04, .05), M4(0, 1.25, .68)], [mat.alabaster, lathe(Array.from({ length: 21 }, (_, i) => { const a = i / 20 * PI; return [.36 * sin(a) ** .85 * (1 - i / 80), .46 - .46 * cos(a)]; })), M4(0, 1.75, 0)], [mat.champ, cyl(.14, .16, .16, 20), M4(0, 1.68, 0)]], m); mark(px - 14, py - 14, px + 14, py + 14); };
// primary suite
{
  const q = rectM(899, 897, 1074, 1040); B.add(mat.rug, new THREE.ExtrudeGeometry(new THREE.Shape(rrPlan(q.w, q.d, .4).map(p => new THREE.Vector2(...p))), { depth: .05, bevelEnabled: false }).rotateX(-PI / 2), at(q.cx, q.cy, FY));
  bed(986, 1084, 270, 6.5, 6.8); mark(918, 943, 1054, 1085); nightstand(897, 1068, 270); nightstand(1075, 1068, 270);
  kit.add([[mat.sand, rbox(5.6, .5, 1.25, .2), M4(0, 1.35, 0)], [mat.walnut, rbox(5.3, .2, 1.1, .05), M4(0, 1, 0)], ...kit.legs(2.3, .38, .95, mat.walnut, .07, .08)], at(986, 925, FY + .05)); mark(925, 912, 1048, 938);
  kit.add(kit.armchair(), at(1083, 814, FY, face(150))); mark(1060, 790, 1108, 838); kit.add(kit.roundTable(.68, 1.7, mat.walnut), at(1039, 798, FY)); kit.add(kit.vase(.6, .2), at(1039, 798, FY + 1.7));
  for (let i = 0; i < 9; i++) { const x = mix(853, 1117, (i + .5) / 9); B.add(mat.sand, rbox(264 / 9 / US - .02, H - .1, .14, .05), at(x, 1083.4, H / 2 + .02)); }
  drape(1118, 1040, 1118, 1078); drape(1112, 790, 1112, 772, .1);
}
// primary bath, wardrobe
{
  block(mat.flute, 492, 861, 690, 898, .9, 2.75); block(mat.marble, 492, 861, 690, 902, 2.75, 2.92); block(mat.marble, 492, 861, 690, 862.5, 2.92, H - .02); mark(492, 861, 690, 902);
  [558, 628].forEach(x => { B.add(mat.ceramic, lathe([[0, .06], [.55, .1], [.72, .34], [.78, .34], [.62, .02], [0, 0]], 36), at(x, 884, 2.92)); B.add(mat.champ, tube([[0, 0, 0], [0, .75, 0], [0, .9, .12], [0, .9, .5]], .04, 16), at(x, 867, 2.92)); B.add(mat.glow, box(2.55, 3.65, .03), at(x, 863, 5.7)); B.add(mat.steel, box(2.4, 3.5, .06), at(x, 863.7, 5.7)); });
  const tub = rrPlan(2.55, 5.05, 1.2, 10), m = at(494, 1045, FY + .02); mark(468, 993, 520, 1097);
  const ring = [...tub.map(p => p), tub[0]].reverse(); B.add(mat.ceramic, sweep(ring.slice(0, -1), [[-.18, 0], [-.1, .3], [0, 1.85], [-.04, 1.95], [-.16, 1.95], [-.24, 1.85], [-.4, .5], [-.7, .35]], true), m); B.add(mat.ceramic, flat(tub.map(p => [p[0] * .6, p[1] * .84]), .36), m);
  B.add(mat.champ, tube([[0, 0, 0], [0, 2.9, 0], [0, 3.1, -.15], [0, 3.05, -.6]], .045, 20), at(536, 1045, FY, PI / 2));
  block(mat.glassIn, 463, 982.5, 520, 983.2, .1, 7.5); block(mat.glassIn, 578, 982.5, 600, 983.2, .1, 7.5); block(mat.champ, 463, 981.5, 600, 984, 7.5, 7.58);
  B.add(mat.champ, cyl(.5, .5, .05, 32), at(561, 1045, 7.6)); B.add(mat.champ, cyl(.03, .03, 2.4, 8), at(561, 1045, 8.8)); block(mat.marble, 463, 1104.5, 600, 1106, 0, H - .02); block(mat.marble, 463, 983, 464.5, 1106, 0, H - .02);
  toilet(639, 1072, 270); block(mat.glassIn, 609, 982.5, 690, 983.2, .1, 8);
  const closet = (x0, y0, x1, y1, along) => { block(mat.mill, x0, y0, x1, y1, FY, .4); block(mat.mill, x0, y0, x1, y1, 8.6, 8.75); const r = rng(x0 + y0), n = floor((along === 'x' ? x1 - x0 : y1 - y0) / 6); for (let i = 1; i < n; i++) { const t = i / n, h = 2.6 + r() * 1.2, c = [mat.linen, mat.sand, mat.throwF, mat.boucle, mat.walnut][floor(r() * 5)]; const X = along === 'x' ? mix(x0, x1, t) : (x0 + x1) / 2, Y = along === 'x' ? (y0 + y1) / 2 : mix(y0, y1, t); B.add(c, along === 'x' ? rbox(.17, h, 1.4, .07, 1) : rbox(1.4, h, .17, .07, 1), at(X, Y, 7.6 - h / 2)); } if (along === 'x') block(mat.champ, x0, (y0 + y1) / 2 - .7, x1, (y0 + y1) / 2 + .7, 7.75, 7.82); else block(mat.champ, (x0 + x1) / 2 - .7, y0, (x0 + x1) / 2 + .7, y1, 7.75, 7.82); mark(x0, y0, x1, y1); };
  closet(698, 861, 841, 900, 'x'); closet(699, 974, 738, 1085, 'y'); closet(801, 974, 840, 1085, 'y'); closet(740, 1047, 800, 1085, 'x'); closet(341, 527, 476, 565, 'x');
}
function toilet(px, py, deg) { kit.add([[mat.ceramic, rbox(1.2, 1.25, 2, .45, 5), M4(0, .72, .2)], [mat.ceramic, rbox(1.25, .12, 1.7, .055), M4(0, 1.41, .3)], [mat.champ, box(.6, .35, .04), M4(0, 3.4, -.7)]], at(px, py, FY, face(deg))); mark(px - 13, py - 18, px + 13, py + 18); }
// bedroom 2 and bath 2
{
  const q = rectM(296, 338, 430, 505); B.add(mat.rug, box(q.w, .05, q.d), at(q.cx, q.cy, FY + .025));
  bed(263, 421, 0, 5.6, 7.1, mat.boucle); mark(262, 352, 416, 491); nightstand(277, 347, 0); nightstand(277, 497, 0);
  kit.add(kit.armchair(mat.sand), at(432, 292, FY, face(125))); mark(408, 268, 458, 318); kit.add(kit.roundTable(.52, 1.6, mat.walnut), at(389, 281, FY)); drape(473, 262, 473, 296); drape(473, 380, 473, 408);
  block(mat.flute, 145, 316, 183, 396, .9, 2.75); block(mat.marble, 145, 316, 187, 396, 2.75, 2.92); B.add(mat.ceramic, lathe([[0, .06], [.5, .1], [.66, .32], [.72, .32], [.58, .02], [0, 0]], 36), at(168, 356, 2.92)); B.add(mat.champ, tube([[0, 0, 0], [0, .8, 0], [.12, .9, 0], [.5, .9, 0]], .04, 16), at(150, 356, 2.92)); block(mat.glow, 145.2, 320, 145.8, 392, 3.7, 7.6); block(mat.steel, 145.8, 323, 147, 389, 3.8, 7.5);
  toilet(163, 422, 0); block(mat.glassIn, 145, 453, 215, 453.8, .1, 7.5); block(mat.marble, 145, 454, 146.4, 516, 0, H - .02); block(mat.marble, 145, 514.6, 254, 516, 0, H - .02); B.add(mat.champ, cyl(.42, .42, .05, 28), at(185, 484, 7.4)); B.add(mat.champ, cyl(.03, .03, 2.6, 8), at(185, 484, 8.7)); mark(145, 316, 187, 396);
}
// powder room, entry, laundry and A/C closets
{
  block(mat.marble, 139, 783, 180, 856, 2, 2.95); B.add(mat.ceramic, lathe([[0, .05], [.42, .08], [.6, .3], [.65, .3], [.5, .02], [0, 0]], 32), at(161, 819, 2.95)); B.add(mat.champ, tube([[0, 0, 0], [0, .8, 0], [.12, .9, 0], [.45, .9, 0]], .04, 16), at(144, 819, 2.95)); B.add(mat.steel, cyl(1.35, 1.35, .06, 48).rotateZ(PI / 2), at(141, 819, 5.7)); toilet(157, 881, 0); mark(139, 783, 180, 856);
  block(mat.ceramic, 270, 876, 310, 917, FY, 3); B.add(mat.smoke, cyl(.75, .75, .04, 32).rotateX(PI / 2), at(290, 875.5, 1.6)); block(mat.steel, 433, 876, 473, 917, FY, 5);
}
// terrace
{
  kit.add(kit.lounge(), at(558, 369, FY, face(-35))); mark(530, 340, 590, 400); kit.add(kit.lounge(), at(700, 369, FY, face(215))); mark(670, 340, 730, 400);
  kit.add([[mat.walnut, cyl(.8, .9, .7, 40), M4(0, .35, 0)], [mat.marble, lathe([[0, .7], [1.4, .7], [1.48, .78], [1.48, .9], [1.4, .98], [0, .98]], 48)]], at(629, 346, FY)); mark(600, 317, 658, 375); kit.add(kit.vase(.6, .22), at(629, 346, FY + .98));
  kit.add(kit.roundTable(2.6, 2.45, mat.marble, mat.walnut), at(987, 641, FY)); mark(935, 589, 1040, 693); kit.add(kit.vase(.8, .28), at(987, 641, FY + 2.45));
  for (let i = 0; i < 6; i++) { const a = 30 + i * 60; kit.add(kit.diningChair(mat.boucle), at(987 + 66 * cos(a * DEG), 641 + 66 * sin(a * DEG), FY, face(a + 180))); }
  const s = at(1224, 1046, FY, face(270)); mark(1157, 1010, 1291, 1081);
  kit.add([[mat.boucle, rbox(6, .7, 2.6, .25), M4(0, 1.05, .35)], [mat.boucle, rbox(6.2, 1.5, .55, .24), M4(0, 1.7, -1.15)], [mat.walnut, rbox(6.4, .25, 3.2, .05), M4(0, .55, 0)], ...[-1, 1].flatMap(x => [[mat.walnut, rbox(.22, 1.35, 3, .08), M4(x * 3.15, 1.2, .1)], [mat.linen, pillow(1.8, 1.3, .55), M4(x * 1.8, 2, -.65, 0, -.3)]])], s);
  kit.add([[mat.marble, rbox(3.5, .16, 2.5, .07), M4(0, 1.2, 0)], [mat.walnut, rbox(2, 1.05, 1.2, .1), M4(0, .55, 0)]], at(1222, 956, FY)); mark(1185, 929, 1259, 983);
  plant(520, 262, 5.2, 21); plant(893, 720, 5.6, 22); plant(1165, 772, 5, 23); plant(1290, 1010, 4.6, 24); plant(825, 412, 5.2, 25);
}
plant(436, 608, 4.6, 27, FY); drape(584, 453, 610, 453, .13);

// ceiling details: cove frames, downlights
const cove = (x0, y0, x1, y1, w = 24) => { for (const r of [[x0, y0, x1, y0 + w], [x0, y1 - w, x1, y1], [x0, y0 + w, x0 + w, y1 - w], [x1 - w, y0 + w, x1, y1 - w]]) block(mat.ceiling, ...r, 9.62, H + .01, 0, R); for (const r of [[x0 + w, y0 + w, x1 - w, y0 + w + 1], [x0 + w, y1 - w - 1, x1 - w, y1 - w], [x0 + w, y0 + w, x0 + w + 1, y1 - w], [x1 - w - 1, y0 + w, x1 - w, y1 - w]]) block(mat.glow, ...r, 9.84, 9.93, 0, R); };
cove(576, 449, 844, 720); cove(852, 778, 1121, 1081);
[[205, 640], [205, 730], [375, 650], [375, 760], [290, 818], [368, 895], [430, 640], [430, 820], [640, 830], [740, 830], [200, 330], [200, 480], [300, 320], [430, 470], [540, 930], [640, 930], [530, 1045], [650, 1030], [770, 935], [190, 850]].forEach(([x, y]) => { R.add(mat.glow, cyl(.14, .14, .03, 20), at(x, y, H - .015)); R.add(mat.champ, new THREE.TorusGeometry(.16, .025, 8, 24).rotateX(PI / 2), at(x, y, H - .01)); });

B.flush(unit); R.flush(roof); CAP.flush(caps);
{ // quiet context lines for the neighbouring residences in the cutaway
  const b = new Batch(), L = [[[1078, 107], [1086, 155], [1147, 169]], [[1164, 99], [1117, 300]], [[764, 276], [874, 301], [882, 272], [1081, 319], [1087, 294], [1217, 324], [1204, 376]], [[747, 353], [1285, 476], [1303, 399], [1455, 433]], [[764, 510], [1339, 647]], [[680, 645], [1215, 771], [1198, 849]], [[661, 722], [1391, 895]], STEPS.slice(6).map(p => [p[0] * PS + PC[0], p[1] * PS + PC[1]])];
  L.forEach(l => { for (let i = 0; i < l.length - 1; i++) { const a = plate(...l[i]), c = plate(...l[i + 1]); b.add(mat.cap, box(hypot(c[0] - a[0], c[1] - a[1]), .3, .35), M4((a[0] + c[0]) / 2, .15, (a[1] + c[1]) / 2, atan2(-(c[1] - a[1]), c[0] - a[0]))); } });
  caps.userData.ctx = new THREE.Group(); caps.userData.ctx.position.y = levelY(FEATURED); b.flush(caps.userData.ctx); scene.add(caps.userData.ctx);
}
{ // plan-space occlusion: R floor contact, G ceiling corners, B daylight reach
  const S = 1024, k = S / 72, W = S, HH = Math.round(56 * k), px = ([x, y]) => { const u = U(x, y); return [(u[0] + 4) * k, (u[1] + 4) * k]; };
  const layer = (bg, fg, blur, draw) => { const c = mkCanvas(W, HH), x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = bg; x.fillRect(0, 0, W, HH); x.shadowColor = fg; x.shadowBlur = blur; x.shadowOffsetX = 4000; x.translate(-4000, 0); x.fillStyle = '#000'; draw(x); return x.getImageData(0, 0, W, HH).data; };
  const rects = (l, g = 0) => x => l.forEach(r => { const a = px([r[0] - g, r[1] - g]), b = px([r[2] + g, r[3] + g]); x.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); });
  const w1 = layer('#fff', 'rgba(70,70,70,1)', 34, rects(walls)), f1 = layer('#fff', 'rgba(70,70,70,1)', 20, rects(foot, -1));
  const sky = layer('#000', '#fff', 200, x => { x.beginPath(); [...BALCONY, [1500, 1115], [1560, 100], [497, 60], [129, 100], [129, 283], [479, 232], [487, 440], [850, 440], [850, 767], [1128, 767], [1128, 1098], [1404, 1098]].slice(BALCONY.length - 1).concat([]).forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](...px(p))); x.closePath(); x.fill(); });
  const c = mkCanvas(W, HH), x = c.getContext('2d'), d = x.createImageData(W, HH);
  for (let i = 0; i < d.data.length; i += 4) { d.data[i] = w1[i] * f1[i] / 255; d.data[i + 1] = w1[i]; d.data[i + 2] = sky[i]; d.data[i + 3] = 255; }
  x.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.flipY = false; occl.map.value = t;
}
const lamps = [[700, 640, 8.6, 1], [270, 690, 8.2, .8], [985, 900, 8.6, 1], [350, 400, 8.4, .8], [590, 950, 8.2, .8], [360, 830, 8.4, .6]].map(([x, y, h, k]) => { const [X, Z] = U(x, y), l = new THREE.PointLight('#ffd9a8', 1, 26, 1.7); l.position.set(X, h, Z); l.userData.k = k; unit.add(l); return l; });

// ───────────────────────── site: podium, park, bay, city ─────────────────────────
const site = new THREE.Group(); scene.add(site);
const shoreX = z => 235 + 36 * sin(z / 620 + .4) + max(0, z - 200) * .16 + max(0, -z - 900) * .05;
const greens = []; // [x,y,z,scale]
{
  const b = new Batch(), r = rng(77);
  const shore = []; for (let z = -7000; z <= 14000; z += 100) shore.push([shoreX(z), z]);
  b.add(mat.concrete, sweep([...shore].reverse().map(p => p).reverse(), [[0, 7.6], [1.5, 7.6], [1.5, -4]].reverse()), null, true);
  const ground = std({ map: T.ground, roughness: 1 }), grass = std({ map: T.grass, roughness: 1 });
  b.add(ground, flat([...shore, [-26000, 14000], [-26000, -7000]], 7));
  const strip = (a, c, y, m, z0 = -1700, z1 = 2600) => { const L = [], M = []; for (let z = z0; z <= z1; z += 50) { L.push([shoreX(z) - a, z]); M.unshift([shoreX(z) - c, z]); } b.add(m, flat([...L, ...M], y)); };
  strip(1, 150, 7.3, grass); strip(4, 24, 7.7, mat.pave); strip(70, 78, 7.6, mat.pave);
  // Brickell Avenue and cross streets
  b.add(mat.road, box(74, .4, 9000), M4(-330, 7.35, 0)); b.add(mat.pave, box(8, .8, 9000), M4(-288, 7.4, 0)); b.add(mat.pave, box(8, .8, 9000), M4(-372, 7.4, 0));
  for (const z of [-1500, -900, -330, 330, 950, 1600]) b.add(mat.road, box(1500, .3, 44), M4(-1080, 7.3, z)); 
  for (let z = -2000; z < 2000; z += 26) b.add(mat.pave, box(.6, .1, 10), M4(-330, 7.62, z));
  // arrival garden north and south of the podium
  for (const [cx, cz, rx, rz] of [[-150, -190, 105, 62], [30, -205, 70, 60], [-160, 168, 95, 58], [20, 190, 66, 52]]) { b.add(grass, flat(Array.from({ length: 48 }, (_, i) => [cx + rx * cos(i / 48 * TAU), cz + rz * sin(i / 48 * TAU)]), 7.35)); for (let i = 0; i < 18; i++) { const a = r() * TAU, q = r() ** .5 * .88; greens.push([cx + rx * q * cos(a), 7, cz + rz * q * sin(a), .7 + r() * .5]); } }
  // curved amenity decks stepping down toward the bay, with pool
  const lobe = (cx, cz, rx, rz, a = 0) => spline(Array.from({ length: 16 }, (_, i) => { const t = i / 16 * TAU, q = 1 + .06 * sin(3 * t + a); return [cx + rx * q * cos(t), cz + rz * q * sin(t)]; }), 120, true);
  [[lobe(66, 6, 66, 84, 1), 1], [lobe(58, 4, 60, 78, 2), 3], [lobe(50, 0, 56, 72, .4), 5]].forEach(([o, n]) => { const g = new Batch(), y = levelY(n + 1); slabBatch(g, o, y); for (const [m, q] of g.geos()) b.add(m, q, null, true); if (n < 5) { const c = inset(o, 7).filter((_, i) => i % 3 === 0); c.push(c[0]); glassRun(b, c, FF * 2 - 1.2, y, 6); } const rr = new Batch(); railRun(rr, inset([...o, o[0]], .5, false), 6); for (const [m, q] of rr.geos()) b.add(m, q, M4(0, y, 0), true); o.forEach((p, i) => { if (i % 5 === 0 && p[0] > 40) greens.push([p[0] - 3, y, p[1], .55 + r() * .4]); }); });
  glassRun(b, (() => { const c = inset(lobe(66, 6, 66, 84, 1), 8).filter((_, i) => i % 3 === 0); c.push(c[0]); return c; })(), FF - 1.2, Y0, 6);
  b.add(mat.pave, cyl(26, 26, .5, 64), M4(150, 8.2, 20)); b.add(mat.pool, cyl(20, 20, .3, 64), M4(150, 8.45, 20));
  // west podium with scalloped metal screen and rooftop amenity deck
  const [x0, x1, z0, z1] = [-262, -58, -96, 78], hP = 13 * FF, sc = []; const seg = (ax, az, bx, bz) => { const n = Math.round(hypot(bx - ax, bz - az) / 17), nx = (bz - az), nz = -(bx - ax), l = hypot(nx, nz); for (let i = 0; i < n; i++) for (let q = 0; q < 8; q++) { const t = (i + q / 8) / n, o = 3.2 * sin(q / 8 * PI); sc.push([mix(ax, bx, t) + nx / l * o, mix(az, bz, t) + nz / l * o]); } };
  seg(x0, z0, x1, z0); seg(x1, z0, x1, z1); seg(x1, z1, x0, z1); seg(x0, z1, x0, z0);
  b.add(mat.screen, sweep(sc, [[0, Y0], [0, Y0 + hP - 14]], true), null, true); for (let i = 1; i < 12; i++) b.add(mat.railMetal, sweep(sc, [[0, Y0 + i * 11.2 - .5], [.5, Y0 + i * 11.2 - .3], [.5, Y0 + i * 11.2], [0, Y0 + i * 11.2 + .2]], true), null, true);
  const deckO = spline(rrPlan(x1 - x0 + 10, z1 - z0 + 10, 14).map(p => [p[0] + (x0 + x1) / 2, p[1] + (z0 + z1) / 2]).reverse(), 200, true), cw = deckO; const yD = Y0 + hP; const area = cw.reduce((s, p, i) => { const q = cw[(i + 1) % cw.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0); if (area < 0) cw.reverse();
  glassRun(b, (() => { const c = inset(cw, 9).filter((_, i) => i % 4 === 0); c.push(c[0]); return c; })(), 13, yD - 14, 8);
  { const g = new Batch(); slabBatch(g, cw, yD); slabBatch(g, inset(cw, 1), yD - 14); for (const [m, q] of g.geos()) b.add(m, q, null, true); const rr = new Batch(); railRun(rr, inset([...cw, cw[0]], .6, false), 8); for (const [m, q] of rr.geos()) b.add(m, q, M4(0, yD, 0), true); }
  b.add(grass, flat(spline([[-240, -80], [-190, -84], [-150, -60], [-170, -20], [-235, -25]], 50, true), yD + .15)); b.add(grass, flat(spline([[-240, 15], [-200, 5], [-180, 40], [-200, 66], [-245, 62]], 50, true), yD + .15));
  b.add(mat.pool, flat(spline([[-145, -28], [-112, -40], [-82, -26], [-84, 12], [-112, 26], [-146, 14]], 60, true), yD + .2));
  for (let i = 0; i < 70; i++) { const x = mix(x0 + 8, x1 - 6, r()), z = mix(z0 + 8, z1 - 8, r()); if (x > -152 && z > -46 && z < 32) continue; greens.push([x, yD, z, .55 + r() * .5]); }
  // bridge toward the bay, a long low causeway beyond, and distant keys
  const br = (pts, w, y, step) => { const p = respace(pts, 60); b.add(mat.concrete, sweep(p, [[-w / 2, y - 4], [w / 2, y - 4], [w / 2, y], [-w / 2, y], [-w / 2, y - 4]])); for (const s of [-1, 1]) b.add(mat.concrete, sweep(p, [[s * w / 2 - .5, y - .1], [s * w / 2 + .5, y - .1], [s * w / 2 + .5, y + 3], [s * w / 2 - .5, y + 3], [s * w / 2 - .5, y - .1]])); b.add(mat.road, sweep(p, [[w / 2 - 4, y + .15], [-w / 2 + 4, y + .15]])); const q = pathFrames(respace(pts, step), false); q.forEach(f => { b.add(mat.concrete, box(6, y + 2, w * .72), M4(f.x, y / 2 - 4, f.z, atan2(-f.tz, f.tx))); }); };
  br([[shoreX(520) - 60, 520], [900, 470], [1800, 250], [3000, -120], [4400, -500]], 52, 24, 150);
  br([[2300, 7000], [5000, 6900], [8500, 6000], [12500, 4200]], 70, 46, 260);
  const key = (cx, cz, rx, rz, h, s) => { const q = rng(s), o = spline(Array.from({ length: 18 }, (_, i) => { const t = i / 18 * TAU, k = .7 + q() * .5; return [cx + rx * k * cos(t), cz + rz * k * sin(t)]; }), 160, true); b.add(grass, flat(o, h * .72)); b.add(grass, sweep(o, [[30, 0], [16, h * .5], [0, h * .72]], true), null, true); };
  key(4900, -700, 900, 800, 40, 1); key(14500, 2600, 2100, 4600, 58, 2); key(17500, -5200, 2600, 1700, 44, 3); key(21000, 9000, 3000, 5200, 60, 4);
  // boats
  for (let i = 0; i < 26; i++) { const x = 500 + r() * 6500, z = -4500 + r() * 9000, a = r() * TAU, s = .8 + r() * 1.3; b.add(mat.ceramicOut ??= std({ color: '#f3f3f0', roughness: .4 }), rbox(34 * s, 6 * s, 10 * s, 2.5 * s, 2), M4(x, 2.5, z, a)); b.add(mat.ceramicOut, rbox(14 * s, 5 * s, 7 * s, 1.6 * s, 2), M4(x, 6.5 * s, z, a)); }
  // city: each tower gets real-scale window bays
  const fac = [0, 1, 2, 3, 4].map(k => { const m = std({ map: tex(facadeTex(k, false), 80, true, 96), emissiveMap: tex(facadeTex(k, true), 80, true, 96), emissive: '#ffffff', emissiveIntensity: 0, roughness: k === 2 ? .18 : .6, metalness: k === 2 ? .4 : .05 }); m.userData.facade = true; return m; });
  mat.facades = fac;
  const bld = (x, z, w, d, h, k, tw = 0) => {
    const rr = min(w, d) * (k === 1 ? .22 : .04), p = respace([...rrPlan(w, d, rr, 5).reverse(), rrPlan(w, d, rr, 5).at(-1)], 9e9), o = rrPlan(w, d, rr, 5).map(v => rot2([v], tw)[0]).map(v => [v[0] + x, v[1] + z]);
    b.add(fac[k], sweep(o, [[0, 7], [0, 7 + h]], true), null, true); b.add(mat.concrete, flat(o, 7 + h)); b.add(mat.concrete, sweep(o, [[0, 7 + h - 3], [.8, 7 + h - 3], [.8, 7 + h + 3], [-1, 7 + h + 3], [-1, 7 + h]], true), null, true);
    b.add(mat.concrete, box(w * .45, 16, d * .4), M4(x, 7 + h + 8, z, -tw)); return p.length;
  };
  bld(-455, -520, 118, 92, 610, 0, .1); bld(120, 560, 92, 84, 300, 1); bld(230, 700, 92, 84, 290, 1); bld(110, 760, 90, 84, 310, 1); bld(-90, 620, 120, 90, 470, 4); bld(-330, 1150, 100, 100, 640, 2); bld(150, 1300, 130, 80, 380, 3); bld(330, 1650, 100, 90, 430, 1); bld(420, 2200, 120, 90, 520, 2); bld(90, 330, 190, 110, 72, 3);
  for (let gx = -480; gx > -4600; gx -= 235) for (let gz = -4200; gz < 9000; gz += 260) { if (r() < .22 || (gx > -560 && gz > -760 && gz < -300)) continue; const near = Math.exp(-(((gx + 500) / 1300) ** 2)) * Math.exp(-(((gz - 200) / 3300) ** 2)); bld(gx + r() * 30, gz + r() * 50, 85 + r() * 70, 80 + r() * 70, 50 + r() * 130 + near * r() * 560, floor(r() * 5), (r() - .5) * .1); }
  for (let z = 1500; z < 9000; z += 270) for (let k = 0; k < 2; k++) if (r() > .25) bld(shoreX(z) - 210 - k * 260 - r() * 40, z, 80 + r() * 60, 80 + r() * 60, 90 + r() * 420, floor(r() * 5));
  // park and street planting
  for (let z = -1650; z < 2500; z += 17) for (const o of [30, 62, 92, 122]) { const x = shoreX(z) - o + (r() - .5) * 20; if (r() < .3 || (hypot((x - 60) / 105, (z - 5) / 105) < 1) || (hypot(x - 150, z - 20) < 34) || (z > 470 && z < 560) || (z > 260 && x < 190)) continue; greens.push([x, 7, z + r() * 8, .8 + r() * .6]); }
  for (let z = -2200; z < 2400; z += 44) for (const x of [-288, -372]) greens.push([x, 7, z, .8 + r() * .35]);
  b.flush(site).forEach(m => { if (m.material === ground) m.castShadow = false; });
}
{ // instanced palms and broadleaf shrubs
  const r = rng(31), palm = new Batch(), bush = new Batch(), fr2 = () => { const L = 13, g = new THREE.PlaneGeometry(L, 6, 7, 2).translate(L / 2, 0, 0).rotateX(-PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getX(i) / L, z = p.getZ(i), a = t * 1.75; p.setXYZ(i, L * sin(a) / 1.75, 1 + L * (cos(a) - 1) / 1.75 * 1.05 + t * 3.2 - abs(z) * .42, z); } g.computeVertexNormals(); return g; };
  palm.add(mat.trunk, tube([[0, 0, 0], [.5, 10, 0], [.4, 20, .3], [0, 29, 0]], .62, 8)); const f = fr2(); for (let i = 0; i < 17; i++) palm.add(mat.frond, f, M4(0, 28.4, 0, i * 2.4, 0, (i / 17 - .35) * .95), true);
  for (let i = 0; i < 46; i++) { const a = r() * TAU, e = r() * 1.35, q = 3 + r() * 1.6; bush.add(mat.leaf, new THREE.PlaneGeometry(4.6, 4.6), M4(q * cos(a) * cos(e), 1.4 + q * sin(e) * .95, q * sin(a) * cos(e), r() * TAU, r() - .5, r() * TAU), true); }
  const place = (b, l, parent) => { for (const [m, g] of b.geos()) { const im = new THREE.InstancedMesh(g, m, l.length); l.forEach(([x, y, z, s], i) => im.setMatrixAt(i, M4(x, y, z, i * 1.7, 0, 0, s))); im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); parent.add(im); } };
  place(palm, greens.filter((_, i) => i % 2 === 0), site); place(bush, greens.filter((_, i) => i % 2 === 1).map(g => [g[0], g[1], g[2], g[3] * 1.5]), site); place(bush, greens.filter((_, i) => i % 2 === 0).map(g => [g[0] + 4, g[1], g[2] + 3, g[3] * .6]), site);
  for (const up of [false, true]) { const l = planterSpots.filter(p => p[3] === up), g = up ? upperGroup : lowerGroup; if (l.length) { place(bush, l.map(p => [p[0], p[1], p[2], .62]), g); place(palm, l.filter((_, i) => i % 4 === 1).map(p => [p[0], p[1] - 1, p[2], .5]), g); } }
}

// ───────────────────────── water and sky ─────────────────────────
const wu = { uT: { value: 0 }, uN: { value: T.waterN }, uShallow: { value: new THREE.Color() } };
const water = new THREE.Mesh(new THREE.RingGeometry(0, 85000, 96, 24).rotateX(-PI / 2), std({ color: '#1d6478', roughness: .13, metalness: 0 }));
water.receiveShadow = false; water.material.onBeforeCompile = s => {
  Object.assign(s.uniforms, wu);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform float uT; uniform sampler2D uN; uniform vec3 uShallow;')
    .replace('#include <map_fragment>', `float br=texture2D(uN,vW.xz/5200.).r*.6+texture2D(uN,vW.zx/1900.).g*.4; float sh=1.-smoothstep(230.,2600.,vW.x); diffuseColor.rgb=mix(diffuseColor.rgb,uShallow,clamp(sh*.45+(br-.45)*1.5,0.,.8));`)
    .replace('#include <normal_fragment_maps>', `float dd=length(vViewPosition); vec2 q=vW.xz;
      vec2 n1=texture2D(uN,q/70.+uT*vec2(.012,.007)).xy-.5, n2=texture2D(uN,q.yx/260.-uT*vec2(.004,.006)).xy-.5, n3=texture2D(uN,q/1300.+uT*.0012).xy-.5;
      vec2 nn=(n1*mix(.32,.05,smoothstep(200.,5000.,dd))+n2*.22+n3*.14)*mix(1.,.3,smoothstep(1500.,20000.,dd));
      normal=normalize((viewMatrix*vec4(nn.x,1.,nn.y,0.)).xyz);`);
};
scene.add(water);
const skyU = { uSun: { value: V3(1, 1, 0) }, uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uSea: { value: new THREE.Color() }, uCloud: { value: new THREE.Color() }, uDisk: { value: 1 }, uCov: { value: .5 } };
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: skyU, fog: false,
  vertexShader: 'varying vec3 vD; void main(){vD=position; vec4 p=projectionMatrix*vec4(mat3(modelViewMatrix)*position,1.); gl_Position=p.xyww;}',
  fragmentShader: `varying vec3 vD; uniform vec3 uSun,uZen,uHor,uGlow,uSea,uCloud; uniform float uDisk,uCov;
  float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<6;i++){s+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
  void main(){vec3 d=normalize(vD); float y=max(d.y,0.), sd=max(dot(d,normalize(uSun)),0.);
    vec3 c=mix(uHor,uZen,1.-exp(-y*4.2)); float band=exp(-y*7.); c+=uGlow*(pow(sd,6.)*.35*(.4+band)+pow(sd,48.)*.45+band*.16);
    vec2 p=d.xz/(y+.16); float cl=smoothstep(1.-uCov,1.22-uCov*.5,fb(p*vec2(.75,1.7)+fb(p*1.4)*.7))*smoothstep(.015,.2,y); c=mix(c,uCloud+uGlow*pow(sd,5.)*.5,cl*.62);
    c+=uGlow*uDisk*smoothstep(.99985,.99996,sd)*14.; if(d.y<0.) c=mix(uHor,uSea,smoothstep(0.,-.12,d.y));
    gl_FragColor=vec4(c,1.); #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`.replace('gl_FragColor=vec4(c,1.); #include', 'gl_FragColor=vec4(c,1.);\n#include') });
const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
const skyScene = new THREE.Scene(); { const s = new THREE.Mesh(sky.geometry, skyMat); s.frustumCulled = false; skyScene.add(s); }

const sun = new THREE.DirectionalLight('#fff', 3); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight('#fff', '#ccc', .4); scene.add(hemi); scene.fog = new THREE.FogExp2('#fff', .00002);
const C = c => new THREE.Color(c);
const dirOf = (az, alt) => V3(cos(az * DEG) * cos(alt * DEG), sin(alt * DEG), -sin(az * DEG) * cos(alt * DEG)); // az 0 = east, 90 = north
const LIGHTS = {
  day: { dir: dirOf(22, 34), sun: '#fff2de', si: 3.6, hs: '#dcebf7', hg: '#cdbfa8', hi: .55, zen: '#2a74ba', hor: '#cbdfe9', glow: '#fff0d4', sea: '#2b6f86', cloud: '#ffffff', cov: .5, exp: .86, env: .85, water: '#0b3d50', shallow: '#1d6874', lamp: 14, amb: 1, room: 1, em: 0, glowC: 1.1 },
  golden: { dir: dirOf(14, 11), sun: '#ffb870', si: 4.1, hs: '#e9d3cf', hg: '#c9a985', hi: .5, zen: '#2f74bd', hor: '#efd0b4', glow: '#ff9a50', sea: '#6b7378', cloud: '#f7d3bd', cov: .56, exp: .86, env: .8, water: '#25566a', shallow: '#4d7f88', lamp: 26, amb: .8, room: 1, em: .25, glowC: 1.4 },
  blue: { dir: dirOf(200, 26), sun: '#7e9bd0', si: .35, hs: '#6f8fc4', hg: '#5b5562', hi: .42, zen: '#10285a', hor: '#6d7fae', glow: '#e0896a', sea: '#1c3354', cloud: '#5b6796', cov: .5, exp: 1.02, env: .7, water: '#0c2743', shallow: '#1a4560', lamp: 62, amb: .5, room: .75, em: 1.0, glowC: 2.2 },
};
let light = null; const envs = {};
function setLight(name) {
  const L = LIGHTS[name]; light = name;
  skyU.uSun.value.copy(name === 'blue' ? dirOf(35, 1) : L.dir); skyU.uZen.value.set(L.zen); skyU.uHor.value.set(L.hor); skyU.uGlow.value.set(L.glow); skyU.uSea.value.set(L.sea); skyU.uCloud.value.set(L.cloud); skyU.uCov.value = L.cov;
  if (!envs[name]) { skyU.uDisk.value = 0; skyU.uSea.value.lerp(C(L.hg), .55); envs[name] = pmrem.fromScene(skyScene, .008, .1, 1000).texture; }
  skyU.uDisk.value = name === 'blue' ? 0 : 1; skyU.uSea.value.set(L.sea); scene.environment = envs[name]; scene.environmentIntensity = L.env;
  sun.color.set(L.sun); sun.intensity = L.si; hemi.color.set(L.hs); hemi.groundColor.set(L.hg); hemi.intensity = L.hi;
  scene.fog.color.set(L.hor); renderer.toneMappingExposure = L.exp; water.material.color.set(L.water); wu.uShallow.value.set(L.shallow);
  lamps.forEach(l => { l.intensity = L.lamp * l.userData.k; }); occl.amb.value = L.amb; interiorMats.forEach(m => { m.envMapIntensity = m.userData.env0 * L.room; });
  mat.curtain.emissiveIntensity = L.em; mat.facades.forEach(m => { m.emissiveIntensity = L.em * .7; }); mat.alabaster.emissiveIntensity = .35 + L.glowC * .5; mat.glow.color.set('#ffe0b0').multiplyScalar(L.glowC);
  shadowKey = ''; document.querySelectorAll('[data-light]').forEach(b => b.setAttribute('aria-pressed', b.dataset.light === name));
}
// Shadow frustum tightens from the whole tower to the residence as the camera approaches.
const unitCentre = uw(760, 660, 4); let shadowKey = '', cut = false;
function fitShadow() {
  const d = camera.position.distanceTo(unitCentre), k = cut ? 0 : smooth(Math.log(70), Math.log(900), Math.log(max(d, 1))), half = mix(50, 640, k), key = `${half.toFixed(1)}|${cut}|${light}`;
  if (key === shadowKey) return; shadowKey = key;
  const c = unitCentre.clone().lerp(V3(-20, 380, 20), k), s = sun.shadow.camera; sun.target.position.copy(c); sun.position.copy(c).addScaledVector(LIGHTS[light].dir, 1500); sun.target.updateMatrixWorld();
  s.left = s.bottom = -half; s.right = s.top = half; s.near = 200; s.far = 2900; s.updateProjectionMatrix(); sun.shadow.normalBias = half * 2 / 4096 * 1.6; sun.shadow.bias = -.00012; sun.shadow.radius = 2; renderer.shadowMap.needsUpdate = true;
}
function setCut(on) {
  cut = on; upperGroup.visible = !on; roof.visible = !on; restOf52.visible = !on; caps.visible = on; caps.userData.ctx.visible = on;
  cutMeshes.forEach(([m, n, all]) => { m.count = on ? n : all; }); shadowKey = '';
}

// ───────────────────────── camera ─────────────────────────
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.dampingFactor = .07;
let baseFov = 35, W = 1, HT = 1;
function resize() { const w = innerWidth, h = innerHeight; if (w === W && h === HT) return; W = w; HT = h; renderer.setSize(w, h, false); }
function applyLens(fov, shift = 0) {
  const asp = W / HT; let v = fov * DEG; const ref = fov > 45 ? 1.5 : 1; if (asp < ref) v = min(2 * Math.atan(Math.tan(v / 2) * ref / asp), 84 * DEG);
  camera.fov = v / DEG; camera.aspect = asp; camera.near = clamp(camera.position.distanceTo(unitCentre) * .012, .2, 12); camera.updateProjectionMatrix();
  if (shift) { camera.projectionMatrix.elements[9] = camera.projectionMatrix.elements[5] * shift; camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert(); } // rise/fall lens keeps verticals plumb
}
function draw() { fitShadow(); renderer.render(scene, camera); }

// monotone cubic interpolation: never overshoots a keyframe, so the path cannot swing into a wall
function pchip(ts, vs) {
  const n = ts.length, h = [], s = [], m = []; for (let i = 0; i < n - 1; i++) { h.push(ts[i + 1] - ts[i]); s.push((vs[i + 1] - vs[i]) / h[i]); }
  for (let i = 0; i < n; i++) { if (!i) m.push(s[0]); else if (i === n - 1) m.push(0); else if (s[i - 1] * s[i] <= 0) m.push(0); else { const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1]; m.push((a + b) / (a / s[i - 1] + b / s[i])); } }
  return t => { let i = 0; while (i < n - 2 && t > ts[i + 1]) i++; const u = clamp((t - ts[i]) / h[i]), a = u * u, c = a * u; return (2 * c - 3 * a + 1) * vs[i] + (c - 2 * a + u) * h[i] * m[i] + (3 * a - 2 * c) * vs[i + 1] + (c - a) * h[i] * m[i + 1]; };
}
const DURATION = 27, ARRIVE = 9.5;
const pathFns = (() => {
  const K = [], anchor = uw(890, 520, 5.7), towards = uw(700, 610, 5), head = (d) => atan2(d.z, d.x) / DEG;
  for (let t = 0; t <= ARRIVE + 1e-6; t += .5) { // aerial orbit easing into the terrace
    const s = t / ARRIVE, r = Math.exp(mix(Math.log(1750), Math.log(3), s ** 1.9)), a = mix(100, 34, smooth(0, .86, s)) * DEG;
    const pos = V3(anchor.x + r * cos(a), anchor.y + 95 * clamp(r / 1750) ** .75, anchor.z - r * sin(a)), k = smooth(Math.log(45), Math.log(1000), Math.log(r));
    const aim = towards.clone().lerp(V3(35, 425, 10), k), d = aim.clone().sub(pos), tilt = mix(-.02, d.y / hypot(d.x, d.z), smooth(0, .5, k));
    K.push([t, pos.x, pos.y, pos.z, head(d), tilt, mix(54, 33, smooth(.05, .8, k))]);
  }
  const base = K.at(-1)[4], rotD = ROT / DEG, wrap = a => { while (a - base > 180) a -= 360; while (a - base < -180) a += 360; return a; };
  const first = wrap(145 + rotD) - 145; // plan heading to world heading, continuous with the aerial leg
  [[10.7, 852, 535, 5.5, 148, -.04, 55], [12.4, 752, 586, 5.35, 154, -.06, 56], [14.2, 682, 668, 5.3, 170, -.09, 56], [16.2, 652, 694, 5.3, 190, -.1, 55], [18.2, 652, 702, 5.3, 246, -.09, 56], [19.6, 674, 726, 5.3, 306, -.07, 56], [20.4, 708, 742, 5.3, 347, -.05, 53], [21.2, 762, 769, 5.3, 384, -.05, 47], [22, 838, 807, 5.3, 386, -.06, 51], [23.3, 888, 838, 5.3, 383, -.08, 56], [24.8, 890, 888, 5.3, 364, -.09, 58], [27, 882, 950, 5.3, 335, -.07, 58]].forEach(([t, x, y, h, a, tl, f]) => { const p = uw(x, y, h); K.push([t, p.x, p.y, p.z, a + first, tl, f]); });
  const ts = K.map(k => k[0]); return [1, 2, 3, 4, 5, 6].map(i => pchip(ts, K.map(k => k[i])));
})();
function poseAt(t) {
  t = clamp(t, 0, DURATION); const [x, y, z, a, tl, f] = pathFns.map(fn => fn(t)), c = cos(a * DEG), s = sin(a * DEG);
  camera.position.set(x, y, z); controls.target.set(x + c * 10, y, z + s * 10); camera.up.set(0, 1, 0); camera.lookAt(controls.target); camera.updateMatrixWorld(); applyLens(f, tl); wu.uT.value = t;
}

// ───────────────────────── state and UI ─────────────────────────
const $ = s => document.querySelector(s), press = (sel, key, v) => document.querySelectorAll(sel).forEach(b => b.setAttribute('aria-pressed', b.dataset[key] === v));
const look = (px, py, h, deg, tilt = 0) => { const p = uw(px, py, h), a = deg * DEG + ROT; return { pos: p, target: p.clone().add(V3(cos(a) * .5, tilt * .5, sin(a) * .5)), fov: 56, look: true }; };
const ROOMS = { living: look(520, 700, 5.3, -28, -.05), kitchen: look(452, 690, 5.3, 186, -.08), primary: look(880, 850, 5.4, 30, -.1), bath: { ...look(530, 1000, 5.4, 300, -.22), fov: 64 }, bed2: look(455, 480, 5.4, 218, -.1), entry: look(366, 884, 5.3, 300, -.06) };
const VIEWS = {
  tower: { pos: V3(700, 505, -1330), target: V3(70, 440, 0), fov: 36, min: 260, max: 5200, maxPolar: 1.62 },
  cutaway: { pos: uw(600, 1110, 82), target: uw(600, 670, 0), fov: 40, min: 16, max: 210, maxPolar: 1.35, cut: true },
  inside: ROOMS.living, terrace: look(872, 412, 5.5, 47, -.09),
};
let mode = 'orbit', view = 'tower', playT = 0, last = 0, waterT = 0;
function goTo(v, name) {
  mode = 'orbit'; view = name; document.body.classList.remove('playing'); $('#play').textContent = 'Play Walkthrough';
  setCut(!!v.cut); const near = !!v.look; baseFov = v.fov; controls.enabled = true;
  controls.enableDamping = false; controls.minDistance = 0; controls.maxDistance = Infinity; controls.minPolarAngle = 0; controls.maxPolarAngle = PI;
  camera.position.copy(v.pos); controls.target.copy(v.target); controls.update(); controls.enableDamping = true;
  controls.enableZoom = controls.enablePan = !near; controls.rotateSpeed = near ? -.32 : .55; controls.minPolarAngle = near ? .9 : .02; controls.maxPolarAngle = near ? 2.2 : v.maxPolar; controls.minDistance = near ? 0 : v.min; controls.maxDistance = near ? 1 : v.max;
  controls.screenSpacePanning = !v.cut; press('[data-view]', 'view', name); $('#rooms').hidden = name !== 'inside';
}
let fadeTimer = 0;
const fadeTo = fn => { clearTimeout(fadeTimer); $('#fade').classList.add('on'); fadeTimer = setTimeout(() => { fn(); requestAnimationFrame(() => requestAnimationFrame(() => $('#fade').classList.remove('on'))); }, matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 280); };
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { const n = b.dataset.view; fadeTo(() => { goTo(VIEWS[n], n); if (n === 'inside') press('[data-room]', 'room', 'living'); }); });
document.querySelectorAll('[data-room]').forEach(b => b.onclick = () => fadeTo(() => { goTo(ROOMS[b.dataset.room], 'inside'); press('[data-room]', 'room', b.dataset.room); }));
document.querySelectorAll('[data-light]').forEach(b => b.onclick = () => setLight(b.dataset.light));
function startPlay() { setCut(false); mode = 'play'; playT = 0; controls.enabled = false; document.body.classList.add('playing'); $('#play').textContent = 'Stop'; $('#rooms').hidden = true; press('[data-view]', 'view', ''); }
$('#play').onclick = () => fadeTo(() => { if (mode === 'play') goTo(VIEWS.tower, 'tower'); else startPlay(); });

const api = { duration: DURATION, ready: false, setTime(t) { if (mode !== 'manual') { mode = 'manual'; setCut(false); controls.enabled = false; document.body.classList.remove('playing'); $('#play').textContent = 'Play Walkthrough'; } resize(); poseAt(+t || 0); $('#progress').style.transform = `scaleX(${clamp(t / DURATION)})`; draw(); api.ready = true; } };
window.__walkthrough = api;
if (Q.get('debug') === '1') window.__dbg = { THREE, scene, camera, renderer, poseAt, unit, roof, tower, collide, U, unitOrigin, ROT, levelY, FEATURED, goTo, ROOMS, VIEWS, setLight, step: () => { controls.update(); applyLens(baseFov); draw(); }, hold: () => { mode = 'manual'; } };

setLight(LIGHTS[Q.get('light')] ? Q.get('light') : 'day'); resize();
function frame(now) {
  requestAnimationFrame(frame); const dt = min(.1, (now - last) / 1000 || 0); last = now; if (mode === 'manual') return; resize();
  if (mode === 'play') {
    playT += dt; poseAt(playT); $('#progress').style.transform = `scaleX(${clamp(playT / DURATION)})`;
    if (playT >= DURATION) { const a = pathFns[3](DURATION) * DEG, p = camera.position.clone(); goTo({ pos: p, target: p.clone().add(V3(cos(a) * .5, -.035, sin(a) * .5)), fov: 58, look: true }, 'inside'); press('[data-room]', 'room', 'primary'); }
  } else { waterT += dt; wu.uT.value = waterT; controls.update(); applyLens(baseFov); }
  draw(); api.ready = true;
}
if (CAPTURE) api.setTime(0); else { goTo(VIEWS.tower, 'tower'); requestAnimationFrame(frame); requestAnimationFrame(() => requestAnimationFrame(() => $('#fade').classList.remove('on'))); }
