/**
 * The Plaza Hotel & Residences, New York — Complete Photorealistic 6K Building Graph (v9)
 * 40 connected stops across Arrival, Floor 1 Public Venues, Historic Brass Elevator,
 * and every Guestroom & Suite tier from Floor 4 (Plaza King) up to Floor 20 (Penthouse 1802).
 */
const at = (u) => u * Math.PI * 2;
const HERO = 0;
const PITCH = -0.08;

export const SECTIONS = [
  { id: 'arrival', label: 'Arrival' },
  { id: 'lobby', label: 'Lobby & Venues' },
  { id: 'elevator', label: 'Brass Elevator' },
  { id: 'rooms', label: 'Rooms & Suites' },
  { id: 'penthouse', label: 'Penthouse 1802' },
];

/** 60-frame drone orbit of the building: frame i is shot at i × 6°, starting square-on to Fifth Avenue. */
export const EXTERIOR_ORBIT = {
  frameCount: 60,
  srcFor: (i) => `./assets/orbit/orbit-${String(i).padStart(2, '0')}.webp?v=9`,
  landmarks: [
    { deg: 0,   label: 'Fifth Ave · Grand Army Plaza' },
    { deg: 90,  label: 'Central Park South · 59th St' },
    { deg: 180, label: 'West Façade · Central Park' },
    { deg: 270, label: '58th Street · South Façade' },
  ],
};

/** Exterior view switcher. The first entry is the default arrival view. */
export const EXTERIOR_VIEWS = [
  { id: 'orbit', label: '360° Building Orbit', type: 'orbit', src: './assets/orbit/orbit-00.webp?v=9' },
  { id: 'limo', label: 'Overhead Arrival', src: './assets/ext-overhead-limo.jpg?v=9' },
  { id: 'day', label: 'Daylight', src: './assets/ext-day.jpg?v=9' },
  { id: 'golden', label: 'Golden Hour', src: './assets/ext-golden.jpg?v=9' },
  { id: 'night', label: 'Blue Hour', src: './assets/ext-night.jpg?v=9' },
];

export const ELEVATOR_FLOORS = [
  { floor: 1,  label: '1',  title: 'Lobby & Public Venues',     subtitle: 'Palm Court · Champagne Bar · Rose Club · Ballroom', to: 'elevator-hall' },
  { floor: 4,  label: '4',  title: 'Plaza King Room',           subtitle: 'Room 412 · Classic Guestroom & 24K Gold Bath',     to: 'corr-4' },
  { floor: 7,  label: '7',  title: 'Deluxe Rose Suite',         subtitle: 'Suite 708 · One-Bedroom Parlor & King Suite',       to: 'corr-7' },
  { floor: 10, label: '10', title: 'Edwardian Suite',           subtitle: 'Suite 1004 · Corner Fifth Ave & Park View',         to: 'corr-10' },
  { floor: 14, label: '14', title: 'Carnegie Park View Suite',  subtitle: 'Suite 1406 · Residential Living & Park Bedroom',    to: 'corr-14' },
  { floor: 16, label: '16', title: 'Legacy Suite',              subtitle: 'Suite 1602 · Grand Entertaining & Master Wing',     to: 'corr-16' },
  { floor: 18, label: '18', title: 'The Royal Suite',           subtitle: 'Suite 1800 · Piano Salon · Formal Dining · Master', to: 'corr-18' },
  { floor: 20, label: '20', title: 'The Penthouse Suite',       subtitle: 'Residence 1802 · 8-Room Duplex & Park Terrace',     to: 'corr-20' },
];

/** Complete unhurried Play Tour route (starts at the exterior arrival, walks all venues, rides elevator floor-by-floor through every tier). */
export const TOUR = [
  'exterior',
  'entrance', 'lobby-center', 'concierge', 'palm-court', 'champagne-bar',
  'rose-club', 'grand-ballroom', 'staircase', 'elevator-hall', 'elevator-cab',
  'corr-4', 'room-plaza-foyer', 'room-plaza-king', 'room-plaza-bath',
  'corr-7', 'suite-deluxe-rose', 'suite-deluxe-rose-bed',
  'corr-10', 'suite-edwardian', 'suite-edwardian-bed',
  'corr-14', 'suite-carnegie', 'suite-carnegie-bed',
  'corr-16', 'suite-legacy', 'suite-legacy-bed',
  'corr-18', 'suite-royal', 'suite-royal-dining', 'suite-royal-bed',
  'corr-20', 'ph-foyer', 'salon-center', 'salon-window', 'dining',
  'kitchen', 'primary-suite', 'spa-bath', 'terrace',
];

const pano = (id, section, floor, name, short, crumb, turn, links, extra = {}) => ({
  id,
  type: 'pano',
  section,
  floor,
  name,
  short,
  crumb,
  src: `./assets/${extra.asset || id}.jpg?v=9`,
  initialYaw: HERO + turn,
  initialPitch: extra.pitch ?? PITCH,
  links,
  ...extra,
});

const corridor = (id, section, floor, suiteNo, suiteTitle, doorType, enters, nextFloorCorridor, doorVideo) => pano(
  id,
  section,
  floor,
  `Outside ${suiteNo} · ${suiteTitle}`,
  `Fl ${floor} Corridor`,
  `Floor ${floor} — Outside ${suiteNo} (${suiteTitle})`,
  0,
  [
    { to: enters, label: `Open Door to ${suiteTitle}`, yaw: 0, dist: 248, primary: true, openDoor: true },
    { to: 'elevator-cab', label: 'Return to Brass Elevator', yaw: Math.PI, dist: 268 },
    ...(nextFloorCorridor ? [{ to: nextFloorCorridor, label: 'Take Elevator to Next Tier', yaw: Math.PI + 0.32, dist: 280, viaElevator: true }] : []),
  ],
  {
    asset: 'corridor-suite-door',
    isCorridor: true,
    suiteNo,
    suiteTitle,
    doorType,
    enters,
    doorVideo,
    dwellSec: 3.0,
    pitch: -0.04,
  }
);

/** Marks a link as passing through a closed interior bedroom door (plays the door video, then opens on the bedroom). */
const bedroomDoor = (style, doorLabel) => ({
  openInteriorDoor: true,
  doorVideo: `./assets/video/door-interior-bedroom-${style}.mp4?v=9`,
  doorLabel,
});

const F1 = 'Floor 1 · Lobby & Venues';
const PH = 'Floor 20 · Penthouse 1802';

export const NODES = [
  /* ───────────── Arrival & Exterior ───────────── */
  {
    id: 'exterior',
    type: 'exterior',
    section: 'arrival',
    floor: 0,
    name: 'The Plaza — Fifth Avenue Exterior',
    short: 'Exterior',
    crumb: 'Arrival — Fifth Avenue & Grand Army Plaza',
    src: EXTERIOR_VIEWS[0].src,
    initialYaw: HERO,
    initialPitch: 0,
    links: [
      { to: 'entrance', label: 'Enter The Plaza', left: 45.5, top: 64.5, primary: true },
    ],
  },

  /* ───────────── Floor 1 · Lobby & Public Venues ───────────── */
  pano('entrance', 'lobby', 1, 'Fifth Avenue Grand Entrance', 'Entrance', `${F1} — Grand Entrance`, at(0.28), [
    { to: 'lobby-center', label: 'Walk into Grand Lobby', yaw: at(0.31), dist: 260, primary: true },
    { to: 'exterior', label: 'Step out to Fifth Avenue', yaw: at(-0.26), dist: 260 },
  ]),
  pano('lobby-center', 'lobby', 1, 'Grand Fifth Avenue Lobby', 'Grand Lobby', `${F1} — Grand Lobby`, 0, [
    { to: 'palm-court', label: 'Walk to The Palm Court Tea Room', yaw: at(0.45), aim: at(0.49), dist: 262, primary: true },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.26), dist: 268 },
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.60), aim: at(0.63), dist: 268 },
    { to: 'rose-club', label: 'Walk to The Rose Club Lounge', yaw: at(0.71), dist: 274 },
    { to: 'grand-ballroom', label: 'Walk to The Grand Ballroom', yaw: at(0.35), dist: 278 },
    { to: 'staircase', label: 'Walk to the Grand Staircase', yaw: at(0.81), dist: 270 },
    { to: 'elevator-hall', label: 'Walk to Historic Elevators', yaw: at(0.17), dist: 274 },
    { to: 'entrance', label: 'Return to Grand Entrance', yaw: at(0), dist: 270 },
  ]),
  pano('concierge', 'lobby', 1, 'Reception & Concierge Desk', 'Concierge', `${F1} — Reception & Concierge`, Math.PI / 2, [
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.65), dist: 280, primary: true },
    { to: 'elevator-hall', label: 'Walk to Historic Elevators', yaw: at(0.85), dist: 280 },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0.98), dist: 245 },
  ]),
  pano('palm-court', 'lobby', 1, 'The Palm Court — Afternoon Tea Room', 'Palm Court', `${F1} — The Palm Court`, 0, [
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.5), dist: 280, primary: true },
    { to: 'rose-club', label: 'Walk to The Rose Club', yaw: at(0.66), dist: 275 },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.08), dist: 240 },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0), dist: 250 },
  ]),
  pano('champagne-bar', 'lobby', 1, 'The Champagne Bar & Fifth Ave Lounge', 'Champagne Bar', `${F1} — The Champagne Bar`, 0, [
    { to: 'rose-club', label: 'Walk to The Rose Club Dining', yaw: at(0.56), dist: 272, primary: true },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0.41), dist: 268 },
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.02), dist: 240 },
  ]),
  pano('rose-club', 'lobby', 1, 'The Rose Club — Dining & Cocktail Lounge', 'Rose Club', `${F1} — The Rose Club`, 0, [
    { to: 'grand-ballroom', label: 'Walk to The Grand Ballroom', yaw: at(0.36), dist: 275, primary: true },
    { to: 'staircase', label: 'Walk to the Grand Staircase', yaw: at(0.66), dist: 272 },
    { to: 'champagne-bar', label: 'Return to The Champagne Bar', yaw: at(0.04), dist: 250 },
  ]),
  pano('grand-ballroom', 'lobby', 1, 'The Grand Ballroom', 'Grand Ballroom', `${F1} — The Grand Ballroom`, 0, [
    { to: 'staircase', label: 'Walk to Grand Staircase', yaw: at(0.5), dist: 280, primary: true },
    { to: 'rose-club', label: 'Walk to The Rose Club', yaw: at(0.84), dist: 270 },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0), dist: 270 },
  ]),
  pano('staircase', 'lobby', 1, 'Grand Staircase & Mezzanine Gallery', 'Grand Staircase', `${F1} — Grand Staircase`, 0.25, [
    { to: 'elevator-hall', label: 'Walk to Historic Elevator Bank', yaw: at(0.65), dist: 270, primary: true },
    { to: 'grand-ballroom', label: 'Walk to The Grand Ballroom', yaw: at(0.83), dist: 270 },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0.21), dist: 280 },
  ]),
  pano('elevator-hall', 'lobby', 1, 'Historic Elevator Bank', 'Elevator Bank', `${F1} — Historic Elevator Bank`, 0, [
    { to: 'elevator-cab', label: 'Step Inside Brass Elevator', yaw: at(0.5), dist: 255, primary: true },
    { to: 'staircase', label: 'Walk to Grand Staircase', yaw: at(0.23), dist: 280 },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.95), dist: 245 },
  ]),

  /* ───────────── Historic Brass Elevator ───────────── */
  pano('elevator-cab', 'elevator', 1, 'Historic Brass Elevator', 'Brass Elevator', 'Historic Brass Elevator — Select Your Floor', 0, [
    { to: 'corr-4', label: 'Ride to Floor 4 · Plaza King Room', yaw: at(0.5), dist: 248, primary: true, viaElevator: true },
    { to: 'elevator-hall', label: 'Step Out to Floor 1 Lobby', yaw: at(0), dist: 255 },
  ], {
    isElevator: true,
    dwellSec: 3.4,
    pitch: -0.05,
  }),

  /* ───────────── Floor 4 · Plaza King Room ───────────── */
  corridor('corr-4', 'rooms', 4, 'Room 412', 'Plaza King Room', 'single', 'room-plaza-foyer', 'corr-7', './assets/video/door-enter-king.mp4?v=9'),
  pano('room-plaza-foyer', 'rooms', 4, 'Plaza King Room — Private Entry Foyer', 'Plaza King Foyer', 'Floor 4 · Room 412 — Private Entry Foyer', 0, [
    { to: 'room-plaza-king', label: 'Open Bedroom Door', yaw: at(0), dist: 255, primary: true, ...bedroomDoor('classic', 'PLAZA KING BEDROOM') },
    { to: 'room-plaza-bath', label: 'Walk into 24K Gold Marble Bath', yaw: at(0.42), dist: 255 },
    { to: 'corr-4', label: 'Step Out to Floor 4 Corridor', yaw: at(0.63), dist: 260 },
  ]),
  pano('room-plaza-king', 'rooms', 4, 'Plaza King Room — Bedroom', 'Plaza King', 'Floor 4 · Room 412 — Plaza King Room', -Math.PI / 2, [
    { to: 'room-plaza-bath', label: 'Walk into 24K Gold Marble Bath', yaw: at(0.67), dist: 258, primary: true },
    { to: 'room-plaza-foyer', label: 'Return to Entry Foyer', yaw: at(0), dist: 265 },
  ]),
  pano('room-plaza-bath', 'rooms', 4, 'Plaza King — 24K Gold Marble Bath', '24K Gold Bath', 'Floor 4 · Room 412 — 24K Gold Marble Bath', -Math.PI / 2, [
    { to: 'corr-7', label: 'Elevator to Floor 7 · Deluxe Rose Suite', yaw: at(0.06), dist: 260, primary: true, viaElevator: true },
    { to: 'room-plaza-king', label: 'Return to Plaza King Bedroom', yaw: at(0.94), dist: 255 },
    { to: 'room-plaza-foyer', label: 'Return to Entry Foyer', yaw: at(0.82), dist: 255 },
  ]),

  /* ───────────── Floor 7 · Deluxe Rose Suite ───────────── */
  corridor('corr-7', 'rooms', 7, 'Suite 708', 'Deluxe Rose Suite', 'single', 'suite-deluxe-rose', 'corr-10', './assets/video/door-enter-deluxe-rose.mp4?v=9'),
  pano('suite-deluxe-rose', 'rooms', 7, 'Deluxe Rose Suite — Sunlit Parlor', 'Deluxe Rose Parlor', 'Floor 7 · Suite 708 — Deluxe Rose Suite', 0, [
    { to: 'suite-deluxe-rose-bed', label: 'Walk into King Bedroom', yaw: at(0.69), dist: 262, primary: true, ...bedroomDoor('classic', 'DELUXE ROSE BEDROOM') },
    { to: 'corr-7', label: 'Step Out to Floor 7 Corridor', yaw: at(0), dist: 268 },
  ]),
  pano('suite-deluxe-rose-bed', 'rooms', 7, 'Deluxe Rose Suite — King Bedroom', 'Deluxe Rose Bed', 'Floor 7 · Suite 708 — King Bedroom', 0, [
    { to: 'corr-10', label: 'Elevator to Floor 10 · Edwardian Suite', yaw: at(0.08), dist: 265, primary: true, viaElevator: true },
    { to: 'suite-deluxe-rose', label: 'Return to Sunlit Parlor', yaw: at(0.21), dist: 258 },
  ]),

  /* ───────────── Floor 10 · Edwardian Suite ───────────── */
  corridor('corr-10', 'rooms', 10, 'Suite 1004', 'Edwardian Suite', 'single', 'suite-edwardian', 'corr-14', './assets/video/door-enter-edwardian.mp4?v=9'),
  pano('suite-edwardian', 'rooms', 10, 'Edwardian Suite — Formal Salon', 'Edwardian Salon', 'Floor 10 · Suite 1004 — Edwardian Suite', 0, [
    { to: 'suite-edwardian-bed', label: 'Walk into Fifth Ave Bedroom', yaw: at(0.79), dist: 268, primary: true, ...bedroomDoor('classic', 'EDWARDIAN BEDROOM') },
    { to: 'corr-10', label: 'Step Out to Floor 10 Corridor', yaw: at(0.06), dist: 268 },
  ]),
  pano('suite-edwardian-bed', 'rooms', 10, 'Edwardian Suite — Fifth Ave Bedroom', 'Edwardian Bed', 'Floor 10 · Suite 1004 — King Bedroom', 0, [
    { to: 'corr-14', label: 'Elevator to Floor 14 · Carnegie Suite', yaw: at(0.04), dist: 265, primary: true, viaElevator: true },
    { to: 'suite-edwardian', label: 'Return to Formal Salon', yaw: at(0.14), dist: 260 },
  ]),

  /* ───────────── Floor 14 · Carnegie Partial Park View Suite ───────────── */
  corridor('corr-14', 'rooms', 14, 'Suite 1406', 'Carnegie Park View Suite', 'double', 'suite-carnegie', 'corr-16', './assets/video/door-enter-carnegie.mp4?v=9'),
  pano('suite-carnegie', 'rooms', 14, 'Carnegie Suite — Living & Dining', 'Carnegie Living', 'Floor 14 · Suite 1406 — Carnegie Suite', 0, [
    { to: 'suite-carnegie-bed', label: 'Walk into Park View Bedroom', yaw: at(0.5), dist: 262, primary: true, ...bedroomDoor('classic', 'CARNEGIE BEDROOM') },
    { to: 'corr-14', label: 'Step Out to Floor 14 Corridor', yaw: at(0), dist: 268 },
  ]),
  pano('suite-carnegie-bed', 'rooms', 14, 'Carnegie Suite — Park View Bedroom', 'Carnegie Bed', 'Floor 14 · Suite 1406 — Primary Bedroom', 0, [
    { to: 'corr-16', label: 'Elevator to Floor 16 · Legacy Suite', yaw: at(0.04), dist: 265, primary: true, viaElevator: true },
    { to: 'suite-carnegie', label: 'Return to Living Salon', yaw: at(0.95), dist: 260 },
  ]),

  /* ───────────── Floor 16 · Legacy Suite ───────────── */
  corridor('corr-16', 'rooms', 16, 'Suite 1602', 'Legacy Suite', 'double', 'suite-legacy', 'corr-18', './assets/video/door-enter-legacy.mp4?v=9'),
  pano('suite-legacy', 'rooms', 16, 'Legacy Suite — Entertaining Parlor', 'Legacy Parlor', 'Floor 16 · Suite 1602 — Legacy Suite', 0, [
    { to: 'suite-legacy-bed', label: 'Walk into Primary Suite & Bath', yaw: at(0.34), dist: 265, primary: true, ...bedroomDoor('classic', 'LEGACY MASTER SUITE') },
    { to: 'corr-16', label: 'Step Out to Floor 16 Corridor', yaw: at(0), dist: 268 },
  ]),
  pano('suite-legacy-bed', 'rooms', 16, 'Legacy Suite — Primary Suite & Bath', 'Legacy Master', 'Floor 16 · Suite 1602 — Primary Bedroom & Spa Bath', -Math.PI / 2, [
    { to: 'corr-18', label: 'Elevator to Floor 18 · The Royal Suite', yaw: at(0.04), dist: 265, primary: true, viaElevator: true },
    { to: 'suite-legacy', label: 'Return to Entertaining Parlor', yaw: at(0.45), dist: 265 },
  ]),

  /* ───────────── Floor 18 · The Royal Suite ───────────── */
  corridor('corr-18', 'rooms', 18, 'Suite 1800', 'The Royal Suite', 'double', 'suite-royal', 'corr-20', './assets/video/door-enter-royal.mp4?v=9'),
  pano('suite-royal', 'rooms', 18, 'The Royal Suite — Grand Piano Salon', 'Royal Piano Salon', 'Floor 18 · Suite 1800 — The Royal Suite', 0, [
    { to: 'suite-royal-dining', label: 'Walk into Formal Dining (12)', yaw: at(0.36), dist: 265, primary: true },
    { to: 'suite-royal-bed', label: 'Walk to Royal Master Bedroom', yaw: at(0.68), dist: 270, ...bedroomDoor('royal', 'ROYAL MASTER BEDROOM') },
    { to: 'corr-18', label: 'Step Out to Floor 18 Corridor', yaw: at(0), dist: 268 },
  ]),
  pano('suite-royal-dining', 'rooms', 18, 'The Royal Suite — Formal Dining Room', 'Royal Dining', 'Floor 18 · Suite 1800 — Formal Banquet Dining', 0, [
    { to: 'suite-royal-bed', label: 'Walk to Royal Master Bedroom', yaw: at(0.78), dist: 265, primary: true, ...bedroomDoor('royal', 'ROYAL MASTER BEDROOM') },
    { to: 'suite-royal', label: 'Return to Grand Piano Salon', yaw: at(0.05), dist: 260 },
  ]),
  pano('suite-royal-bed', 'rooms', 18, 'The Royal Suite — Master Bedroom', 'Royal Master', 'Floor 18 · Suite 1800 — Royal Master Bedroom', -Math.PI / 2, [
    { to: 'corr-20', label: 'Elevator to Floor 20 · Penthouse Suite', yaw: at(0.04), dist: 265, primary: true, viaElevator: true },
    { to: 'suite-royal', label: 'Return to Grand Piano Salon', yaw: at(0.16), dist: 260 },
  ]),

  /* ───────────── Floor 20 · The Penthouse Suite (Residence 1802) ───────────── */
  corridor('corr-20', 'penthouse', 20, 'Residence 1802', 'The Penthouse Suite', 'double', 'ph-foyer', null, './assets/video/door-enter-penthouse.mp4?v=9'),
  pano('ph-foyer', 'penthouse', 20, 'Penthouse 1802 — Private Grand Foyer', 'Private Foyer', `${PH} — Private Foyer`, 0, [
    { to: 'salon-center', label: 'Walk to Central Park Living Salon', yaw: at(0.5), dist: 275, primary: true },
    { to: 'dining', label: 'Walk to Formal Dining Gallery', yaw: at(0.87), dist: 262 },
    { to: 'primary-suite', label: 'Walk to Primary Suite', yaw: at(0.33), dist: 290, ...bedroomDoor('penthouse', 'PENTHOUSE PRIMARY SUITE') },
    { to: 'corr-20', label: 'Step Out to Private Landing', yaw: at(0.08), dist: 245 },
  ]),
  pano('salon-center', 'penthouse', 20, 'Penthouse — Central Park Living Salon', 'Living Salon', `${PH} — Living Salon`, -Math.PI / 2, [
    { to: 'salon-window', label: 'Walk to Fireplace & Park Windows', yaw: at(0.41), dist: 240, primary: true },
    { to: 'terrace', label: 'Walk out to Central Park Terrace', yaw: at(0.75), dist: 272 },
    { to: 'dining', label: 'Walk to Formal Dining Gallery', yaw: at(0.14), dist: 272 },
    { to: 'ph-foyer', label: 'Return to Private Foyer', yaw: at(0.95), dist: 265 },
  ]),
  pano('salon-window', 'penthouse', 20, 'Penthouse — Fireplace & Central Park View', 'Park Windows', `${PH} — Fireplace & Park View`, 0, [
    { to: 'dining', label: 'Walk to Formal Dining Gallery', yaw: at(0.84), dist: 270, primary: true },
    { to: 'terrace', label: 'Step out to Central Park Terrace', yaw: at(0.56), dist: 268 },
    { to: 'salon-center', label: 'Return to Living Salon', yaw: at(0.08), dist: 255 },
  ]),
  pano('dining', 'penthouse', 20, 'Penthouse — Formal Dining Gallery', 'Formal Dining', `${PH} — Formal Dining`, 0, [
    { to: 'kitchen', label: 'Walk to Chef’s Marble Kitchen', yaw: at(0.5), dist: 268, primary: true },
    { to: 'salon-center', label: 'Return to Living Salon', yaw: at(0.9), dist: 265 },
    { to: 'ph-foyer', label: 'Walk to Private Foyer', yaw: at(0.14), dist: 265 },
  ]),
  pano('kitchen', 'penthouse', 20, 'Penthouse — Chef’s Marble Kitchen', 'Chef’s Kitchen', `${PH} — Chef’s Kitchen`, Math.PI / 4, [
    { to: 'primary-suite', label: 'Walk to Primary Suite', yaw: at(0.68), dist: 270, primary: true, ...bedroomDoor('penthouse', 'PENTHOUSE PRIMARY SUITE') },
    { to: 'dining', label: 'Return to Formal Dining', yaw: at(0.04), dist: 260 },
  ]),
  pano('primary-suite', 'penthouse', 20, 'Penthouse — Primary Suite', 'Primary Suite', `${PH} — Primary Suite`, 0, [
    { to: 'spa-bath', label: 'Walk to Marble Spa Bath', yaw: at(0.66), dist: 265, primary: true },
    { to: 'terrace', label: 'Step out to Central Park Terrace', yaw: at(0.35), dist: 272 },
    { to: 'ph-foyer', label: 'Return to Private Foyer', yaw: at(0.04), dist: 265 },
  ]),
  pano('spa-bath', 'penthouse', 20, 'Penthouse — Marble Spa Bath', 'Marble Spa Bath', `${PH} — Marble Spa Bath`, 0, [
    { to: 'terrace', label: 'Walk to Central Park Terrace', yaw: at(0.45), dist: 268, primary: true },
    { to: 'primary-suite', label: 'Return to Primary Suite', yaw: at(0.04), dist: 255 },
  ]),
  pano('terrace', 'penthouse', 20, 'Penthouse — Private Central Park Terrace', 'Park Terrace', `${PH} — Central Park Terrace`, 0, [
    { to: 'salon-center', label: 'Return to Living Salon', yaw: at(0.04), dist: 268, primary: true },
    { to: 'elevator-cab', label: 'Take Brass Elevator to Lobby', yaw: at(0.92), dist: 275, viaElevator: true },
  ], { pitch: 0 }),
];

export const NODE_MAP = new Map(NODES.map((n) => [n.id, n]));

/** Sidebar Hamburger Directory Groups (every single room & venue organized cleanly for 1-click jumping). */
export const DIRECTORY_GROUPS = [
  {
    title: 'Arrival & Exterior',
    badge: 'Fifth Ave',
    items: [
      { id: 'exterior', label: '360° Building Orbit', sub: 'Drag Around All Four Façades', lighting: 'orbit' },
      { id: 'exterior', label: 'Overhead Black Limo Arrival', sub: 'Fifth Avenue · Golden Hour', lighting: 'limo' },
      { id: 'exterior', label: 'Grand Army Plaza — Daylight', sub: 'Exterior Facade Study', lighting: 'day' },
      { id: 'exterior', label: 'Grand Army Plaza — Golden Hour', sub: 'Exterior Facade Study', lighting: 'golden' },
      { id: 'exterior', label: 'Grand Army Plaza — Blue Hour', sub: 'Exterior Facade Study', lighting: 'night' },
    ],
  },
  {
    title: 'Floor 1 · Lobby & Public Venues',
    badge: 'Floor 1',
    items: [
      { id: 'entrance', label: 'Fifth Avenue Grand Entrance', sub: 'Red Carpet Canopy Entry' },
      { id: 'lobby-center', label: 'Grand Fifth Avenue Lobby', sub: 'Main Marble Atrium & Chandelier' },
      { id: 'concierge', label: 'Reception & Concierge Desk', sub: 'Check-In & Guest Services' },
      { id: 'palm-court', label: 'The Palm Court', sub: 'Iconic Afternoon Tea Room' },
      { id: 'champagne-bar', label: 'The Champagne Bar', sub: 'Fifth Avenue Lounge' },
      { id: 'rose-club', label: 'The Rose Club', sub: 'Mezzanine Dining & Cocktail Lounge' },
      { id: 'grand-ballroom', label: 'The Grand Ballroom', sub: 'Neo-Classical Gala Hall' },
      { id: 'staircase', label: 'Grand Staircase', sub: 'Mezzanine Gallery' },
      { id: 'elevator-hall', label: 'Historic Elevator Bank', sub: 'Lobby Lift Foyer' },
    ],
  },
  {
    title: 'Historic Brass Elevator',
    badge: 'All Floors',
    items: [
      { id: 'elevator-cab', label: 'Step Inside Brass Elevator', sub: 'Interactive Floor Selector (Floors 1–20)' },
    ],
  },
  {
    title: 'Floor 4 · Plaza King Room',
    badge: 'Tier 1',
    items: [
      { id: 'corr-4', label: 'Outside Room 412 (Corridor)', sub: 'Walk Up & Open Suite Door' },
      { id: 'room-plaza-foyer', label: 'Plaza King Entry Foyer', sub: 'Private Foyer & Bedroom Door' },
      { id: 'room-plaza-king', label: 'Plaza King Room', sub: 'Classic Entry Guestroom' },
      { id: 'room-plaza-bath', label: '24K Gold Marble Bath', sub: 'Sherle Wagner Fixtures & Rain Shower' },
    ],
  },
  {
    title: 'Floor 7 · Deluxe Rose Suite',
    badge: 'Tier 2',
    items: [
      { id: 'corr-7', label: 'Outside Suite 708 (Corridor)', sub: 'Walk Up & Open Suite Door' },
      { id: 'suite-deluxe-rose', label: 'Deluxe Rose Parlor', sub: 'Sunlit One-Bedroom Living Salon' },
      { id: 'suite-deluxe-rose-bed', label: 'Deluxe Rose King Bedroom', sub: 'Adjoining Suite Bedroom' },
    ],
  },
  {
    title: 'Floor 10 · Edwardian Suite',
    badge: 'Tier 3',
    items: [
      { id: 'corr-10', label: 'Outside Suite 1004 (Corridor)', sub: 'Walk Up & Open Suite Door' },
      { id: 'suite-edwardian', label: 'Edwardian Formal Salon', sub: 'Corner Fifth Ave & Marble Fireplace' },
      { id: 'suite-edwardian-bed', label: 'Edwardian King Bedroom', sub: 'Central Park Treetop Views' },
    ],
  },
  {
    title: 'Floor 14 · Carnegie Park View Suite',
    badge: 'Tier 4',
    items: [
      { id: 'corr-14', label: 'Outside Suite 1406 (Corridor)', sub: 'Walk Up & Open Double Doors' },
      { id: 'suite-carnegie', label: 'Carnegie Living & Dining', sub: 'Herringbone Oak Residential Salon' },
      { id: 'suite-carnegie-bed', label: 'Carnegie Park View Bedroom', sub: 'Primary Suite Overlooking Park' },
    ],
  },
  {
    title: 'Floor 16 · Legacy Suite',
    badge: 'Tier 5',
    items: [
      { id: 'corr-16', label: 'Outside Suite 1602 (Corridor)', sub: 'Walk Up & Open Double Doors' },
      { id: 'suite-legacy', label: 'Legacy Entertaining Parlor', sub: 'Sculptural Fireplace & Dining Wing' },
      { id: 'suite-legacy-bed', label: 'Legacy Primary Suite & Bath', sub: 'Master Bedroom & Marble Soaking Tub' },
    ],
  },
  {
    title: 'Floor 18 · The Royal Suite',
    badge: 'Tier 6',
    items: [
      { id: 'corr-18', label: 'Outside Suite 1800 (Corridor)', sub: 'Walk Up & Open Double Doors' },
      { id: 'suite-royal', label: 'Royal Grand Piano Salon', sub: 'Steinway Baby Grand & Library Alcove' },
      { id: 'suite-royal-dining', label: 'Royal Formal Dining Room', sub: 'Banquet Seating for Twelve' },
      { id: 'suite-royal-bed', label: 'Royal Master Bedroom', sub: 'Gilded Canopy Fifth Avenue Suite' },
    ],
  },
  {
    title: 'Floor 20 · The Penthouse Suite',
    badge: 'Flagship',
    items: [
      { id: 'corr-20', label: 'Outside Residence 1802 (Landing)', sub: 'Walk Up & Open Penthouse Doors' },
      { id: 'ph-foyer', label: 'Private Grand Foyer', sub: 'Penthouse Entry Gallery' },
      { id: 'salon-center', label: 'Central Park Living Salon', sub: 'Double-Height Residence Living Room' },
      { id: 'salon-window', label: 'Fireplace & Park Windows', sub: 'Panoramic Central Park Outlook' },
      { id: 'dining', label: 'Formal Dining Gallery', sub: 'Entertaining Dining Room' },
      { id: 'kitchen', label: 'Chef’s Marble Kitchen', sub: 'Bespoke Culinary Suite' },
      { id: 'primary-suite', label: 'Penthouse Primary Suite', sub: 'Corner Master Residence' },
      { id: 'spa-bath', label: 'Marble Spa Bath', sub: 'Private Wellness Bath' },
      { id: 'terrace', label: 'Private Central Park Terrace', sub: 'Open-Air Manhattan Skyline Terrace' },
    ],
  },
];
