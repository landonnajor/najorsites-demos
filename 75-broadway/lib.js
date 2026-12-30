// Shared maths and geometry helpers. Units are feet: +X plan right, +Z plan down, +Y up.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const { PI, sin, cos, abs, min, max, floor, hypot, atan2, sqrt, exp, sign } = Math;
export const TAU = PI * 2, DEG = PI / 180;
export const clamp = (v, a = 0, b = 1) => min(b, max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const M4 = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), typeof s === 'number' ? V3(s, s, s) : V3(...s));
export const mul = (...m) => m.reduce((a, b) => a.clone().multiply(b));

// Plan pixels of the published Residence C sheet to feet. Origin is the opening camera.
export const S = 18.5;
export const P = (px, py) => [(px - 440) / S, (py - 1330) / S];

// ── UVs in feet, projected per triangle, so textures keep their real scale
export function boxUV(g) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2), a = V3(), b = V3(), c = V3(), n = V3(), e = V3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.copy(b).sub(a).cross(e.copy(c).sub(a));
    const x = abs(n.x), y = abs(n.y), z = abs(n.z), t = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = t[k], o = (i + k) * 2;
      if (y >= x && y >= z) { uv[o] = v.x; uv[o + 1] = v.z; } else if (x >= z) { uv[o] = v.z; uv[o + 1] = v.y; } else { uv[o] = v.x; uv[o + 1] = v.y; }
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
export class Batch {
  constructor() { this.m = new Map(); }
  // uv: 'keep' keeps the geometry's own UVs, 'swap' turns the grain by 90 degrees
  add(mat, geo, m = null, uv = null) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (uv !== 'keep' || !g.attributes.uv) boxUV(g);
    if (uv === 'swap') { const a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, a.getY(i), a.getX(i)); }
    if (m) g.applyMatrix4(m);
    if (!this.m.has(mat)) this.m.set(mat, []);
    this.m.get(mat).push(g);
    return this;
  }
  flush(parent) {
    const out = [];
    for (const [mat, list] of this.m) {
      const g = new THREE.BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
        const arr = new Float32Array(list.reduce((s, x) => s + x.attributes[name].count * size, 0)); let o = 0;
        for (const x of list) { arr.set(x.attributes[name].array, o); o += x.attributes[name].array.length; }
        g.setAttribute(name, new THREE.BufferAttribute(arr, size));
      }
      const mesh = new THREE.Mesh(g, mat), u = mat.userData;
      mesh.castShadow = !u.noCast; mesh.receiveShadow = !u.noReceive;
      mesh.userData = { noAO: u.noAO, skipBake: u.skipBake };
      if (mat.transparent) mesh.renderOrder = 5;
      parent.add(mesh); out.push(mesh);
    }
    this.m.clear(); return out;
  }
}

// ── primitives
export const cyl = (rt, rb, h, n = 48) => new THREE.CylinderGeometry(rt, rb, h, n);
export const lathe = (pts, n = 72) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), n);
// Smooth a coarse lathe profile into a dense one
export const latheS = (pts, n = 72, k = 40) => lathe(new THREE.SplineCurve(pts.map(p => new THREE.Vector2(...p))).getPoints(k).map(p => [max(0, p.x), p.y]), n);

// Box with real rounded edges and analytic normals
export function rbox(w, h, d, r = .03, seg = 3) {
  r = min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const k = seg * 2 + 1, g = new THREE.BoxGeometry(1, 1, 1, k, k, k).toNonIndexed(), p = g.attributes.position, nn = g.attributes.normal;
  const bx = w / 2 - r, by = h / 2 - r, bz = d / 2 - r, q = V3(), e = c => abs(c) <= .5 / k + 1e-6 ? 0 : sign(c) * (abs(c) - .5 / k) / (.5 - .5 / k);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); q.set(e(x), e(y), e(z)).normalize();
    nn.setXYZ(i, q.x, q.y, q.z); p.setXYZ(i, sign(x) * bx + q.x * r, sign(y) * by + q.y * r, sign(z) * bz + q.z * r);
  }
  return g;
}
export function smoothN(g) { g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-4); g.computeVertexNormals(); return g; }
// Upholstery block: rounded box with a mid grid that can crown and bend
export function softBox(w, h, d, r, { mx = 14, my = 3, mz = 8, k = 5, crown = 0, belly = 0, fn = null } = {}) {
  const ax = (L, m) => { const a = L / 2 - r, o = []; for (let i = 0; i <= k; i++) o.push(-L / 2 + r * (1 - cos(i / k * PI / 2)) * 1); for (let i = 1; i <= m; i++) o.push(mix(-a, a, i / m)); for (let i = 1; i <= k; i++) o.push(L / 2 - r * (1 - cos((k - i) / k * PI / 2))); return o; };
  const X = ax(w, mx), Y = ax(h, my), Z = ax(d, mz), pos = [], idx = [];
  const face = (U, V, f, flip) => { const b = pos.length / 3, nu = U.length; for (const v of V) for (const u of U) pos.push(...f(u, v)); for (let j = 0; j < V.length - 1; j++) for (let i = 0; i < nu - 1; i++) { const a = b + j * nu + i, c = a + nu; flip ? idx.push(a, a + 1, c, a + 1, c + 1, c) : idx.push(a, c, a + 1, a + 1, c, c + 1); } };
  face(X, Z, (u, v) => [u, h / 2, v], false); face(X, Z, (u, v) => [u, -h / 2, v], true);
  face(X, Y, (u, v) => [u, v, d / 2], true); face(X, Y, (u, v) => [u, v, -d / 2], false);
  face(Z, Y, (u, v) => [w / 2, v, u], false); face(Z, Y, (u, v) => [-w / 2, v, u], true);
  const q = V3(), ix = w / 2 - r, iy = h / 2 - r, iz = d / 2 - r;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2], cx = clamp(x, -ix, ix), cy = clamp(y, -iy, iy), cz = clamp(z, -iz, iz);
    q.set(x - cx, y - cy, z - cz).normalize().multiplyScalar(r);
    let a = cx + q.x, b = cy + q.y, c = cz + q.z; const nx = clamp(1 - (a / (w / 2)) ** 2), nz = clamp(1 - (c / (d / 2)) ** 2), ny = clamp(1 - (b / (h / 2)) ** 2);
    b += (b > 0 ? 1 : 0) * crown * sqrt(nx * nz); a += sign(a) * belly * ny * sqrt(nz) * smooth(.6, 1, abs(a) / (w / 2)); c += sign(c) * belly * ny * sqrt(nx) * smooth(.6, 1, abs(c) / (d / 2));
    const o = fn ? fn(a, b, c) : [a, b, c]; pos[i] = o[0]; pos[i + 1] = o[1]; pos[i + 2] = o[2];
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return smoothN(g);
}

// ── outlines are counter-clockwise seen from above (x right, z down => negative area in x,z)
export const superellipse = (a, b, e = 2.5, n = 96) => Array.from({ length: n }, (_, i) => { const t = -i / n * TAU, c = cos(t), s = sin(t); return [sign(c) * abs(c) ** (2 / e) * a, sign(s) * abs(s) ** (2 / e) * b]; });
export function rrect(w, d, r, n = 14) {
  const o = [], c = [[w / 2 - r, d / 2 - r, PI / 2], [w / 2 - r, -d / 2 + r, 0], [-w / 2 + r, -d / 2 + r, -PI / 2], [-w / 2 + r, d / 2 - r, PI]];
  for (const [x, z, a] of c) for (let i = 0; i <= n; i++) { const t = a - i / n * PI / 2; o.push([x + r * cos(t), z + r * sin(t)]); }
  return dedupe(o);
}
const dedupe = o => o.filter((p, i) => { const q = o[(i + o.length - 1) % o.length]; return hypot(p[0] - q[0], p[1] - q[1]) > 1e-5; });
export function outNormals(o) { const n = o.length; return o.map((p, i) => { const a = o[(i + n - 1) % n], b = o[(i + 1) % n], tx = b[0] - a[0], tz = b[1] - a[1], l = hypot(tx, tz) || 1; return [-tz / l, tx / l]; }); }
export const offset = (o, d) => { const N = outNormals(o); return o.map((p, i) => [p[0] + N[i][0] * d, p[1] + N[i][1] * d]); };
// Solid from a plan outline and a side profile of [inset, y] running bottom to top; the top may be crowned
export function ringSolid(o, prof, { crown = 0, caps = 8, bottom = true, top = true, yAt = null } = {}) {
  const N = outNormals(o), n = o.length, pos = [], idx = [], cx = o.reduce((s, p) => s + p[0], 0) / n, cz = o.reduce((s, p) => s + p[1], 0) / n;
  const ring = (ins, y, k = 1) => { for (let i = 0; i < n; i++) { const x = o[i][0] - N[i][0] * ins, z = o[i][1] - N[i][1] * ins; pos.push(cx + (x - cx) * k, y, cz + (z - cz) * k); } };
  const link = (a, b) => { for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(a + i, a + j, b + i, a + j, b + j, b + i); } };
  let rows = 0; const [pi, py] = prof[0];
  if (bottom) { for (const k of [.02, .5, .94, .995]) { ring(pi, py, k); rows++; } }
  for (const [ins, y] of prof) { ring(ins, y); rows++; }
  const [ti, ty] = prof.at(-1);
  if (top) for (let c = 0; c <= caps; c++) { const k = c === 0 ? .995 : mix(.985, .012, (c - 1) / (caps - 1)); ring(ti, ty + crown * (1 - k * k), k); rows++; }
  for (let r = 0; r < rows - 1; r++) link(r * n, (r + 1) * n);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Side profile with rounded lower and upper edges
export function softProf(y0, y1, rb, rt, n = 7, belly = 0) {
  const o = []; for (let i = 0; i <= n; i++) { const a = i / n * PI / 2; o.push([rb * (1 - sin(a)), y0 + rb * (1 - cos(a))]); }
  if (belly) for (let i = 1; i < 6; i++) o.push([-belly * sin(i / 6 * PI), mix(y0 + rb, y1 - rt, i / 6)]);
  else { o.push([0, y0 + rb + .004]); if (y1 - rt - .004 > y0 + rb + .01) o.push([0, y1 - rt - .004]); }
  for (let i = 0; i <= n; i++) { const a = i / n * PI / 2; o.push([rt * (1 - cos(a)), y1 - rt + rt * sin(a)]); } return o;
}

// ── sweeps along plan paths
export function pathFrames(path, closed = false) {
  const n = path.length;
  return path.map((p, i) => { const a = path[closed ? (i + n - 1) % n : max(0, i - 1)], b = path[closed ? (i + 1) % n : min(n - 1, i + 1)]; let tx = b[0] - a[0], tz = b[1] - a[1]; const l = hypot(tx, tz) || 1; tx /= l; tz /= l; return { x: p[0], z: p[1], tx, tz, nx: tz, nz: -tx }; });
}
// Open profile [offset, y] along a plan path. Smooth profile corners below ~55 degrees.
export function sweep(path, profile, closed = false) {
  const F = pathFrames(path, closed), Q = [], N = [], U = [], I = [], np = profile.length - 1, sn = [];
  for (let j = 0; j < np; j++) { const a = profile[j], b = profile[j + 1], l = hypot(b[0] - a[0], b[1] - a[1]) || 1; sn.push([(b[1] - a[1]) / l, -(b[0] - a[0]) / l]); }
  const avg = (a, b) => { if (!b || a[0] * b[0] + a[1] * b[1] < .55) return a; const x = a[0] + b[0], y = a[1] + b[1], l = hypot(x, y); return [x / l, y / l]; };
  const rows = closed ? F.length + 1 : F.length; let len = 0, prev = null;
  for (let i = 0; i < rows; i++) {
    const f = F[i % F.length]; if (prev) len += hypot(f.x - prev.x, f.z - prev.z); prev = f; let v = 0;
    for (let j = 0; j < np; j++) {
      const a = profile[j], b = profile[j + 1], dl = hypot(b[0] - a[0], b[1] - a[1]);
      for (const [q, n, vv] of [[a, avg(sn[j], sn[j - 1]), v], [b, avg(sn[j], sn[j + 1]), v + dl]]) { Q.push(f.x + f.nx * q[0], q[1], f.z + f.nz * q[0]); N.push(f.nx * n[0], n[1], f.nz * n[0]); U.push(len, vv); }
      v += dl;
    }
  }
  const w = np * 2;
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < np; j++) { const a = i * w + j * 2, d = a + 1, b = a + w, c = b + 1; I.push(a, d, b, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(Q, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
  // make winding agree with the stored normals
  const p = g.attributes.position, a = V3().fromBufferAttribute(p, I[0]), b = V3().fromBufferAttribute(p, I[1]), c = V3().fromBufferAttribute(p, I[2]);
  if (b.sub(a).cross(c.sub(a)).dot(V3(N[I[0] * 3], N[I[0] * 3 + 1], N[I[0] * 3 + 2])) < 0) for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; g.index.array[i + 1] = I[i + 2]; g.index.array[i + 2] = t; }
  return g;
}
// Closed section that may change along the path, with domed ends. sec(t) returns [[offset, y]...]
export function loft(path, sec, e = .2, K = 6) {
  const F = pathFrames(path), n = F.length, pos = [], idx = [], st = []; let L = [0]; for (let i = 1; i < n; i++) L.push(L[i - 1] + hypot(F[i].x - F[i - 1].x, F[i].z - F[i - 1].z));
  for (let k = 0; k < K; k++) { const a = k / K * PI / 2; st.push([F[0], 0, -e * cos(a), sin(a)]); }
  F.forEach((f, i) => st.push([f, L[i] / L[n - 1], 0, 1]));
  for (let k = K - 1; k >= 0; k--) { const a = k / K * PI / 2; st.push([F[n - 1], 1, e * cos(a), sin(a)]); }
  let m = 0;
  for (const [f, t, al, sc] of st) {
    const pr = sec(t); m = pr.length; const cx = pr.reduce((s, p) => s + p[0], 0) / m, cy = pr.reduce((s, p) => s + p[1], 0) / m, hw = max(...pr.map(p => abs(p[0] - cx))), hh = max(...pr.map(p => abs(p[1] - cy)));
    const kx = max(.02, 1 - e * (1 - sc) / hw), ky = max(.02, 1 - e * (1 - sc) / hh);
    for (const q of pr) { const o = cx + (q[0] - cx) * kx; pos.push(f.x + f.tx * al + f.nx * o, cy + (q[1] - cy) * ky, f.z + f.tz * al + f.nz * o); }
  }
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, d = i * m + (j + 1) % m, b = a + m, c = d + m; idx.push(a, d, b, b, d, c); }
  const last = (st.length - 1) * m; for (let j = 1; j < m - 1; j++) { idx.push(0, j + 1, j); idx.push(last, last + j, last + j + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return outward(g);
}
// Flip a closed mesh if its signed volume is negative
export function outward(g) {
  const p = g.attributes.position, I = g.index.array; let v = 0; const a = V3(), b = V3(), c = V3();
  for (let i = 0; i < I.length; i += 3) { a.fromBufferAttribute(p, I[i]); b.fromBufferAttribute(p, I[i + 1]); c.fromBufferAttribute(p, I[i + 2]); v += a.dot(b.cross(c)); }
  if (v < 0) { for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } g.computeVertexNormals(); }
  return g;
}
// Tube along a 3D spline with varying radius; sx/sz squash the section
export function vtube(pts, rad, seg = 40, m = 14, { sq = 1, straight = false } = {}) {
  const v = pts.map(p => V3(...p)), cu = straight ? new THREE.CurvePath() : new THREE.CatmullRomCurve3(v, false, 'centripetal');
  if (straight) for (let i = 1; i < v.length; i++) cu.add(new THREE.LineCurve3(v[i - 1], v[i]));
  const R = typeof rad === 'function' ? rad : Array.isArray(rad) ? t => { const f = t * (rad.length - 1), i = min(rad.length - 2, floor(f)); return mix(rad[i], rad[i + 1], smooth(0, 1, f - i)); } : () => rad;
  const C = [], Tn = []; for (let i = 0; i <= seg; i++) { C.push(cu.getPointAt(i / seg)); } for (let i = 0; i <= seg; i++) Tn.push(C[min(seg, i + 1)].clone().sub(C[max(0, i - 1)]).normalize());
  let n0 = abs(Tn[0].y) < .9 ? V3(0, 1, 0) : V3(1, 0, 0); n0.sub(Tn[0].clone().multiplyScalar(n0.dot(Tn[0]))).normalize();
  const pos = [], idx = []; let rows = 0; const ring = (c, t, n, r) => { const b = t.clone().cross(n); for (let j = 0; j < m; j++) { const a = j / m * TAU, x = cos(a) * r, y = sin(a) * r * sq; pos.push(c.x + n.x * x + b.x * y, c.y + n.y * x + b.y * y, c.z + n.z * x + b.z * y); } rows++; };
  const n = n0.clone();
  for (let i = 0; i <= seg; i++) {
    n.sub(Tn[i].clone().multiplyScalar(n.dot(Tn[i]))).normalize(); const r = R(i / seg);
    if (i === 0) for (const a of [.05, .5, .85]) ring(C[0].clone().addScaledVector(Tn[0], -r * .5 * sqrt(1 - a * a)), Tn[0], n, r * a);
    ring(C[i], Tn[i], n, r);
    if (i === seg) for (const a of [.85, .5, .05]) ring(C[i].clone().addScaledVector(Tn[i], r * .5 * sqrt(1 - a * a)), Tn[i], n, r * a);
  }
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, d = i * m + (j + 1) % m, b = a + m, c = d + m; idx.push(a, d, b, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return outward(g);
}
// Flat bar between two points with softened edges. up orients the wide side.
export function bar(a, b, w, t, r = .012, up = V3(0, 0, 1)) {
  const A = V3(...a), B = V3(...b), y = B.clone().sub(A), L = y.length(); y.normalize(); const z = up.clone().sub(y.clone().multiplyScalar(up.dot(y))).normalize(), x = y.clone().cross(z);
  return rbox(w, L, t, r, 2).applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(A.add(B).multiplyScalar(.5)));
}
// Surface from a function f(u, v) => [x, y, z]
export function surf(nu, nv, f) {
  const pos = [], uv = [], idx = []; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { pos.push(...f(i / nu, j / nv)); uv.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Loose cushion: full in the middle, soft creases running in from the corners, a slight sag
export function pillow(w, h, t, seed = 1, n = 44) {
  const r = rng(seed), k = Array.from({ length: 14 }, () => r() * 6), side = s => surf(n, n, (a, b) => {
    const u = sin((a - .5) * PI), v = sin((b - .5) * PI), eu = 1 - u * u, ev = 1 - v * v, e = eu * ev, soft = sqrt(e);
    const pin = 1 - .075 * (1 - v * v) * abs(u) ** 3, piv = 1 - .075 * (1 - u * u) * abs(v) ** 3;
    let z = t / 2 * (.72 * e ** .5 + .36 * e ** 1.1) * (1 + .13 * (v < 0 ? -v : -v * .8)); let c = 0;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], q) => { const dx = u - x, dy = v - y, d = hypot(dx, dy), g = atan2(dy * y, dx * x); c += exp(-d * d * 1.5) * smooth(0, .35, d) * (sin(g * 9 + k[q] + d * 1.6) + .5 * sin(g * 17 + k[q + 4])); });
    z += t * soft * (.026 * c + .03 * sin(u * 2.6 + v * 2.1 + k[8]) + .012 * sin(v * 6 + 2 * sin(u * 2 + k[9]) + k[10])); z -= t * .1 * exp(-((u - .1 * sin(k[11])) ** 2) * 9) * smooth(-.2, .9, v) * soft;
    return [u * w / 2 * pin, v * h / 2 * piv - .05 * h * e * (v > 0 ? 1 : 0), s * z];
  });
  const f = side(1), b = side(-1); for (let i = 0, I = b.index.array; i < I.length; i += 3) { const x = I[i]; I[i] = I[i + 1]; I[i + 1] = x; }
  const g = new THREE.BufferGeometry(), nf = f.attributes.position.count; g.setAttribute('position', new THREE.Float32BufferAttribute([...f.attributes.position.array, ...b.attributes.position.array], 3)); g.setIndex([...f.index.array, ...Array.from(b.index.array, i => i + nf)]);
  return outward(smoothN(g));
}
export const pillowSeam = (w, h, n = 24) => { const o = []; const e = (u, v) => [u * w / 2 * (1 - .075 * (1 - v * v) * abs(u) ** 3), v * h / 2 * (1 - .075 * (1 - u * u) * abs(v) ** 3), 0]; for (let s = 0; s < 4; s++) for (let i = 0; i < n; i++) { const t = -1 + 2 * i / n; o.push(s === 0 ? e(t, -1) : s === 1 ? e(1, t) : s === 2 ? e(-t, 1) : e(-1, -t)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.map(p => V3(...p)), true), 160, .009, 6, true); };

export const spline = (pts, n, closed = false) => new THREE.CatmullRomCurve3(pts.map(p => V3(p[0], 0, p[1])), closed, 'centripetal').getSpacedPoints(n).slice(0, closed ? n : n + 1).map(p => [p.x, p.z]);
export const plen = p => { let L = 0; for (let i = 1; i < p.length; i++) L += hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; };
export function polyMesh(pts, y, { holes = [], down = false } = {}) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1]))); for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], -p[1]))));
  const g = new THREE.ShapeGeometry(s).rotateX(-PI / 2).translate(0, y, 0);
  if (down) { const I = g.index.array; for (let i = 0; i < I.length; i += 3) { const t = I[i]; I[i] = I[i + 1]; I[i + 1] = t; } const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setY(i, -1); }
  return g;
}
export const inPoly = (o, x, z) => { let c = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) if ((o[i][1] > z) !== (o[j][1] > z) && x < (o[j][0] - o[i][0]) * (z - o[i][1]) / (o[j][1] - o[i][1]) + o[i][0]) c = !c; return c; };
export const polyDist = (o, x, z) => { let d = 1e9; for (let i = 0, j = o.length - 1; i < o.length; j = i++) { const ax = o[j][0], az = o[j][1], bx = o[i][0] - ax, bz = o[i][1] - az, t = clamp(((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1)); d = min(d, hypot(x - ax - bx * t, z - az - bz * t)); } return d; };

// ── tileable value noise and canvas textures
const perm = (() => { const r = rng(751); return Float32Array.from({ length: 65536 }, () => r()); })();
function vn(x, y, px, py) { const xi = floor(x), yi = floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = (a, p) => ((a % p) + p) % p, h = (a, b) => perm[(w(a, px) * 157 + w(b, py) * 7919 + px * 13) & 65535]; return mix(mix(h(xi, yi), h(xi + 1, yi), u), mix(h(xi, yi + 1), h(xi + 1, yi + 1), u), v); }
export const fbm = (x, y, p, o = 5, q = p) => { let s = 0, a = .5, t = 0; for (let i = 0; i < o; i++) { s += a * vn(x * p, y * q, p, q); t += a; a *= .5; p *= 2; q *= 2; } return s / t; };
export function pixels(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'), d = x.createImageData(w, h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = (j * w + i) * 4, v = fn(i / w, j / h); d.data[o] = v[0]; d.data[o + 1] = v[1]; d.data[o + 2] = v[2]; d.data[o + 3] = v[3] ?? 255; } x.putImageData(d, 0, 0); return c; }
export function normalFrom(w, h, height, k = 2) {
  const H = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = height(i / w, j / h);
  let n = 0; return pixels(w, h, (u, v) => { const i = n % w, j = floor(n / w); n++; const dx = (H[j * w + (i + 1) % w] - H[j * w + (i + w - 1) % w]) * k, dy = (H[((j + 1) % h) * w + i] - H[((j + h - 1) % h) * w + i]) * k, l = 1 / hypot(dx, dy, 1); return [(-dx * l * .5 + .5) * 255, (dy * l * .5 + .5) * 255, (l * .5 + .5) * 255]; });
}
