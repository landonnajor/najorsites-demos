// Offline tool (?bake=1): multi-bounce diffuse light captured from the room itself.
import * as THREE from 'three';
import { GI, LM, inMat } from './materials.js';
import { H, ROOM, GLASS, BALC_EDGE } from './shell.js';
import { inPoly, polyDist, V3 } from './lib.js';
// Vertex clustering: the bounce pass only needs the masses, so fine geometry is thinned first
function thin(g, c = .1) {
  const p = g.attributes.position, u = g.attributes.uv, I = g.index ? g.index.array : null, n = I ? I.length : p.count, seen = new Map(), P = [], UV = [], tri = new Set(), a = V3(), b = V3(), d = V3();
  const id = i => { const k = Math.round(p.getX(i) / c) + '_' + Math.round(p.getY(i) / c) + '_' + Math.round(p.getZ(i) / c); let v = seen.get(k); if (v === undefined) seen.set(k, v = i); return v; };
  for (let t = 0; t < n; t += 3) { const x = id(I ? I[t] : t), y = id(I ? I[t + 1] : t + 1), z = id(I ? I[t + 2] : t + 2); if (x === y || y === z || x === z) continue; const m = Math.min(x, y, z), k = (m === x ? [x, y, z] : m === y ? [y, z, x] : [z, x, y]).join(); if (tri.has(k)) continue; tri.add(k); for (const q of [x, y, z]) { P.push(p.getX(q), p.getY(q), p.getZ(q)); UV.push(u.getX(q), u.getY(q)); } }
  const N = []; for (let i = 0; i < P.length; i += 9) { a.set(P[i], P[i + 1], P[i + 2]); b.set(P[i + 3], P[i + 4], P[i + 5]).sub(a); d.set(P[i + 6], P[i + 7], P[i + 8]).sub(a); b.cross(d).normalize(); for (let k = 0; k < 3; k++) N.push(b.x, b.y, b.z); }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); return o;
}
export async function bake({ renderer, scene, ext, light, U, X, M, interior, setLight }, { state, bounces = 5 } = {}) {
  // one merged, vertex-coloured mesh for the masses; the view outside becomes a single cube
  const T0 = performance.now(), ALB = { plaster: '#e6e1d9', ceiling: '#ebe7e1', cove: '#ece6dd', lip: '#ebe7e1', chairWood: '#2d241f', column: '#ebe7e1', floor: '#cfc8bc', balconyFloor: '#c8c1b5', oak: '#cdb794', stoneIsland: '#c4bdb2', stoneSplash: '#cdbda4', stoneTable: '#d6cdbf', sofa: '#c2b5a0', boucle: '#d0cac0', dining: '#cbbfab', oat: '#c9bca8', mocha: '#7d6650', rug: '#81746a', darkwood: '#2d221c', tableTop: '#2a2321', teak: '#8f6a48', bronze: '#5a4731', bronzeSoft: '#6a5846', frame: '#5c4c3c', slabEdge: '#5a4a38' };
  const COARSE = { cove: .45, sofa: .24, dining: .17, pot: .2, boucle: .24, mocha: .2, oat: .22, column: .4, rug: .5, bronzeSoft: .3, slabEdge: .3, frame: .14 }, SKIP = new Set(['ink', 'steel', 'rubber', 'soil', 'paper', 'bookA', 'bookB', 'bookR', 'bookK', 'bookT', 'wax', 'ceramicGrey', 'ceramicDark', 'bowl', 'lemon', 'wooden_cutting_board', 'ovenIn']);
  const root = new THREE.Scene(), pos = [], nor = [], uv = [], cl = [], C = new THREE.Color(), nameOf = new Map(Object.entries(M).map(([k, v]) => [v, k])), keep = [];
  scene.traverse(o => { if (o.isLight) keep.push(o); }); let t0n = 0;
  scene.traverse(o => { if (!o.isMesh || o.userData.skipBake || o.userData.glass) return; const nm = nameOf.get(o.material); if (o.material.userData.thin || nm === 'glowStrip' || nm === 'glowLow' || nm === 'lampGlow') { keep.push(o); return; } let g = o.geometry; const n = (g.index ? g.index.count : g.attributes.position.count) / 3; t0n += n; if (SKIP.has(nm)) return; g = COARSE[nm] ? thin(g, COARSE[nm]) : n > 1500 ? thin(g) : g.index ? g.toNonIndexed() : g; (window.__tri ??= {})[nm] = (g.index ? g.index.count : g.attributes.position.count) / 3 | 0; C.set(ALB[nm] || '#' + o.material.color.getHexString()); const v = V3(), P = g.attributes.position, N = g.attributes.normal, u = g.attributes.uv; for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); pos.push(v.x, v.y, v.z); v.fromBufferAttribute(N, i).transformDirection(o.matrixWorld); nor.push(v.x, v.y, v.z); uv.push(nm === 'cove' ? u.getX(i) : 0, 0); cl.push(C.r, C.g, C.b); } });
  const mm = inMat({ color: '#fff', vertexColors: true, roughness: 1, specularIntensity: 0 }, { glow: true, spec: 0 }), cells = new Map();
  for (let i = 0; i < pos.length; i += 9) { const k = Math.floor((pos[i] + pos[i + 3] + pos[i + 6]) / 16.5) + '_' + Math.floor((pos[i + 2] + pos[i + 5] + pos[i + 8]) / 16.5) + '_' + (pos[i + 1] > 9 ? 1 : 0); let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(i); }
  for (const list of cells.values()) { const g = new THREE.BufferGeometry(); for (const [n, a, k] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', cl, 3]]) { const f = new Float32Array(list.length * 3 * k); list.forEach((i, j) => { const o = i / 3 * k; for (let q = 0; q < 3 * k; q++) f[j * 3 * k + q] = a[o + q]; }); g.setAttribute(n, new THREE.BufferAttribute(f, k)); } g.computeBoundingSphere(); const m = new THREE.Mesh(g, mm); m.castShadow = m.receiveShadow = true; root.add(m); }
  keep.forEach(o => { root.add(o); if (o.target) root.add(o.target); });
  console.log('bake triangles', Math.round(t0n), '->', pos.length / 9, 'cells', cells.size);
  setLight(state); X.uBoost.value = light.boost; U.uCove.value.multiplyScalar(light.coveB); U.uBake.value = 1; U.uAmb.value.setRGB(0, 0, 0); U.uOut.value.setRGB(0, 0, 0); U.uGI.value = 1; U.uLM.value = 0; light.data = null;
  const bg = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }), bc = new THREE.CubeCamera(60, 600000, bg); bc.position.copy(U.uBoxC.value); renderer.autoClear = true; bc.update(renderer, ext); renderer.autoClear = false;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { c: { value: bg.texture } }, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); }', fragmentShader: 'uniform samplerCube c; varying vec3 d; void main(){ gl_FragColor=vec4(textureCube(c,vec3(-d.x,d.yz)).rgb,1.); }' })); sky.frustumCulled = false; sky.renderOrder = -10; root.add(sky); root.updateMatrixWorld(true);
  const half = THREE.DataUtils.toHalfFloat, yieldNow = () => new Promise(r => setTimeout(r));
  interior.forEach(m => { m.side = THREE.DoubleSide; m.shadowSide = THREE.DoubleSide; m.needsUpdate = true; });
  const SZ = 480, atlas = new THREE.WebGLRenderTarget(SZ, SZ, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), px = new Float32Array(SZ * SZ * 4);
  const view = (fov, n, dir, up) => { const c = new THREE.PerspectiveCamera(fov, 1, .04, 300); c.up.set(...up); c.lookAt(...dir); c.updateProjectionMatrix(); return [c]; };
  const shoot = ([c], p, cx, cy, n) => { c.position.copy(p); c.updateMatrixWorld(true); atlas.viewport.set(cx, cy, n, n); atlas.scissor.set(cx, cy, n, n); atlas.scissorTest = true; renderer.setRenderTarget(atlas); renderer.clear(); renderer.render(root, c); };
  const read = () => { renderer.readRenderTargetPixels(atlas, 0, 0, SZ, SZ, px); };
  root.matrixWorldAutoUpdate = false; root.matrixAutoUpdate = false;
  // ── volume probes
  const F = 20, per = Math.floor(SZ / F), [nx, ny, nz] = GI.n, NP = nx * ny * nz, dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], cams = dirs.map(d => view(90, F, d, d[1] ? [0, 0, 1] : [0, 1, 0]));
  const rays = cams.map(([c]) => { const o = []; c.updateMatrixWorld(true); const q = c.quaternion; for (let j = 0; j < F; j++) for (let i = 0; i < F; i++) { const a = (i + .5) / F * 2 - 1, b = (j + .5) / F * 2 - 1, w = 1 / (1 + a * a + b * b) ** 1.5, d = V3(a, b, -1).normalize().applyQuaternion(q); o.push(d.x, d.y, d.z, w); } return o; });
  const probe = i => V3(GI.min[0] + GI.size[0] * (i % nx) / (nx - 1), GI.min[1] + GI.size[1] * (Math.floor(i / nx) % ny) / (ny - 1), GI.min[2] + GI.size[2] * Math.floor(i / nx / ny) / (nz - 1));
  const balc = [...BALC_EDGE, [-8, -48], [-8, -31]], used = (x, z, m) => inPoly(ROOM, x, z) || (polyDist(GLASS, x, z) < m && !(x > 0 && z > -40)) || inPoly(balc, x, z), list = []; for (let i = 0; i < NP; i++) { const p = probe(i); if (used(p.x, p.z, 1.2)) list.push(i); }
  async function volume() {
    const out = new Float32Array(NP * 12), ok = new Float32Array(NP); const cap = Math.floor(per * per / 6);
    for (let s = 0; s < list.length; s += cap) {
      const e = Math.min(list.length, s + cap); for (let i = s; i < e; i++) { const p = probe(list[i]); for (let f = 0; f < 6; f++) { const k = (i - s) * 6 + f; shoot(cams[f], p, (k % per) * F, Math.floor(k / per) * F, F); } } read();
      for (let n = s; n < e; n++) { const i = list[n], A = new Float64Array(12); let W = 0, V = 0; for (let f = 0; f < 6; f++) { const k = (n - s) * 6 + f, X0 = (k % per) * F, Y0 = Math.floor(k / per) * F, R = rays[f]; for (let j = 0; j < F; j++) for (let a = 0; a < F; a++) { const o = ((Y0 + j) * SZ + X0 + a) * 4, r = (j * F + a) * 4, w = R[r + 3]; W += w; V += w * px[o + 3]; for (let c = 0; c < 3; c++) { const L = Math.min(px[o + c], 60) * w; A[c * 4] += L; A[c * 4 + 1] += L * R[r]; A[c * 4 + 2] += L * R[r + 1]; A[c * 4 + 3] += L * R[r + 2]; } } }
        ok[i] = V / W > .8 ? 1 : 0; for (let c = 0; c < 3; c++) for (let q = 0; q < 4; q++) out[c * NP * 4 + i * 4 + q] = A[c * 4 + q] / W; }
      if ((s / cap | 0) % 8 === 0) await yieldNow();
    }
    let bad = ok.reduce((n, v) => n + (v ? 0 : 1), 0); const total = bad;
    for (let it = 0; it < 12 && bad; it++) { const ok2 = ok.slice(); for (let i = 0; i < NP; i++) if (!ok[i]) { const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / nx / ny); let n = 0; const S = new Float64Array(12); for (const [dx, dy, dz] of dirs) { const a = x + dx, b = y + dy, c = z + dz; if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue; const j = a + nx * (b + ny * c); if (!ok[j]) continue; n++; for (let c2 = 0; c2 < 3; c2++) for (let q = 0; q < 4; q++) S[c2 * 4 + q] += out[c2 * NP * 4 + j * 4 + q]; } if (n) { for (let c2 = 0; c2 < 3; c2++) for (let q = 0; q < 4; q++) out[c2 * NP * 4 + i * 4 + q] = S[c2 * 4 + q] / n; ok2[i] = 1; bad--; } } ok.set(ok2); }
    return { out, total };
  }
  const setVol = v => { [U.gi0, U.gi1, U.gi2].forEach((u, c) => { const d = u.value.image.data; for (let i = 0; i < d.length; i++) d[i] = half(v[c * NP * 4 + i]); u.value.needsUpdate = true; }); };
  if (location.search.includes('bench')) { renderer.shadowMap.needsUpdate = light.sunBase > .001; const r = []; for (const n of [60, 300]) { const t = performance.now(); for (let i = 0; i < n; i++) shoot(cams[i % 6], probe(i * 7), (i % per) * F, (Math.floor(i / per) % per) * F, F); const c = performance.now() - t; read(); r.push([n, Math.round(c), Math.round(performance.now() - t)]); } root.traverse(o => { if (o.isMesh && o.material === mm) o.visible = false; }); for (const n of [300]) { const t = performance.now(); for (let i = 0; i < n; i++) shoot(cams[i % 6], probe(i * 7), (i % per) * F, (Math.floor(i / per) % per) * F, F); read(); r.push(['no masses', n, Math.round(performance.now() - t)]); } console.log('bench n, cpu ms, total ms', JSON.stringify(r)); console.log(JSON.stringify(Object.entries(window.__tri).sort((a, b) => b[1] - a[1]).slice(0, 22))); return ''; }
  // ── plane maps, one very wide view per texel
  const G = 40, FOV = 150, pg = Math.floor(SZ / G), tn = Math.tan(FOV / 2 * Math.PI / 180), wt = []; let wS = 0; for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = ((i + .5) / G * 2 - 1) * tn, b = ((j + .5) / G * 2 - 1) * tn, w = 1 / (1 + a * a + b * b) ** 2; wt.push(w); wS += w; }
  async function plane([w, h], up) {
    const cam = view(FOV, G, up ? [0, 1, 0] : [0, -1, 0], [0, 0, 1]), out = new Float32Array(w * h * 4), ok = new Uint8Array(w * h), cap = pg * pg, tx = []; for (let i = 0; i < w * h; i++) if (used(LM.min[0] + LM.size[0] * ((i % w) + .5) / w, LM.min[1] + LM.size[1] * (Math.floor(i / w) + .5) / h, .6)) tx.push(i);
    for (let s = 0; s < tx.length; s += cap) { const e = Math.min(tx.length, s + cap);
      for (let n = s; n < e; n++) { const i = tx[n], x = LM.min[0] + LM.size[0] * ((i % w) + .5) / w, z = LM.min[1] + LM.size[1] * (Math.floor(i / w) + .5) / h; const y = up ? .07 : H - .03; const k = n - s; shoot(cam, V3(x, y, z), (k % pg) * G, Math.floor(k / pg) * G, G); } read();
      for (let n = s; n < e; n++) { const i = tx[n], k = n - s, X0 = (k % pg) * G, Y0 = Math.floor(k / pg) * G; let r = 0, g = 0, b = 0, v = 0; for (let j = 0; j < G; j++) for (let a = 0; a < G; a++) { const o = ((Y0 + j) * SZ + X0 + a) * 4, q = wt[j * G + a]; r += Math.min(px[o], 40) * q; g += Math.min(px[o + 1], 40) * q; b += Math.min(px[o + 2], 40) * q; v += px[o + 3] * q; } const m = Math.PI / wS; out.set([r * m, g * m, b * m, 1], i * 4); ok[i] = v / wS > .55 ? 1 : 0; }
      if ((s / cap | 0) % 12 === 0) await yieldNow(); }
    for (let it = 0; it < 10; it++) { const o2 = ok.slice(); let n0 = 0; for (let i = 0; i < w * h; i++) if (!ok[i]) { const x = i % w, y = Math.floor(i / w); let n = 0, S = [0, 0, 0]; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = x + dx, b = y + dy; if (a < 0 || b < 0 || a >= w || b >= h || !ok[b * w + a]) continue; n++; for (let c = 0; c < 3; c++) S[c] += out[(b * w + a) * 4 + c]; } if (n) { for (let c = 0; c < 3; c++) out[i * 4 + c] = S[c] / n; o2[i] = 1; n0++; } } ok.set(o2); if (!n0) break; }
    return out;
  }
  const setMap = (u, a) => { const d = u.value.image.data; for (let i = 0; i < d.length; i++) d[i] = half(a[i]); u.value.needsUpdate = true; };
  const parts = []; setVol(new Float32Array(NP * 12)); renderer.shadowMap.needsUpdate = light.sunBase > .001;
  let v; const tick = n => console.log(n, Math.round(performance.now() - T0) + 'ms'); tick('setup');
  for (let b = 0; b < bounces; b++) { v = await volume(); setVol(v.out); if (b < 2 || b === bounces - 1) tick('bounce ' + b + ' filled ' + v.total); }
  parts.push(v.out, await plane(LM.floor, true), await plane(LM.ceil, false)); tick('planes');
  const n = parts.reduce((a, p) => a + p.length, 0), o = new Uint16Array(n); let k = 0; for (const p of parts) for (const x of p) o[k++] = half(Math.min(x, 6e4)); let str = ''; const b8 = new Uint8Array(o.buffer); for (let i = 0; i < b8.length; i += 32768) str += String.fromCharCode(...b8.subarray(i, i + 32768)); return btoa(str);
}
