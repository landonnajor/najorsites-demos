import * as THREE from 'three';
import { NODES, NODE_MAP, SECTIONS, LIGHTING, ELEVATOR_FLOORS, TOUR, DIRECTORY_GROUPS } from './nodes.js?v=7b';

/* ───────────── Constants & Helpers ───────────── */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const FOV_HOME = 75;
const FOV_MIN = 46;
const FOV_MAX = 82;
const FOV_GLIDE = 44;
const FOV_ARRIVE = 82;
const SETTLE_RATE = 3.2;
const ZOOM_RATE = 7;
const SPHERE_R = 50;
const PITCH_MIN = -50 * DEG;
const PITCH_MAX = 55 * DEG;
const FLOOR_Y = -155;
const RING_R = 25;
const RING_SCALE = 0.1;

const WALK_MS = 1150;
const ENTER_MS = 1150;
const HOLD_AT = 0.46;
const MAX_TURN = 58 * DEG;
const KEY_TURN = 1.05;
const GLIDE_PITCH = -0.05;

// Unhurried default 1x pacing: 7.0 seconds per interior room!
const ROOM_DWELL_S = 7.0;
const PAN_SWEEP = 42 * DEG;
const EXT_DRIFT_S = 6.5;
const LIGHT_S = 0.85;

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const panEase = (t) => {
  const r = 0.24;
  const v = 1 / (1 - r);
  if (t < r) return (v * t * t) / (2 * r);
  if (t > 1 - r) return 1 - (v * (1 - t) * (1 - t)) / (2 * r);
  return v * (t - r / 2);
};
const turn = (a, b) => {
  const d = (((b - a) % TAU) + TAU) % TAU;
  return d > Math.PI ? d - TAU : d;
};
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => motionQuery.matches;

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
  toElevator: $('btn-elevator-quick'),
  menuBtn: $('btn-menu'),
  closeSidebar: $('btn-close-sidebar'),
  sidebar: $('sidebar'),
  sidebarBackdrop: $('sidebar-backdrop'),
  sbList: $('sb-list'),
  elevatorPanel: $('elevator-panel'),
  epFloors: $('ep-floors'),
  videoOverlay: $('video-overlay'),
  transVideo: $('transition-video'),
  preloadVideo: $('preload-video'),
  voHud: $('vo-hud'),
  voDir: $('vo-dir'),
  voNum: $('vo-num'),
  voLabel: $('vo-label'),
  corridorCta: $('corridor-cta'),
  ccSuiteNo: $('cc-suite-no'),
  ccSuiteTitle: $('cc-suite-title'),
  btnOpenDoor: $('btn-open-suite-door'),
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
  btnPrev: $('btn-prev'),
  btnNext: $('btn-next'),
  speedPills: $('speed-pills'),
  status: $('tour-status'),
  progress: $('tour-progress'),
  progressBar: $('tour-progress').firstElementChild,
};

/* ───────────── State ───────────── */

let current = NODE_MAP.get('exterior');
let currentFloor = 1;
let trans = null;
let overlayBusy = false;
let sidebarOpen = false;
const history = [];

const view = {
  yaw: Math.PI, pitch: 0, fov: FOV_HOME,
  yawTo: Math.PI, pitchTo: 0, fovTo: FOV_HOME,
  fovRate: ZOOM_RATE, spinYaw: 0, spinPitch: 0,
};

/* ───────────── Three.js 6K 360° Renderer ───────────── */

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
  renderer.autoClear = false;
} catch {
  renderer = null;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV_HOME, 1, 0.1, 200);
const sphereGeo = new THREE.SphereGeometry(SPHERE_R, 72, 48);
sphereGeo.scale(-1, 1, 1);

const sphereMatA = new THREE.MeshBasicMaterial({ transparent: true, opacity: 1, depthWrite: false });
const sphereMatB = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
const sphereA = new THREE.Mesh(sphereGeo, sphereMatA);
const sphereB = new THREE.Mesh(sphereGeo, sphereMatB);
sphereA.rotation.y = Math.PI / 2;
sphereB.rotation.y = Math.PI / 2;
scene.add(sphereA, sphereB);

const ringGroup = new THREE.Group();
scene.add(ringGroup);

const texLoader = new THREE.TextureLoader();
const texCache = new Map();
const texPending = new Map();

function loadTexture(src) {
  if (texCache.has(src)) return Promise.resolve(texCache.get(src));
  if (texPending.has(src)) return texPending.get(src);
  const p = new Promise((resolve, reject) => {
    texLoader.load(
      src,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        if (renderer) tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        texCache.set(src, tex);
        texPending.delete(src);
        resolve(tex);
      },
      undefined,
      (err) => {
        texPending.delete(src);
        reject(err);
      }
    );
  });
  texPending.set(src, p);
  return p;
}

function preloadNeighbors(node) {
  if (!node?.links) return;
  for (const l of node.links) {
    const target = NODE_MAP.get(l.to);
    if (target && target.type === 'pano') loadTexture(target.src).catch(() => {});
  }
}

function resize() {
  if (!renderer) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/* ───────────── 3D Floor-Plane Walk Rings ───────────── */

let rings = [];
let hoveredRing = null;
let mouse = null;
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

function buildRings(node) {
  while (ringGroup.children.length) {
    const c = ringGroup.children.pop();
    c.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  rings = [];
  hoveredRing = null;
  el.tip.classList.remove('show');
  if (!node || node.type !== 'pano' || !node.links) return;

  for (const link of node.links) {
    const group = new THREE.Group();
    const r = (link.dist || 265) * RING_SCALE;
    const x = -Math.sin(link.yaw) * r;
    const z = Math.cos(link.yaw) * r;
    const y = FLOOR_Y * RING_SCALE;
    group.position.set(x, y, z);

    const outerR = (link.primary ? RING_R * 1.12 : RING_R) * RING_SCALE;
    const outerGeo = new THREE.RingGeometry(outerR * 0.68, outerR, 40);
    const outerMat = new THREE.MeshBasicMaterial({
      color: link.primary ? 0xf6e2b3 : 0xffffff,
      transparent: true,
      opacity: link.primary ? 0.92 : 0.72,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.rotation.x = -Math.PI / 2;

    const innerGeo = new THREE.CircleGeometry(outerR * 0.44, 32);
    const innerMat = new THREE.MeshBasicMaterial({
      color: link.primary ? 0xead9b5 : 0xf7f3eb,
      transparent: true,
      opacity: link.primary ? 0.45 : 0.25,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.rotation.x = -Math.PI / 2;

    const hitGeo = new THREE.CircleGeometry(outerR * 1.45, 24);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.rotation.x = -Math.PI / 2;

    group.add(outer, inner, hit);
    ringGroup.add(group);
    rings.push({ group, hit, outerMat, innerMat, link, scale: 1 });
  }
}

function setHover(ring) {
  if (hoveredRing === ring) return;
  hoveredRing = ring;
  el.canvas.classList.toggle('over-ring', Boolean(ring));
  if (!ring) {
    el.tip.classList.remove('show');
    return;
  }
  el.tip.textContent = ring.link.label;
  el.tip.classList.add('show');
}

function pick(clientX, clientY) {
  if (!rings.length || current.type !== 'pano' || trans || overlayBusy) return null;
  ndc.x = (clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(rings.map((r) => r.hit), false);
  if (!hits.length) return null;
  return rings.find((r) => r.hit === hits[0].object) || null;
}

function positionTip() {
  if (!hoveredRing) return;
  const v = hoveredRing.group.position.clone().project(camera);
  if (v.z > 1) {
    el.tip.classList.remove('show');
    return;
  }
  const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
  el.tip.style.left = `${clamp(sx, 80, window.innerWidth - 80)}px`;
  el.tip.style.top = `${clamp(sy, 54, window.innerHeight - 60)}px`;
}

/* ───────────── Exterior & Slow Architectural Ken Burns Drift ───────────── */

let lighting = LIGHTING[0].id;
const extImgs = new Map();
let extDriftT = 0;

for (const item of LIGHTING) {
  const img = document.createElement('img');
  img.src = item.src;
  img.alt = `The Plaza Hotel — ${item.label}`;
  img.decoding = 'async';
  img.style.transition = `opacity ${LIGHT_S}s ease`;
  if (item.id === lighting) img.style.opacity = '1';
  el.layers.append(img);
  extImgs.set(item.id, img);
}

function setLighting(id, durationS = LIGHT_S) {
  if (!extImgs.has(id)) return;
  lighting = id;
  for (const [key, img] of extImgs) {
    img.style.transition = `opacity ${durationS}s ease`;
    img.style.opacity = key === id ? '1' : '0';
  }
  // Adjust canopy hotspot position for overhead limo vs Grand Army Plaza facade shots
  const hs = current.links?.[0];
  if (id === 'limo') {
    el.hotspot.style.left = '45.5%';
    el.hotspot.style.top = '64.5%';
    el.stage.style.transformOrigin = '45.5% 64.5%';
  } else {
    el.hotspot.style.left = '38.5%';
    el.hotspot.style.top = '85.5%';
    el.stage.style.transformOrigin = '38.5% 85.5%';
  }
  if (hs) el.hotspot.querySelector('.hs-label').textContent = 'Enter The Plaza →';
  paintLighting();
  paintSidebarActive();
}

el.hotspot.addEventListener('click', () => {
  pauseTour();
  visit('entrance');
});

/* ───────────── Photorealistic First-Person Video Transition Engine ───────────── */

const ELEVATOR_VIDEO = './assets/video/elevator-ride.mp4';
let lastPreloadedVideo = '';

function preloadTransitionVideo(src) {
  if (!src || src === lastPreloadedVideo || !el.preloadVideo) return;
  lastPreloadedVideo = src;
  el.preloadVideo.src = src;
  el.preloadVideo.load();
}

function playFullscreenVideo(src, { playbackRate = 0.85, onMidpoint = null, onProgress = null, maxMs = 9000 } = {}) {
  return new Promise((resolve) => {
    const vid = el.transVideo;
    let settled = false;
    let midpointFired = false;
    let rafId = 0;

    const finish = () => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      clearTimeout(guardTimer);
      vid.removeEventListener('ended', onEnd);
      vid.removeEventListener('error', onErr);
      resolve();
    };
    const onEnd = () => finish();
    const onErr = () => finish();
    const guardTimer = setTimeout(finish, maxMs);

    vid.pause();
    vid.currentTime = 0;
    vid.muted = true;
    vid.playsInline = true;
    vid.loop = false;
    vid.src = src;
    vid.playbackRate = playbackRate;
    vid.addEventListener('ended', onEnd, { once: true });
    vid.addEventListener('error', onErr, { once: true });

    const tick = () => {
      if (settled) return;
      const dur = vid.duration && Number.isFinite(vid.duration) ? vid.duration : 5.5;
      const frac = clamp(vid.currentTime / Math.max(0.1, dur), 0, 1);
      if (onProgress) onProgress(frac, vid.currentTime, dur);
      if (!midpointFired && frac >= 0.45) {
        midpointFired = true;
        if (onMidpoint) onMidpoint();
      }
      // Begin seamless crossfade into destination 360 sphere on the final 0.35s
      if (dur > 1 && vid.currentTime >= dur - 0.35) {
        finish();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    const startPlay = () => {
      vid.playbackRate = playbackRate;
      const p = vid.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          rafId = requestAnimationFrame(tick);
        }).catch(() => finish());
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (vid.readyState >= 2) {
      startPlay();
    } else {
      vid.addEventListener('canplay', startPlay, { once: true });
      vid.load();
    }
  });
}

/* ───────────── Real Photorealistic Brass Elevator Ride ───────────── */

async function rideElevator(targetNode, recordHistory = true) {
  if (overlayBusy || !targetNode) return;
  overlayBusy = true;
  const fromF = currentFloor || 1;
  const toF = targetNode.floor || 1;
  const goingUp = toF >= fromF;
  const floorTitle = targetNode.suiteTitle || targetNode.short || targetNode.name;

  // Preload destination 6K panorama immediately while video starts
  const texPromise = targetNode.type === 'pano' ? loadTexture(targetNode.src).catch(() => null) : Promise.resolve(null);
  let swapped = false;

  el.voDir.textContent = goingUp ? '▲' : '▼';
  el.voNum.textContent = `Floor ${fromF}`;
  el.voLabel.textContent = `· ${floorTitle}`;
  el.voHud.hidden = false;

  el.videoOverlay.classList.remove('fading');
  el.videoOverlay.classList.add('active');

  if (calm()) {
    const tex = await texPromise;
    if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
    applyNodeImmediate(targetNode, tex);
    await wait(220);
  } else {
    let lastShownFloor = fromF;
    await playFullscreenVideo(ELEVATOR_VIDEO, {
      playbackRate: 0.85,
      onProgress: (frac) => {
        // Count smoothly floor-by-floor while the real brass doors are closed (frac 0.22 -> 0.76)
        const t = clamp((frac - 0.22) / 0.54, 0, 1);
        const f = Math.round(lerp(fromF, toF, t));
        if (f !== lastShownFloor) {
          lastShownFloor = f;
          el.voNum.textContent = `Floor ${f}`;
        }
      },
      onMidpoint: async () => {
        const tex = await texPromise;
        if (!swapped) {
          swapped = true;
          if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
          applyNodeImmediate(targetNode, tex);
        }
      },
    });
    if (!swapped) {
      const tex = await texPromise;
      if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
      applyNodeImmediate(targetNode, tex);
    }
  }

  // Smooth crossfade out of opening brass doors straight into the 6K floor corridor
  el.videoOverlay.classList.add('fading');
  await wait(420);
  el.transVideo.pause();
  el.videoOverlay.classList.remove('active', 'fading');
  el.voHud.hidden = true;
  overlayBusy = false;

  if (tour.on) beginStop();
}

/* ───────────── Real Photorealistic Hands-Free Brass-Lever Suite Door Opening ───────────── */

async function openSuiteDoor(corridorNode, targetNode, recordHistory = true) {
  if (overlayBusy || !targetNode) return;
  overlayBusy = true;

  const texPromise = loadTexture(targetNode.src).catch(() => null);
  const doorVid = corridorNode.doorVideo || './assets/video/door-enter-king.mp4';
  let swapped = false;

  el.voDir.textContent = '';
  el.voNum.textContent = (corridorNode.suiteNo || '').toUpperCase();
  el.voLabel.textContent = (corridorNode.suiteTitle || targetNode.short || '').toUpperCase();
  el.voHud.hidden = false;

  el.videoOverlay.classList.remove('fading');
  el.videoOverlay.classList.add('active');

  if (calm()) {
    const tex = await texPromise;
    if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
    applyNodeImmediate(targetNode, tex, true);
    await wait(200);
  } else {
    await playFullscreenVideo(doorVid, {
      playbackRate: 0.85,
      onMidpoint: async () => {
        const tex = await texPromise;
        if (!swapped) {
          swapped = true;
          if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
          applyNodeImmediate(targetNode, tex, true);
        }
      },
    });
    if (!swapped) {
      const tex = await texPromise;
      if (recordHistory && current && current.id !== targetNode.id) history.push(current.id);
      applyNodeImmediate(targetNode, tex, true);
    }
  }

  // Seamless dissolve from the video's final inside-room frame straight into the 6K 360° room
  el.videoOverlay.classList.add('fading');
  await wait(380);
  el.transVideo.pause();
  el.videoOverlay.classList.remove('active', 'fading');
  el.voHud.hidden = true;
  overlayBusy = false;

  if (tour.on) beginStop();
}

/* ───────────── Node Switching & Forward-Dolly Walk Transitions ───────────── */

function applyNodeImmediate(node, tex, dollyIn = false) {
  current = node;
  if (node.floor) currentFloor = node.floor;

  if (node.type === 'exterior') {
    el.exterior.classList.remove('hidden');
    extDriftT = 0;
    buildRings(null);
  } else {
    el.exterior.classList.add('hidden');
    if (tex) {
      sphereMatA.map = tex;
      sphereMatA.opacity = 1;
      sphereMatA.needsUpdate = true;
      sphereMatB.opacity = 0;
      sphereMatB.needsUpdate = true;
    }
    view.yaw = view.yawTo = node.initialYaw;
    view.pitch = view.pitchTo = node.initialPitch;
    view.fov = dollyIn ? FOV_ARRIVE : FOV_HOME;
    view.fovTo = FOV_HOME;
    view.fovRate = SETTLE_RATE;
    view.spinYaw = view.spinPitch = 0;
    buildRings(node);
    preloadNeighbors(node);
    if (node.isCorridor && node.doorVideo) preloadTransitionVideo(node.doorVideo);
    else if (node.isElevator) preloadTransitionVideo(ELEVATOR_VIDEO);
  }
  paint();
}

async function visit(id, options = {}) {
  const { record = true, instant = false, viaElevator = false, openDoor = false, fromTour = false } = options;
  const target = NODE_MAP.get(id);
  if (!target || overlayBusy) return;
  if (!fromTour) pauseTour();
  if (target.id === current.id && !options.force) return;

  // Detect if we should trigger the hands-free brass-lever door opening
  const activeLink = current.links?.find((l) => l.to === target.id);
  const shouldOpenDoor = !instant && (openDoor || (current.isCorridor && current.enters === target.id));
  if (shouldOpenDoor) {
    await openSuiteDoor(current, target, record);
    return;
  }

  // Detect if we should trigger the working Brass Elevator ride animation
  const shouldRideElevator = !instant && (
    viaElevator ||
    activeLink?.viaElevator ||
    (current.isElevator && target.id !== 'elevator-hall' && target.id !== 'exterior') ||
    (fromTour && current.floor && target.floor && current.floor !== target.floor && target.isCorridor)
  );
  if (shouldRideElevator) {
    await rideElevator(target, record);
    return;
  }

  if (instant || calm() || !renderer) {
    const doneBusy = busy();
    const tex = target.type === 'pano' ? await loadTexture(target.src).catch(() => null) : null;
    doneBusy();
    if (record && current.id !== target.id) history.push(current.id);
    applyNodeImmediate(target, tex, false);
    if (tour.on) beginStop();
    return;
  }

  // Exterior -> Interior smooth zoom-in
  if (current.type === 'exterior' && target.type === 'pano') {
    const doneBusy = busy();
    const tex = await loadTexture(target.src).catch(() => null);
    doneBusy();
    if (record) history.push(current.id);
    el.stage.style.transition = `transform ${ENTER_MS}ms var(--ease), opacity ${ENTER_MS}ms ease`;
    el.stage.style.transform = 'scale(1.55)';
    el.exterior.style.transition = `opacity ${ENTER_MS * 0.7}ms ease`;
    applyNodeImmediate(target, tex, true);
    el.exterior.classList.remove('hidden');
    el.exterior.style.opacity = '0';
    await wait(ENTER_MS * 0.75);
    el.exterior.classList.add('hidden');
    el.exterior.style.opacity = '1';
    el.stage.style.transition = '';
    el.stage.style.transform = '';
    if (tour.on) beginStop();
    return;
  }

  // Interior -> Exterior
  if (target.type === 'exterior') {
    if (record) history.push(current.id);
    applyNodeImmediate(target, null, false);
    if (tour.on) beginStop();
    return;
  }

  // Interior -> Interior smooth Matterport-style forward dolly glide
  const doneBusy = busy();
  const aimYaw = activeLink ? (activeLink.aim ?? activeLink.yaw) : view.yaw;
  const startYaw = view.yaw;
  const dYaw = clamp(turn(startYaw, aimYaw), -MAX_TURN, MAX_TURN);
  trans = {
    from: current,
    to: target,
    record,
    startTime: performance.now(),
    startYaw,
    aimYaw: startYaw + dYaw,
    startPitch: view.pitch,
    startFov: view.fov,
    tex: null,
    doneBusy,
    swapped: false,
  };
  loadTexture(target.src)
    .then((tex) => {
      if (trans && trans.to.id === target.id) trans.tex = tex;
    })
    .catch(() => {
      if (trans && trans.to.id === target.id) trans.failed = true;
    });
}

function walkForward() {
  if (overlayBusy) return;
  if (current.type === 'exterior') { visit('entrance'); return; }
  const primary = current.links?.find((l) => l.primary) || current.links?.[0];
  if (primary) visit(primary.to);
}

function stepBack() {
  if (overlayBusy) return;
  if (history.length) {
    const prev = history.pop();
    visit(prev, { record: false });
  } else if (current.type !== 'exterior') {
    visit('exterior', { record: false });
  }
}

/* ───────────── Unhurried Play Tour Engine (0.5x / 1x / 1.5x / 2x) ───────────── */

const tour = {
  on: false,
  speed: 1,
  elapsed: 0,
  duration: ROOM_DWELL_S,
  yawStart: Math.PI,
  yawEnd: Math.PI,
};

function beginStop() {
  if (!tour.on) return;
  tour.elapsed = 0;
  if (current.type === 'exterior') {
    tour.duration = EXT_DRIFT_S;
  } else {
    tour.duration = current.dwellSec || ROOM_DWELL_S;
    const baseYaw = current.initialYaw;
    // Start at the entryway looking slightly left and pan calmly across the full room
    const halfSweep = current.isCorridor ? 8 * DEG : PAN_SWEEP * 0.5;
    tour.yawStart = baseYaw - halfSweep;
    tour.yawEnd = baseYaw + halfSweep;
    view.yaw = view.yawTo = tour.yawStart;
    view.pitch = view.pitchTo = current.initialPitch;
  }
  paintTour();
}

function updateTour(dt) {
  if (!tour.on || trans || overlayBusy) return;
  tour.elapsed += dt * tour.speed;
  const p = clamp(tour.elapsed / tour.duration, 0, 1);

  if (current.type === 'pano') {
    const k = panEase(p);
    view.yawTo = lerp(tour.yawStart, tour.yawEnd, k);
    view.pitchTo = current.initialPitch + Math.sin(p * Math.PI) * 0.025;
    // Subtle calm breathing zoom so you can take in architectural details
    view.fovTo = FOV_HOME - Math.sin(p * Math.PI) * 3.2;
    view.fovRate = 2.0;
  }

  const idx = TOUR.indexOf(current.id);
  const overall = clamp(((idx >= 0 ? idx : 0) + p) / TOUR.length, 0, 1);
  el.progressBar.style.width = `${(overall * 100).toFixed(2)}%`;

  if (p >= 1) {
    const nextIdx = (idx >= 0 ? idx : -1) + 1;
    if (nextIdx < TOUR.length) {
      visit(TOUR[nextIdx], { fromTour: true });
    } else {
      pauseTour();
      toast('Complete Plaza Tour Finished — Explore Any Room Anytime');
    }
  }
}

function startTour() {
  if (sidebarOpen) setSidebar(false);
  tour.on = true;
  if (current.id === TOUR[TOUR.length - 1]) {
    visit('exterior', { fromTour: true, instant: true });
  } else {
    beginStop();
  }
  paintTour();
}

function pauseTour() {
  if (!tour.on) return;
  tour.on = false;
  paintTour();
}

function togglePlay() {
  if (tour.on) pauseTour();
  else startTour();
}

function stepTour(delta) {
  pauseTour();
  const idx = TOUR.indexOf(current.id);
  const next = clamp((idx >= 0 ? idx : 0) + delta, 0, TOUR.length - 1);
  visit(TOUR[next]);
}

function setSpeed(s) {
  tour.speed = s;
  for (const b of el.speedPills.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === s));
  }
  paintTour();
}

function paintTour() {
  document.body.classList.toggle('touring', tour.on);
  el.playLabel.textContent = tour.on ? 'Pause Tour' : 'Play Tour';
  const idx = TOUR.indexOf(current.id);
  if (tour.on) {
    el.status.textContent = `Touring (${tour.speed}×) · Stop ${idx + 1} / ${TOUR.length} · ${current.short}`;
  }
}

/* ───────────── Collapsible Hamburger Sidebar Directory ───────────── */

function buildSidebar() {
  el.sbList.replaceChildren();
  for (const group of DIRECTORY_GROUPS) {
    const sec = document.createElement('section');
    sec.className = 'sb-group';

    const head = document.createElement('div');
    head.className = 'sb-group-head';
    head.innerHTML = `<span>${group.title}</span><span class="sb-badge">${group.badge}</span>`;
    sec.append(head);

    for (const item of group.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sb-item';
      btn.dataset.node = item.id;
      if (item.lighting) btn.dataset.lighting = item.lighting;
      btn.innerHTML = `<span class="sb-item-title">${item.label}</span><span class="sb-item-sub">${item.sub}</span>`;
      btn.addEventListener('click', () => {
        setSidebar(false);
        pauseTour();
        if (item.lighting) {
          setLighting(item.lighting);
          if (current.id !== 'exterior') visit('exterior', { instant: true });
        } else {
          visit(item.id, { instant: true });
        }
      });
      sec.append(btn);
    }
    el.sbList.append(sec);
  }
}

function paintSidebarActive() {
  for (const btn of el.sbList.querySelectorAll('.sb-item')) {
    const isMatch = btn.dataset.lighting
      ? current.id === 'exterior' && btn.dataset.lighting === lighting
      : btn.dataset.node === current.id;
    if (isMatch) btn.setAttribute('aria-current', 'location');
    else btn.removeAttribute('aria-current');
  }
}

function setSidebar(open) {
  sidebarOpen = open;
  el.sidebar.classList.toggle('open', open);
  el.sidebar.setAttribute('aria-hidden', String(!open));
  el.menuBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    el.sidebarBackdrop.hidden = false;
    requestAnimationFrame(() => el.sidebarBackdrop.classList.add('open'));
    paintSidebarActive();
  } else {
    el.sidebarBackdrop.classList.remove('open');
    setTimeout(() => { if (!sidebarOpen) el.sidebarBackdrop.hidden = true; }, 300);
  }
}

/* ───────────── Brass Elevator Floor Panel ───────────── */

function buildElevatorPanel() {
  el.epFloors.replaceChildren();
  for (const f of ELEVATOR_FLOORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ep-btn';
    btn.dataset.floor = String(f.floor);
    btn.innerHTML = `
      <span class="ep-num">${f.label}</span>
      <span class="ep-meta">
        <span class="ep-title">${f.title}</span>
        <span class="ep-sub">${f.subtitle}</span>
      </span>
    `;
    btn.addEventListener('click', () => {
      pauseTour();
      const target = NODE_MAP.get(f.to);
      if (target) rideElevator(target, true);
    });
    el.epFloors.append(btn);
  }
}

/* ───────────── Pointer, Wheel & Keyboard Controls ───────────── */

const pointers = new Map();
const keys = new Set();
let press = null;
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
  if (trans || overlayBusy) {
    pauseTour();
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
  }
  const perPx = (2 * Math.tan((view.fov * DEG) / 2)) / window.innerHeight;
  const dYaw = -dx * perPx;
  const dPitch = dy * perPx;
  view.yawTo += dYaw;
  view.pitchTo = clamp(view.pitchTo + dPitch, PITCH_MIN, PITCH_MAX);

  const dt = clamp((e.timeStamp - lastMove) / 1000, 0.004, 0.1);
  lastMove = e.timeStamp;
  view.spinYaw = clamp(lerp(view.spinYaw, dYaw / dt, 0.35), -2.0, 2.0);
  view.spinPitch = clamp(lerp(view.spinPitch, dPitch / dt, 0.35), -1.2, 1.2);
});

function release(e, cancelled) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) {
    pinch = 0;
    view.spinYaw = view.spinPitch = 0;
    return;
  }
  el.canvas.classList.remove('dragging');
  if (calm() || e.timeStamp - lastMove > 70) view.spinYaw = view.spinPitch = 0;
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
  if (trans || overlayBusy) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
  const delta = clamp(e.deltaY * unit, -120, 120) * (e.ctrlKey ? 0.2 : 0.03);
  view.fovRate = ZOOM_RATE;
  view.fovTo = clamp(view.fovTo + delta, FOV_MIN, FOV_MAX);
}, { passive: false });

const KEYMAP = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'play',
  KeyM: 'menu',
  Escape: 'esc',
};
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const action = KEYMAP[e.code];
  if (!action) return;
  if (action === 'play' && document.activeElement?.closest('button')) return;
  if (action === 'esc') { if (sidebarOpen) setSidebar(false); return; }
  if (action === 'menu') { setSidebar(!sidebarOpen); return; }
  e.preventDefault();
  if (action === 'left' || action === 'right') {
    pauseTour();
    keys.add(action);
  } else if (e.repeat) return;
  else if (action === 'play') togglePlay();
  else if (action === 'forward') walkForward();
  else stepBack();
});
window.addEventListener('keyup', (e) => keys.delete(KEYMAP[e.code]));
window.addEventListener('blur', () => keys.clear());

/* ───────────── HUD & Wire-Up ───────────── */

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
el.tabs.append(toggle);

function setCollapsed(collapsed) {
  el.spaces.classList.toggle('collapsed', collapsed);
  toggle.setAttribute('aria-expanded', String(!collapsed));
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
  }
  for (const b of el.pills.children) {
    if (b.dataset.node === current.id) {
      b.setAttribute('aria-current', 'location');
      b.scrollIntoView({ behavior: rebuilt || calm() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
    } else b.removeAttribute('aria-current');
  }
}

let hintShown = false;
function paint() {
  document.body.dataset.mode = current.type;
  el.crumb.textContent = current.crumb;
  el.back.hidden = !history.length;
  el.announce.textContent = current.name;
  document.title = `${current.name} · The Plaza, New York`;
  showSection(current.section);
  paintTour();
  paintSidebarActive();

  // Show interactive Brass Elevator panel only when inside elevator-cab
  el.elevatorPanel.hidden = !current.isElevator;

  // Show Suite Corridor CTA banner when standing outside a suite door
  document.body.classList.toggle('has-corridor-cta', !!current.isCorridor);
  if (current.isCorridor) {
    el.ccSuiteNo.textContent = `FLOOR ${current.floor} · ${current.suiteNo.toUpperCase()}`;
    el.ccSuiteTitle.textContent = current.suiteTitle;
    el.corridorCta.hidden = false;
  } else {
    el.corridorCta.hidden = true;
  }

  if (current.type === 'pano' && !hintShown) {
    hintShown = true;
    setTimeout(() => el.hint.classList.add('quiet'), 6500);
  }
}

let busyCount = 0;
function busy() {
  let finished = false;
  let counted = false;
  const timer = setTimeout(() => {
    counted = true;
    busyCount += 1;
    el.loading.classList.add('show');
  }, 200);
  return () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (counted) {
      busyCount = Math.max(0, busyCount - 1);
      if (!busyCount) el.loading.classList.remove('show');
    }
  };
}

let toastTimer = null;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 3600);
}

el.back.addEventListener('click', stepBack);
el.toExterior.addEventListener('click', () => { pauseTour(); visit('exterior'); });
el.toElevator.addEventListener('click', () => { pauseTour(); visit('elevator-cab'); });
el.menuBtn.addEventListener('click', () => setSidebar(!sidebarOpen));
el.closeSidebar.addEventListener('click', () => setSidebar(false));
el.sidebarBackdrop.addEventListener('click', () => setSidebar(false));
el.play.addEventListener('click', togglePlay);
el.btnPrev.addEventListener('click', () => stepTour(-1));
el.btnNext.addEventListener('click', () => stepTour(1));
el.btnOpenDoor.addEventListener('click', () => {
  if (current.isCorridor && current.enters) visit(current.enters, { openDoor: true });
});
for (const b of el.speedPills.querySelectorAll('button')) {
  b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
}

/* ───────────── Main Animation Loop ───────────── */

let lastFrame = performance.now();

function step(now) {
  const dt = clamp((now - lastFrame) / 1000, 0.001, 0.08);
  lastFrame = now;

  // 1. Slow, calm Ken Burns architectural drift on the Overhead Limo Arrival
  if (current.type === 'exterior' && !calm() && !el.stage.style.transition) {
    extDriftT += dt;
    const wave = 0.5 - 0.5 * Math.cos((extDriftT / 14) * TAU);
    const s = 1.0 + wave * 0.075;
    el.stage.style.transform = `scale(${s.toFixed(4)})`;
  }

  // 2. Active interior-to-interior forward-dolly transition
  if (trans) {
    const rawP = clamp((now - trans.startTime) / WALK_MS, 0, 1);
    const p = (!trans.tex && !trans.failed && rawP > HOLD_AT) ? HOLD_AT : rawP;
    if (trans.failed) {
      trans.doneBusy();
      trans = null;
      toast('Could not load panorama');
    } else {
      const k = easeInOut(p);
      view.yaw = lerp(trans.startYaw, trans.aimYaw, smoothstep(0, 0.55, p));
      view.pitch = lerp(trans.startPitch, GLIDE_PITCH, smoothstep(0, 0.55, p));
      view.fov = lerp(trans.startFov, FOV_GLIDE, smoothstep(0, 0.65, p));

      if (trans.tex && p >= 0.42) {
        if (!trans.swapped) {
          trans.swapped = true;
          sphereMatB.map = trans.tex;
          sphereMatB.needsUpdate = true;
        }
        const blend = smoothstep(0.42, 0.96, p);
        sphereMatB.opacity = blend;
        sphereMatA.opacity = 1 - blend;
      }

      if (p >= 1) {
        const done = trans;
        done.doneBusy();
        trans = null;
        if (done.record && current.id !== done.to.id) history.push(current.id);
        applyNodeImmediate(done.to, done.tex, true);
        if (tour.on) beginStop();
      }
    }
  } else if (current.type === 'pano') {
    // 3. Normal 360° look + keyboard turn + inertia
    if (keys.has('left')) view.yawTo -= KEY_TURN * dt;
    if (keys.has('right')) view.yawTo += KEY_TURN * dt;

    if (!pointers.size && !tour.on) {
      view.yawTo += view.spinYaw * dt;
      view.pitchTo = clamp(view.pitchTo + view.spinPitch * dt, PITCH_MIN, PITCH_MAX);
      const decay = Math.exp(-5.5 * dt);
      view.spinYaw *= decay;
      view.spinPitch *= decay;
    }

    updateTour(dt);

    const a = damp(12, dt);
    view.yaw = lerp(view.yaw, view.yawTo, a);
    view.pitch = lerp(view.pitch, view.pitchTo, a);
    view.fov = lerp(view.fov, view.fovTo, damp(view.fovRate, dt));

    // Animate 3D floor rings & hover tooltip
    if (mouse && !pointers.size && !overlayBusy) {
      setHover(pick(mouse.x, mouse.y));
    }
    for (const r of rings) {
      const targetScale = r === hoveredRing ? 1.24 : 1.0;
      r.scale = lerp(r.scale, targetScale, damp(12, dt));
      r.group.scale.setScalar(r.scale);
    }
    positionTip();
  } else {
    updateTour(dt);
  }

  // 4. Render 3D 360° scene
  if (renderer && current.type === 'pano') {
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
    const lookX = -Math.sin(view.yaw) * Math.cos(view.pitch);
    const lookY = Math.sin(view.pitch);
    const lookZ = Math.cos(view.yaw) * Math.cos(view.pitch);
    camera.lookAt(lookX, lookY, lookZ);
    renderer.clear();
    renderer.render(scene, camera);
  }

  requestAnimationFrame(step);
}

/* ───────────── Public QA & Inspection API ───────────── */

window.PLAZA_TOUR = {
  visit: (id, opts) => visit(id, opts),
  openSidebar: (open) => setSidebar(Boolean(open)),
  setLighting: (id) => setLighting(id, 0),
  rideElevatorTo: (id) => rideElevator(NODE_MAP.get(id), true),
  triggerDoorOpen: (corridorId) => {
    const c = NODE_MAP.get(corridorId);
    if (c?.enters) return openSuiteDoor(c, NODE_MAP.get(c.enters), true);
  },
  startTour,
  pauseTour,
  setSpeed,
  getState: () => ({
    id: current.id,
    name: current.name,
    floor: currentFloor,
    lighting,
    sidebarOpen,
    tourOn: tour.on,
    tourSpeed: tour.speed,
    totalNodes: NODES.length,
    totalTourStops: TOUR.length,
  }),
};

/* ───────────── Boot ───────────── */

buildSidebar();
buildElevatorPanel();
setLighting('limo', 0);
paint();
loadTexture('./assets/entrance.jpg').catch(() => {});
loadTexture('./assets/lobby-center.jpg').catch(() => {});
requestAnimationFrame(step);
