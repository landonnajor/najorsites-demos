import * as THREE from 'three';
import { NODES, NODE_MAP, SECTIONS, LIGHTING } from './nodes.js';

/* ───────────── Constants and helpers ───────────── */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const FOV_HOME = 75;
const FOV_MIN = 55;
const FOV_MAX = 88;
const FOV_GLIDE = 48;
const PITCH_MIN = -50 * DEG;
const PITCH_MAX = 55 * DEG;
const FLOOR_Y = -155;
const RING_R = 25;

const WALK_MS = 650;
const ENTER_MS = 850;
const REVERT_MS = 350;
const HOLD_AT = 0.32; // glide progress to wait at while a texture is still loading
const MAX_TURN = 60 * DEG; // never whip further than this during a glide
const KEY_TURN = 1.35; // rad/s

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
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
};

/* ───────────── State ───────────── */

let current = NODE_MAP.get('exterior');
let trans = null; // the transition in flight
let queued = null; // the latest request made during a transition
const history = [];

const view = {
  yaw: Math.PI, pitch: 0, fov: FOV_HOME,
  yawTo: Math.PI, pitchTo: 0, fovTo: FOV_HOME,
  fovVel: 0, spinYaw: 0, spinPitch: 0, keySpin: 0,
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
  renderer.setClearColor(0x14110d, 1);
} catch {
  renderer = null; // the exterior still works; interiors explain themselves
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV_HOME, 1, 1, 1200);

const blank = new THREE.DataTexture(new Uint8Array([42, 36, 27, 255]), 1, 1);
blank.colorSpace = THREE.SRGBColorSpace;
blank.needsUpdate = true;

function makeSphere(radius, order, transparent) {
  const geometry = new THREE.SphereGeometry(radius, 96, 64);
  geometry.scale(-1, 1, 1);
  const material = new THREE.MeshBasicMaterial({
    map: blank, transparent, depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
const outer = makeSphere(500, 0, false);
const inner = makeSphere(480, 1, true);
inner.material.opacity = 0;
inner.visible = false;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
  }
}
window.addEventListener('resize', resize);

/* ───────────── Texture cache ───────────── */

/** id → { promise, tex, bitmap, uploaded, used } */
const cache = new Map();
const uploadQueue = [];
let uploadScheduled = false;
let useClock = 0;

const maxWidth = Math.min(
  renderer ? renderer.capabilities.maxTextureSize : 4096,
  coarse ? 4096 : 8192,
);
const cacheLimit = coarse ? 6 : 9;

async function decode(src, urgent) {
  const res = await fetch(src, { priority: urgent ? 'high' : 'low' });
  if (!res.ok) throw new Error(`${src}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob()); // decodes off the main thread
  if (bitmap.width <= maxWidth) return bitmap;
  const c = document.createElement('canvas');
  c.width = maxWidth;
  c.height = Math.round((bitmap.height * maxWidth) / bitmap.width);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return c;
}

function loadTexture(id, urgent = false) {
  const hit = cache.get(id);
  if (hit) {
    hit.used = ++useClock;
    return hit.promise;
  }
  const entry = { tex: null, uploaded: false, used: ++useClock, promise: null };
  entry.promise = decode(NODE_MAP.get(id).src, urgent).then((image) => {
    const tex = new THREE.Texture(image);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.wrapS = THREE.RepeatWrapping;
    // ImageBitmaps ignore UNPACK_FLIP_Y, so flip through the UV transform.
    tex.flipY = false;
    tex.repeat.y = -1;
    tex.offset.y = 1;
    tex.needsUpdate = true;
    entry.tex = tex;
    if (cache.get(id) === entry) {
      uploadQueue.push(id);
      scheduleUpload();
    }
    return entry;
  });
  entry.promise.catch(() => {
    if (cache.get(id) === entry) cache.delete(id); // allow a later retry
  });
  cache.set(id, entry);
  return entry.promise;
}

/** Push pixels to the GPU ahead of time so the crossfade never hitches. */
function upload(entry) {
  if (entry.uploaded) return;
  entry.uploaded = true;
  renderer.initTexture(entry.tex);
  entry.tex.image.close?.(); // the GPU owns it now; free the decoded copy
}

function scheduleUpload() {
  if (uploadScheduled || !uploadQueue.length) return;
  uploadScheduled = true;
  const run = () => {
    uploadScheduled = false;
    if (trans && trans.ready) { // do not steal frames from a glide
      setTimeout(scheduleUpload, 120);
      return;
    }
    const entry = cache.get(uploadQueue.shift());
    if (entry?.tex) upload(entry);
    trimCache();
    scheduleUpload();
  };
  if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 400 });
  else setTimeout(run, 60);
}

function trimCache() {
  if (cache.size <= cacheLimit) return;
  const keep = new Set([current.id, trans?.to.id, queued?.id, ...current.links.map((l) => l.to)]);
  const spare = [...cache].filter(([id, e]) => e.tex && !keep.has(id)).sort((a, b) => a[1].used - b[1].used);
  while (cache.size > cacheLimit && spare.length) {
    const [id, entry] = spare.shift();
    cache.delete(id);
    if (!entry.uploaded) entry.tex.image.close?.();
    entry.tex.dispose();
  }
}

function preloadNeighbors(node) {
  if (!renderer) return;
  for (const link of node.links) {
    if (NODE_MAP.get(link.to).type === 'pano') loadTexture(link.to).catch(() => {});
  }
  trimCache();
}

el.canvas.addEventListener('webglcontextrestored', async () => {
  cache.clear();
  uploadQueue.length = 0;
  outer.material.map = blank;
  const node = current;
  if (node.type !== 'pano') return;
  try {
    const entry = await loadTexture(node.id, true);
    upload(entry);
    if (current === node) outer.material.map = entry.tex;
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

function aimCamera() {
  const cp = Math.cos(view.pitch);
  probe.set(Math.cos(view.yaw) * cp, Math.sin(view.pitch), Math.sin(view.yaw) * cp);
  camera.lookAt(probe);
  if (camera.fov !== view.fov) {
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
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
    const decay = Math.exp(-4.2 * dt);
    view.spinYaw *= decay;
    view.spinPitch *= decay;
  }
  view.pitchTo = clamp(view.pitchTo, PITCH_MIN, PITCH_MAX);

  const k = damp(calm() ? 60 : 18, dt);
  view.yaw += (view.yawTo - view.yaw) * k;
  view.pitch += (view.pitchTo - view.pitch) * k;

  // Critically damped spring: starts and stops without a visible jerk.
  const w = 8.5;
  const gap = view.fov - view.fovTo;
  const tmp = (view.fovVel + w * gap) * dt;
  const e = Math.exp(-w * dt);
  view.fovVel = (view.fovVel - w * tmp) * e;
  view.fov = view.fovTo + (gap + tmp) * e;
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
  const step = dt / (calm() ? 0.01 : 0.9);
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

async function setLighting(id) {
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

function setStage(opacity, scale) {
  el.exterior.classList.toggle('hidden', opacity <= 0);
  el.exterior.style.opacity = opacity;
  el.exterior.style.pointerEvents = opacity >= 1 ? '' : 'none';
  el.stage.style.transform = scale === 1 ? '' : `scale(${scale.toFixed(4)})`;
}

/* ───────────── Walking ───────────── */

/**
 * Move to any stop. Resolves true on arrival, false if it could not be reached
 * or a newer request replaced it.
 */
function goTo(id, { back = false } = {}) {
  const to = NODE_MAP.get(id);
  if (!to) return Promise.resolve(false);
  if (trans) {
    queued?.resolve(false);
    return new Promise((resolve) => { queued = { id, back, resolve }; });
  }
  if (to === current) return Promise.resolve(true);
  if (to.type === 'pano' && !renderer) {
    toast('The interior needs WebGL, which is unavailable in this browser.');
    return Promise.resolve(false);
  }

  const kind = current.type === 'exterior' ? 'enter' : to.type === 'exterior' ? 'exit' : 'walk';
  const link = current.links.find((l) => l.to === id);
  const from = { yaw: view.yaw, pitch: view.pitch, fov: view.fov };
  let heading = 0;
  if (kind === 'walk' && link && !back) {
    heading = clamp(turn(from.yaw, link.aim ?? link.yaw), -MAX_TURN, MAX_TURN);
  }

  setHover(null);
  ringFadeTo = 0;
  view.fovVel = 0;

  return new Promise((resolve) => {
    const t = {
      kind, to, from, back, resolve,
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
      if (entry) {
        upload(entry);
        t.entry = entry;
        t.arrive = arrivalAim(to);
        if (kind === 'walk') {
          inner.material.map = entry.tex;
          // Turn the incoming room so its hero axis meets the glide heading.
          inner.rotation.y = t.arrive.yaw - t.yawEnd;
          inner.material.opacity = 0;
          inner.visible = true;
        } else {
          outer.material.map = entry.tex;
          placeView(t.arrive.yaw, t.arrive.pitch);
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

  if (t.kind === 'walk') {
    view.yaw = lerp(t.from.yaw, t.yawEnd, e);
    view.pitch = t.arrive ? lerp(t.from.pitch, t.arrive.pitch, smoothstep(HOLD_AT, 1, t.p)) : t.from.pitch;
    view.fov = lerp(t.from.fov, t.fovEnd, e);
    inner.material.opacity = fade;
  } else if (t.kind === 'enter') {
    setStage(1 - fade, calm() ? 1 : 1 + 1.15 * e);
    if (t.ready) view.fov = calm() ? FOV_HOME : lerp(FOV_MAX, FOV_HOME, e);
  } else {
    if (!calm()) view.fov = lerp(t.from.fov, FOV_MAX, e);
    setStage(fade, calm() ? 1 : lerp(1.14, 1, e));
  }

  if (t.failed && t.p === 0) {
    trans = null;
    if (t.kind === 'enter') setStage(1, 1);
    placeView(view.yaw, view.pitch);
    ringFadeTo = 1;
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
    outer.material.map = t.entry.tex;
    inner.visible = false;
    inner.material.opacity = 0;
    inner.material.map = blank;
    inner.rotation.y = 0;
    placeView(t.arrive.yaw, t.arrive.pitch);
  }
  view.fovTo = FOV_HOME;
  if (t.kind !== 'walk') view.fov = FOV_HOME;
  view.fovVel = 0;

  if (t.kind === 'enter') setStage(0, 1);
  if (t.kind === 'exit') {
    setStage(1, 1);
    outer.material.map = blank;
  }

  buildRings(current);
  ringFade = 0;
  ringFadeTo = 1;
  paint();
  preloadNeighbors(current);
  settle(t, true);
}

function settle(t, ok) {
  t.resolve(ok);
  if (!queued) return;
  const q = queued;
  queued = null;
  goTo(q.id, { back: q.back && history.at(-1) === q.id }).then(q.resolve);
}

function walkForward() {
  if (trans) return;
  const primary = current.links.find((l) => l.primary);
  if (current.type === 'exterior') {
    goTo(primary.to);
    return;
  }
  const off = (l) => Math.abs(turn(view.yaw, l.yaw));
  const nearest = current.links.reduce((a, b) => (off(b) < off(a) ? b : a));
  goTo((off(nearest) <= 75 * DEG ? nearest : primary).to);
}

function stepBack() {
  if (trans) return;
  if (history.length) goTo(history.at(-1), { back: true });
  else {
    const link = current.links.find((l) => l.back);
    if (link) goTo(link.to);
  }
}

/* ───────────── Pointer, wheel and keyboard ───────────── */

const pointers = new Map();
const keys = new Set();
let press = null; // { x, y, moved } for click-versus-drag
let pinch = 0;
let lastMove = 0;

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
  if (trans) return;

  if (pointers.size === 2 && pinch) {
    const now = spread();
    if (now > 0) view.fovTo = clamp(view.fovTo * (pinch / now), FOV_MIN, FOV_MAX);
    pinch = now;
    return;
  }
  if (pointers.size > 1) return;

  if (press && !press.moved) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < (e.pointerType === 'mouse' ? 5 : 9)) return;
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
    if (ring) goTo(ring.link.to);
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
  const delta = clamp(e.deltaY * unit, -120, 120) * (e.ctrlKey ? 0.22 : 0.045);
  view.fovTo = clamp(view.fovTo + delta, FOV_MIN, FOV_MAX);
}, { passive: false });

const KEYMAP = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const action = KEYMAP[e.code];
  if (!action) return;
  e.preventDefault();
  if (action === 'left' || action === 'right') keys.add(action);
  else if (e.repeat) return;
  else if (action === 'forward') walkForward();
  else stepBack();
});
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
  const b = button(s.label, () => setLighting(s.id));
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
      const b = button(n.short, () => goTo(n.id));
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
el.toExterior.addEventListener('click', () => goTo('exterior'));

const entry = NODE_MAP.get('exterior').links[0];
el.hotspot.style.left = `${entry.left}%`;
el.hotspot.style.top = `${entry.top}%`;
el.hotspot.querySelector('.hs-label').textContent = entry.label;
el.hotspot.addEventListener('click', () => goTo(entry.to));

/* ───────────── Frame loop ───────────── */

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0.0001, 0.05);
  last = now;

  if (trans) {
    // Show the canvas beneath the exterior plate as soon as there is a room to reveal.
    if (trans.kind === 'enter' && trans.ready) el.canvas.style.visibility = 'visible';
    updateTransition(dt);
  } else if (current.type === 'pano') updateLook(dt);
  if (!trans) el.canvas.style.visibility = '';

  if (current.type === 'exterior' || trans?.kind === 'exit') updatePlates(dt);

  if (renderer && (current.type === 'pano' || (trans && trans.ready))) {
    aimCamera();
    updateRings(dt, now);
    setHover(mouse && !pointers.size ? pick(mouse.x, mouse.y) : null);
    placeTip();
    renderer.render(scene, camera);
  }
}

/* ───────────── Public API (automated QA) ───────────── */

const describe = (n) => structuredClone(n);

window.PLAZA_TOUR = {
  goTo: (id) => goTo(id),
  setLighting,
  getCurrentNode: () => ({
    ...describe(current),
    lighting,
    transitioning: !!trans,
    view: { yaw: view.yaw, pitch: view.pitch, fov: view.fov },
  }),
  getNodes: () => NODES.map(describe),
  /** setView({ yaw, pitch, fov }) in radians / degrees. Applies immediately. */
  setView({ yaw = view.yaw, pitch = view.pitch, fov = view.fov } = {}) {
    if (trans || ![yaw, pitch, fov].every(Number.isFinite)) return false;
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
requestAnimationFrame(frame);

/** Compile shaders and upload ring geometry behind the exterior plate, not mid-walk. */
function warmUp() {
  if (!renderer || current.type !== 'exterior' || trans) return;
  buildRings(NODE_MAP.get('entrance'));
  ringRoot.visible = inner.visible = true;
  renderer.render(scene, camera);
  inner.visible = false;
  buildRings(current);
}

setLighting('day').finally(() => {
  warmUp();
  preloadNeighbors(current);
  for (const p of plates) loadPlate(p).catch(() => {});
});
