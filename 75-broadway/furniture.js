// Loose furniture, dining and kitchen pieces, matched to the published render.
import * as THREE from 'three';
import * as L from './lib.js';
import { branchSpray } from './plants.js';
import { THROW } from './throw.js';
const { M4, mul, rbox, cyl, lathe, latheS, softBox, ringSolid, softProf, superellipse, rrect, loft, vtube, bar, pillow, pillowSeam, mix, smooth, clamp, sin, cos, PI, TAU, abs, min, max, hypot, V3, sqrt } = L;

export const RUG = { x: -10.0, z: -11.3, r: 7.75 };
const RY = .035; // rug thickness
export const TABLE = { x: -9.7, z: -11.7 };

const seamRing = (o, y, r = .014) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.map(p => V3(p[0], y, p[1])), true), o.length * 2, r, 6, true);

function rug(M, B) {
  const { x, z, r } = RUG, n = 220;
  const o = Array.from({ length: n }, (_, i) => [cos(-i / n * TAU) * r, sin(-i / n * TAU) * r]);
  B.add(M.rug, ringSolid(o, [[.02, .002], [0, .012], [0, .026], [.012, .034], [.04, RY]], { bottom: false, caps: 6 }), M4(x, 0, z, .5));
}

// arced sofa: seat on a low plinth with a flared wraparound back
function sofa(M, B, m) {
  const R = 13, W = 6.9, bend = (x, y, z) => { const a = x / R, rr = R - z; return [sin(a) * rr, y, R - cos(a) * rr]; }; // concave side toward +z
  B.add(M.rubber, softBox(W - .5, .12, 2.6, .05, { mx: 24, my: 1, mz: 4, k: 2, fn: (x, y, z) => bend(x, y + .12, z - .1) }), m);
  B.add(M.sofa, softBox(W, .5, 3.15, .13, { mx: 40, my: 2, mz: 10, k: 5, belly: .03, fn: (x, y, z) => bend(x, y + .4, z) }), m);
  B.add(M.sofa, softBox(W + .04, .66, 3.2, .24, { mx: 44, my: 3, mz: 14, k: 7, crown: .1, belly: .05, fn: (x, y, z) => { const b = y > 0 ? .012 * sin(x * 2.1 + z) + .008 * sin(z * 4 + x * .7) : 0; return bend(x, y + b + .97, z); } }), m);
  // back: right end, along the arc, wrapping the left end
  const pts = []; for (let i = 0; i <= 26; i++) { const x = mix(3.25, -2.6, i / 26); const q = bend(x, 0, -1.42); pts.push([q[0], q[2]]); }
  const c = bend(-2.6, 0, -1.42 + .85), p0 = pts.at(-1), rx = p0[0] - c[0], rz = p0[1] - c[2]; for (let i = 1; i <= 14; i++) { const a = -i / 14 * 1.45; pts.push([c[0] + rx * cos(a) - rz * sin(a), c[2] + rx * sin(a) + rz * cos(a)]); } // arc leaves the back on its own tangent
  const e0 = pts.at(-1), e1 = pts.at(-2), dl = hypot(e0[0] - e1[0], e0[1] - e1[1]); for (let i = 1; i <= 7; i++) pts.push([e0[0] + (e0[0] - e1[0]) / dl * i * .13, e0[1] + (e0[1] - e1[1]) / dl * i * .13]);
  const F = L.pathFrames(pts), mid = F[12], out = mid.nz < 0 ? 1 : -1; // outward is away from the seat
  const sec = t => {
    const h = mix(2.62, 2.7, smooth(0, .3, t)) - .5 * smooth(.8, 1, t), th = .52, y0 = .3, n = 9, o = [], lean = y => .32 * smooth(.6, 2.7, y) ** 1.2;
    const add = (d, y) => o.push([out * (d + lean(y)), y]);
    for (let i = 0; i <= 7; i++) add(-th / 2 + .02 * sin(i / 7 * PI), mix(y0, h - th / 2, i / 7));
    for (let i = 1; i < 2 * n; i++) { const a = PI - i / (2 * n) * PI; add(cos(a) * th / 2, h - th / 2 + sin(a) * th / 2); }
    for (let i = 7; i >= 0; i--) add(th / 2 + .03 * sin(i / 7 * PI), mix(y0, h - th / 2, i / 7));
    return out > 0 ? o : o.reverse();
  };
  B.add(M.sofa, loft(pts, sec, .24, 8), m);
  // loose cushions leaning on the back
  const put = (mat, x, z, y, w, h, t, lean, yaw, roll, seed) => { const q = bend(x, 0, z), mm = mul(m, M4(q[0], y, q[2], yaw), M4(0, h / 2 * .97, 0, 0, -lean, roll)); B.add(mat, pillow(w, h, t, seed), mm); B.add(mat, pillowSeam(w, h), mm); };
  put(M.oat, -1.42, -.66, 1.31, 1.95, 1.8, .84, .3, -.07, .03, 1); put(M.oat, .88, -.66, 1.31, 1.95, 1.8, .84, .3, .05, -.05, 2);
  put(M.mocha, -1.25, -.02, 1.33, 1.38, 1.18, .66, .38, -.03, .02, 3); put(M.mocha, .72, -.04, 1.33, 1.36, 1.18, .66, .36, .1, -.04, 4);
}

function chaise(M, B, m) {
  const o = superellipse(2.75, 2.12, 2.55, 128), o2 = L.offset(o, -.03);
  B.add(M.rubber, ringSolid(L.offset(o, -.4), [[0, 0], [0, .16]], { caps: 3 }), m);
  B.add(M.sofa, ringSolid(o2, softProf(.14, .72, .1, .1, 6), { caps: 3 }), m);
  const top = 1.24, crown = .1, rt = .27;
  B.add(M.sofa, ringSolid(o, softProf(.63, top, .12, rt, 9), { crown, caps: 16 }), m);
    // cream throw: vertices from a cloth simulation (tools/drape.mjs)
  const raw = Uint8Array.from(atob(THROW.data), c => c.charCodeAt(0)), q = new Int16Array(raw.buffer), { nu, nv, scale } = THROW;
  B.add(M.throwM, L.surf(nu - 1, nv - 1, (u, v) => { const i = (Math.round(v * (nv - 1)) * nu + Math.round(u * (nu - 1))) * 3; return [q[i] * scale, q[i + 1] * scale, q[i + 2] * scale]; }), m);
}

function barrel(M, B, m, seed) {
  const r = 1.36, pts = []; const fw = .95; // U plan open toward +z
  for (let i = 0; i <= 6; i++) pts.push([r - .03 * (1 - i / 6), mix(fw, .08, i / 6)]);
  for (let i = 1; i < 40; i++) { const a = i / 40 * PI; pts.push([r * cos(a), -.0 - r * sin(a) * .98]); }
  for (let i = 0; i <= 6; i++) pts.push([-r + .03 * i / 6, mix(.08, fw, i / 6)]);
  const F = L.pathFrames(pts), o1 = F[23].nz < 0 ? 1 : -1;
  const sec = t => {
    const b = sin(t * PI), h = mix(1.8, 2.42, smooth(.1, .95, b)), th = mix(.5, .56, b), y0 = .13, o = [], n = 9, add = (d, y) => o.push([o1 * d, y]);
    for (let i = 0; i <= 6; i++) add(-th / 2, mix(y0, h - th / 2, i / 6));
    for (let i = 1; i < 2 * n; i++) { const a = PI - i / (2 * n) * PI; add(cos(a) * th / 2, h - th / 2 + sin(a) * th / 2); }
    for (let i = 8; i >= 0; i--) add(th / 2 + .1 * sin(i / 8 * PI) ** .8 - .03 * (1 - i / 8), mix(y0, h - th / 2, i / 8));
    return o1 > 0 ? o : o.reverse();
  };
  B.add(M.boucle, loft(pts, sec, .2, 8), m);
  // D-shaped seat with a front that just clears the arms
  const sr = r - .3, so = []; for (let i = 0; i <= 40; i++) { const a = -i / 40 * PI; so.push([sr * cos(a), .02 + sr * sin(a)]); }
  const fc = 1.12, cr = .3; for (let i = 0; i <= 8; i++) { const a = PI - i / 8 * PI / 2; so.push([-sr + cr + cr * cos(a), fc - cr + cr * sin(a)]); } for (let i = 0; i <= 8; i++) { const a = PI / 2 - i / 8 * PI / 2; so.push([sr - cr + cr * cos(a), fc - cr + cr * sin(a)]); }
  B.add(M.boucle, ringSolid(so, softProf(.13, .86, .04, .1, 5), { caps: 3 }), m);
  B.add(M.boucle, ringSolid(L.offset(so, .015), softProf(.87, 1.42, .13, .2, 8), { crown: .11, caps: 14 }), m);
  B.add(M.rubber, ringSolid(superellipse(1.25, 1.2, 2.4, 60).map(p => [p[0], p[1] - .12]), [[0, .0], [0, .15]], { caps: 2 }), m);
  const pm = mul(m, M4(.08, 1.46, -.42, .12), M4(0, .58, 0, 0, -.42, .1)); B.add(M.mocha, pillow(1.42, 1.16, .64, seed), pm); B.add(M.mocha, pillowSeam(1.42, 1.16), pm);
}

function coffeeTable(M, B, m) {
  B.add(M.tableTop, lathe([[0, .99], [1.9, .99], [2.02, 1.0], [2.1, 1.022], [2.125, 1.04], [2.125, 1.052], [2.11, 1.066], [2.08, 1.072], [1.5, 1.072], [.8, 1.072], [0, 1.072]], 160), m);
  B.add(M.darkMetal, lathe([[0, .0], [1.0, .0], [1.02, .012], [1.02, .03], [1.0, .045], [.9, .28], [.76, .6], [.66, .82], [.62, .99]], 128), m);
  const T = 1.074, at = (x, y, z, ry = 0) => mul(m, M4(x, T + y, z, ry));
  B.add(M.bowl, latheS([[0, .012], [.2, .012], [.3, .03], [.36, .1], [.365, .19], [.34, .2], [.325, .13], [.25, .07], [0, .06]], 72, 40), at(-1.12, 0, .1));
  B.add(M.darkMetal, lathe([[0, .0], [.23, .0], [.245, .01], [.245, .02], [.23, .028], [0, .028]], 60), at(-.72, 0, -.28));
  B.add(M.wax, lathe([[0, .03], [.12, .03], [.13, .045], [.13, .29], [.12, .305], [.05, .3], [0, .295]], 48), at(-.72, 0, -.28)); B.add(M.rubber, cyl(.006, .006, .06, 8), at(-.72, .32, -.28));
  const book = (x, y, z, ry, w, h, d, c) => { const q = at(x, y, z, ry); B.add(c, rbox(w, .014, d, .005, 1), mul(q, M4(0, .008, 0))); B.add(c, rbox(w, .014, d, .005, 1), mul(q, M4(0, h - .008, 0))); B.add(c, rbox(w, h, .016, .006, 1), mul(q, M4(0, h / 2, d / 2 - .006))); B.add(M.paper, rbox(w - .04, h - .03, d - .04, .004, 1), mul(q, M4(0, h / 2, -.012))); return q; };
  book(.0, 0, .62, .1, 1.05, .12, .78, M.bookA); book(.05, .122, .62, .2, .95, .11, .72, M.bookB);
  B.add(M.dish, latheS([[0, .01], [.1, .012], [.17, .04], [.2, .075], [.19, .08], [.15, .045], [0, .026]], 48, 24), at(.02, .235, .56));
  // vase with one sparse airy branch
  const vm = at(.62, 0, .05); B.add(M.ceramicDark, latheS([[0, 0], [.16, 0], [.21, .04], [.3, .24], [.29, .38], [.17, .53], [.105, .58], [.1, .63], [.135, .67], [.115, .672], [.085, .63], [.09, .56], [0, .45]], 80, 70), vm);
  branchSpray(M, B, mul(vm, M4(0, .5, 0)), { seed: 5, stems: 4, len: 2.15, spread: 1.12, leafL: .058, leafW: .034, twigs: 7, leaves: 5, leafMat: [M.leafPale], rad: .0065, droop: .12, flat: true });
}

function torchiere(M, B, m) {
  B.add(M.darkMetal, lathe([[0, 0], [.42, 0], [.435, .012], [.43, .03], [.3, .045], [.05, .055], [.03, .09]], 80), m);
  B.add(M.darkMetal, cyl(.022, .022, 4.75, 20), mul(m, M4(0, 2.4, 0)));
  B.add(M.shade, lathe([[.03, 4.72], [.05, 4.74], [.38, 5.36], [.385, 5.37], [.375, 5.37], [.05, 4.8], [0, 4.79]], 96), m, 'keep');
  B.add(M.lampGlow, latheS([[.355, 5.33], [.345, 5.39], [.29, 5.46], [.17, 5.51], [0, 5.525]], 64, 20), m); // opal diffuser just proud of the rim
}

function diningTable(M, B, m) {
  const half = 5.75, hw = 1.8, o = superellipse(half, hw, 3.1, 160);
  B.add(M.stoneTable, ringSolid(o, [[.55, 2.33], [.12, 2.385], [.03, 2.41], [.006, 2.425], [0, 2.44], [.004, 2.455], [.018, 2.465], [.04, 2.468]], { caps: 6 }), m);
  B.add(M.bronze, rbox(8.3, .16, .34, .02, 2), mul(m, M4(0, 2.24, 0)));
  for (const s of [-1, 1]) {
    const x = s * 4.1, b = (dx, z0, z1, mat, w, t) => B.add(mat, bar([x + s * .32 + dx, .06, z0], [x - s * .12 + dx, 2.3, z1], w, t, .014, V3(0, 0, 1)), m);
    b(.0, -1.22, .5, M.darkwood, .1, .3); b(.12 * s, 1.22, -.5, M.bronze, .07, .27);
    B.add(M.darkMetal, rbox(.26, .055, 2.75, .02, 2), mul(m, M4(x + s * .35, .03, 0))); B.add(M.bronze, rbox(.34, .06, 1.7, .015, 2), mul(m, M4(x - s * .1, 2.29, 0)));
  }
}

// Two crossed frames, each a sculpted apron that runs into a pair of straight, slightly splayed legs
const chairFrame = (() => {
  const s = new THREE.Shape(), top = 1.2; // half width at the shoulder .60, at the foot .69
  s.moveTo(-.69, 0); s.lineTo(-.625, 1.06); s.quadraticCurveTo(-.612, top, -.5, top); s.quadraticCurveTo(-.3, top, -.16, 1.165); s.lineTo(.16, 1.165); s.quadraticCurveTo(.3, top, .5, top); s.quadraticCurveTo(.612, top, .625, 1.06); s.lineTo(.69, 0);
  s.lineTo(.628, 0); s.lineTo(.522, .9); s.quadraticCurveTo(.5, 1.05, .36, 1.06); s.quadraticCurveTo(.18, 1.07, .1, 1.045); s.lineTo(-.1, 1.045); s.quadraticCurveTo(-.18, 1.07, -.36, 1.06); s.quadraticCurveTo(-.5, 1.05, -.522, .9); s.lineTo(-.628, 0); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: .055, bevelEnabled: true, bevelSize: .014, bevelThickness: .014, bevelSegments: 3, curveSegments: 12 }).translate(0, 0, -.0275);
})();
function diningChair(M, B, m) {
  for (const a of [PI / 4, -PI / 4]) B.add(M.chairWood, chairFrame, mul(m, M4(0, a > 0 ? 0 : .002, 0, a)));
  B.add(M.darkMetal, lathe([[0, 1.15], [.085, 1.15], [.09, 1.16], [.09, 1.3], [.2, 1.345], [0, 1.35]], 40), m);
  const so = superellipse(.82, .78, 2.3, 88);
  B.add(M.darkMetal, ringSolid(so, [[.07, 1.335], [.02, 1.35], [.012, 1.365], [.02, 1.385]], { caps: 3 }), m);
  B.add(M.dining, ringSolid(L.offset(so, .012), softProf(1.385, 1.84, .15, .24, 12), { crown: .1, caps: 16 }), m);
  // thin U frame: under the seat, up both sides, into the bolster (back is -z)
  const f = [[-.835, 2.36, -.3], [-.85, 1.95, -.27], [-.85, 1.52, -.22], [-.77, 1.375, -.18], [-.4, 1.352, -.14], [.4, 1.352, -.14], [.77, 1.375, -.18], [.85, 1.52, -.22], [.85, 1.95, -.27], [.835, 2.36, -.3]];
  B.add(M.darkMetal, vtube(f, .025, 100, 12), m);
  const n = 44, pts = Array.from({ length: n + 1 }, (_, i) => { const a = mix(-1.12, 1.12, i / n); return [.95 * sin(a), .2 - .99 * cos(a)]; });
  const sec = t => { const k = sin(t * PI) ** .5, w = .125 + .03 * k, h = .155 + .04 * k; return Array.from({ length: 28 }, (_, j) => { const a = j / 28 * TAU, e = 2 / 2.3; return [Math.sign(cos(a)) * abs(cos(a)) ** e * w, 2.47 + Math.sign(sin(a)) * abs(sin(a)) ** e * h]; }); };
  B.add(M.dining, loft(pts, sec, .13, 9), m);
}

export const ISLAND = { x: 2.3, z: -34.2, w: 12.2, d: 4.5 };
function faucet(M, B, m, s = 1) {
  B.add(M.bronze, lathe([[0, 0], [.1, 0], [.105, .01], [.1, .03], [.065, .04], [.06, .38], [.045, .42]], 40), m);
  B.add(M.bronze, vtube([[0, .35, 0], [0, 1.0, 0], [0, 1.28, .03], [0, 1.44, .17], [0, 1.47, .33], [0, 1.4, .5], [0, 1.24, .56], [0, 1.02, .57]].map(p => p.map(v => v * s)), .042, 60, 16), m);
  B.add(M.bronze, cyl(.055, .05, .2, 24), mul(m, M4(0, .95 * s, .57 * s))); B.add(M.bronze, vtube([[.05, .24, 0], [.2, .26, 0], [.36, .34, 0]], .022, 12, 10), m);
}
function island(M, B) {
  const { x, z, w, d } = ISLAND, m = M4(x, 0, z), o = rrect(w, d, d / 2 - .12, 26);
  B.add(M.bronzeSoft, ringSolid(L.offset(o, -.62), [[0, 0], [0, .72]], { caps: 2 }), m);
  B.add(M.stoneIsland, ringSolid(o, [[.5, .7], [.06, .7], [.015, .712], [0, .74], [0, .8], [0, 1.4], [0, 2.2], [0, 2.86], [.006, 2.9], [.02, 2.905]], { caps: 3 }), m);
  B.add(M.stoneIsland, ringSolid(o, [[.03, 2.92], [.004, 2.925], [0, 2.935], [0, 3.0], [.006, 3.016], [.022, 3.024], [.03, 3.025]], { caps: 8 }), m);
  B.add(M.glowLow, ringSolid(L.offset(o, -.5), [[.0, .672], [0, .69]], { caps: 2 }), m); // light line under the overhang
  const T = 3.026;
  B.add(M.darkMetal, rbox(1.7, .012, 1.25, .005, 1), M4(x + 4.1, T + .002, z - .15)); faucet(M, B, M4(x + 3.4, T, z + .55, PI * .5), .92);
  B.add(M.blackGlass, rbox(2.6, .016, 1.7, .006, 1), M4(x - 3.6, T + .004, z - .1));
  const vm = M4(x - 1.75, T, z + .35); B.add(M.ceramicGrey, latheS([[0, 0], [.2, 0], [.25, .03], [.42, .24], [.55, .52], [.55, .7], [.4, .86], [.26, .92], [.24, .96], [.29, 1.0], [.26, 1.004], [.21, .95], [.22, .88], [0, .7]], 96, 80), vm);
  branchSpray(M, B, mul(vm, M4(0, .8, 0)), { seed: 21, stems: 7, len: 2.45, spread: 1.12, leafL: .19, leafW: .165, twigs: 6, leaves: 8, leafMat: [M.leafSm, M.leafSm, M.leafSm2, M.leafPale], rad: .014, droop: .2, start: .4 });
}

function kitchenProps(M, B, K) {
  const T = 3.052, z = K - 1.0, at = (x, zz = z, ry = 0) => M4(x, T, zz, ry);
  faucet(M, B, at(6.4, K - 1.75), .95);
  const bw = at(4.35, K - 1.05); B.add(M.bowl, latheS([[0, .02], [.2, .02], [.38, .1], [.52, .28], [.5, .29], [.36, .14], [0, .07]], 80, 40), bw);
  [[-.2, 0, .1], [.12, 0, -.14], [.2, 0, .16], [-.06, .14, .02], [-.12, 0, -.2], [.12, .13, .06]].forEach(([a, b, c], i) => (B.lemons ??= []).push(mul(bw, M4(a, .2 + b, c, i * 1.7, 1.3 + i * .5, i))));
  let bx = 2.32; [[.13, 1.0, M.bookK], [.16, 1.08, M.bookR], [.1, .92, M.bookA], [.15, 1.02, M.bookT], [.12, .95, M.bookK]].forEach(([t, h, c], i) => { const l = i > 2 ? -.12 : -.06, q = mul(at(bx + t / 2, K - 1.3, .12), M4(0, h / 2 + .01, 0, 0, 0, l)); B.add(c, rbox(t, h, .76, .012, 2), q); B.add(M.paper, rbox(t - .03, h - .04, .75, .004, 1), mul(q, M4(0, .012, -.012))); bx += t + .02; });
  const cb = [[8.9, .3, 0], [9.28, .22, .1], [9.02, .12, .2]]; cb.forEach(([x, l, i], k) => (B.boards ??= []).push(mul(at(x, K - 1.75 + k * .1, 0), M4(0, .74 - k * .12, 0, 0, 0, PI / 2), M4(0, 0, 0, 0, -PI / 2 + .1, 0))));
}

function directorChair(M, B, m) {
  const t = (a, b, r = .035) => B.add(M.teak, vtube([a, b], r, 2, 12, { straight: true }), m), w = .92;
  for (const s of [-1, 1]) {
    t([s * w, .04, .72], [s * w, .04, -.72], .04); t([s * w, .04, -.6], [s * w, 2.15, -.6], .036); t([s * w, .04, .6], [s * w, 2.1, .55], .036);
    B.add(M.teak, rbox(.16, .05, 1.42, .022, 3), mul(m, M4(s * w, 2.14, 0))); t([s * w, 2.1, -.6], [s * (w - .02), 3.05, -.82], .034); t([s * w, 1.42, .6], [s * w, 1.42, -.6], .03);
  }
  for (const z of [.52, -.52]) { t([-w, .08, z], [w, 1.4, z + .05]); t([w, .08, z + .06], [-w, 1.4, z - .01]); }
  B.add(M.canvas, L.surf(16, 10, (u, v) => [mix(-w, w, u), 1.46 - .13 * sin(u * PI) - .02 * sin(v * PI), mix(-.62, .6, v)]), m);
  B.add(M.canvas, L.surf(16, 10, (u, v) => [mix(-w, w, u), mix(2.3, 3.04, v), mix(-.66, -.83, v) - .16 * sin(u * PI)]), m);
}

export function buildFurniture(M, B, K) {
  rug(M, B);
  sofa(M, B, M4(-14.15, RY * .6, -19.75, .36));
  chaise(M, B, M4(-7.75, RY * .6, -17.35, .3));
  barrel(M, B, M4(-10.45, RY, -7.05, 2.78), 11); barrel(M, B, M4(-15.75, RY, -12.0, 1.42), 12);
  coffeeTable(M, B, M4(TABLE.x, RY, TABLE.z, .385, 0, 0, [.95, 1, .95]));
  torchiere(M, B, M4(-17.75, 0, -14.8));
  const T = { x: -2.35, z: -24.5 }; diningTable(M, B, M4(T.x, 0, T.z, -.03));
  for (const [i, dx] of [-2.75, 0, 2.75].entries()) { diningChair(M, B, M4(T.x + dx - .25, 0, T.z + 2.4 + (i - 1) * .05, PI + [.05, -.04, .06][i])); diningChair(M, B, M4(T.x + dx + .62, 0, T.z - 2.4, [.04, -.06, .03][i])); }
  island(M, B); kitchenProps(M, B, K);
  directorChair(M, B, M4(-13.05, -.05, -42.2, .55)); directorChair(M, B, M4(-10.6, -.05, -46.3, -.35));
  const st = M4(-12.0, -.05, -44.6); B.add(M.teak, lathe([[0, 0], [.42, 0], [.44, .02], [.44, .08], [.3, .12], [.3, 1.3], [.62, 1.36], [.64, 1.38], [.64, 1.45], [.62, 1.47], [0, 1.47]], 56), st);
}
// plan circles used by the camera clearance check
export const OBSTACLES = [[-14.15, -19.75, 3.6], [-7.75, -17.35, 2.8], [-10.45, -7.05, 1.75], [-15.75, -12.0, 1.75], [TABLE.x, TABLE.z, 2.13], [-13.24, -23.5, 1.8], [-17.75, -14.8, .45], [-7.5, -24.5, 1.9], [-5.1, -24.5, 3.4], [-2.35, -24.5, 3.4], [.4, -24.5, 3.4], [2.6, -24.5, 1.9], [-1.6, -34.2, 2.3], [2.3, -34.2, 2.3], [6.2, -34.2, 2.3]];
