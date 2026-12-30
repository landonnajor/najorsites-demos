// Room envelope traced from the published plan: curved glass, ceiling cove, kitchen wall, balcony.
import * as THREE from 'three';
import * as L from './lib.js';
const { P, M4, Batch, rbox, cyl, sweep, spline, polyMesh, mix, sin, cos, PI, TAU, abs, min, max, hypot, atan2, smooth, V3 } = L;
export const H = 10.5;
export const GLASS = spline([[290, 520], [290, 560], [290, 605], [286, 632], [268, 655], [225, 697], [180, 740], [157, 765], [138, 795], [122, 835], [108, 905], [95, 985], [87, 1065], [88, 1110], [99, 1150], [120, 1188], [150, 1220], [213, 1268], [293, 1324], [368, 1376], [440, 1426]].map(p => P(...p)), 260);
export const COLUMN = { x: -13.24, z: -23.5, r: 1.8 };
export const COVE = spline([[-17.0, -17.6], [-16.0, -15.6], [-13.7, -14.6], [-10.8, -15.0], [-7.6, -17.1], [-3.0, -20.9], [2.9, -24.6], [6.6, -27.4], [6.9, -30.3], [3.6, -32.4], [-0.8, -31.0], [-4.9, -27.6], [-8.7, -24.1], [-12.3, -21.0], [-15.4, -19.4]], 240, true);
const WALLS = [[440, 1426], [440, 1420], [1018, 565], [1018, 440], [875, 440], [875, 500], [872, 540], [855, 562], [826, 570], [826, 515], [290, 515]].map(p => P(...p));
export const ROOM = [...GLASS, ...WALLS];
export const BALC_EDGE = spline([[150, 768], [155, 700], [157, 620], [155, 500], [145, 400], [122, 290], [108, 175]].map(p => P(...p)), 80);
const rev = p => p.slice().reverse();
const alongS = (path, s) => { let L0 = 0; for (let i = 1; i < path.length; i++) { const a = path[i - 1], b = path[i], d = hypot(b[0] - a[0], b[1] - a[1]); if (L0 + d >= s) { const t = (s - L0) / d; return { x: mix(a[0], b[0], t), z: mix(a[1], b[1], t), a: atan2(b[0] - a[0], b[1] - a[1]) }; } L0 += d; } const a = path.at(-2), b = path.at(-1); return { x: b[0], z: b[1], a: atan2(b[0] - a[0], b[1] - a[1]) }; };

export function buildShell(M, B) {
  const G = rev(GLASS); // outward normal along this direction
  // floor: a grid is not needed, light comes from maps
  const floorIn = L.pathFrames(G).map(f => [f.x + f.nx * .1, f.z + f.nz * .1]);
  B.add(M.floor, polyMesh([...rev(floorIn), ...WALLS.map(p => p)], 0));
  // slab under the glass and out to the edge
  const living = L.pathFrames(G).filter((f, i) => f.z > P(0, 772)[1]).map(f => [f.x + f.nx * 1.15, f.z + f.nz * 1.15]);
  const edge = [...living, ...BALC_EDGE.slice(3)]; // tip -> balcony end
  const back = [P(118, 170), P(290, 335), P(290, 515)];
  const cei = [...edge, P(290, 175), P(290, 515), ...rev(WALLS).slice(1)];
  // the visible ceiling stops inside the head track; the former overhang only keeps casting the same sun shadow
  const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide }); ghost.userData = { noAO: true, skipBake: true, noReceive: true };
  const ceiIn = [...L.pathFrames(G).map(f => [f.x + f.nx * .06, f.z + f.nz * .06]), P(290, 512), ...rev(WALLS).slice(1)];
  B.add(M.ceiling, polyMesh(rev(ceiIn), H, { holes: [COVE], down: true }));
  B.add(ghost, polyMesh(rev(cei), H, { holes: [COVE], down: true }));
  B.add(ghost, polyMesh(cei, H + 2.4)); // blocks the sun from above
  B.add(M.balconyFloor, polyMesh(rev([...edge, ...back, ...GLASS.filter((_, i) => i % 2 === 0)]), -.06));
  B.add(M.ceiling, polyMesh(rev([...edge, ...back, ...GLASS.filter((_, i) => i % 2 === 0)]), -1.1, { down: true }));
  // slab edges with a soft bronze nosing
  B.add(ghost, sweep(edge, [[-.03, H - .001], [.03, H + .005], [.08, H + .05], [.1, H + .12], [.1, H + 2.3]]), null, 'keep');
  B.add(M.slabEdge, sweep(edge, [[0, -1.12], [.08, -1.05], [.1, -.2], [.07, -.08], [0, -.05]]), null, 'keep');

  // glazing tracks
  const trackB = [[-.17, 0], [-.17, .05], [-.155, .065], [.155, .065], [.17, .05], [.17, -.06]], trackT = [[.13, H], [.13, H - .06], [.115, H - .075], [-.115, H - .075], [-.13, H - .06], [-.13, H]];
  B.add(M.frame, sweep(G, trackB), null, 'keep'); B.add(M.frame, sweep(G, rev(trackT)), null, 'keep');
  // mullions: positions in feet along the glass from the kitchen end, tuned to the published view
  for (const s of [.15, 4.9, 9.7, 16.05, 19.6, 30.1, 37.4, 42.4, 47.4, 52.4, 57.2, 61.3]) {
    const m = alongS(GLASS, s); B.add(M.frame, rbox(.1, H, .27, .015, 2), M4(m.x, H / 2, m.z, m.a + PI / 2));
    B.add(M.darkMetal, rbox(.035, H - .1, .3, .008, 1), M4(m.x, H / 2, m.z, m.a + PI / 2));
  }
  // column with a hairline shadow gap at the floor
  const { x, z, r } = COLUMN;
  B.add(M.column, L.lathe([[r - .03, .0], [r - .03, .03], [r, .05], [r, 2], [r, 5], [r, 8], [r, H - .02], [r + .002, H]], 128), M4(x, 0, z));

  // ── recessed cove: lip, light trough, quarter-round riser, upper panel
  const n = COVE.length, inn = COVE; // outline is the lip edge
  const N = L.outNormals(inn), dir = L.inPoly(inn, inn[0][0] + N[0][0] * .05, inn[0][1] + N[0][1] * .05) ? -1 : 1; // +dir = away from the opening
  const ringAt = (o, y, g) => inn.map((p, i) => [p[0] + N[i][0] * dir * o, y, p[1] + N[i][1] * dir * o, g]);
  const prof = []; const top = H + 1.02, R = .78, off = .5;
  // crisp white plaster lip: a small eased edge, a plain upstand, then the hidden trough
  const lipP = [[0, H - .001], [0, H + .17]], lip = sweep([...inn, inn[0]], dir > 0 ? lipP : lipP.reverse()), lu = lip.attributes.uv; for (let i = 0; i < lu.count; i++) lu.setXY(i, .1, 0); B.add(M.lip, lip, null, 'keep');
  prof.push([.0, H + .17, .3], [.1, H + .172, .6], [off - .05, H + .175, 1.35]);
  for (let i = 1; i <= 16; i++) { const v = i / 16; prof.push([off - .34 * v ** 2.2, H + .175 + (top - H - .175) * v, 1.15 * Math.exp(-v * 2.1) + .28]); }
  const g0 = prof.at(-1);
  const cg = (() => {
    const pos = [], uv = [], idx = [], cx = inn.reduce((s, p) => s + p[0], 0) / n, cz = inn.reduce((s, p) => s + p[1], 0) / n; let rows = 0;
    for (const [o, y, g] of prof) { for (const p of ringAt(o, y, g)) { pos.push(p[0], p[1], p[2]); uv.push(g, 0); } rows++; }
    const last = ringAt(g0[0], g0[1], g0[2]); for (const k of [.999]) { for (const p of last) { pos.push(cx + (p[0] - cx) * k, top + .001, cz + (p[2] - cz) * k); uv.push(.20, 0); } rows++; }
    for (let k = 1; k <= 34; k++) { const t = 1 - (k / 34) ** 1.4 * .9999; for (const p of last) { const x = cx + (p[0] - cx) * t, z = cz + (p[2] - cz) * t, d = L.polyDist(last.map(q => [q[0], q[2]]).filter((_, i) => i % 4 === 0), x, z); pos.push(x, top, z); uv.push(.18 * Math.exp(-d * .4) + .22 * Math.exp(-d * .06), 0); } rows++; }
    for (let r = 0; r < rows - 1; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = r * n + i, b = r * n + j, c = a + n, d = b + n; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    // upper panel must face down
    const nn = g.attributes.normal; if (nn.getY((rows - 3) * n) > 0) { const I = g.index.array; for (let i = 0; i < I.length; i += 3) { const t = I[i]; I[i] = I[i + 1]; I[i + 1] = t; } g.computeVertexNormals(); }
    return g;
  })();
  B.add(M.cove, cg, null, 'keep');

  // ── kitchen wall. front plane z = K, wall behind
  const K = P(0, 570)[1], W = P(0, 515)[1], X = px => P(px, 0)[0];
  const D = K - W, box3 = (m, x0, x1, y0, y1, z0, z1, r = .02, uv) => B.add(m, rbox(x1 - x0, y1 - y0, z1 - z0, r, 2), M4((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), uv);
  const kL = X(322), kOv = X(400), kR = X(474), sR = X(640), eR = X(822);
  box3(M.oakDark, kL + .02, kR - .02, .3, H - .03, W, K - .1, .01);
  box3(M.oakDark, sR + .02, eR - .02, .3, H - .03, W, K - .1, .01);
  box3(M.rubber, kL + .05, eR - .05, 0, .32, W, K - .28, .01);
  const g = .012, door = (x0, x1, y0, y1) => box3(M.oak, x0 + g, x1 - g, y0 + g, y1 - g, K - .09, K, .012);
  const up = 8.35, handle = (x, y0, y1) => { B.add(M.bronze, rbox(.075, y1 - y0, .06, .02, 3), M4(x, (y0 + y1) / 2, K + .13)); for (const y of [y0 + .12, y1 - .12]) B.add(M.bronze, rbox(.045, .045, .13, .01, 1), M4(x, y, K + .06)); };
  const kc = (kL + kOv) / 2 + .15; // tall door | oven tower | tall door
  const o0 = kc + 1.05, o1 = o0 + 2.55;
  door(kL, kc - .85, .32, up); door(kc - .85, o0, .32, up); door(kL, o0, up, H - .04); door(o0, o1, up, H - .04); door(o1, kR, up, H - .04); door(o1, kR, .32, up); door(o0, o1, 6.95, up); door(o0, o1, .32, 2.5);
  handle(o0 - .17, 2.6, 5.9); handle(o1 + .17, 2.6, 5.9);
  // oven stack
  const oc = (o0 + o1) / 2, ow = o1 - o0 - .05;
  box3(M.blackGlass, oc - ow / 2, oc + ow / 2, 2.53, 4.62, K - .1, K + .035, .02); box3(M.blackGlass, oc - ow / 2, oc + ow / 2, 4.66, 6.92, K - .1, K + .035, .02);
  for (const [y0, y1] of [[2.75, 3.95], [5.15, 6.5]]) box3(M.ovenIn, oc - ow / 2 + .32, oc + ow / 2 - .32, y0, y1, K + .03, K + .042, .005);
  for (const y of [4.13, 5.0]) { B.add(M.steel, cyl(.028, .028, ow - .4, 20).rotateZ(PI / 2), M4(oc, y, K + .15)); for (const s of [-1, 1]) B.add(M.steel, rbox(.05, .05, .13, .01, 1), M4(oc + s * (ow / 2 - .35), y, K + .09)); }
  for (const dx of [-.55, .55]) B.add(M.steel, cyl(.07, .075, .09, 32).rotateX(PI / 2), M4(oc + dx, 4.4, K + .08));
  box3(M.steel, oc - .28, oc + .28, 4.36, 4.45, K + .03, K + .04, .003);
  // tall units right of the niche
  const n2 = 3; for (let i = 0; i < n2; i++) { const a = mix(sR, eR, i / n2), b = mix(sR, eR, (i + 1) / n2); door(a, b, .32, up); door(a, b, up, H - .04); }
  handle(mix(sR, eR, 1 / 3) - .17, 2.9, 6.2); handle(mix(sR, eR, 1 / 3) + .17, 2.9, 6.2); handle(mix(sR, eR, 2 / 3) + .17, 2.9, 6.2);
  // stone niche: returns, splash, counter, drawers
  const nz = W + .12;
  box3(M.stoneSplash, kR, sR, 3.05, H - .02, W, nz, .008); box3(M.stoneSplash, kR, kR + .1, 3.05, H - .02, nz, K - .02, .01); box3(M.stoneSplash, sR - .1, sR, 3.05, H - .02, nz, K - .02, .01);
  box3(M.stoneSplash, kR + .1, sR - .1, 2.92, 3.05, nz, K + .02, .018);
  box3(M.bronze, kR - .035, kR + .02, .32, H - .02, K - .08, K + .012, .008); box3(M.bronze, sR - .02, sR + .035, .32, H - .02, K - .08, K + .012, .008);
  box3(M.oakDark, kR + .05, sR - .05, .3, 2.9, W, K - .12, .01);
  for (let i = 0; i < 3; i++) { const a = mix(kR, sR, i / 3), b = mix(kR, sR, (i + 1) / 3); box3(M.oak, a + g, b - g, 1.7, 2.8, K - .11, K - .02, .012, 'swap'); box3(M.oak, a + g, b - g, .32, 1.68, K - .11, K - .02, .012, 'swap'); }
  box3(M.glowStrip, kR + .2, sR - .2, H - .07, H - .045, K - .5, K - .44, .004);
  box3(M.glowLow, kR + .15, sR - .15, 2.885, 2.91, K - .07, K - .03, .004);
  box3(M.plaster, kR, sR, H - .06, H + .2, W, K - .6, .01); box3(M.oak, kR + .02, sR - .02, H - .34, H - .02, K - .2, K - .02, .012, 'swap');
  // walls behind, return next to the drapery, rounded end, corridor and long diagonal wall
  const wall = (a, b, y0 = 0, y1 = H, m = M.plaster) => { const A = P(...a), C = P(...b); B.add(m, sweep([A, C], [[0, y0], [0, y1]]), null, 'keep'); };
  B.add(M.plaster, rbox(X(322) - X(284), H, 1.1, .02, 2), M4((X(284) + X(322)) / 2 - .01, H / 2, W + .4));
  B.add(M.plaster, rbox(X(877) - X(284), H, .5, .02, 1), M4((X(877) + X(284)) / 2, H / 2, W - .27)); B.add(ghost, rbox(X(877) - X(280), H + 2.4, .5, .02, 1), M4((X(877) + X(280)) / 2, H / 2 + 1, W - .27));
  B.add(M.plaster, sweep(spline([[826, 571], [848, 566], [866, 550], [874, 530], [875, 500], [875, 432]].map(p => P(...p)), 40), [[0, H], [0, 0]]), null, 'keep');
  B.add(M.plaster, rbox(X(1030) - X(866), H + 2.4, .5, .02, 1), M4((X(1030) + X(866)) / 2, H / 2 + 1, P(0, 440)[1] - .4)); const cz = P(0, 440)[1]; for (let i = 0; i < 4; i++) box3(M.oak, mix(X(874), X(1020), i / 4) + g, mix(X(874), X(1020), (i + 1) / 4) - g, .02, H - .02, cz - .1, cz, .012);
  B.add(M.plaster, rbox(.5, H + 2.4, 10, .02, 1), M4(X(1018) + .2, H / 2 + 1, P(0, 500)[1]));
  // solid backing for the corridor and closed ends to the ceiling void, so no sun slips in
  B.add(M.plaster, rbox(.6, H + 2.4, 5.6, .02, 1), M4(X(875) - .36, H / 2 + 1.1, P(0, 474)[1]));
  B.add(ghost, rbox(.4, 2.3, 21, .02, 1), M4(X(290) + .1, H + 1.22, P(0, 340)[1])); B.add(ghost, rbox(11, 2.3, .4, .02, 1), M4(X(195), H + 1.22, P(0, 177)[1]));
  // diagonal wall with a run of oak panels between plaster
  const A = P(440, 1424), C = P(1018, 565), len = hypot(C[0] - A[0], C[1] - A[1]), ang = atan2(C[0] - A[0], C[1] - A[1]), put = (m, s0, s1, y0, y1, t, r = .012) => { const s = (s0 + s1) / 2, nx = cos(ang), nz2 = -sin(ang), o = (t > .3 ? .22 : .1) - t / 2; B.add(m, rbox(t, y1 - y0, s1 - s0, r, 2), M4(A[0] + sin(ang) * s + nx * (o), (y0 + y1) / 2, A[1] + cos(ang) * s + nz2 * (o), ang)); };
  put(M.plaster, -.5, len + .5, 0, H + 2, .25);
  for (let i = 0; i < 9; i++) put(M.oak, 14 + i * 2.9 + g, 14 + (i + 1) * 2.9 - g, .3, H - .25, .42);
  put(M.bronze, 14, 14 + 9 * 2.9, .05, .29, .36); put(M.plaster, .05, 13.98, 0, H, .4); put(M.plaster, 14 + 9 * 2.9 + .02, len, 0, H, .4);
  // bedroom glass beyond the balcony, drawn curtains
  const bed = [P(290, 515), P(290, 335), P(118, 170)]; B.add(ghost, sweep(spline(bed, 300).map((p, i) => [p[0] + .45 + .09 * sin(i * 1.3), p[1] - .1]), [[0, 0], [0, H]]), null, 'keep');
  for (const s of [0, 4.7, 9.6, 14.5, 19.4, 22.2]) { const m = alongS(bed, s); B.add(ghost, rbox(.1, H, .27, .015, 2), M4(m.x, H / 2, m.z, m.a + PI / 2)); }
  

  // sheer drapery stacked where the glass meets the kitchen
  const cur = (x0, z0, x1, z1, folds, amp, seed) => surf2(x0, z0, x1, z1, folds, amp, seed);
  B.add(M.sheer, cur(X(301), P(0, 603)[1], X(318), P(0, 556)[1], 9, .17, 1), null, 'keep');
  B.add(M.sheer, cur(X(306), P(0, 590)[1], X(323), P(0, 566)[1], 5, .13, 2), null, 'keep');


  // balcony rail: frameless glass in a low shoe, so nothing crosses the horizon
  const rail = BALC_EDGE.map(p => [p[0] + .28, p[1]]);
  B.add(M.frame, sweep(rail, [[-.06, -.05], [-.06, .2], [.06, .2], [.06, -.05]].reverse()), null, 'keep');
  return { edge, rail, bed, track: G };
  function surf2(x0, z0, x1, z1, folds, amp, seed) {
    const r = L.rng(seed), ph = [r() * 6, r() * 6, r() * 6], len2 = hypot(x1 - x0, z1 - z0), nx = (z1 - z0) / len2, nz3 = -(x1 - x0) / len2;
    return L.surf(folds * 22, 24, (u, v) => { const uu = u + .035 * sin(u * 9 + ph[0]) + .02 * sin(u * 21 + ph[1]), w = uu * folds * TAU, flare = 1 + .12 * (1 - v) * sin(u * 7 + ph[0]), d = amp * flare * (.72 + .35 * sin(u * 13 + ph[2])) * (sin(w + .5 * sin(w * .5 + ph[1]) + .25 * (1 - v)) + .3 * sin(2 * w + ph[2] + .5 * v)), s = u + .018 * sin(2 * w + .8) * (1 - .3 * v) + .012 * (1 - v) * sin(u * 23 + ph[1]); return [mix(x0, x1, s) + nx * d, mix(.03, H - .06, v), mix(z0, z1, s) + nz3 * d]; });
  }
}
// clear panes; one continuous curved sheet each
export function buildGlass(mat, railMat, paths) {
  const out = []; const mk = (path, y0, y1, m) => { const g = sweep(path, [[0, y0], [0, y1]]), me = new THREE.Mesh(g, m); me.renderOrder = 10; me.userData = { noAO: true, glass: true }; out.push(me); };
  mk(paths.track, .06, H - .07, mat); mk(paths.rail, .2, 3.5, railMat); return out;
}
