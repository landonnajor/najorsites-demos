// 75 Broadway, Residence C great room. Concept viewer by Arch Studio.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import * as L from './lib.js';
import { makeMaterials, interior, setLow, U } from './materials.js';
import { buildShell, buildGlass } from './shell.js';
import { buildFurniture } from './furniture.js';
import { buildPlants } from './plants.js';
import { buildExterior, X } from './exterior.js';
import { Lighting } from './lighting.js';
import { DURATION, poseAt, lightAt } from './tour.js';

const { clamp, mix, smooth, min, max, DEG, sin, cos, V3 } = L;
const Q = new URLSearchParams(location.search), CAPTURE = Q.get('capture') === '1', BAKE = Q.get('bake') === '1';
const canvas = document.getElementById('view'), $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); }
catch (e) { document.body.insertAdjacentHTML('beforeend', '<p class="fatal">This viewer needs WebGL, which is not available in this browser.</p>'); throw e; }
const dbg = renderer.getContext().getExtension('WEBGL_debug_renderer_info'), gpu = dbg ? renderer.getContext().getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
const SOFT = Q.get('low') === '1' || /swiftshader|llvmpipe|software/i.test(gpu), MOBILE = matchMedia('(pointer:coarse)').matches;
const TIER = SOFT ? { sub: CAPTURE ? 2 : 1, idle: 1, msaa: 0, shadow: 1024, cube: 64, ao: false, pr: CAPTURE ? 1 : .6 } : CAPTURE || BAKE ? { sub: +(Q.get('sub') || 14), idle: 1, msaa: 4, shadow: 4096, cube: 512, ao: true, pr: 1 } : { sub: 1, idle: MOBILE ? 10 : 24, msaa: 4, shadow: MOBILE ? 2048 : 4096, cube: 256, ao: true, pr: min(devicePixelRatio, MOBILE ? 1.5 : 1.6) };
renderer.setPixelRatio(1); renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = SOFT ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap; if (SOFT) renderer.debug.checkShaderErrors = false; renderer.shadowMap.autoUpdate = false; renderer.autoClear = false; renderer.setClearColor(0x000000, 1);

const manager = new THREE.LoadingManager(), loaded = new Promise((res, rej) => { manager.onLoad = res; manager.onError = u => { console.error('Could not load ' + u); }; });
manager.onProgress = (_, n, t) => { const b = $('#load i'); if (b) b.style.transform = `scaleX(${n / t})`; };
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, .25, 400), extCam = new THREE.PerspectiveCamera(40, 1, 60, 600000);
setLow(SOFT); const M = makeMaterials(manager, min(SOFT ? 2 : 16, renderer.capabilities.getMaxAnisotropy()));
const ext = buildExterior(manager, SOFT);
const B = new L.Batch(), K = L.P(0, 570)[1], paths = buildShell(M, B);
buildFurniture(M, B, K); buildPlants(M, B); B.flush(scene);

// glass: clear sheets that only add what the room reflects
const cubeOpt = { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.LinearSRGBColorSpace };
const cubes = [0, 1, 2].map(() => new THREE.WebGLCubeRenderTarget(TIER.cube, cubeOpt)), envCube = new THREE.WebGLCubeRenderTarget(TIER.cube, cubeOpt);
const uRef = { value: 1 };
const glassMat = (k, tint) => new THREE.ShaderMaterial({
  uniforms: { env: { value: envCube.texture }, uRef, uBoxMin: U.uBoxMin, uBoxMax: U.uBoxMax, uBoxC: U.uBoxC }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  vertexShader: 'varying vec3 vP,vN; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normal; gl_Position=projectionMatrix*viewMatrix*w; }',
  fragmentShader: `uniform samplerCube env; uniform float uRef; uniform vec3 uBoxMin,uBoxMax,uBoxC; varying vec3 vP,vN; void main(){ vec3 V=normalize(vP-cameraPosition), N=normalize(vN); if(dot(N,V)>0.) N=-N; float c=max(dot(N,-V),0.), F=(${k.toFixed(3)}+.9*pow(1.-c,4.2))*uRef; vec3 R=reflect(V,N), p=clamp(vP,uBoxMin+.05,uBoxMax-.05), a=(uBoxMin-p)/R, b=(uBoxMax-p)/R, m=max(a,b); float t=min(min(m.x,m.y),m.z); vec3 D=p+R*t-uBoxC; D.x*=-1.; vec3 r=min(textureLod(env,D,.6).rgb,vec3(4.)); F*=1.-.85*clamp((1.-uRef)*4.,0.,1.)*smoothstep(.02,.14,R.y); float al=clamp(F*.75+${tint.toFixed(3)},0.,1.); gl_FragColor=vec4(r*F*.8, al); }`,
});
const panes = buildGlass(glassMat(.035, .03), glassMat(.02, .012), paths); const glassScene = new THREE.Scene(); panes.forEach(m => glassScene.add(m));
const light = new Lighting(scene, M, { shadow: TIER.shadow });

// small photoscanned props
const gl = new GLTFLoader(manager), addModel = (n, mats, scale, color) => gl.loadAsync(`./assets/models/${n}/${n}.gltf`).then(g => { let src; g.scene.traverse(o => { if (o.isMesh) src = o; }); const t = src.material; const m = M[n] = makeProp(t, color); for (const mm of mats) { const me = new THREE.Mesh(src.geometry, m); me.applyMatrix4(mm.clone().multiply(L.M4(0, 0, 0, 0, 0, 0, scale))); me.castShadow = me.receiveShadow = true; scene.add(me); } });
import { inMat } from './materials.js';
function makeProp(t, color = '#fff') { return inMat({ color, map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, roughness: 1 }); }
const models = Promise.all([addModel('lemon', B.lemons, 3.0, '#fff2c0'), addModel('wooden_cutting_board', B.boards, 3.2, '#d8cdb8')]);
const giReq = BAKE ? Promise.resolve(null) : fetch('./assets/gi.bin').then(r => { if (!r.ok) throw new Error('gi.bin ' + r.status); return r.arrayBuffer(); }).catch(e => { console.error('Baked light missing', e); return null; });

// ───────────── frame pipeline: HDR subframes, ambient occlusion, accumulation, bloom, film curve
const hf = THREE.HalfFloatType, rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: hf, depthBuffer: false, ...o });
const main = rt({ depthBuffer: true, samples: TIER.msaa }), post = rt(), acc = rt({ type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), hdr = rt(), ldr = rt({ type: THREE.UnsignedByteType });
const quad = new FullScreenQuad(null), FV = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const addMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, k: { value: 1 } }, vertexShader: FV, fragmentShader: 'uniform sampler2D t; uniform float k; varying vec2 vUv; void main(){ gl_FragColor=vec4(min(texture2D(t,vUv).rgb,vec3(14.))*k,k); }', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true, depthTest: false, depthWrite: false });
const normMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: FV, fragmentShader: 'uniform sampler2D t; varying vec2 vUv; void main(){ vec4 c=texture2D(t,vUv); gl_FragColor=vec4(c.rgb/max(c.a,1e-4),1.); }', depthTest: false, depthWrite: false });
const outMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, e: { value: 1 }, r: { value: new THREE.Vector2() } }, vertexShader: FV, depthTest: false, depthWrite: false, fragmentShader: `uniform sampler2D t; uniform float e; uniform vec2 r; varying vec2 vUv;
  vec3 fit(vec3 v){ vec3 a=v*(v+.0245786)-.000090537, b=v*(.983729*v+.4329510)+.238081; return a/b; }
  vec3 aces(vec3 c){ const mat3 I=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), O=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); return clamp(O*fit(I*(c*e/.6)),0.,1.); }
  void main(){ vec3 c=texture2D(t,vUv).rgb; vec2 q=(vUv-.5)*vec2(min(r.x/r.y,1.4),1.); c*=1.-.07*smoothstep(.25,1.,dot(q,q)*1.6); c=aces(c); float l=dot(c,vec3(.21,.72,.07)); c=mix(vec3(l),c,1.07); c=mix(c,c*c*(3.-2.*c),.12);
  c=mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c)); vec2 g=gl_FragCoord.xy; float n=fract(52.9829189*fract(dot(g,vec2(.06711056,.00583715)))); gl_FragColor=vec4(c+(n-.5)/255.,1.); }` });
const seeded = fn => { const o = Math.random; Math.random = L.rng(7); try { return fn(); } finally { Math.random = o; } };
const gtao = TIER.ao ? seeded(() => new GTAOPass(scene, camera, 4, 4)) : null;
if (gtao) {
  gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.6, thickness: 1.2, scale: 1.4, samples: 16, distanceFallOff: 1 }); gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 }); gtao.blendIntensity = .9; gtao.normalMaterial.side = THREE.DoubleSide;
  // tight corners: keep the horizon maths valid and stop single pixels going fully black
  const gm = gtao.gtaoMaterial, swap = (x, y) => { if (!gm.fragmentShader.includes(x)) throw new Error('GTAO shader changed: ' + x); gm.fragmentShader = gm.fragmentShader.replaceAll(x, y); };
  swap('normalize(viewDelta)', '(viewDelta / max(length(viewDelta), 1e-4))'); swap('vec2 sinHorizons', 'cosHorizons = clamp(cosHorizons, -1., 1.); vec2 sinHorizons'); swap('ao = pow(ao, scale);', 'ao = max(pow(ao, scale), .38); ao = mix(ao, 1., smoothstep(8.4, 9.9, (aoWorld * vec4(viewPos, 1.)).y)); // no contact smudge where walls and the column meet the ceiling');
  swap('uniform float radius;', 'uniform float radius; uniform mat4 aoWorld;'); gm.uniforms.aoWorld = { value: camera.matrixWorld }; gm.needsUpdate = true;
  gtao.overrideVisibility = function () { const c = this._visibilityCache; scene.traverse(o => { c.set(o, o.visible); if (o.userData.noAO) o.visible = false; }); };
}
// a different random rotation field per subframe, so occlusion noise averages out
const aoNoise = Array.from({ length: gtao ? 14 : 0 }, (_, k) => { const r = L.rng(k * 131 + 9), d = new Uint8Array(64 * 64 * 4); for (let i = 0; i < d.length; i += 4) { const a = r() * L.TAU; d[i] = (cos(a) * .5 + .5) * 255; d[i + 1] = (sin(a) * .5 + .5) * 255; d[i + 2] = 127; d[i + 3] = 255; } const t = new THREE.DataTexture(d, 64, 64); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t; });
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .1, .55, 1.6); bloom.renderToScreen = false;
const smaa = !CAPTURE && !SOFT ? new SMAAPass(4, 4) : null; if (smaa) smaa.renderToScreen = true;
const HAL = Array.from({ length: 64 }, (_, i) => { const h = (n, b) => { let f = 1, r = 0; while (n > 0) { f /= b; r += f * (n % b); n = Math.floor(n / b); } return r; }; const a = h(i + 1, 5) * L.TAU, q = Math.sqrt((i % 16 + .5) / 16); return [h(i + 1, 2) - .5, h(i + 1, 3) - .5, cos(a * 1.0 + i * 2.4) * q, sin(a * 1.0 + i * 2.4) * q]; });
let W = 0, HT = 0, count = 0, shadowKey = '';
function resize() {
  const pr = TIER.pr, w = max(2, Math.round(innerWidth * pr)), h = max(2, Math.round(innerHeight * pr)); if (w === W && h === HT) return false; W = w; HT = h; renderer.setSize(w, h, false);
  for (const t of [main, post, acc, hdr, ldr]) t.setSize(w, h); { const k = CAPTURE ? 1 : .5; gtao?.setSize(Math.ceil(w * k), Math.ceil(h * k)); } bloom.setSize(w, h); smaa?.setSize(w, h); outMat.uniforms.r.value.set(w, h); count = 0; return true;
}
function applyPose(p, jx = 0, jy = 0) {
  camera.position.set(p.x, p.y, p.z); camera.rotation.set(0, p.yaw * DEG, 0); camera.updateMatrixWorld();
  const f = p.f * (p.portrait ? HT : W); camera.fov = 2 * Math.atan(HT / 2 / f) / DEG; camera.aspect = W / HT; camera.setViewOffset(W, HT, jx, (.5 - p.hor) * HT + jy, W, HT);
  extCam.position.copy(camera.position); extCam.rotation.copy(camera.rotation); extCam.fov = camera.fov; extCam.aspect = camera.aspect; extCam.setViewOffset(W, HT, jx, (.5 - p.hor) * HT + jy, W, HT); extCam.updateMatrixWorld();
}
// room first, then the view squeezed into the last slice of the depth range, then the glass over both
const gl2 = renderer.getContext();
function drawExt(xc) { gl2.depthRange(.9992, 1); renderer.render(ext, xc); gl2.depthRange(0, 1); }
function drawBoth(target, cam, xc) { renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, cam); drawExt(xc); renderer.render(glassScene, cam); }
const pass = (m, target) => { renderer.setRenderTarget(target); quad.material = m; quad.render(renderer); };
function subframe(pose, i, jit) {
  const h = HAL[i % HAL.length]; applyPose(pose, jit ? h[0] : 0, jit ? h[1] : 0); light.set(light.p, jit ? [h[2], h[3]] : null); const sk = light.sun.position.toArray().join(); renderer.shadowMap.needsUpdate = light.sunBase > .001 && sk !== shadowKey; shadowKey = sk;
  drawBoth(main, camera, extCam); let src = main; if (gtao) { gtao.gtaoMaterial.uniforms.tNoise.value = aoNoise[i % aoNoise.length]; gtao.render(renderer, post, main); src = post; }
  if (count === 0) { renderer.setRenderTarget(acc); renderer.setClearColor(0, 0); renderer.clear(); renderer.setClearColor(0, 1); }
  addMat.uniforms.t.value = src.texture; pass(addMat, acc); count++;
}
function present(fast) {
  normMat.uniforms.t.value = acc.texture; pass(normMat, hdr); if (!SOFT) bloom.render(renderer, null, hdr);
  outMat.uniforms.t.value = hdr.texture; outMat.uniforms.e.value = light.exposure;
  if (smaa) { pass(outMat, ldr); smaa.render(renderer, null, ldr); } else pass(outMat, null);
}

// reflections: one room cube per lighting state, blended and prefiltered as the light moves
const pmrem = new THREE.PMREMGenerator(renderer); let envRT = null, envP = -9;
const mixMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, uniforms: { a: { value: null }, b: { value: null }, k: { value: 0 } }, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform samplerCube a,b; uniform float k; varying vec3 d; void main(){ vec3 q=vec3(-d.x,d.yz); vec3 c=min(mix(textureLod(a,q,0.).rgb,textureLod(b,q,0.).rgb,k),vec3(12.)); gl_FragColor=vec4(mix(vec3(dot(c,vec3(.3,.55,.15))),c,.5),1.); }' });
const mixScene = new THREE.Scene(); mixScene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mixMat)); const mixCam = new THREE.CubeCamera(.1, 10, envCube);
let black = null; const blackEnv = () => (black ??= (() => { for (let f = 0; f < 6; f++) { renderer.setRenderTarget(envCube, f); renderer.clear(); } return pmrem.fromCubemap(envCube.texture).texture; })()); // keeps one shader per finish in software mode
const cubeDone = [false, false, false];
function captureCubes(list) {
  const env0 = scene.environment; scene.environment = SOFT ? blackEnv() : null; // same result whenever a state is captured
  const near = new THREE.CubeCamera(.3, 400, cubes[0]), far = new THREE.CubeCamera(60, 600000, cubes[0]); for (const c of [near, far]) { c.position.copy(U.uBoxC.value); c.coordinateSystem = renderer.coordinateSystem; c.updateCoordinateSystem(); c.updateMatrixWorld(true); }
  for (const s of list) { cubeDone[s] = true; setLight(s, false); renderer.shadowMap.needsUpdate = light.sunBase > .001; const t = cubes[s], mm = t.texture.generateMipmaps; t.texture.generateMipmaps = false;
    for (let f = 0; f < 6; f++) { if (f === 5) t.texture.generateMipmaps = mm; renderer.setRenderTarget(t, f); renderer.clear(); renderer.render(scene, near.children[f]); drawExt(far.children[f]); } }
  renderer.setRenderTarget(null); scene.environment = env0;
}
function setLight(p, env = true) {
  light.set(p); uRef.value = light.glass; U.uBake.value = 0; X.uBoost.value = 1; if (!env || BAKE || Math.abs(envP - p) < 1e-4) return; envP = p;
  const i = p >= 1 ? 1 : 0, need = [p - i < 1 ? i : -1, p > i ? i + 1 : -1].filter(s => s >= 0 && !cubeDone[s]); if (need.length) { captureCubes(need); light.set(p); }
  mixMat.uniforms.a.value = cubes[i].texture; mixMat.uniforms.b.value = cubes[i + 1].texture; mixMat.uniforms.k.value = p - i; mixCam.update(renderer, mixScene);
  shadowKey = ''; envRT = pmrem.fromCubemap(envCube.texture, envRT); scene.environment = envRT.texture; scene.environmentIntensity = 1; renderer.setRenderTarget(null);
}

// ───────────── interaction
let mode = 'idle', t = 0, yawOff = 0, yawV = 0, lp = 0, lpTo = 0, lpRate = 1, last = 0, dirty = true;
const YMIN = -7, YMAX = 50, portrait = () => innerWidth < innerHeight, basePose = () => poseAt(t, portrait());
const pose = () => { const p = basePose(); p.yaw = clamp(p.yaw + yawOff, min(YMIN, p.yaw), max(YMAX, p.yaw)); return p; };
function press() { const n = Math.round(lpTo); $$('[data-light]').forEach(b => b.setAttribute('aria-pressed', String(['day', 'golden', 'blue'][n] === b.dataset.light))); const pl = $('#play'); pl.setAttribute('aria-pressed', String(mode === 'play')); const lb = mode === 'play' ? 'Pause Tour' : 'Play Tour'; if (pl.textContent !== lb) pl.textContent = lb; }
function stop() { if (mode === 'play') { mode = 'idle'; lpTo = lp; document.body.classList.remove('playing'); press(); } }
function look(d) { stop(); const b = basePose().yaw; yawOff = clamp(b + yawOff + d, YMIN, YMAX) - b; dirty = true; }
$('#play')?.addEventListener('click', () => { if (mode === 'play') return stop(); mode = 'play'; if (t >= DURATION - .05 || t === 0) t = 0; yawOff = 0; document.body.classList.add('playing'); last = 0; press(); });
$$('[data-light]').forEach(b => b.addEventListener('click', () => { stop(); lpTo = { day: 0, golden: 1, blue: 2 }[b.dataset.light]; lpRate = Math.abs(lpTo - lp) / 1.5; press(); }));
let drag = null; canvas.addEventListener('pointerdown', e => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
canvas.addEventListener('pointermove', e => { if (drag === null) return; look((e.clientX - drag) * .075 * (portrait() ? 1.4 : 1)); drag = e.clientX; }); for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { drag = null; canvas.classList.remove('drag'); });
canvas.addEventListener('webglcontextlost', e => e.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { if (!CAPTURE) location.reload(); }); // a graphics reset must not leave an empty room
document.addEventListener('visibilitychange', () => { last = 0; });
const keys = new Set(); addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys.add(e.key); e.preventDefault(); } }); addEventListener('keyup', e => keys.delete(e.key)); addEventListener('blur', () => keys.clear()); addEventListener('resize', () => { dirty = true; });

const api = window.__walkthrough = {
  duration: DURATION, ready: false,
  setTime(s) { mode = 'manual'; t = clamp(+s || 0, 0, DURATION); yawOff = 0; resize(); setLight(lp = lpTo = lightAt(t)); renderStill(pose()); press(); },
};
function renderStill(p) { count = 0; const n = max(1, TIER.sub); for (let i = 0; i < n; i++) { subframe(p, i, n > 1); if (!SOFT && n > 1) gl2.finish(); } present(); renderer.getContext().finish(); }
window.__debug = { gtao, bloom, TIER, renderer, scene, light, U, X, M, camera, view(p, l = 0) { mode = 'manual'; resize(); setLight(l); renderStill({ f: .683, hor: .564, y: 3.2, ...p }); }, marks: () => window.__marks, info: () => ({ marks: window.__marks, page: Math.round(performance.now()), tris: renderer.info.render.triangles, gpu, calls: renderer.info.render.calls }) };

function frame(now) { // real elapsed time drives the light and the tour
  requestAnimationFrame(frame); const real = last ? (now - last) / 1000 : .016, dt = min(.12, real); last = now; adapt(dt); if (resize()) dirty = true; if (mode === 'manual' && !dirty) { if (!CAPTURE && lpTo !== lp) mode = 'idle'; else return; }
  if (keys.size) look((keys.has('ArrowLeft') ? 1 : -1) * 32 * dt);
  if (mode === 'play') { t = min(DURATION, t + real); lpTo = lp = lightAt(t); setLight(lp); dirty = true; const b = $('#progress'); if (b) b.style.transform = `scaleX(${t / DURATION})`; if (t >= DURATION) stop(); press(); }
  else if (lp !== lpTo) { const d = lpTo - lp, st = real * lpRate; lp = Math.abs(d) <= st ? lpTo : lp + Math.sign(d) * st; setLight(lp); dirty = true; }
  if (dirty) { count = 0; dirty = false; subframe(pose(), 0, false); present(); if (TIER.idle > 1) count = 0; still = 0; }
  else if (still < TIER.idle) { subframe(pose(), still, true); still++; if (still > 3) present(); }
}
let still = 0, slow = 0, seen = 0;
// if motion drops below about 30 fps, trade a little resolution for smoothness
function adapt(dt) { if (still > 0 || mode === 'manual') { slow = seen = 0; return; } seen++; if (seen < 4) return; slow = slow * .85 + dt * .15; if (seen > 18 && slow > .034 && TIER.pr > .62) { TIER.pr = max(.6, TIER.pr * .84); slow = seen = 0; } }

const T0 = performance.now(), mark = n => (window.__marks ??= []).push([n, Math.round(performance.now() - T0)]);
(async () => {
  const [, , gi] = await Promise.all([loaded, models, giReq]);
  mark('assets'); if (gi) light.setData(gi); else U.uAmb.value.setRGB(1.2, 1.15, 1.05);
  scene.updateMatrixWorld(true); glassScene.updateMatrixWorld(true); ext.updateMatrixWorld(true); scene.matrixWorldAutoUpdate = true; resize();
  if (BAKE) { const { bake } = await import('./bake.js'); window.__bake = o => bake({ renderer, scene, ext, light, U, X, M, interior, setLight }, o); api.ready = true; return; }
  captureCubes(SOFT ? [0] : [0, 1, 2]); mark('cubes'); setLight(0);
  if (CAPTURE) api.setTime(0); else { subframe(pose(), 0, false); present(); dirty = true; requestAnimationFrame(frame); }
  if (SOFT) { renderer.setRenderTarget(null); gl2.readPixels(0, 0, 1, 1, gl2.RGBA, gl2.UNSIGNED_BYTE, new Uint8Array(4)); } // software drawing is queued: wait for real pixels
  mark('first'); press(); document.documentElement.classList.add('ready'); api.ready = true;
})().catch(e => { console.error(e); document.body.insertAdjacentHTML('beforeend', '<p class="fatal">The room could not be loaded. Please refresh the page.</p>'); });
