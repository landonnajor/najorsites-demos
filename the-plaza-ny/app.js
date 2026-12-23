import * as THREE from 'three';
import {
  NODES, NODE_MAP, SECTIONS, LIGHTING, TOUR, WALKTHROUGH_CHAPTERS, NODE_CHAPTER,
} from './nodes.js';

/* ───────────── Constants and helpers ───────────── */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const FOV_HOME = 68;
const FOV_MIN = 46;
const FOV_MAX = 82;
const FOV_GLIDE = 42; // where the forward dolly ends
const FOV_ARRIVE = 75; // a new room opens here, then settles to FOV_HOME
const FOV_ARRIVE_BACK = 60;
const SETTLE_RATE = 3.4;
const ZOOM_RATE = 7;
const SPHERE_R = 50;
const PITCH_MIN = -50 * DEG;
const PITCH_MAX = 55 * DEG;
const FLOOR_Y = -155;
const RING_R = 25;

const RING_SCALE = 0.1; // brings the ring layout in nodes.js inside the sphere

const WALK_MS = 1100;
const ENTER_MS = 1100;
const REVERT_MS = 350;
const HOLD_AT = 0.46; // glide progress to wait at while a texture is still loading
const MAX_TURN = 60 * DEG; // never whip further than this during a glide
const KEY_TURN = 1.1; // rad/s
const GLIDE_PITCH = -0.05; // eye level through the doorway

const PAN_S = 5.5;
const PAN_SWEEP = 38 * DEG;
const DRIFT_S = 6.5;
const LIGHT_S = 0.9; // manual lighting crossfade
const TOUR_LIGHT_S = 4.2; // Daylight → Golden Hour while touring

const SPEED_MIN = 0.25;
const SPEED_MAX = 2.5;
const SPEED_PRESETS = [0.5, 0.75, 1, 1.5, 2];
const SPEED_STEP = 0.25; // the [ and ] keys
const OVERLAP_S = 0.28; // the next chapter starts this long before the current one ends
const REVEAL_MS = 2500; // longest wait for film before returning to the walk regardless
const SCRUB_DWELL_MS = 160; // pause over another chapter this long to preview it

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Constant-speed travel with soft ends: the feel of a motorised camera head. */
const panEase = (t) => {
  const r = 0.24;
  const v = 1 / (1 - r);
  if (t < r) return (v * t * t) / (2 * r);
  if (t > 1 - r) return 1 - (v * (1 - t) * (1 - t)) / (2 * r);
  return v * (t - r / 2);
};
/** Shortest signed angle from a to b. */
const turn = (a, b) => {
  const d = (((b - a) % TAU) + TAU) % TAU;
  return d > Math.PI ? d - TAU : d;
};
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => motionQuery.matches;
const coarse = matchMedia('(pointer: coarse)').matches;

const el = {
  canvas: $('view'),
  exterior: $('exterior'),
  stage: $('ext-stage'),
  layers: $('ext-layers'),
  hotspot: $('ext-hotspot'),
  tip: $('ring-tip'),
  crumb: $('crumb'),
  back: $('btn-back'),
  toExterior: $('btn-exterior'),
  lighting: $('lighting'),
  hint: $('hint'),
  spaces: $('spaces'),
  tabs: $('space-tabs'),
  pills: $('space-pills'),
  loading: $('loading'),
  toast: $('toast'),
  announce: $('announce'),
  play: $('btn-play'),
  playLabel: $('play-label'),
  status: $('tour-status'),
  progress: $('tour-progress'),
  progressBar: $('tour-progress').firstElementChild,
  walkStage: $('walk-stage'),
  walkStart: $('walk-start'),
  modeWalk: $('mode-walk'),
  mode360: $('mode-360'),
  resume: $('btn-resume'),
  explore: $('btn-explore'),
  walkExplore: $('walk-explore'),
  chapters: $('chapters'),
  scrub: $('scrub'),
  scrubTrack: $('scrub-track'),
  scrubFill: $('scrub-fill'),
  scrubKnob: $('scrub-knob'),
  walkPrev: $('walk-prev'),
  walkPlay: $('walk-play'),
  walkNext: $('walk-next'),
  walkTime: $('walk-time'),
  presets: $('speed-presets'),
  range: $('speed-range'),
  badge: $('speed-badge'),
  tourSlower: $('tour-slower'),
  tourFaster: $('tour-faster'),
  tourBadge: $('tour-speed-badge'),
};

/* ───────────── State ───────────── */

let mode = 'walk'; // 'walk' (film) or 'explore360' (WebGL)
let modeRun = 0; // bumped on every mode change, so late loads can tell they are stale
let jumping = false; // a 360° stop is loading behind the film
let speed = 1; // shared by the film and Play Tour
let current = NODE_MAP.get('exterior');
let trans = null; // the transition in flight
let queued = null; // the latest request made during a transition
const history = [];

const view = {
  yaw: Math.PI, pitch: 0, fov: FOV_HOME,
  yawTo: Math.PI, pitchTo: 0, fovTo: FOV_HOME,
  fovVel: 0, fovRate: ZOOM_RATE, spinYaw: 0, spinPitch: 0, keySpin: 0,
};

/* ───────────── Renderer and scene ───────────── */

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({
    canvas: el.canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x0c0d10, 1);
  renderer.autoClear = false; // a glide layers two views, each with its own lens
} catch {
  renderer = null; // the exterior still works; interiors explain themselves
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV_HOME, 1, 0.1, 200);
// The room being walked into is drawn over the current one through its own
// camera, so it can open wide while the current room is still dollying in.
const nextScene = new THREE.Scene();
const nextCamera = new THREE.PerspectiveCamera(FOV_ARRIVE, 1, 0.1, 200);

const blank = new THREE.DataTexture(new Uint8Array([42, 36, 27, 255]), 1, 1);
blank.colorSpace = THREE.SRGBColorSpace;
blank.needsUpdate = true;

function makeSphere(parent, transparent) {
  const geometry = new THREE.SphereGeometry(SPHERE_R, 96, 64);
  geometry.scale(-1, 1, 1);
  const material = new THREE.MeshBasicMaterial({
    map: blank, transparent, depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  parent.add(mesh);
  return mesh;
}
const room = makeSphere(scene, false);
const nextRoom = makeSphere(nextScene, true);
nextRoom.material.opacity = 0;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!w || !h) return;
  for (const c of [camera, nextCamera]) {
    c.aspect = w / h;
    c.updateProjectionMatrix();
  }
  if (renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
  }
}
window.addEventListener('resize', resize);

/* ───────────── Texture cache ───────────── */

/** id → { promise, tex, uploaded, urgent, used } */
const cache = new Map();
let useClock = 0;

const maxWidth = Math.min(
  renderer ? renderer.capabilities.maxTextureSize : 4096,
  coarse ? 4096 : 8192,
);
const cacheLimit = coarse ? 5 : 7; // a 6K sphere with mipmaps is about 100 MB of GPU memory

async function decode(src, urgent) {
  const res = await fetch(src, { priority: urgent ? 'high' : 'low' });
  if (!res.ok) throw new Error(`${src}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob()); // decodes off the main thread
  if (bitmap.width <= maxWidth) return bitmap;
  const scaled = await createImageBitmap(bitmap, {
    resizeWidth: maxWidth,
    resizeHeight: Math.round((bitmap.height * maxWidth) / bitmap.width),
    resizeQuality: 'high',
  });
  bitmap.close();
  return scaled;
}

/** Resolves once the room is on the GPU, ready to draw. */
function loadTexture(id, urgent = false) {
  const hit = cache.get(id);
  if (hit) {
    hit.used = ++useClock;
    hit.urgent ||= urgent;
    return hit.promise;
  }
  const entry = { tex: null, uploaded: false, urgent, used: ++useClock, promise: null };
  entry.promise = decode(NODE_MAP.get(id).src, urgent).then((image) => {
    const tex = new THREE.Texture(image);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    // ImageBitmaps ignore UNPACK_FLIP_Y, so flip through the UV transform.
    tex.flipY = false;
    tex.repeat.y = -1;
    tex.offset.y = 1;
    tex.needsUpdate = true;
    entry.tex = tex;
    return new Promise((resolve, reject) => {
      uploads.push({ id, entry, image, tile: 0, resolve, reject });
      pumpUploads();
    });
  });
  entry.promise.catch(() => {
    if (cache.get(id) === entry) cache.delete(id); // allow a later retry
  });
  cache.set(id, entry);
  return entry.promise;
}

/*
 * Handing a whole 6K panorama to the GPU in one call blocks for about 250 ms,
 * a visible freeze mid-pan. Rooms are streamed in small tiles instead: one per
 * frame in the background, a few when a guest is already walking there.
 */
const TILE_W = 768;
const TILE_H = 512;
const uploads = [];
let pumping = false;
const nextFrame = () => new Promise(requestAnimationFrame);

async function pumpUploads() {
  if (pumping) return;
  pumping = true;
  while (uploads.length) {
    await nextFrame();
    if (trans?.ready) continue; // do not steal frames from a glide
    const job = uploads.find((j) => j.entry.urgent) ?? uploads[0];
    try {
      if (cache.get(job.id) !== job.entry) throw new Error(`${job.id}: no longer needed`);
      await uploadTiles(job, job.entry.urgent ? 3 : 1);
      if (!job.entry.uploaded) continue;
      job.resolve(job.entry);
    } catch (error) {
      job.entry.tex.dispose();
      job.reject(error);
    }
    job.image.close(); // the GPU owns it now; free the decoded copy
    uploads.splice(uploads.indexOf(job), 1);
    trimCache();
  }
  pumping = false;
}

async function uploadTiles(job, count) {
  const { entry, image } = job;
  const columns = Math.ceil(image.width / TILE_W);
  const total = columns * Math.ceil(image.height / TILE_H);
  const first = job.tile;
  const spots = [];
  for (let i = first; i < Math.min(first + count, total); i++) {
    const x = (i % columns) * TILE_W;
    const y = Math.floor(i / columns) * TILE_H;
    spots.push({ x, y, w: Math.min(TILE_W, image.width - x), h: Math.min(TILE_H, image.height - y) });
  }
  const tiles = await Promise.all(spots.map((s) => createImageBitmap(image, s.x, s.y, s.w, s.h)));
  if (cache.get(job.id) !== entry) throw new Error(`${job.id}: no longer needed`);

  if (first === 0) {
    entry.tex.source.dataReady = false; // have three.js allocate storage without filling it
    renderer.initTexture(entry.tex);
  }
  const gl = renderer.getContext();
  renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(entry.tex).__webglTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  tiles.forEach((tile, i) => {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, spots[i].x, spots[i].y, gl.RGBA, gl.UNSIGNED_BYTE, tile);
    tile.close();
  });
  job.tile += tiles.length;
  if (job.tile >= total) {
    gl.generateMipmap(gl.TEXTURE_2D);
    entry.uploaded = true;
  }
}

function trimCache() {
  if (cache.size <= cacheLimit) return;
  const keep = new Set([current.id, trans?.to.id, queued?.id, tourNext(current)?.id, ...current.links.map((l) => l.to)]);
  const spare = [...cache].filter(([id, e]) => e.uploaded && !keep.has(id)).sort((a, b) => a[1].used - b[1].used);
  while (cache.size > cacheLimit && spare.length) {
    const [id, entry] = spare.shift();
    cache.delete(id);
    entry.tex.dispose();
  }
}

/**
 * Warm every room reachable from here, the next one on the tour first. One 6K
 * decode at a time keeps the current view smooth; walking on abandons the rest.
 */
let preloadRun = 0;
async function preloadNeighbors(node) {
  if (!renderer) return;
  const run = ++preloadRun;
  const ids = new Set([tourNext(node)?.id, ...node.links.map((l) => l.to)]);
  for (const id of ids) {
    if (!id || NODE_MAP.get(id).type !== 'pano') continue;
    await loadTexture(id).catch(() => {}); // a real walk retries and reports
    if (run !== preloadRun) return;
  }
  trimCache();
}

el.canvas.addEventListener('webglcontextrestored', async () => {
  cache.clear();
  room.material.map = blank;
  const node = current;
  if (node.type !== 'pano') return;
  try {
    const entry = await loadTexture(node.id, true);
    if (current === node) room.material.map = entry.tex;
    preloadNeighbors(node);
  } catch {
    toast('This view could not be reloaded. Please refresh the page.');
  }
});

/* ───────────── Floor rings ───────────── */

function glowTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const ringGeo = {
  outer: new THREE.RingGeometry(RING_R - 1.7, RING_R, 96),
  inner: new THREE.RingGeometry(RING_R * 0.62 - 0.7, RING_R * 0.62, 80),
  halo: new THREE.CircleGeometry(RING_R * 0.62, 64),
  shade: new THREE.CircleGeometry(RING_R * 1.5, 64),
  hit: new THREE.CircleGeometry(RING_R * 1.6, 32),
};
const ringTex = {
  halo: glowTexture([[0, 'rgba(255,246,224,0.95)'], [0.45, 'rgba(244,226,186,0.5)'], [1, 'rgba(234,217,181,0.08)']]),
  // A faint contact shadow keeps the ring legible on white marble.
  shade: glowTexture([[0, 'rgba(30,22,12,0.5)'], [0.62, 'rgba(30,22,12,0.62)'], [1, 'rgba(30,22,12,0)']]),
};

const ringRoot = new THREE.Group();
ringRoot.scale.setScalar(RING_SCALE);
scene.add(ringRoot);
let rings = [];
let ringFade = 0;
let ringFadeTo = 0;
let hovered = null;

function ringLayer(geometry, order, params) {
  const material = new THREE.MeshBasicMaterial({
    transparent: true, depthTest: false, depthWrite: false, ...params,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = order;
  return mesh;
}

function buildRings(node) {
  for (const r of rings) {
    ringRoot.remove(r.group);
    for (const m of r.group.children) m.material.dispose();
  }
  setHover(null);
  rings = node.type !== 'pano' ? [] : node.links.map((link, i) => {
    const group = new THREE.Group();
    group.position.set(Math.cos(link.yaw) * link.dist, FLOOR_Y, Math.sin(link.yaw) * link.dist);
    const shade = ringLayer(ringGeo.shade, 10, { map: ringTex.shade });
    const halo = ringLayer(ringGeo.halo, 11, { map: ringTex.halo });
    const fine = ringLayer(ringGeo.inner, 12, { color: 0xf3e3c0 });
    const crisp = ringLayer(ringGeo.outer, 13, { color: 0xfffaf0 });
    const hit = ringLayer(ringGeo.hit, 14, { opacity: 0, colorWrite: false });
    group.add(shade, halo, fine, crisp, hit);
    ringRoot.add(group);
    const ring = { link, group, shade, halo, fine, crisp, hit, heat: 0, phase: i * 1.3 };
    hit.userData.ring = ring;
    return ring;
  });
}

function updateRings(dt, now) {
  ringFade += (ringFadeTo - ringFade) * damp(ringFadeTo ? 6 : 16, dt);
  ringRoot.visible = ringFade > 0.01;
  if (!ringRoot.visible) return;
  for (const r of rings) {
    r.heat += ((r === hovered ? 1 : 0) - r.heat) * damp(12, dt);
    const pulse = calm() ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0021 + r.phase);
    const base = r.link.primary ? 1 : 0.8;
    r.group.scale.setScalar(1 + 0.18 * r.heat);
    r.crisp.material.opacity = ringFade * lerp(0.86 * base, 1, r.heat);
    r.fine.material.opacity = ringFade * lerp(0.5 * base, 0.9, r.heat);
    r.halo.material.opacity = ringFade * lerp((0.3 + 0.32 * pulse) * base, 0.95, r.heat);
    r.halo.scale.setScalar(0.86 + 0.14 * pulse);
    r.shade.material.opacity = ringFade * lerp(0.5, 0.68, r.heat);
  }
}

/* ───────────── Hover and picking ───────────── */

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const probe = new THREE.Vector3();
let mouse = null; // last hovering mouse position; null for touch or when outside

function pick(x, y) {
  if (trans || current.type !== 'pano' || !rings.length) return null;
  ndc.set((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(rings.map((r) => r.hit), false)[0];
  return hit ? hit.object.userData.ring : null;
}

function setHover(ring) {
  if (ring === hovered) return;
  hovered = ring;
  el.canvas.classList.toggle('over-ring', !!ring);
  el.tip.classList.toggle('show', !!ring);
  if (ring) el.tip.textContent = ring.link.label;
}

function placeTip() {
  if (!hovered) return;
  // Anchor to the far edge of the ring, which is its top edge on screen.
  const reach = hovered.link.dist + RING_R * 1.2;
  probe.set(Math.cos(hovered.link.yaw) * reach, FLOOR_Y, Math.sin(hovered.link.yaw) * reach).project(camera);
  const half = el.tip.offsetWidth / 2 + 10;
  const x = clamp((probe.x * 0.5 + 0.5) * window.innerWidth, half, window.innerWidth - half);
  const y = (0.5 - probe.y * 0.5) * window.innerHeight - 12;
  el.tip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
}

/* ───────────── Camera ───────────── */

function aim(cam, yaw, pitch, fov) {
  const cp = Math.cos(pitch);
  probe.set(Math.cos(yaw) * cp, Math.sin(pitch), Math.sin(yaw) * cp);
  cam.lookAt(probe);
  if (cam.fov !== fov) {
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }
  cam.updateMatrixWorld();
}

/** Critically damped lens spring: starts and stops without a visible jerk. */
function springFov(v, target, rate, dt) {
  const gap = v.fov - target;
  const tmp = (v.fovVel + rate * gap) * dt;
  const e = Math.exp(-rate * dt);
  v.fovVel = (v.fovVel - rate * tmp) * e;
  v.fov = target + (gap + tmp) * e;
}

function placeView(yaw, pitch) {
  view.yaw = view.yawTo = yaw;
  view.pitch = view.pitchTo = pitch;
  view.spinYaw = view.spinPitch = view.keySpin = 0;
}

/** Screen bounds of a ring seen from a given aim at the home lens. */
function ringBounds(link, yaw, pitch) {
  const lens = Math.tan((FOV_HOME * DEG) / 2);
  const cx = Math.cos(turn(yaw, link.yaw)) * link.dist; // forward
  const cz = Math.sin(turn(yaw, link.yaw)) * link.dist; // right
  let side = 0;
  let low = 0;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU;
    const x = cx + Math.cos(a) * RING_R;
    const z = cz + Math.sin(a) * RING_R;
    const depth = Math.max(x * Math.cos(pitch) + FLOOR_Y * Math.sin(pitch), 1);
    const up = FLOOR_Y * Math.cos(pitch) - x * Math.sin(pitch);
    side = Math.max(side, Math.abs(z / depth / lens / camera.aspect));
    low = Math.max(low, 0.5 - (up / depth / lens) * 0.5);
  }
  return { side, low }; // side: 1 = screen edge; low: 1 = screen bottom
}

/**
 * Hero aim for a room, nudged only as far as this viewport needs to keep the
 * whole primary ring on screen and clear of the navigator.
 */
function arrivalAim(node) {
  const link = node.links.find((l) => l.primary);
  const floor = 1 - (el.spaces.offsetHeight + 26) / window.innerHeight;
  let yaw = node.initialYaw;
  let pitch = node.initialPitch;
  const off = turn(yaw, link.yaw);
  const step = Math.sign(off) * 0.01;
  for (let i = 0; i < Math.abs(off) / 0.01 && ringBounds(link, yaw, pitch).side > 0.94; i++) yaw += step;
  while (pitch > -0.42 && ringBounds(link, yaw, pitch).low > floor) pitch -= 0.01;
  return { yaw, pitch };
}

function updateLook(dt) {
  const steer = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
  view.keySpin += (steer * KEY_TURN - view.keySpin) * damp(9, dt);
  view.yawTo += view.keySpin * dt;

  if (!pointers.size) {
    view.yawTo += view.spinYaw * dt;
    view.pitchTo += view.spinPitch * dt;
    const decay = Math.exp(-3.1 * dt);
    view.spinYaw *= decay;
    view.spinPitch *= decay;
  }
  view.pitchTo = clamp(view.pitchTo, PITCH_MIN, PITCH_MAX);

  const k = damp(calm() ? 60 : 16, dt);
  view.yaw += (view.yawTo - view.yaw) * k;
  view.pitch += (view.pitchTo - view.pitch) * k;

  springFov(view, view.fovTo, view.fovRate, dt);
}

/* ───────────── Exterior plate ───────────── */

let lighting = 'day';
const plates = LIGHTING.map((state, i) => {
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  el.layers.append(img);
  return { ...state, img, weight: i === 0 ? 1 : 0, promise: null };
});
let plateTarget = 0;
let plateFade = LIGHT_S;

function loadPlate(plate) {
  plate.promise ??= new Promise((resolve, reject) => {
    plate.img.onload = () => plate.img.decode().then(resolve, resolve);
    plate.img.onerror = () => {
      plate.promise = null;
      reject(new Error(plate.src));
    };
    plate.img.src = plate.src;
  });
  return plate.promise;
}

/** True weighted mix of the stacked plates, so rapid switching never flashes. */
let plateReveal = 0;
let plateRevealTo = 0;
function updatePlates(dt) {
  plateReveal += (plateRevealTo - plateReveal) * damp(5, dt);
  if (plateRevealTo - plateReveal < 0.004) plateReveal = plateRevealTo;
  const step = dt / (calm() ? 0.01 : plateFade);
  let rest = 0;
  plates.forEach((p, i) => {
    if (i !== plateTarget) {
      p.weight = Math.max(0, p.weight - step);
      rest += p.weight;
    }
  });
  if (rest > 1) rest = 1;
  plates[plateTarget].weight = 1 - rest;
  let below = 0;
  for (const p of plates) {
    below += p.weight;
    const share = below > 0 ? p.weight / below : 0;
    const o = (share * plateReveal).toFixed(4);
    if (p.shown !== o) p.img.style.opacity = p.shown = o;
  }
}

async function setLighting(id, seconds = LIGHT_S) {
  const index = plates.findIndex((p) => p.id === id);
  if (index < 0) return false;
  const previous = plates[plateTarget].id;
  lighting = id;
  paintLighting();
  const done = busy();
  try {
    await loadPlate(plates[index]);
    if (lighting !== id) return false; // a newer choice won
    plateTarget = index;
    plateFade = seconds;
    plateRevealTo = 1;
    return true;
  } catch {
    if (lighting === id) {
      lighting = previous;
      paintLighting();
      toast('That lighting view is unavailable right now.');
    }
    return false;
  } finally {
    done();
  }
}

/** `x` is a sideways shift in percent of the plate width. */
function setStage(opacity, { scale = 1, x = 0 } = {}) {
  el.exterior.classList.toggle('hidden', opacity <= 0);
  el.exterior.style.opacity = opacity;
  el.exterior.style.pointerEvents = opacity >= 1 ? '' : 'none';
  el.stage.style.transform = scale === 1 && !x ? '' : `translateX(${x.toFixed(4)}%) scale(${scale.toFixed(5)})`;
}

let drift = 0; // 0..1 through the exterior's touring move; survives a pause
/** The shift stays inside what the scale spills over, so no edge ever shows. */
function driftPose() {
  const grow = calm() ? 0 : 0.085 * panEase(drift);
  return { scale: 1 + grow, x: -52 * grow };
}

/* ───────────── Walking ───────────── */

/** The doorway that leads from one stop to another, directly or through one room. */
function doorway(from, to) {
  if (from.type !== 'pano') return null;
  return from.links.find((l) => l.to === to.id)
    ?? from.links.find((l) => NODE_MAP.get(l.to).links.some((m) => m.to === to.id))
    ?? null;
}

/**
 * Move to any stop. Resolves true on arrival, false if it could not be reached
 * or a newer request replaced it.
 */
function goTo(id, { back = false, touring = false } = {}) {
  const to = NODE_MAP.get(id);
  if (!to) return Promise.resolve(false);
  if (trans) {
    queued?.resolve(false);
    return new Promise((resolve) => { queued = { id, back, touring, resolve }; });
  }
  if (to === current) return Promise.resolve(true);
  if (to.type === 'pano' && !renderer) {
    toast('The interior needs WebGL, which is unavailable in this browser.');
    return Promise.resolve(false);
  }

  const kind = current.type === 'exterior' ? 'enter' : to.type === 'exterior' ? 'exit' : 'walk';
  const link = doorway(current, to);
  const from = { yaw: view.yaw, pitch: view.pitch, fov: view.fov };
  let heading = 0;
  if (kind === 'walk' && link && !back) {
    heading = clamp(turn(from.yaw, link.aim ?? link.yaw), -MAX_TURN, MAX_TURN);
  }

  setHover(null);
  ringFadeTo = 0;
  view.fovVel = 0;
  view.fovRate = SETTLE_RATE;

  return new Promise((resolve) => {
    const t = {
      kind, to, from, back, touring, resolve,
      pose: driftPose(),
      pitchEnd: kind === 'walk' && !back && !calm() ? GLIDE_PITCH : from.pitch,
      yawEnd: from.yaw + heading,
      // Stepping back widens the lens; walking forward narrows it.
      fovEnd: calm() ? from.fov : back ? FOV_MAX : FOV_GLIDE,
      duration: calm() ? 260 : kind === 'walk' ? WALK_MS : ENTER_MS,
      p: 0, ready: false, entry: null, failed: false,
      idle: busy(),
    };
    trans = t;
    const source = to.type === 'pano'
      ? loadTexture(id, true)
      : loadPlate(plates[plateTarget]).then(() => { plateRevealTo = 1; plateReveal = 1; }, () => {}); // never trap a guest inside
    source.then((entry) => {
      t.idle();
      if (t.dropped) return;
      if (entry) {
        t.entry = entry;
        const lens = calm() ? FOV_HOME : back ? FOV_ARRIVE_BACK : FOV_ARRIVE;
        const spot = t.look ?? (touring && tour.on ? planPan(to) : arrivalAim(to));
        t.next = { yaw: spot.yaw, pitch: spot.pitch, fov: lens, fovVel: 0 };
        if (kind === 'walk') nextRoom.material.map = entry.tex;
        else {
          room.material.map = entry.tex;
          placeView(spot.yaw, spot.pitch);
          view.fov = lens;
        }
      }
      t.ready = true;
    }).catch(() => {
      t.idle();
      t.failed = true;
      t.heldAt = t.p;
    });
  });
}

function updateTransition(dt) {
  const t = trans;
  const step = (dt * 1000) / t.duration;

  if (t.failed) {
    t.p = Math.max(0, t.p - (dt * 1000 * Math.max(t.heldAt, 0.01)) / REVERT_MS);
  } else if (t.ready) {
    t.p = Math.min(1, t.p + step);
  } else if (t.p < HOLD_AT) {
    // Ease into the hold instead of stopping dead.
    t.p += Math.min(step, (HOLD_AT - t.p) * damp(7, dt));
  }

  const e = easeInOut(t.p);
  const fade = t.ready ? smoothstep(HOLD_AT, 1, t.p) : 0;
  t.fade = fade;

  if (t.kind === 'walk') {
    // Finish turning just before the crossfade completes, so the last stretch
    // is a straight walk through the doorway.
    const steer = easeInOut(Math.min(1, t.p / 0.85));
    // Two soft footfalls, silent at both ends of the glide.
    const stride = calm() ? 0 : Math.sin(Math.PI * t.p) ** 2;
    t.bobPitch = 0.0042 * stride * Math.sin(t.p * TAU * 2);
    t.bobYaw = 0.0026 * stride * Math.sin(t.p * TAU);
    view.yaw = lerp(t.from.yaw, t.yawEnd, steer);
    view.pitch = lerp(t.from.pitch, t.pitchEnd, steer);
    view.fov = lerp(t.from.fov, t.fovEnd, e);
    if (fade > 0) springFov(t.next, FOV_HOME, SETTLE_RATE, dt);
  } else if (t.kind === 'enter') {
    const { scale, x } = t.pose;
    setStage(1 - fade, calm() ? t.pose : { scale: scale * (1 + 1.15 * e), x: x * (1 - e) });
    if (fade > 0) springFov(view, FOV_HOME, SETTLE_RATE, dt);
  } else {
    if (!calm()) view.fov = lerp(t.from.fov, FOV_MAX, e);
    setStage(fade, { scale: calm() ? 1 : lerp(1.14, 1, e) });
  }

  if (t.failed && t.p === 0) {
    trans = null;
    if (t.kind === 'enter') setStage(1, t.pose);
    placeView(view.yaw, view.pitch);
    view.fovTo = clamp(t.from.fov, FOV_MIN, FOV_MAX);
    ringFadeTo = ringLevel();
    toast('That space is unavailable right now. Please try again.');
    settle(t, false);
  } else if (t.ready && t.p === 1) {
    arrive(t);
  }
}

function arrive(t) {
  if (t.back) history.pop();
  else {
    history.push(current.id);
    if (history.length > 60) history.shift();
  }
  current = t.to;
  trans = null;

  if (t.kind === 'walk') {
    room.material.map = t.entry.tex;
    nextRoom.material.map = blank;
    placeView(t.next.yaw, t.next.pitch);
    view.fov = t.next.fov;
    view.fovVel = t.next.fovVel;
  }
  view.fovTo = FOV_HOME; // the settle that began in the crossfade carries on

  if (t.kind === 'enter') setStage(0);
  if (t.kind === 'exit') {
    setStage(1);
    room.material.map = blank;
    view.fov = FOV_HOME;
    view.fovVel = 0;
  }
  drift = 0;

  buildRings(current);
  ringFade = 0;
  ringFadeTo = ringLevel();
  paint();
  preloadNeighbors(current);
  settle(t, true);
}

function settle(t, ok) {
  t.resolve(ok);
  if (!queued) return;
  const q = queued;
  queued = null;
  goTo(q.id, { back: q.back && history.at(-1) === q.id, touring: q.touring }).then(q.resolve);
}

/** Give up on the glide in flight and anything queued behind it. */
function dropGlide() {
  const t = trans;
  const q = queued;
  trans = queued = null;
  if (t) {
    t.dropped = true;
    t.idle();
    t.resolve(false);
  }
  q?.resolve(false);
}

/** A move the guest asked for: the tour yields to it at once. */
function visit(id, options) {
  pauseTour();
  return goTo(id, options);
}

function walkForward() {
  pauseTour();
  if (trans) return;
  const next = tourNext(current);
  if (next) goTo(next.id);
  else toast('This is the last stop. Press Play Tour to begin again.');
}

function stepBack() {
  pauseTour();
  if (trans) return;
  if (history.length) goTo(history.at(-1), { back: true });
  else {
    const before = TOUR[TOUR.indexOf(current.id) - 1];
    if (before) goTo(before);
  }
}

/* ───────────── Play Tour ───────────── */

const tour = {
  on: false,
  node: null, // the stop whose move is under way
  plan: null, // a move decided before arriving, so the crossfade lands on its first frame
  t: 0, // seconds into an interior pan
  from: 0, sweep: 0, pitchFrom: 0, pitchTo: 0,
  light: '',
  progress: 0,
};

function tourNext(node) {
  return NODE_MAP.get(TOUR[TOUR.indexOf(node.id) + 1]) ?? null;
}

const ringLevel = () => (tour.on ? 0.55 : 1);

/**
 * A 38° sweep that finishes on the doorway to the next stop, or, when that
 * doorway is further round, starts on the room's hero view and turns toward it.
 */
function planPan(node) {
  const { yaw, pitch } = { yaw: node.initialYaw, pitch: arrivalAim(node).pitch };
  const next = tourNext(node);
  const link = next && doorway(node, next);
  const off = link ? turn(yaw, link.aim ?? link.yaw) : 0;
  const ahead = Math.abs(off) < 6 * DEG;
  const way = ahead ? (TOUR.indexOf(node.id) % 2 ? 1 : -1) : Math.sign(off);
  const end = link ? clamp(off, -PAN_SWEEP, PAN_SWEEP) : (way * PAN_SWEEP) / 2;
  const sweep = calm() ? 0 : way * PAN_SWEEP;
  tour.plan = { id: node.id, yaw: yaw + end - sweep, pitch, sweep };
  return tour.plan;
}

function beginStop() {
  tour.node = current;
  tour.t = 0;
  tour.light = '';
  preloadNeighbors(current);
  if (current.type !== 'pano') return;
  const plan = tour.plan?.id === current.id ? tour.plan : null;
  tour.plan = null;
  tour.from = view.yaw;
  tour.pitchFrom = view.pitch;
  tour.pitchTo = plan?.pitch ?? arrivalAim(current).pitch;
  view.spinYaw = view.spinPitch = 0;
  if (plan) tour.sweep = plan.sweep;
  else {
    // Resuming: carry on from wherever the guest is looking.
    const next = tourNext(current);
    const link = next && doorway(current, next);
    const way = link ? Math.sign(turn(view.yaw, link.aim ?? link.yaw)) || 1 : 1;
    tour.sweep = calm() ? 0 : way * PAN_SWEEP;
  }
}

function tourLight(id, seconds) {
  if (tour.light === id) return;
  tour.light = id;
  if (lighting !== id) setLighting(id, seconds);
}

function updateTour(dt) {
  if (!tour.on || jumping) return;
  const pace = dt * speed;
  let done = 0; // through this stop, 0..1
  if (trans) {
    done = trans.touring ? 0.85 + 0.15 * trans.p : 0;
  } else {
    if (tour.node !== current) beginStop();
    let p;
    if (current.type === 'exterior') {
      p = drift = Math.min(1, drift + pace / DRIFT_S);
      setStage(1, driftPose());
      if (p < 0.12) tourLight('day', LIGHT_S);
      else tourLight('golden', TOUR_LIGHT_S / speed);
    } else {
      tour.t += pace;
      p = Math.min(1, tour.t / PAN_S);
      view.yawTo = tour.from + tour.sweep * panEase(p);
      view.pitchTo = lerp(tour.pitchFrom, tour.pitchTo, smoothstep(0, 0.5, p));
    }
    const next = tourNext(current);
    done = next ? 0.85 * p : p;
    if (p === 1) {
      if (!next) {
        finishTour();
        return;
      }
      // Linger rather than glide into a room that is still loading. A failed
      // load leaves no cache entry; walking then retries it and reports.
      const entry = cache.get(next.id);
      if (!entry || entry.uploaded) advance(next.id);
    }
  }
  const at = TOUR.indexOf(current.id);
  // Leaving the terrace to start over reads as an empty bar, not a full one.
  const goal = trans?.kind === 'exit' ? 0 : (at + done) / TOUR.length;
  tour.progress += (goal - tour.progress) * damp(7, dt);
  el.progressBar.style.transform = `scaleX(${tour.progress.toFixed(5)})`;
}

function advance(id) {
  goTo(id, { touring: true }).then((ok) => {
    if (!ok && !trans) pauseTour(); // the walk itself has already said why
  });
}

function startTour() {
  if (tour.on) return true;
  if (!renderer) {
    toast('The tour needs WebGL, which is unavailable in this browser.');
    return false;
  }
  tour.on = true;
  tour.node = tour.plan = null;
  tour.progress = 0;
  const here = queued?.id ?? trans?.to.id ?? current.id;
  if (here === TOUR.at(-1)) {
    // Begin again from Fifth Avenue, in daylight from the first visible frame.
    if (plates[0].img.complete) {
      setLighting('day');
      plates.forEach((p, i) => { p.weight = i ? 0 : 1; });
    }
    advance(TOUR[0]);
  } else if (!trans) ringFadeTo = ringLevel();
  keys.clear();
  paintTour();
  return true;
}

function pauseTour() {
  if (!tour.on) return false;
  tour.on = false;
  tour.node = tour.plan = null;
  if (!trans && current.type === 'pano') {
    view.yawTo = view.yaw; // stop here; do not finish the sweep
    view.pitchTo = view.pitch;
    ringFadeTo = 1;
  }
  paintTour();
  return true;
}

function finishTour() {
  pauseTour();
  el.announce.textContent = 'Tour complete';
}

const togglePlay = () => {
  if (tour.on) pauseTour();
  else startTour();
  return tour.on;
};

function paintTour() {
  document.body.classList.toggle('touring', tour.on);
  el.playLabel.textContent = tour.on ? 'Pause Tour' : 'Play Tour';
  if (tour.on) el.status.textContent = `Touring · ${TOUR.indexOf(current.id) + 1} / ${TOUR.length} · ${current.short}`;
}

/* ───────────── Pointer, wheel and keyboard ───────────── */

const pointers = new Map();
const keys = new Set();
let press = null; // { x, y, moved } for click-versus-drag
let pinch = 0;
let lastMove = 0;

const beyondClick = (e) => Math.hypot(e.clientX - press.x, e.clientY - press.y) >= (e.pointerType === 'mouse' ? 5 : 9);
const spread = () => {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

el.canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  el.canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  view.spinYaw = view.spinPitch = 0;
  view.yawTo = view.yaw;
  view.pitchTo = view.pitch;
  if (pointers.size === 1) press = { x: e.clientX, y: e.clientY, moved: false };
  else {
    if (press) press.moved = true;
    pinch = pointers.size === 2 ? spread() : 0;
  }
});

el.canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') mouse = { x: e.clientX, y: e.clientY };
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x;
  const dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (press && !press.moved && !beyondClick(e)) return;
  if (trans) {
    pauseTour(); // the glide in progress still lands
    return;
  }

  if (pointers.size === 2 && pinch) {
    const now = spread();
    view.fovRate = ZOOM_RATE;
    if (now > 0) view.fovTo = clamp(view.fovTo * (pinch / now), FOV_MIN, FOV_MAX);
    pinch = now;
    return;
  }
  if (pointers.size > 1) return;

  if (press && !press.moved) {
    pauseTour();
    press.moved = true;
    setHover(null);
    el.canvas.classList.add('dragging');
    document.body.classList.add('looking');
  }
  // One pixel of drag moves the room by one pixel at the centre of the view.
  const perPx = (2 * Math.tan((view.fov * DEG) / 2)) / window.innerHeight;
  const dYaw = -dx * perPx;
  const dPitch = dy * perPx;
  view.yawTo += dYaw;
  view.pitchTo = clamp(view.pitchTo + dPitch, PITCH_MIN, PITCH_MAX);

  const dt = clamp((e.timeStamp - lastMove) / 1000, 0.004, 0.1);
  lastMove = e.timeStamp;
  view.spinYaw = clamp(lerp(view.spinYaw, dYaw / dt, 0.35), -2.2, 2.2);
  view.spinPitch = clamp(lerp(view.spinPitch, dPitch / dt, 0.35), -1.4, 1.4);
});

function release(e, cancelled) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) {
    pinch = 0;
    view.spinYaw = view.spinPitch = 0;
    return;
  }
  el.canvas.classList.remove('dragging');
  document.body.classList.remove('looking');
  if (calm() || e.timeStamp - lastMove > 70) view.spinYaw = view.spinPitch = 0; // paused before letting go
  if (press && !press.moved && !cancelled) {
    const ring = pick(e.clientX, e.clientY);
    if (ring) visit(ring.link.to);
  }
  press = null;
}
el.canvas.addEventListener('pointerup', (e) => release(e, false));
el.canvas.addEventListener('pointercancel', (e) => release(e, true));
el.canvas.addEventListener('pointerleave', () => { mouse = null; });

el.canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (trans) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
  const delta = clamp(e.deltaY * unit, -120, 120) * (e.ctrlKey ? 0.2 : 0.03);
  view.fovRate = ZOOM_RATE;
  view.fovTo = clamp(view.fovTo + delta, FOV_MIN, FOV_MAX);
}, { passive: false });

// The exterior plate does not turn, but dragging it still takes over from the tour.
let extPress = null;
el.exterior.addEventListener('pointerdown', (e) => { extPress = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointermove', (e) => {
  if (!extPress || Math.hypot(e.clientX - extPress.x, e.clientY - extPress.y) < 6) return;
  extPress = null;
  pauseTour();
});
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { extPress = null; });

const KEYMAP = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'play',
};
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
    e.preventDefault();
    nudgeSpeed(e.code === 'BracketLeft' ? -1 : 1);
    return;
  }
  const action = KEYMAP[e.code];
  if (!action || (mode === 'walk' && action !== 'play')) return;
  // Arrow keys belong to a slider while it has focus.
  if (e.code.startsWith('Arrow') && document.activeElement?.closest('input')) return;
  // Space still presses whichever button a keyboard user has tabbed to.
  if (action === 'play' && document.activeElement?.closest('button')) return;
  e.preventDefault();
  if (action === 'left' || action === 'right') {
    pauseTour();
    keys.add(action);
  } else if (e.repeat) return;
  else if (action === 'play') togglePlayback();
  else if (action === 'forward') walkForward();
  else stepBack();
});
// A mouse click should not leave focus behind, or Space would press that button again.
document.addEventListener('click', (e) => { if (e.detail > 0) e.target.closest?.('button')?.blur(); });
window.addEventListener('keyup', (e) => keys.delete(KEYMAP[e.code]));
window.addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => { if (document.hidden) keys.clear(); });

/* ───────────── HUD ───────────── */

let openSection = 'arrival';

function button(text, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

const lightButtons = LIGHTING.map((s) => {
  const b = button(s.label, () => {
    pauseTour();
    setLighting(s.id);
  });
  b.dataset.lighting = s.id;
  el.lighting.append(b);
  return b;
});
function paintLighting() {
  for (const b of lightButtons) b.setAttribute('aria-pressed', String(b.dataset.lighting === lighting));
}

const tabButtons = SECTIONS.map((s) => {
  const b = button(s.label, () => {
    setCollapsed(false);
    showSection(s.id);
  });
  b.dataset.section = s.id;
  el.tabs.append(b);
  return b;
});
const toggle = button('', () => setCollapsed(!el.spaces.classList.contains('collapsed')));
toggle.id = 'space-toggle';
toggle.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
toggle.setAttribute('aria-controls', 'space-tray');
el.tabs.append(toggle);

function setCollapsed(collapsed) {
  el.spaces.classList.toggle('collapsed', collapsed);
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.setAttribute('aria-label', collapsed ? 'Show spaces' : 'Hide spaces');
}

function showSection(id) {
  const rebuilt = openSection !== id || !el.pills.childElementCount;
  openSection = id;
  for (const b of tabButtons) b.setAttribute('aria-pressed', String(b.dataset.section === id));
  if (rebuilt) {
    el.pills.replaceChildren(...NODES.filter((n) => n.section === id).map((n) => {
      const b = button(n.short, () => visit(n.id));
      b.dataset.node = n.id;
      b.title = n.name;
      return b;
    }));
    el.pills.scrollLeft = 0;
  }
  for (const b of el.pills.children) {
    if (b.dataset.node === current.id) {
      b.setAttribute('aria-current', 'location');
      el.pills.scrollTo({
        left: b.offsetLeft - el.pills.offsetLeft - (el.pills.clientWidth - b.offsetWidth) / 2,
        behavior: rebuilt || calm() ? 'auto' : 'smooth',
      });
    } else b.removeAttribute('aria-current');
  }
}

let hintShown = false;
function paint() {
  document.body.dataset.mode = current.type;
  el.crumb.textContent = `The Plaza · ${current.crumb}`;
  el.back.hidden = !history.length;
  el.announce.textContent = current.name;
  document.title = `${current.name} · The Plaza, New York`;
  showSection(current.section);
  paintTour();
  if (current.type === 'pano' && !hintShown) {
    hintShown = true;
    setTimeout(() => el.hint.classList.add('quiet'), 6000);
  }
}

let busyCount = 0;
/** Shows the loading line only if work outlasts a beat. Returns a one-shot "done". */
function busy() {
  let finished = false;
  let counted = false;
  const timer = setTimeout(() => {
    counted = true;
    busyCount += 1;
    el.loading.classList.add('show');
  }, 220);
  return () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (counted && --busyCount === 0) el.loading.classList.remove('show');
  };
}

let toastTimer = 0;
function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 3800);
}

el.back.addEventListener('click', stepBack);
el.toExterior.addEventListener('click', () => visit('exterior'));
el.play.addEventListener('click', togglePlay);

const entry = NODE_MAP.get('exterior').links[0];
el.hotspot.style.left = `${entry.left}%`;
el.hotspot.style.top = `${entry.top}%`;
el.hotspot.querySelector('.hs-label').textContent = entry.label;
el.hotspot.addEventListener('click', () => visit(entry.to));

/* ───────────── Speed ───────────── */

/** One speed for the film and for Play Tour. Returns the speed now in force. */
function setSpeed(rate) {
  const value = Number(rate);
  if (!Number.isFinite(value)) return speed;
  speed = clamp(Math.round(value * 100) / 100, SPEED_MIN, SPEED_MAX);
  for (const v of films) applySpeed(v);
  paintSpeed();
  return speed;
}

/** Loading a new file resets playbackRate to defaultPlaybackRate, so set both. */
function applySpeed(v) {
  v.defaultPlaybackRate = speed;
  v.playbackRate = speed;
}

/** Step to the next multiple of SPEED_STEP in either direction. */
function nudgeSpeed(way) {
  const at = speed / SPEED_STEP;
  setSpeed((way > 0 ? Math.floor(at + 1.001) : Math.ceil(at - 1.001)) * SPEED_STEP);
}

const presetButtons = SPEED_PRESETS.map((rate) => {
  const b = button(`${rate}×`, () => setSpeed(rate));
  b.dataset.rate = rate;
  el.presets.append(b);
  return b;
});

function paintSpeed() {
  const text = `${speed.toFixed(2)}×`;
  el.badge.textContent = el.tourBadge.textContent = text;
  el.range.value = speed;
  el.range.setAttribute('aria-valuetext', text);
  el.range.style.setProperty('--fill', `${((speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)) * 100}%`);
  for (const b of presetButtons) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === speed));
  el.tourSlower.disabled = speed <= SPEED_MIN;
  el.tourFaster.disabled = speed >= SPEED_MAX;
}

el.range.addEventListener('input', () => setSpeed(el.range.value));
// After a mouse or touch drag, hand the arrow keys back to walking.
el.range.addEventListener('pointerup', () => el.range.blur());
el.tourSlower.addEventListener('click', () => nudgeSpeed(-1));
el.tourFaster.addEventListener('click', () => nudgeSpeed(1));

/* ───────────── Filmed walk ───────────── */

const CHAPTERS = WALKTHROUGH_CHAPTERS;
const SINGLE_SRC = CHAPTERS.every((c) => c.src === CHAPTERS[0].src);
const starts = CHAPTERS.map((_, i) => CHAPTERS.slice(0, i).reduce((sum, c) => sum + c.duration, 0));
const TOTAL_S = CHAPTERS.reduce((sum, c) => sum + c.duration, 0);

/** Two stacked players: one on screen, the other holding the next chapter. */
const films = [...el.walkStage.querySelectorAll('.walk-vid')];
const loaded = new Map([[films[0], 0]]); // player → chapter index in it

const walk = {
  on: 0, // which player is on screen
  index: 0, // the chapter shown, or about to be
  playing: false, // what the guest wants, even while a file is loading
  started: false,
  blocked: false, // the browser wants a tap first
  pending: null, // { resolve, done }: waiting for the standby player's first frame
  run: 0,
  fade: 0, // crossfade timer
  scrub: null, // { pos, play, timer } during a drag
};

const onScreen = () => films[walk.on];
const standby = () => films[1 - walk.on];
/** The player the controls act on: the incoming one while a swap is pending. */
const target = () => (walk.pending ? standby() : onScreen());
const walkPlaying = () => mode === 'walk' && (walk.scrub?.play ?? walk.playing);
const after = (i) => (i + 1) % CHAPTERS.length;

function cue(v, i) {
  if (loaded.get(v) === i && !v.error) return;
  loaded.set(v, i);
  v.removeAttribute('poster');
  v.src = CHAPTERS[i].src;
  v.load();
  applySpeed(v);
}

function unload(v) {
  loaded.delete(v);
  v.removeAttribute('src');
  v.load();
}

function startFilm(v) {
  const run = walk.run;
  applySpeed(v);
  v.play().then(() => {
    if (run !== walk.run || !walk.playing) return;
    walk.started = true;
    walk.blocked = false;
    paintWalkState();
  }, (error) => {
    // Aborts come from our own pause or load; bad files report through 'error'.
    if (error.name !== 'NotAllowedError' || run !== walk.run || !walk.playing) return;
    walk.playing = false;
    walk.blocked = true;
    paintWalkState();
  });
}

function settlePending(ok) {
  const p = walk.pending;
  walk.pending = null;
  p?.done();
  p?.resolve(ok);
}

/** Finish the crossfade; the player underneath becomes the standby. */
function endFade() {
  if (!walk.fade) return;
  clearTimeout(walk.fade);
  walk.fade = 0;
  onScreen().style.transition = 'none'; // fully opaque now, even if cut short
  standby().classList.remove('leaving');
  standby().pause();
}

function swapFilms() {
  const from = onScreen();
  const to = standby();
  walk.on = 1 - walk.on;
  // Crisp cinema cut: the standby player is already buffered, so it swaps in
  // fully opaque on the exact frame. No opacity dissolve (no double exposure)
  // and the outgoing film stays opaque underneath until hidden (no black flash).
  to.style.transition = 'none';
  from.style.transition = 'none';
  from.classList.remove('active');
  from.classList.add('leaving');
  to.classList.remove('leaving');
  to.classList.add('active');
  from.pause();
  cue(standby(), after(walk.index));
  settlePending(true);
}

function swapWhenReady() {
  const v = standby();
  if (walk.pending && v.readyState >= 2 && !v.seeking) swapFilms();
}

/**
 * Show a chapter from `at` seconds. `keep` resumes wherever that chapter was
 * left, if it is still on screen. Resolves once its picture is showing.
 */
function showChapter(i, { at = 0, play = true, keep = false } = {}) {
  walk.run += 1;
  settlePending(false);
  walk.index = i;
  walk.playing = play;
  const v = onScreen();
  if (SINGLE_SRC) {
    const absTarget = clamp(starts[i] + at, 0, Math.max(0, (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : TOTAL_S) - 0.05));
    if (!v.getAttribute('src') || v.error) {
      v.src = CHAPTERS[0].src;
      v.load();
    }
    applySpeed(v);
    if (!keep || v.ended) v.currentTime = absTarget;
    if (play) startFilm(v);
    else v.pause();
    paintWalk();
    return Promise.resolve(true);
  }
  if (loaded.get(v) === i && !v.error) {
    if (!walk.fade) standby().pause();
    if (!keep || v.ended) v.currentTime = at;
    if (play) startFilm(v);
    else v.pause();
    if (!walk.fade) cue(standby(), after(i));
    paintWalk();
    return Promise.resolve(true);
  }
  endFade();
  const next = standby();
  cue(next, i);
  if (next.currentTime !== at) next.currentTime = at;
  return new Promise((resolve) => {
    walk.pending = { resolve, done: busy() };
    if (play) startFilm(next);
    else next.pause();
    paintWalk();
    swapWhenReady();
  });
}

function playWalk() {
  if (walk.scrub) {
    walk.scrub.play = true;
    return;
  }
  const v = target();
  if (!walk.pending && v.ended) {
    showChapter(after(walk.index));
    return;
  }
  walk.playing = true;
  if (v.error) cue(v, walk.index);
  if (walk.blocked && !walk.pending) {
    // Strict browsers unlock each player separately; use this tap for both.
    const other = standby();
    other.play().then(() => {
      if (other !== target()) {
        other.pause();
        other.currentTime = 0;
      }
    }, () => {});
  }
  startFilm(v);
  paintWalkState();
}

function pauseWalk() {
  if (walk.scrub) walk.scrub.play = false;
  walk.playing = false;
  for (const v of films) v.pause();
  paintWalkState();
}

for (const v of films) {
  v.muted = true;
  for (const type of ['loadeddata', 'canplay', 'seeked', 'playing']) v.addEventListener(type, swapWhenReady);
  v.addEventListener('ended', () => {
    // Usually the frame loop has moved on already; this covers background tabs.
    if (v === onScreen() && mode === 'walk' && walk.playing && !walk.pending && !walk.scrub) showChapter(SINGLE_SRC ? 0 : after(walk.index));
  });
  v.addEventListener('pause', () => {
    // Paused from outside the page: media keys or the operating system.
    if (v !== target() || !v.paused || v.ended || v.error || walk.scrub || !walk.playing || document.hidden) return;
    walk.playing = false;
    paintWalkState();
  });
  v.addEventListener('error', () => filmFailed(v));
}

function filmFailed(v) {
  if (!v.getAttribute('src')) return; // unloaded on purpose
  if (v !== target()) {
    loaded.delete(v); // only a preload; it is fetched again when needed
    return;
  }
  walk.playing = false;
  if (walk.pending) {
    loaded.delete(v);
    walk.index = loaded.get(onScreen()) ?? walk.index;
    settlePending(false);
  }
  if (!walk.started) walk.blocked = true;
  paintWalk();
  if (mode === 'walk') toast('This chapter is unavailable right now. Please try again.');
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && walkPlaying() && target().paused && !walk.scrub) startFilm(target());
});

/* Timeline */

const walkPosition = () => walk.scrub?.pos
  ?? (SINGLE_SRC ? clamp(onScreen().currentTime || 0, 0, TOTAL_S) : starts[walk.index] + Math.min(target().currentTime, CHAPTERS[walk.index].duration));

function locate(pos) {
  const p = clamp(pos, 0, TOTAL_S);
  const index = Math.max(0, starts.findLastIndex((s) => s <= p));
  return { index, at: Math.min(p - starts[index], CHAPTERS[index].duration - 0.05) };
}

function seekWalk(pos, play = walk.playing) {
  const { index, at } = locate(pos);
  return showChapter(index, { at, play });
}

function scrubTo(e) {
  const box = el.scrubTrack.getBoundingClientRect();
  const s = walk.scrub;
  s.pos = clamp((e.clientX - box.left) / box.width, 0, 1) * TOTAL_S;
  const { index, at } = locate(s.pos);
  clearTimeout(s.timer);
  if (SINGLE_SRC) {
    if (!onScreen().seeking) onScreen().currentTime = clamp(s.pos, 0, TOTAL_S - 0.05);
    walk.index = index;
    paintWalk();
  } else if (loaded.get(onScreen()) === index && !walk.pending) {
    if (!onScreen().seeking) onScreen().currentTime = at;
  } else s.timer = setTimeout(() => seekWalk(s.pos, false), SCRUB_DWELL_MS);
}

function endScrub() {
  const s = walk.scrub;
  if (!s) return;
  clearTimeout(s.timer);
  walk.scrub = null;
  seekWalk(s.pos, s.play);
}

el.scrub.addEventListener('pointerdown', (e) => {
  if (walk.scrub || (e.pointerType === 'mouse' && e.button !== 0)) return;
  el.scrub.setPointerCapture(e.pointerId);
  walk.scrub = { id: e.pointerId, pos: 0, play: walk.playing, timer: 0 };
  for (const v of films) v.pause();
  scrubTo(e);
});
el.scrub.addEventListener('pointermove', (e) => { if (walk.scrub?.id === e.pointerId) scrubTo(e); });
for (const type of ['pointerup', 'pointercancel']) {
  el.scrub.addEventListener(type, (e) => { if (walk.scrub?.id === e.pointerId) endScrub(); });
}
el.scrub.addEventListener('keydown', (e) => {
  const to = {
    ArrowRight: () => walkPosition() + 2,
    ArrowUp: () => walkPosition() + 2,
    ArrowLeft: () => walkPosition() - 2,
    ArrowDown: () => walkPosition() - 2,
    PageUp: () => starts[Math.min(walk.index + 1, CHAPTERS.length - 1)],
    PageDown: () => starts[Math.max(walk.index - 1, 0)],
    Home: () => 0,
    End: () => TOTAL_S,
  }[e.key];
  if (!to) return;
  e.preventDefault();
  seekWalk(to());
});

/* Painting */

const chapterButtons = CHAPTERS.map((c, i) => {
  const b = button(`${c.num}. ${c.short}`, () => showChapter(i));
  b.title = c.subtitle;
  el.chapters.append(b);
  if (i) {
    const tick = document.createElement('b');
    tick.style.left = `${(starts[i] / TOTAL_S) * 100}%`;
    el.scrubTrack.append(tick);
  }
  return b;
});
el.scrub.setAttribute('aria-valuemax', Math.round(TOTAL_S));

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function paintWalkState() {
  const playing = walkPlaying();
  document.body.classList.toggle('walking', playing);
  el.walkPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  el.walkStart.hidden = !walk.blocked || playing;
}

let paintedChapter = -1;
function paintWalk() {
  paintWalkState();
  if (mode !== 'walk') return;
  const c = CHAPTERS[walk.index];
  const two = (n) => String(n).padStart(2, '0');
  el.crumb.textContent = `${two(c.num)} / ${two(CHAPTERS.length)} · ${c.title} — ${c.subtitle}`;
  document.title = `${c.title} · The Plaza, New York`;
  if (paintedChapter === walk.index) return;
  const first = paintedChapter < 0;
  paintedChapter = walk.index;
  if (!first) el.announce.textContent = c.title;
  chapterButtons.forEach((b, i) => {
    if (i === walk.index) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  });
  const b = chapterButtons[walk.index];
  el.chapters.scrollTo({
    left: b.offsetLeft - (el.chapters.clientWidth - b.offsetWidth) / 2,
    behavior: first || calm() ? 'auto' : 'smooth',
  });
}

let paintedTime = '';
function updateWalk() {
  const v = onScreen();
  if (SINGLE_SRC) {
    if (!walk.scrub && !v.seeking) {
      const curIdx = locate(v.currentTime || 0).index;
      if (curIdx !== walk.index) { walk.index = curIdx; paintWalk(); }
      if (walk.playing && Number.isFinite(v.duration) && v.duration > 0 && (v.duration - v.currentTime) <= 0.08) {
        v.currentTime = 0; walk.index = 0; paintWalk(); startFilm(v);
      }
    }
  } else if (walk.playing && !walk.pending && !walk.scrub && !v.seeking
    && (v.duration - v.currentTime) / speed <= OVERLAP_S) showChapter(after(walk.index));

  const pos = walkPosition();
  const share = pos / TOTAL_S;
  el.scrubFill.style.transform = `scaleX(${share.toFixed(5)})`;
  el.scrubKnob.style.left = `${(share * 100).toFixed(3)}%`;
  const time = `${clock(pos)} / ${clock(TOTAL_S)}`;
  if (time !== paintedTime) {
    el.walkTime.textContent = paintedTime = time;
    el.scrub.setAttribute('aria-valuenow', Math.floor(pos));
    el.scrub.setAttribute('aria-valuetext', `${time}, ${CHAPTERS[locate(pos).index].title}`);
  }
}

/* ───────────── Switching modes ───────────── */

function paintMode() {
  document.body.dataset.app = mode;
  el.modeWalk.setAttribute('aria-pressed', String(mode === 'walk'));
  el.mode360.setAttribute('aria-pressed', String(mode === 'explore360'));
}

/** Stop the film and any half-finished download. */
function suspendWalk() {
  walk.run += 1;
  clearTimeout(walk.scrub?.timer);
  walk.scrub = null;
  settlePending(false);
  endFade();
  walk.playing = false;
  for (const v of films) v.pause();
  if (standby().networkState === HTMLMediaElement.NETWORK_LOADING) unload(standby());
  paintWalkState();
}

const stopReady = (node) => (node.type === 'pano'
  ? loadTexture(node.id, true)
  : loadPlate(plates[plateTarget]).then(() => null));

/**
 * Step off the film into a 360° stop. The paused film stays on screen until the
 * room can be drawn, then fades away. If the room cannot load, the film returns.
 */
async function enterExplore(id) {
  const to = NODE_MAP.get(id);
  if (!to) return false;
  if (mode === 'explore360') return visit(id);
  if (to.type === 'pano' && !renderer) {
    toast('The 360° view needs WebGL, which is unavailable in this browser.');
    return false;
  }
  const wasPlaying = walkPlaying();
  const run = ++modeRun;
  suspendWalk();
  mode = 'explore360';
  jumping = true;

  dropGlide();
  history.length = 0;
  current = to;
  drift = 0;
  tour.node = tour.plan = null;
  room.material.map = blank;
  setStage(to.type === 'exterior' ? 1 : 0);
  paintMode();
  paint();
  buildRings(to);
  ringFade = 0;
  ringFadeTo = ringLevel();
  if (to.type === 'pano') {
    const spot = arrivalAim(to);
    placeView(spot.yaw, spot.pitch);
  }

  const done = busy();
  let entry = null;
  let failed = false;
  try {
    entry = await stopReady(to);
  } catch {
    failed = true;
  } finally {
    done();
  }
  if (run !== modeRun) return false;
  const here = current === to && !trans; // the guest may have walked on meanwhile
  if (failed && here) {
    current = NODE_MAP.get('exterior');
    enterWalk(walk.index, { play: wasPlaying });
    toast('This 360° view is unavailable right now. Please try again.');
    return false;
  }
  if (entry && current === to) room.material.map = entry.tex;
  if (to.type === 'exterior' && !failed) plateReveal = plateRevealTo = 1;
  if (here && to.type === 'pano') {
    view.fov = calm() ? FOV_HOME : FOV_ARRIVE;
    view.fovTo = FOV_HOME;
    view.fovVel = 0;
    view.fovRate = SETTLE_RATE;
  }
  await nextFrame(); // let the room be drawn before uncovering it
  await nextFrame();
  if (run !== modeRun) return false;
  jumping = false;
  el.walkStage.classList.add('away');
  preloadNeighbors(current);
  for (const p of plates) loadPlate(p).catch(() => {});
  return true;
}

/** Return to the film. The 360° view holds still until the chapter has a picture. */
async function enterWalk(index, { at = 0, play = true, keep = true } = {}) {
  if (mode === 'walk') return showChapter(index, { at, play });
  const run = ++modeRun;
  pauseTour();
  dropGlide();
  setHover(null);
  keys.clear();
  preloadRun += 1; // stop warming rooms nobody is about to enter
  jumping = false;
  mode = 'walk';
  paintMode();
  paintedChapter = -1;
  const shown = showChapter(index, { at, play, keep });
  await Promise.race([shown, new Promise((resolve) => { setTimeout(resolve, REVEAL_MS); })]);
  if (run !== modeRun) return false;
  el.walkStage.classList.remove('away');
  return true;
}

const enter360FromCurrentChapter = () => enterExplore(CHAPTERS[walk.index].nodeId);

function resumeWalk() {
  if (mode === 'walk') {
    if (!walkPlaying()) playWalk();
    return Promise.resolve(true);
  }
  return enterWalk(NODE_CHAPTER[(trans?.to ?? current).id]);
}

function setMode(next) {
  if (next !== 'walk' && next !== 'explore360') return Promise.resolve(false);
  if (next === mode) return Promise.resolve(true);
  return next === 'walk' ? resumeWalk() : enter360FromCurrentChapter();
}

const isPlaying = () => (mode === 'walk' ? walkPlaying() : tour.on);

function togglePlayback() {
  if (mode === 'explore360') return togglePlay();
  if (walkPlaying()) pauseWalk();
  else playWalk();
  return walkPlaying();
}

// Covers the centred Play button too, whose clicks bubble up to here.
el.walkStage.addEventListener('click', togglePlayback);
el.walkPlay.addEventListener('click', togglePlayback);
el.walkPrev.addEventListener('click', () => showChapter((walk.index || CHAPTERS.length) - 1));
el.walkNext.addEventListener('click', () => showChapter(after(walk.index)));
el.modeWalk.addEventListener('click', () => setMode('walk'));
el.resume.addEventListener('click', resumeWalk);
for (const b of [el.explore, el.walkExplore, el.mode360]) {
  b.addEventListener('click', () => setMode('explore360'));
  // Reaching for the button is a good moment to start loading the room.
  b.addEventListener('pointerenter', () => {
    if (mode !== 'walk') return;
    const node = NODE_MAP.get(CHAPTERS[walk.index].nodeId);
    if (node.type !== 'pano' || renderer) stopReady(node).catch(() => {});
  });
}

/* ───────────── Frame loop ───────────── */

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0.0001, 0.05);
  last = now;

  if (mode === 'walk') {
    updateWalk(); // the 360° view is covered, so it costs nothing
    return;
  }

  if (trans) {
    // Show the canvas beneath the exterior plate as soon as there is a room to reveal.
    if (trans.kind === 'enter' && trans.ready) el.canvas.style.visibility = 'visible';
    updateTransition(dt);
  }
  updateTour(dt);
  if (!trans && current.type === 'pano') updateLook(dt);
  if (!trans) el.canvas.style.visibility = '';

  if (current.type === 'exterior' || trans?.kind === 'exit') updatePlates(dt);

  if (renderer && (current.type === 'pano' || (trans && trans.ready))) {
    const swayYaw = trans?.bobYaw ?? 0;
    const swayPitch = trans?.bobPitch ?? 0;
    aim(camera, view.yaw + swayYaw, view.pitch + swayPitch, view.fov);
    updateRings(dt, now);
    setHover(mouse && !pointers.size ? pick(mouse.x, mouse.y) : null);
    placeTip();
    renderer.clear();
    renderer.render(scene, camera);
    if (trans?.kind === 'walk' && trans.fade > 0) {
      const n = trans.next;
      nextRoom.material.opacity = trans.fade;
      aim(nextCamera, n.yaw + swayYaw, n.pitch + swayPitch, n.fov);
      renderer.render(nextScene, nextCamera);
    }
  }
}

/* ───────────── Public API (automated QA) ───────────── */

const describe = (n) => structuredClone(n);

window.PLAZA_TOUR = {
  getMode: () => mode,
  setMode,
  setSpeed,
  getSpeed: () => speed,
  /** Jump to filmed chapter 0..7, switching to the walk if needed. */
  goToChapter(index, autoplay = true) {
    if (!Number.isInteger(index) || !CHAPTERS[index]) return Promise.resolve(false);
    return enterWalk(index, { play: !!autoplay, keep: false });
  },
  getChapterIndex: () => walk.index,
  enter360FromCurrentChapter,
  resumeWalk,
  play() {
    if (mode === 'explore360') startTour();
    else if (!walkPlaying()) playWalk();
    return isPlaying();
  },
  pause() {
    if (mode === 'explore360') pauseTour();
    else pauseWalk();
    return isPlaying();
  },
  /** Go to a 360° stop, stepping off the filmed walk if it is showing. */
  goTo: (id) => enterExplore(id),
  setLighting(id) {
    pauseTour();
    return setLighting(id);
  },
  togglePlay: togglePlayback,
  /** Start the 360° Play Tour, from the matching room if the film is showing. */
  startTour() {
    if (mode === 'walk') enter360FromCurrentChapter();
    return mode === 'explore360' && startTour();
  },
  pauseTour,
  isPlaying,
  getCurrentNode: () => ({
    ...describe(current),
    lighting,
    transitioning: !!trans || jumping,
    view: { yaw: view.yaw, pitch: view.pitch, fov: view.fov },
  }),
  getNodes: () => NODES.map(describe),
  /**
   * Aim the camera at once. Yaw uses the bearings in nodes.js: 0° is the left
   * edge of the panorama, 180° its centre, increasing to the right. Called mid-walk,
   * it sets the view the walk arrives on. False on the exterior, which does not turn.
   */
  lookAt(yawDeg, pitchDeg = 0) {
    if (![yawDeg, pitchDeg].every(Number.isFinite)) return false;
    if (mode !== 'explore360' || (trans?.to ?? current).type !== 'pano') return false;
    pauseTour();
    const look = { yaw: yawDeg * DEG, pitch: clamp(pitchDeg * DEG, PITCH_MIN, PITCH_MAX) };
    if (!trans) placeView(look.yaw, look.pitch);
    else {
      trans.look = look;
      if (trans.next) Object.assign(trans.next, look);
      if (trans.next && trans.kind === 'enter') placeView(look.yaw, look.pitch);
    }
    return true;
  },
  /** setView({ yaw, pitch, fov }) in radians / degrees. Applies immediately. */
  setView({ yaw = view.yaw, pitch = view.pitch, fov = view.fov } = {}) {
    if (mode !== 'explore360' || trans || current.type !== 'pano' || ![yaw, pitch, fov].every(Number.isFinite)) return false;
    pauseTour();
    placeView(yaw, clamp(pitch, PITCH_MIN, PITCH_MAX));
    view.fov = view.fovTo = clamp(fov, FOV_MIN, FOV_MAX);
    view.fovVel = 0;
    return true;
  },
};

/* ───────────── Start ───────────── */

resize();
setCollapsed(window.innerWidth <= 760); // phones start with just the section tabs
paintLighting();
paint();
paintMode();
paintSpeed();
requestAnimationFrame(frame);

/** Compile shaders and upload ring geometry behind the film, not mid-walk. */
function warmUp() {
  if (!renderer || current.type !== 'exterior' || trans) return;
  buildRings(NODE_MAP.get('entrance'));
  ringRoot.visible = true;
  renderer.render(scene, camera);
  renderer.render(nextScene, nextCamera);
  buildRings(current);
}

// Rooms and exterior plates load on the first step into 360°, leaving the
// connection to the film until then.
warmUp();

if (films[0].error) filmFailed(films[0]);
else if (calm()) {
  walk.blocked = true; // guests who ask for less motion choose when it begins
  showChapter(0, { play: false });
} else showChapter(0);
