// Modelled foliage: folded, veined blades on real stalks, and fine leafy branches.
import * as THREE from 'three';
import * as L from './lib.js';
const { inPoly, sin, cos, PI, TAU, abs, min, max, mix, smooth, V3, M4, mul, rng, vtube } = L;

// One broad blade with its stalk, in the local plane: grows from the origin, bending toward +z
export function leafBlade({ stalk = 2, L: len = 2, W = .8, lean = .2, curve = .5, curl = .9, fold = .28, wave = .04, seed = 1, tip = .75, split = 0, twist = 0, n = 28, m = 10 }) {
  const r = rng(seed), ph = r() * 6, pts = []; let y = 0, z = 0, a = lean; const ns = 12;
  pts.push([0, 0]); for (let i = 1; i <= ns; i++) { a += curve / ns; y += cos(a) * stalk / ns; z += sin(a) * stalk / ns; pts.push([z, y]); }
  const mid = [[z, y, a]]; for (let i = 1; i <= n; i++) { a += curl / n * (i / n * 1.6 + .2); y += cos(a) * len / n; z += sin(a) * len / n; mid.push([z, y, a]); }
  const blade = L.surf(m, n, (u, v) => {
    const k = min(n - 1, Math.floor(v * n)), f = v * n - k, q = mid[k].map((c, i) => mix(c, mid[k + 1][i], f)), s = (u - .5) * 2, w = W / 2 * (sin(PI * min(1, v ** tip * .985 + .012)) ** .72) * (1 - .1 * v);
    const cut = split && abs(s) > .55 ? 1 - split * max(0, sin(v * 34 + (s > 0 ? 1.3 : 0) + ph)) ** 14 * .5 : 1, up = fold * w * abs(s) ** 1.2 + wave * sin(v * 15 + ph + s) * abs(s) ** 1.5 - .1 * w * s * s, x = s * w * cut * (1 - .08 * fold);
    const tw = twist * v * v, x2 = x * cos(tw) - up * sin(tw), u2 = x * sin(tw) + up * cos(tw); return [x2, q[1] + sin(q[2]) * u2, q[0] - cos(q[2]) * u2];
  });
  return { blade, stalkPts: pts.map(p => [0, p[1], p[0]]) };
}
// open-air part of the balcony, a little inside the glass on every side
const OPEN = [[-60, -29], [-60, -70], [-9, -70], [-8.5, -42], [-8.55, -38], [-9.3, -36.8], [-11.6, -34.4], [-14.2, -31.8], [-15.6, -30.2]];
export function broadPlant(M, B, m, { count = 14, h = 4, L: len = 2, W = .75, seed = 1, spread = .5, split = .5, base = .2, droop = 1, rad = .035 }) {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const t = i / count, az = i * 2.39996 + r() * .5, k = .45 + .62 * r(), young = t < .2 ? .4 : 1, lf = leafBlade({ stalk: h * k * (1.05 - .45 * t), L: len * (.75 + .4 * r()), W: W * (.8 + .4 * r()), lean: (.06 + spread * t) * young, curve: (.12 + .45 * t + .15 * r()) * young, curl: droop * (.35 + .9 * t + .4 * r()) * young, fold: .2 + .25 * r(), wave: .035, seed: seed * 91 + i, split, tip: .62 + .3 * r(), twist: (r() - .5) * 1.5 }), tone = [M.leaf, M.leaf2, M.leaf3][Math.floor(r() * 3)];
    const bx = base * r(), bz = base * r(), tilt = (r() - .5) * .22, p = lf.blade.attributes.position, q = V3(); let mm;
    for (let k = 0; k < 16; k++) { // turn a leaf away until it stays on the balcony side of the glass
      const a = az + k * .45; mm = mul(m, M4(cos(az) * bx, 0, sin(az) * bz, a, 0, tilt)); let ok = true; for (let j = 0; j < p.count && ok; j += 3) { q.fromBufferAttribute(p, j).applyMatrix4(mm); ok = inPoly(OPEN, q.x, q.z); } if (ok) break;
    }
    B.add(tone, lf.blade, mm, 'keep'); B.add(M.stem, vtube(lf.stalkPts, [rad * 1.25, rad, rad * .62], 16, 8), mm);
  }
}
// Cut branches in a vase: curved twigs carrying small cupped leaves
export function branchSpray(M, B, m, { seed, stems, len, spread, leafL, leafW, twigs, leaves, leafMat, rad, droop = .2, flat = false, start = .32 }) {
  const r = rng(seed), g = L.surf(4, 6, (u, v) => { const s = (u - .5) * 2, w = leafW / 2 * sin(PI * min(1, v * .97 + .015)) ** .6; return [s * w, v * leafL * .96, .25 * w * s * s + .16 * leafL * v * v]; });
  const leafAt = (p, d, roll) => { const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d), s = .7 + .55 * r(); B.add(leafMat[Math.floor(r() * leafMat.length)], g, mul(m, new THREE.Matrix4().compose(p, q.multiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), roll)), V3(s, s, s))), 'keep'); };
  const path = (o, d, l, k) => { const pts = [o.clone()], p = o.clone(), v = d.clone(); for (let i = 0; i < 6; i++) { v.add(V3((r() - .5) * k, -droop * .22 * (i / 5) + (r() - .5) * k * .5, (r() - .5) * k)).normalize(); p.addScaledVector(v, l / 6); pts.push(p.clone()); } return pts; };
  for (let s = 0; s < stems; s++) {
    const az = flat ? [-.5, .2, 2.6, 3.4][s % 4] + (r() - .5) * .5 : s / stems * TAU + r() * .7, tilt = spread * (.22 + .85 * r()), d = V3(cos(az) * sin(tilt), cos(tilt), sin(az) * sin(tilt)), l = len * (.62 + .45 * r());
    const st = path(V3(cos(az) * .04, 0, sin(az) * .04), d, l, .22), c = new THREE.CatmullRomCurve3(st);
    B.add(M.twig, vtube(st.map(p => p.toArray()), [rad, rad * .75, rad * .3], 20, 6), m);
    for (let t = 0; t < twigs; t++) {
      const f = start + (1 - start) * (t + .5) / twigs, p = c.getPointAt(f), tn = c.getTangentAt(f), sd = V3(r() - .5, r() * .5 - .05, r() - .5).normalize(), dd = tn.clone().multiplyScalar(.7).add(sd).normalize(), tl = l * (.34 - .16 * f) * (.7 + .6 * r()), tp = path(p, dd, tl, .3), tc = new THREE.CatmullRomCurve3(tp);
      B.add(M.twig, vtube(tp.map(q => q.toArray()), [rad * .4, rad * .18], 8, 5), m);
      for (let i = 0; i < leaves; i++) { const ff = .15 + .85 * i / (leaves - 1), q = tc.getPointAt(ff), tt = tc.getTangentAt(ff), a = i * 2.4 + r(), side = V3(cos(a), .35, sin(a)); side.addScaledVector(tt, -side.dot(tt)).normalize(); leafAt(q, side.multiplyScalar(i === leaves - 1 ? .1 : .95).add(tt.multiplyScalar(.55)).normalize(), r() * TAU); }
    }
  }
}
export function potGeo(r, h) { const o = [[0, 0], [r * .74, 0], [r * .8, .03]], n = 16; for (let i = 1; i <= n; i++) { const t = i / n, w = r * (.8 + .22 * sin(t * PI * .62)); o.push([w + .003, h * t - h / n * .5], [w - .001, h * t]); } const w = o.at(-1)[0]; o.push([w - .02, h + .03], [w - .09, h + .03], [w - .11, h - .02], [w - .13, h - .25]); return L.lathe(o, 88); }
export function buildPlants(M, B) {
  const pot = (x, z, r, h) => { const m = M4(x, -.05, z); B.add(M.pot, potGeo(r, h), m); B.add(M.soil, new THREE.CircleGeometry(r * .9, 40).rotateX(-PI / 2), mul(m, M4(0, h - .16, 0))); return mul(m, M4(0, h - .18, 0)); };
  broadPlant(M, B, pot(-14.75, -33.2, .92, 1.75), { count: 15, h: 3.4, L: 2.3, W: .62, seed: 3, spread: .5, split: .35 });
  broadPlant(M, B, pot(-12.95, -35.4, .85, 1.35), { count: 20, h: 1.5, L: 1.75, W: .62, seed: 8, spread: .75, split: 0, droop: 1.2, rad: .028 });
  const p3 = pot(-10.05, -40.4, .95, 1.6); broadPlant(M, B, p3, { count: 13, h: 5.2, L: 2.5, W: .9, seed: 14, spread: .38, split: .4, droop: .8 }); broadPlant(M, B, p3, { count: 14, h: 1.8, L: 1.6, W: .4, seed: 19, spread: .8, split: 0, base: .45, rad: .022 });
  broadPlant(M, B, pot(-9.7, -51.5, .9, 1.6), { count: 12, h: 3.2, L: 2.2, W: .7, seed: 27, spread: .5, split: .3 });
}
