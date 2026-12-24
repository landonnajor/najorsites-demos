import * as THREE from 'three';
import { NODES, NODE_MAP, SECTIONS, EXTERIOR_VIEWS, EXTERIOR_ORBIT, ELEVATOR_FLOORS, TOUR, DIRECTORY_GROUPS } from './nodes.js?v=9';

/* ───────────── Constants & Helpers ───────────── */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const FOV_HOME = 66;
const FOV_MIN = 46;
const FOV_MAX = 72;
const FOV_GLIDE = 48;
const FOV_ARRIVE = 70;
const SETTLE_RATE = 3.2;
const ZOOM_RATE = 7;
const SPHERE_R = 50;
const PITCH_MIN = -42 * DEG;
const PITCH_MAX = 42 * DEG;
const FLOOR_Y = -155;
const RING_R = 25;
const RING_SCALE = 0.1;

const WALK_MS = 1150;
const ENTER_MS = 1150;
const HOLD_AT = 0.46;
const MAX_TURN = 58 * DEG;
const KEY_TURN = 1.05;
const GLIDE_PITCH = -0.05;
const PLAQUE_PITCH = 58 * DEG; // blank molding above the corridor doors

// Unhurried default 1x pacing: 7.0 seconds per interior room!
const ROOM_DWELL_S = 7.0;
const PAN_SWEEP = 42 * DEG;
const EXT_DRIFT_S = 6.5;
const LIGHT_S = 0.85;

// 360° exterior orbit
const ORBIT_N = EXTERIOR_ORBIT.frameCount;
const ORBIT_STEP = 360 / ORBIT_N;
const ORBIT_FOLLOW = 22;        // how tightly the view tracks the pointer
const ORBIT_FRICTION = 2.8;     // momentum decay per second
const ORBIT_MAX_SPIN = 540;     // deg/s
const ORBIT_KEY_SPEED = 80;     // deg/s while a key is held
const ORBIT_KEY_HOLD_MS = 200;  // a shorter tap moves exactly one frame
const ORBIT_AUTO_SPEED = 18;    // deg/s: one lap in 20 seconds
const ORBIT_RESUME_MS = 1800;   // auto-orbit resumes this long after a drag
const ORBIT_TOUR_SPEED = 26;    // deg/s average during Play Tour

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
  orbit: $('ext-orbit'),
  orbitHint: $('orbit-hint'),
  orbitReadout: $('orbit-readout'),
  autoOrbit: $('btn-auto-orbit'),
  walkInside: $('btn-walk-inside'),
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
  bedroomCta: $('bedroom-cta'),
  bcKicker: $('bc-kicker'),
  bcTitle: $('bc-title'),
  btnOpenBedroom: $('btn-open-bedroom-door'),
  plaque: $('corridor-plaque'),
  cpNo: $('cp-no'),
  cpTitle: $('cp-title'),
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

const boxGeo = new THREE.BoxGeometry(SPHERE_R * 2, SPHERE_R * 2, SPHERE_R * 2);

const CUBE_VERTEX = `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
// Same X flip three.js applies to CubeTexture backgrounds. The +Z face lands at yaw 0 (the hero view), +X to its right.
const CUBE_FRAGMENT = `
  uniform samplerCube cubeMap;
  uniform float opacity;
  varying vec3 vDir;
  void main() {
    gl_FragColor = vec4(textureCube(cubeMap, vec3(-vDir.x, vDir.yz)).rgb, opacity);
    #include <colorspace_fragment>
  }
`;

/** One crossfadeable panorama layer that shows either an equirectangular sphere or a 6-face skybox. */
function createLayer(renderOrder) {
  const sphereMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  sphere.rotation.y = Math.PI / 2;
  const cubeMat = new THREE.ShaderMaterial({
    uniforms: { cubeMap: { value: null }, opacity: { value: 0 } },
    vertexShader: CUBE_VERTEX,
    fragmentShader: CUBE_FRAGMENT,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });
  const cube = new THREE.Mesh(boxGeo, cubeMat);
  sphere.visible = cube.visible = false;
  sphere.renderOrder = cube.renderOrder = renderOrder; // always behind the floor rings
  scene.add(sphere, cube);

  return {
    setTexture(tex) {
      const isCube = Boolean(tex.isCubeTexture);
      if (isCube) cubeMat.uniforms.cubeMap.value = tex;
      else {
        sphereMat.map = tex;
        sphereMat.needsUpdate = true;
      }
      cube.visible = isCube;
      sphere.visible = !isCube;
    },
    setOpacity(v) {
      sphereMat.opacity = v;
      cubeMat.uniforms.opacity.value = v;
    },
  };
}
const baseLayer = createLayer(-2);
const fadeLayer = createLayer(-1);

const ringGroup = new THREE.Group();
scene.add(ringGroup);

const texLoader = new THREE.TextureLoader();
const cubeLoader = new THREE.CubeTextureLoader();
const texCache = new Map();
const texPending = new Map();

/** Loads a node's panorama: node.cubemap ([px, nx, py, ny, pz, nz]) when present, otherwise its equirectangular src. */
function loadPano(node) {
  const isCube = Array.isArray(node.cubemap) && node.cubemap.length === 6;
  const key = isCube ? node.cubemap.join('|') : node.src;
  if (texCache.has(key)) return Promise.resolve(texCache.get(key));
  if (texPending.has(key)) return texPending.get(key);
  const p = (isCube ? cubeLoader.loadAsync(node.cubemap) : texLoader.loadAsync(node.src))
    .then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      if (renderer) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      texCache.set(key, tex);
      return tex;
    })
    .finally(() => texPending.delete(key));
  texPending.set(key, p);
  return p;
}

function preloadNeighbors(node) {
  if (!node?.links) return;
  for (const l of node.links) {
    const target = NODE_MAP.get(l.to);
    if (target && target.type === 'pano') loadPano(target).catch(() => {});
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

/** Keeps the suite badge on the blank molding above the doors, or pinned under the header when the molding is out of frame. */
const plaqueDir = new THREE.Vector3();
function positionPlaque() {
  if (!current.isCorridor) return;
  const pitch = Math.min(PLAQUE_PITCH, view.pitch + view.fov * DEG * 0.36);
  plaqueDir.set(0, Math.sin(pitch), Math.cos(pitch)).project(camera); // doors sit at yaw 0 (+Z)
  const facing = Math.cos(view.yaw) > 0.2;
  el.plaque.style.visibility = facing ? 'visible' : 'hidden';
  if (!facing) return;
  const x = Math.round((plaqueDir.x * 0.5 + 0.5) * window.innerWidth);
  const y = Math.round(Math.max(146, (-plaqueDir.y * 0.5 + 0.5) * window.innerHeight));
  el.plaque.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
}

/* ───────────── Exterior & Slow Architectural Ken Burns Drift ───────────── */

let lighting = EXTERIOR_VIEWS[0].id;
const extImgs = new Map();
let extDriftT = 0;
let revealToken = 0;

for (const item of EXTERIOR_VIEWS) {
  if (item.type === 'orbit') continue;
  const img = document.createElement('img');
  img.alt = `The Plaza Hotel — ${item.label}`;
  img.decoding = 'async';
  img.dataset.src = item.src; // fetched on demand, or once the orbit frames are in
  el.layers.append(img);
  extImgs.set(item.id, img);
}

function loadStill(id) {
  const img = extImgs.get(id);
  if (!img.src) img.src = img.dataset.src;
  return img;
}

const isOrbitActive = () => current.type === 'exterior' && lighting === 'orbit';

function setLighting(id, durationS = LIGHT_S) {
  if (!EXTERIOR_VIEWS.some((v) => v.id === id)) return;
  lighting = id;
  revealToken += 1;
  el.orbit.style.transitionDuration = `${durationS}s`;
  if (id === 'orbit') {
    orbit.vel = 0;
    orbit.to = orbit.angle;
    document.body.dataset.extView = 'orbit';
    loadOrbit();
  } else {
    revealStill(id, durationS, revealToken);
  }
  paintLighting();
  paintSidebarActive();
}

/** Crossfades to a still once it is decoded, so the outgoing view never fades to an empty stage. */
async function revealStill(id, durationS, token) {
  const doneBusy = busy();
  await loadStill(id).decode().catch(() => {});
  doneBusy();
  if (token !== revealToken) return;
  for (const [key, img] of extImgs) {
    img.style.transition = `opacity ${durationS}s ease`;
    img.style.opacity = key === id ? '1' : '0';
  }
  // Adjust canopy hotspot position for overhead limo vs Grand Army Plaza facade shots
  const [left, top] = id === 'limo' ? ['45.5%', '64.5%'] : ['38.5%', '85.5%'];
  el.hotspot.style.left = left;
  el.hotspot.style.top = top;
  el.stage.style.transformOrigin = `${left} ${top}`;
  document.body.dataset.extView = 'still';
}

el.hotspot.addEventListener('click', () => {
  pauseTour();
  visit('entrance');
});

/* ───────────── Interactive 360° Building Orbit ───────────── */

const orbitCtx = el.orbit.getContext('2d', { alpha: true });
const orbitFrames = new Array(ORBIT_N).fill(null);
const orbit = {
  angle: 0,          // displayed angle in degrees, unwrapped
  to: 0,             // angle the display is easing toward
  vel: 0,            // momentum in deg/s
  auto: false,
  resumeAt: 0,
  holdAt: 0,
  pointer: null,     // { id, x, startX, moved, t }
  loading: false,
  drawn: '',
  label: '',
};

const wrap = (v, n) => ((v % n) + n) % n;
const orbitAngle = () => wrap(orbit.angle, 360);
const orbitFrame = () => Math.round(orbitAngle() / ORBIT_STEP) % ORBIT_N;

async function loadOrbitFrame(i) {
  if (orbitFrames[i]) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = EXTERIOR_ORBIT.srcFor(i);
  try {
    await img.decode();
    orbitFrames[i] = img;
    orbit.drawn = ''; // a closer frame may now be available
  } catch { /* the nearest loaded frame stands in */ }
}

async function loadOrbitBatch(indices, lanes = 6) {
  const queue = [...indices];
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (queue.length) await loadOrbitFrame(queue.shift());
  }));
}

/** Frame 0 for instant display, every 4th frame for coarse scrubbing, then the rest, then the still views. */
async function loadOrbit() {
  if (orbit.loading || orbitFrames.every(Boolean)) return;
  orbit.loading = true;
  const all = orbitFrames.map((_, i) => i);
  await loadOrbitFrame(0);
  await loadOrbitBatch(all.filter((i) => i % 4 === 0));
  if (!orbitFrames.some(Boolean)) {
    orbit.loading = false;
    if (lighting === 'orbit') {
      setLighting('limo');
      toast('360° orbit could not load — showing Overhead Arrival');
    }
    return;
  }
  await loadOrbitBatch(all);
  orbit.loading = false;
  for (const id of extImgs.keys()) loadStill(id);
}

function nearestOrbitFrame(i) {
  for (let d = 0; d <= ORBIT_N / 2; d++) {
    const img = orbitFrames[wrap(i + d, ORBIT_N)] || orbitFrames[wrap(i - d, ORBIT_N)];
    if (img) return img;
  }
  return null;
}

function resizeOrbit() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.orbit.width = Math.round(window.innerWidth * dpr);
  el.orbit.height = Math.round(window.innerHeight * dpr);
  orbitCtx.imageSmoothingQuality = 'high';
  orbit.drawn = '';
  if (isOrbitActive()) drawOrbit();
}
window.addEventListener('resize', resizeOrbit);

function drawOrbitImage(img, alpha) {
  const { width: w, height: h } = el.orbit;
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight); // object-fit: cover
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  orbitCtx.globalAlpha = alpha;
  orbitCtx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** Draws the current frame. Slow automatic motion dissolves between neighbours, because 6° steps read as stutter at that speed. */
function drawOrbit(dissolve = false) {
  const pos = orbitAngle() / ORBIT_STEP;
  const a = Math.floor(pos) % ORBIT_N;
  const b = (a + 1) % ORBIT_N;
  const blend = dissolve && orbitFrames[a] && orbitFrames[b] ? smoothstep(0.1, 0.9, pos - Math.floor(pos)) : 0;
  const base = blend ? orbitFrames[a] : nearestOrbitFrame(orbitFrame());
  const key = blend ? `${a}+${blend.toFixed(2)}` : `${orbitFrame()}`;
  if (base && key !== orbit.drawn) {
    orbit.drawn = key;
    drawOrbitImage(base, 1);
    if (blend) drawOrbitImage(orbitFrames[b], blend);
  }

  const deg = Math.round(orbitAngle()) % 360;
  const spot = EXTERIOR_ORBIT.landmarks.reduce((best, l) => (
    Math.abs(wrap(deg - l.deg + 180, 360) - 180) < Math.abs(wrap(deg - best.deg + 180, 360) - 180) ? l : best
  ));
  const label = `${deg}° · ${spot.label}`;
  if (label !== orbit.label) {
    orbit.label = label;
    el.orbitReadout.textContent = label;
  }
  // Kept out of automatic motion so screen readers are not flooded
  if (!dissolve && el.orbit.getAttribute('aria-valuetext') !== label) {
    el.orbit.setAttribute('aria-valuenow', String(deg));
    el.orbit.setAttribute('aria-valuetext', label);
  }
}

function stepOrbit(now, dt) {
  const touring = tour.on && !calm(); // updateTour drives the angle
  const steering = Boolean(orbit.pointer) || keys.has('left') || keys.has('right');
  if (steering) orbit.resumeAt = now + ORBIT_RESUME_MS;
  const auto = orbit.auto && !tour.on && !steering && now >= orbit.resumeAt;

  if (!touring) {
    if (now >= orbit.holdAt) {
      if (keys.has('left')) orbit.to -= ORBIT_KEY_SPEED * dt;
      if (keys.has('right')) orbit.to += ORBIT_KEY_SPEED * dt;
    }
    if (auto) orbit.to += ORBIT_AUTO_SPEED * dt;
    if (!orbit.pointer) {
      orbit.to += orbit.vel * dt;
      orbit.vel *= Math.exp(-ORBIT_FRICTION * dt);
      if (Math.abs(orbit.vel) < 1) orbit.vel = 0;
    }
    orbit.angle = calm() ? orbit.to : lerp(orbit.angle, orbit.to, damp(ORBIT_FOLLOW, dt));
    if (Math.abs(orbit.to - orbit.angle) < 0.01) orbit.angle = orbit.to;
  }
  drawOrbit(touring || (auto && Math.abs(orbit.vel) < ORBIT_AUTO_SPEED));
}

function setOrbitFrame(f) {
  if (!Number.isFinite(f)) return;
  pauseTour();
  setAutoOrbit(false);
  orbit.vel = 0;
  orbit.angle = orbit.to = wrap(Math.round(f), ORBIT_N) * ORBIT_STEP;
  drawOrbit();
}

function setAutoOrbit(on) {
  orbit.auto = on;
  orbit.resumeAt = 0;
  el.autoOrbit.setAttribute('aria-pressed', String(on));
}

const dismissOrbitHint = () => el.orbitHint.classList.add('gone');

/** One frame per key tap; stepOrbit takes over once the key is held. */
function nudgeOrbit(dir) {
  dismissOrbitHint();
  orbit.vel = 0;
  orbit.to = (Math.round(orbit.to / ORBIT_STEP) + dir) * ORBIT_STEP;
  orbit.holdAt = performance.now() + ORBIT_KEY_HOLD_MS;
}

el.orbit.addEventListener('pointerdown', (e) => {
  if (!isOrbitActive() || orbit.pointer || (e.pointerType === 'mouse' && e.button !== 0)) return;
  el.orbit.setPointerCapture(e.pointerId);
  pauseTour();
  orbit.vel = 0;
  orbit.to = orbit.angle;
  orbit.pointer = { id: e.pointerId, x: e.clientX, startX: e.clientX, moved: false, t: e.timeStamp };
  el.orbit.classList.add('dragging');
});

el.orbit.addEventListener('pointermove', (e) => {
  const p = orbit.pointer;
  if (!p || p.id !== e.pointerId) return;
  if (!p.moved && Math.abs(e.clientX - p.startX) >= 4) {
    p.moved = true;
    dismissOrbitHint();
  }
  // The building follows the pointer: dragging left walks the camera right, toward Central Park South
  const lapPx = window.innerWidth <= 720 ? 300 : 500;
  const d = -(e.clientX - p.x) * (360 / lapPx);
  const dt = clamp((e.timeStamp - p.t) / 1000, 0.004, 0.1);
  p.x = e.clientX;
  p.t = e.timeStamp;
  orbit.to += d;
  orbit.vel = clamp(lerp(orbit.vel, d / dt, 0.35), -ORBIT_MAX_SPIN, ORBIT_MAX_SPIN);
});

function releaseOrbit(e) {
  const p = orbit.pointer;
  if (!p || p.id !== e.pointerId) return;
  if (calm() || !p.moved || e.timeStamp - p.t > 70) orbit.vel = 0;
  orbit.pointer = null;
  el.orbit.classList.remove('dragging');
}
el.orbit.addEventListener('pointerup', releaseOrbit);
el.orbit.addEventListener('pointercancel', releaseOrbit);
el.orbit.addEventListener('lostpointercapture', releaseOrbit);

el.autoOrbit.addEventListener('click', () => {
  pauseTour();
  dismissOrbitHint();
  setAutoOrbit(!orbit.auto);
});
el.walkInside.addEventListener('click', () => {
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
  const texPromise = targetNode.type === 'pano' ? loadPano(targetNode).catch(() => null) : Promise.resolve(null);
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

async function playDoorTransition(targetNode, { video, number, label, recordHistory }) {
  if (overlayBusy || !targetNode) return;
  overlayBusy = true;

  const texPromise = loadPano(targetNode).catch(() => null);
  let swapped = false;
  const swap = async () => {
    const tex = await texPromise;
    if (swapped) return;
    swapped = true;
    if (recordHistory && current.id !== targetNode.id) history.push(current.id);
    applyNodeImmediate(targetNode, tex, true);
  };

  el.voDir.textContent = '';
  el.voNum.textContent = number.toUpperCase();
  el.voLabel.textContent = label.toUpperCase();
  el.voHud.hidden = false;
  el.videoOverlay.classList.remove('fading');
  el.videoOverlay.classList.add('active');

  if (calm()) {
    await swap();
    await wait(200);
  } else {
    await playFullscreenVideo(video, { playbackRate: 0.85, onMidpoint: swap });
    await swap();
  }

  // Frame the tour's opening angle while still covered, then dissolve from the video's last frame into the 6K room
  if (tour.on) beginStop();
  el.videoOverlay.classList.add('fading');
  await wait(380);
  el.transVideo.pause();
  el.videoOverlay.classList.remove('active', 'fading');
  el.voHud.hidden = true;
  overlayBusy = false;
}

function openSuiteDoor(corridorNode, targetNode, recordHistory = true) {
  return playDoorTransition(targetNode, {
    video: corridorNode.doorVideo,
    number: corridorNode.suiteNo,
    label: corridorNode.suiteTitle,
    recordHistory,
  });
}

/* ───────────── Interior Bedroom Door Opening (foyer / parlor → bedroom) ───────────── */

const linkTo = (node, id) => node.links?.find((l) => l.to === id);
const bedroomLink = (node) => node.links?.find((l) => l.openInteriorDoor);

function openInteriorDoor(fromNode, targetNode, link, recordHistory = true) {
  return playDoorTransition(targetNode, {
    video: link.doorVideo,
    number: `Floor ${fromNode.floor}`,
    label: link.doorLabel,
    recordHistory,
  });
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
      baseLayer.setTexture(tex);
      baseLayer.setOpacity(1);
      fadeLayer.setOpacity(0);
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
    else preloadTransitionVideo(bedroomLink(node)?.doorVideo);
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
  const activeLink = linkTo(current, target.id);
  const shouldOpenDoor = !instant && (openDoor || (current.isCorridor && current.enters === target.id));
  if (shouldOpenDoor) {
    await openSuiteDoor(current, target, record);
    return;
  }

  // Closed bedroom door between a foyer / parlor and its bedroom (CTA, floor ring, keyboard and Play Tour all land here)
  if (!instant && activeLink?.openInteriorDoor) {
    await openInteriorDoor(current, target, activeLink, record);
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
    const tex = target.type === 'pano' ? await loadPano(target).catch(() => null) : null;
    doneBusy();
    if (record && current.id !== target.id) history.push(current.id);
    applyNodeImmediate(target, tex, false);
    if (tour.on) beginStop();
    return;
  }

  // Exterior -> Interior smooth zoom-in
  if (current.type === 'exterior' && target.type === 'pano') {
    const doneBusy = busy();
    const tex = await loadPano(target).catch(() => null);
    doneBusy();
    if (record) history.push(current.id);
    const zoomed = lighting === 'orbit' ? el.orbit : el.stage;
    zoomed.style.transition = `transform ${ENTER_MS}ms var(--ease), opacity ${ENTER_MS}ms ease`;
    zoomed.style.transform = 'scale(1.55)';
    el.exterior.style.transition = `opacity ${ENTER_MS * 0.7}ms ease`;
    applyNodeImmediate(target, tex, true);
    el.exterior.classList.remove('hidden');
    el.exterior.style.opacity = '0';
    await wait(ENTER_MS * 0.75);
    el.exterior.classList.add('hidden');
    el.exterior.style.opacity = '1';
    zoomed.style.transition = '';
    zoomed.style.transform = '';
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
  loadPano(target)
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
  orbitStart: 0,
  orbitEnd: 0,
};

function beginStop() {
  if (!tour.on) return;
  tour.elapsed = 0;
  if (current.type === 'exterior') {
    tour.duration = EXT_DRIFT_S;
    if (lighting === 'orbit') {
      // Finish the lap so the walk inside always starts from the Fifth Avenue front
      orbit.vel = 0;
      tour.orbitStart = orbit.angle;
      tour.orbitEnd = (Math.floor(orbit.angle / 360 + 0.01) + 1) * 360;
      if (!calm()) tour.duration = Math.max(EXT_DRIFT_S, (tour.orbitEnd - tour.orbitStart) / ORBIT_TOUR_SPEED);
    }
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
  } else if (lighting === 'orbit' && !calm()) {
    orbit.angle = orbit.to = lerp(tour.orbitStart, tour.orbitEnd, panEase(p));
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
  const hadFocus = el.sidebar.contains(document.activeElement);
  el.sidebar.inert = !open; // keeps the off-screen directory out of the tab order
  el.sidebar.classList.toggle('open', open);
  el.sidebar.setAttribute('aria-hidden', String(!open));
  el.menuBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    el.sidebarBackdrop.hidden = false;
    requestAnimationFrame(() => el.sidebarBackdrop.classList.add('open'));
    paintSidebarActive();
    el.closeSidebar.focus({ preventScroll: true });
  } else {
    if (hadFocus) el.menuBtn.focus({ preventScroll: true });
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
    if (isOrbitActive() && !e.repeat) nudgeOrbit(action === 'left' ? -1 : 1);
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

const lightButtons = EXTERIOR_VIEWS.map((s) => {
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
toggle.setAttribute('aria-label', 'Show rooms in this section');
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

  // Suite door CTA + plaque in corridors, bedroom door CTA in foyers and parlors
  const bedroom = bedroomLink(current);
  document.body.classList.toggle('has-door-cta', Boolean(current.isCorridor || bedroom));
  el.corridorCta.hidden = el.plaque.hidden = !current.isCorridor;
  if (current.isCorridor) {
    el.ccSuiteNo.textContent = `FLOOR ${current.floor} · ${current.suiteNo.toUpperCase()}`;
    el.ccSuiteTitle.textContent = current.suiteTitle;
    el.cpNo.textContent = current.suiteNo;
    el.cpTitle.textContent = current.suiteTitle;
  }
  el.bedroomCta.hidden = !bedroom;
  if (bedroom) {
    el.bcKicker.textContent = `Floor ${current.floor} · Bedroom`;
    el.bcTitle.textContent = bedroom.doorLabel;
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
el.btnOpenBedroom.addEventListener('click', () => {
  const link = bedroomLink(current);
  if (link) visit(link.to);
});
for (const b of el.speedPills.querySelectorAll('button')) {
  b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
}

/* ───────────── Main Animation Loop ───────────── */

let lastFrame = performance.now();

function step(now) {
  const dt = clamp((now - lastFrame) / 1000, 0.001, 0.08);
  lastFrame = now;

  // 1. Slow, calm Ken Burns architectural drift on the still exterior views
  if (current.type === 'exterior' && lighting !== 'orbit' && !calm() && !el.stage.style.transition) {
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
          fadeLayer.setTexture(trans.tex);
        }
        // The base layer stays opaque underneath so the crossfade never dips to black
        fadeLayer.setOpacity(smoothstep(0.42, 0.96, p));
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
    if (isOrbitActive()) stepOrbit(now, dt);
  }

  // 4. Render 3D 360° scene
  if (renderer && current.type === 'pano') {
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
    const lookX = -Math.sin(view.yaw) * Math.cos(view.pitch);
    const lookY = Math.sin(view.pitch);
    const lookZ = Math.cos(view.yaw) * Math.cos(view.pitch);
    camera.up.set(0, 1, 0); // level horizon: no roll
    camera.lookAt(lookX, lookY, lookZ);
    camera.updateMatrixWorld();
    positionPlaque();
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

window.__plazaOrbit = {
  getFrame: orbitFrame,
  setFrame: setOrbitFrame,
  getAngle: orbitAngle,
  isOrbitActive,
};

/* ───────────── Boot ───────────── */

buildSidebar();
buildElevatorPanel();
resizeOrbit();
setLighting(EXTERIOR_VIEWS[0].id, 0);
paint();
loadPano(NODE_MAP.get('entrance')).catch(() => {});
loadPano(NODE_MAP.get('lobby-center')).catch(() => {});
requestAnimationFrame(step);
