// One lighting parameter: 0 daylight, 1 golden hour, 2 blue hour.
import * as THREE from 'three';
import { DEG, mix, clamp, smooth, V3, sin, cos, max } from './lib.js';
import { U, GI, LM } from './materials.js';
import { X } from './exterior.js';
const col = (r, g, b) => new THREE.Color(r, g, b);
// scene value that the output curve in app.js turns into the given sRGB colour
function seen(r, g, b, e) {
  const lin = [r, g, b].map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }), I = [[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]], O = [[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]], m = (M, v) => M.map(q => q[0] * v[0] + q[1] * v[1] + q[2] * v[2]);
  const f = x => { let c = m(I, x.map(v => v * e / .6)).map(v => (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .432951) + .238081)); c = m(O, c).map(v => clamp(v)); const l = c[0] * .21 + c[1] * .72 + c[2] * .07; return c.map(v => l + (v - l) * 1.07).map(v => clamp(v)).map(v => mix(v, v * v * (3 - 2 * v), .12)); };
  let x = lin.map(v => v + .01); for (let i = 0; i < 90; i++) { const y = f(x); x = x.map((v, k) => clamp(v * ((lin[k] + .002) / (y[k] + .002)) ** .7, .0005, 12)); } return col(...x);
}
const EXP = [.9, .84, 1.12];
const SKYC = [ // horizon, middle, high, sun side
  [[206, 229, 242], [98, 162, 224], [52, 116, 200], [238, 246, 249]],
  [[250, 218, 168], [190, 202, 206], [92, 140, 190], [255, 210, 138]],
  [[112, 124, 164], [54, 82, 142], [22, 41, 92], [196, 152, 146]]].flatMap((r, i) => r.map(c => seen(...c, EXP[i])));
// gi: bounce level, wb: how much of its colour the bounce keeps, tint: fill colour, out: open-air fill on the balcony,
// low: light lines, shade: glow of the lamp shade, col: column paint level, glass: strength of the room's reflection
export const STATES = [
  { az: 75, el: 27.5, sun: col(1, .93, .81), sunI: 15.5, exp: EXP[0], cove: col(1, .77, .49), coveI: 1.5, coveB: 1.6, strip: 4, lamp: 0, spot: 8, ext: 1, amb: col(1.5, 1.75, 2.05), sunX: col(9, 8.6, 7.9), night: 0, haze: 33000, sh: col(.055, .36, .40), dp: col(.022, .17, .27), boost: 1.9,
    gi: 1.17, amb0: col(.10, .096, .088), wb: .55, tint: col(1.085, 1, .865), cgi: .56, seat: 0, out: col(0, 0, 0), low: .25, shade: 0, col: .97, glass: 1.5 },
  { az: 84, el: 12.5, sun: col(1, .71, .36), sunI: 27, exp: EXP[1], cove: col(1, .78, .52), coveI: 1.1, coveB: 1.3, strip: 5, lamp: 40, spot: 18, ext: 1, amb: col(.95, .95, 1.0), sunX: col(8, 5.2, 3), night: .04, haze: 42000, sh: col(.05, .23, .25), dp: col(.012, .06, .10), boost: 1.7,
    gi: .8, amb0: col(.04, .047, .062), wb: .38, tint: col(1.0, 1.0, .95), cgi: .68, seat: 0, out: col(0, 0, 0), low: 1, shade: .2, col: .95, glass: 1 },
  { az: 84, el: -3, sun: col(1, .5, .3), sunI: 0, exp: EXP[2], cove: col(1, .83, .64), coveI: 1.45, coveB: 3.1, strip: 6, lamp: 150, spot: 27, ext: 1, amb: col(.12, .185, .37), sunX: col(0, 0, 0), night: 1, haze: 17000, sh: col(.03, .1, .16), dp: col(.012, .045, .1), boost: 1.4,
    gi: 1.42, amb0: col(.10, .088, .073), wb: .4, tint: col(1.03, 1, .95), cgi: .95, seat: .28, out: col(.34, .42, .58), low: 3.2, shade: .8, col: .66, glass: .5 },
];
const sph = (az, el) => V3(-sin(az * DEG) * cos(el * DEG), sin(el * DEG), -cos(az * DEG) * cos(el * DEG));
const N3 = GI.n[0] * GI.n[1] * GI.n[2];
// gaussian over the texels that hold light, so bake noise never shows on flat plaster
function smoothMap(f, o, [w, h], s) {
  const R = Math.ceil(s * 2.5), g = Array.from({ length: R + 1 }, (_, i) => Math.exp(-i * i / (2 * s * s))), T = new Float32Array(w * h * 4);
  for (const [src, so, dst, to, dx, dy] of [[f, o, T, 0, 1, 0], [T, 0, f, o, 0, 1]]) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, gg = 0, b = 0, n = 0; for (let k = -R; k <= R; k++) { const X = x + dx * k, Y = y + dy * k; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const i = so + (Y * w + X) * 4; if (src[i + 1] <= 0) continue; const q = g[Math.abs(k)]; r += src[i] * q; gg += src[i + 1] * q; b += src[i + 2] * q; n += q; }
    const i = to + (y * w + x) * 4; if (n) { dst[i] = r / n; dst[i + 1] = gg / n; dst[i + 2] = b / n; } }
}
export class Lighting {
  constructor(scene, M, { shadow = 4096 } = {}) {
    this.M = M; this.exposure = 1; this.dir = V3(); this.data = null;
    const s = this.sun = new THREE.DirectionalLight('#fff', 1); s.castShadow = true; s.shadow.mapSize.set(shadow, shadow); s.shadow.bias = -.0004; s.shadow.normalBias = .035; s.shadow.radius = 1.5;
    const c = s.shadow.camera; c.left = -38; c.right = 38; c.top = 24; c.bottom = -24; c.near = 5; c.far = 170; this.center = V3(-3, 4, -21); scene.add(s, s.target); s.target.position.copy(this.center);
    this.lamp = new THREE.SpotLight('#ffd0a0', 0, 26, 1.05, .9, 2); this.lamp.position.set(-17.75, 5.0, -14.8); this.lamp.target.position.set(-17.6, 12, -14.8); scene.add(this.lamp, this.lamp.target);
    this.spots = [4, 8.4].map(x => { const l = new THREE.SpotLight('#ffd9b0', 0, 16, 1.0, 1, 2); l.position.set(x, 9.9, -41.6); l.target.position.set(x, 2.6, -43.6); scene.add(l, l.target); return l; });
  }
  setData(buf) { // Float16 blocks per state: volume (3 x RGBA), floor map, ceiling map
    const a = new Uint16Array(buf), nf = LM.floor[0] * LM.floor[1] * 4, nc = LM.ceil[0] * LM.ceil[1] * 4, per = N3 * 12 + nf + nc; const T = new Float32Array(65536); for (let i = 0; i < 65536; i++) T[i] = THREE.DataUtils.fromHalfFloat(i);
    this.data = [0, 1, 2].map(s => { const f = new Float32Array(per); for (let i = 0; i < per; i++) f[i] = T[a[s * per + i]];
      // camera-style white balance: the eye adapts to warm light, so bounce is pulled toward neutral
      const k = STATES[s].wb, tn = STATES[s].tint, n4 = N3 * 4, mixc = (i, j, l) => { const L0 = f[i] * .3 + f[j] * .55 + f[l] * .15; f[i] = mix(L0, f[i], k) * tn.r; f[j] = mix(L0, f[j], k) * tn.g; f[l] = mix(L0, f[l], k) * tn.b; };
      for (let i = 0; i < n4; i++) mixc(i, n4 + i, 2 * n4 + i); for (let i = 3 * n4; i < per; i += 4) mixc(i, i + 1, i + 2); smoothMap(f, 3 * n4, LM.floor, 1.2); smoothMap(f, 3 * n4 + nf, LM.ceil, 3.2); return f; }); this.nf = nf; this.nc = nc;
  }
  blend(i, t) {
    if (!this.data) return; const a = this.data[i], b = this.data[min2(i + 1)], half = THREE.DataUtils.toHalfFloat, put = (tex, o) => { const d = tex.image.data; for (let k = 0; k < d.length; k++) d[k] = half(mix(a[o + k], b[o + k], t)); tex.needsUpdate = true; };
    put(U.gi0.value, 0); put(U.gi1.value, N3 * 4); put(U.gi2.value, N3 * 8); put(U.lmF.value, N3 * 12); put(U.lmC.value, N3 * 12 + this.nf); U.uLM.value = 1;
  }
  set(p, jitter = null) {
    const i = p >= 1 ? 1 : 0, t = clamp(p - i), A = STATES[i], B = STATES[i + 1], f = k => mix(A[k], B[k], t), c = k => A[k].clone().lerp(B[k], t);
    if (this.p !== p) {
      this.p = p; this.blend(i, t); this.exposure = f('exp');
      const az = f('az'), el = f('el'); this.dir.copy(sph(az, el)); const fade = i ? 1 - smooth(0, .62, t) : 1;
      this.sunBase = i ? A.sunI * fade : f('sunI'); this.sun.color.copy(c('sun')); this.sun.intensity = this.sunBase; 
      const cove = c('cove').multiplyScalar(f('coveI')); U.uCove.value.copy(cove); this.M.glowStrip.emissive.set('#ffdcb4').multiplyScalar(f('strip')); this.M.lampGlow.emissive.set('#ffb878').multiplyScalar(f('lamp') / 20);
      this.lamp.intensity = f('lamp'); for (const s of this.spots) s.intensity = f('spot') * 3; U.uGI.value = f('gi'); U.uCoveG.value = f('cgi'); U.uSeat.value = f('seat'); U.uAmb.value.copy(c('amb0')); U.uOut.value.copy(c('out')); this.glass = f('glass'); this.M.column.color.set('#f1eeea').multiplyScalar(f('col'));
      this.M.ceiling.emissive.setRGB(.066, .062, .056).multiplyScalar(i ? t : 0); // evening: cove light spreading over the plaster
      this.M.glowLow.emissive.set('#ffd3a0').multiplyScalar(f('low')); this.M.shade.emissive.set('#ffc48c').multiplyScalar(f('shade')); this.M.wax.emissive.set('#ff9a50').multiplyScalar(i ? t * .08 : 0);
      X.uSun.value.copy(this.dir); X.uSunC.value.copy(i ? A.sunX.clone().multiplyScalar(fade) : c('sunX')); X.uAmbX.value.copy(c('amb')); X.uNight.value = f('night'); X.uHazeD.value = f('haze'); X.uShallow.value.copy(c('sh')); X.uDeep.value.copy(c('dp')); X.uExt.value = f('ext');
      const s = smooth(0, 1, t); X.uW.value.set(i ? 0 : 1 - s, i ? 1 - s : s, i ? s : 0); X.uSky.value = SKYC; X.uSunAz.value.set(-STATES[0].az * DEG, -STATES[1].az * DEG, -STATES[2].az * DEG); this.boost = f('boost'); this.coveB = f('coveB');
    }
    // soft sun: each accumulated subframe looks from a slightly different point on the disc
    const d = this.dir.clone(); if (jitter) { const r = .017, u = V3(0, 1, 0).cross(d).normalize(), v = d.clone().cross(u); d.addScaledVector(u, jitter[0] * r).addScaledVector(v, jitter[1] * r).normalize(); }
    if (d.y < .03) { d.y = .03; d.normalize(); }
    this.sun.position.copy(this.center).addScaledVector(d, 80); this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
  }
}
const min2 = i => i > 2 ? 2 : i;
