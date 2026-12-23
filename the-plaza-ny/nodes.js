/**
 * The Plaza — connected 3D Cycles ray-traced building graph (9 stops, 7 walkthrough chapters).
 */
const at = (u) => u * Math.PI * 2;

const HERO = Math.PI;
const PITCH = -0.06;

export const SECTIONS = [
  { id: 'arrival', label: 'Arrival' },
  { id: 'hospitality', label: 'Iconic Venues' },
  { id: 'penthouse', label: 'Penthouse 1802' },
];

export const LIGHTING = [
  { id: 'golden', label: 'Golden Hour', src: './assets/ext-golden.jpg' },
  { id: 'day', label: 'Daylight', src: './assets/ext-day.jpg' },
  { id: 'night', label: 'Blue Hour', src: './assets/ext-night.jpg' },
];

const WALK_SRC = './assets/video/plaza-walkthrough.mp4';

/** One continuous ray-traced 3D walkthrough, with clickable chapter timestamps. */
export const WALKTHROUGH_CHAPTERS = [
  { id: 'fifth-ave-arrival', num: 1, title: 'Fifth Avenue Arrival', short: 'Limo Arrival', subtitle: 'Overhead Limo Pull-Up & Canopy', src: WALK_SRC, poster: './assets/video/limo-poster.jpg', nodeId: 'exterior', duration: 4.03 },
  { id: 'grand-lobby',       num: 2, title: 'Grand Fifth Avenue Lobby', short: 'Grand Lobby', subtitle: 'Marble Columns & Orchid Centerpiece', src: WALK_SRC, nodeId: 'lobby-center', duration: 2.36 },
  { id: 'champagne-bar',     num: 3, title: 'The Champagne Bar', short: 'Champagne Bar', subtitle: 'Backlit Onyx Bar & Fifth Ave Lounge', src: WALK_SRC, nodeId: 'champagne-bar', duration: 3.05 },
  { id: 'palm-court',        num: 4, title: 'The Palm Court', short: 'Palm Court', subtitle: 'Stained-Glass Dome & Afternoon Tea Room', src: WALK_SRC, nodeId: 'palm-court', duration: 3.34 },
  { id: 'rose-club',         num: 5, title: 'The Rose Club', short: 'Rose Club', subtitle: 'Grand Staircase & Mezzanine Dining Lounge', src: WALK_SRC, nodeId: 'rose-club', duration: 4.16 },
  { id: 'grand-ballroom',    num: 6, title: 'The Grand Ballroom', short: 'Grand Ballroom', subtitle: 'Double-Height Neo-Classical Ballroom', src: WALK_SRC, nodeId: 'grand-ballroom', duration: 4.17 },
  { id: 'penthouse-terrace', num: 7, title: 'Penthouse 1802 & Terrace', short: 'Penthouse & Terrace', subtitle: 'Living Salon & Central Park Terrace', src: WALK_SRC, nodeId: 'terrace', duration: 5.56 },
];

/** Which walkthrough chapter each 360° stop belongs to, for returning to the walk. */
export const NODE_CHAPTER = {
  exterior: 0,
  entrance: 0,
  'lobby-center': 1,
  'champagne-bar': 2,
  'palm-court': 3,
  'rose-club': 4,
  'grand-ballroom': 5,
  'salon-center': 6,
  terrace: 6,
};

/** Play Tour and the W / S keys follow this order. */
export const TOUR = [
  'exterior', 'entrance', 'lobby-center', 'champagne-bar', 'palm-court',
  'rose-club', 'grand-ballroom', 'salon-center', 'terrace',
];

const pano = (id, section, name, short, crumb, turn, links) => ({
  id,
  type: 'pano',
  section,
  name,
  short,
  crumb,
  src: `./assets/${id}.jpg`,
  initialYaw: HERO + turn,
  initialPitch: PITCH,
  links,
});

const GROUND = 'Ground Floor';
const MEZZ = 'Mezzanine';
const PH = 'Penthouse 1802';

export const NODES = [
  {
    id: 'exterior',
    type: 'exterior',
    section: 'arrival',
    name: 'Fifth Avenue & Grand Army Plaza',
    short: 'Fifth Avenue',
    crumb: 'Arrival — Fifth Avenue & Canopy',
    src: LIGHTING[0].src,
    initialYaw: HERO,
    initialPitch: 0,
    links: [
      { to: 'entrance', label: 'Walk into Grand Entrance', left: 49.0, top: 48.0, primary: true },
    ],
  },
  pano('entrance', 'arrival', 'Fifth Avenue Grand Entrance', 'Entrance', `${GROUND} — Canopy & Brass Doors`, 0, [
    { to: 'lobby-center', label: 'Walk into Grand Lobby', yaw: at(0.5), dist: 262, primary: true },
    { to: 'exterior', label: 'View Overhead Exterior', yaw: at(0.0), dist: 262 },
  ]),
  pano('lobby-center', 'hospitality', 'Grand Fifth Avenue Lobby', 'Grand Lobby', `${GROUND} — Grand Lobby`, 0, [
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.75), dist: 265, primary: true },
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.5), dist: 270 },
    { to: 'entrance', label: 'Return to Grand Entrance', yaw: at(0.0), dist: 260 },
  ]),
  pano('champagne-bar', 'hospitality', 'The Champagne Bar', 'Champagne Bar', `${GROUND} — The Champagne Bar`, 0.35, [
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.45), dist: 270, primary: true },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0.12), dist: 265 },
  ]),
  pano('palm-court', 'hospitality', 'The Palm Court — Afternoon Tea Room', 'Palm Court', `${GROUND} — The Palm Court`, 0, [
    { to: 'rose-club', label: 'Ascend to The Rose Club', yaw: at(0.45), dist: 275, primary: true },
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.78), dist: 265 },
    { to: 'lobby-center', label: 'Return to Grand Lobby', yaw: at(0.08), dist: 265 },
  ]),
  pano('rose-club', 'hospitality', 'The Rose Club — Mezzanine Dining Lounge', 'Rose Club', `${MEZZ} — The Rose Club`, 0, [
    { to: 'grand-ballroom', label: 'Enter The Grand Ballroom', yaw: at(0.5), dist: 270, primary: true },
    { to: 'palm-court', label: 'Descend to The Palm Court', yaw: at(0.0), dist: 265 },
  ]),
  pano('grand-ballroom', 'hospitality', 'The Grand Ballroom', 'Grand Ballroom', `${MEZZ} — The Grand Ballroom`, 0, [
    { to: 'salon-center', label: 'Ascend to Penthouse 1802', yaw: at(0.5), dist: 280, primary: true },
    { to: 'rose-club', label: 'Return to The Rose Club', yaw: at(0.0), dist: 265 },
  ]),
  pano('salon-center', 'penthouse', 'Penthouse 1802 — Living Salon', 'Penthouse Salon', `${PH} — Living Salon`, 0, [
    { to: 'terrace', label: 'Step out to Central Park Terrace', yaw: at(0.5), dist: 280, primary: true },
    { to: 'grand-ballroom', label: 'Return to The Grand Ballroom', yaw: at(0.0), dist: 265 },
  ]),
  pano('terrace', 'penthouse', 'Private Central Park Terrace', 'Park Terrace', `${PH} — Central Park Terrace`, 0, [
    { to: 'salon-center', label: 'Return to Penthouse Salon', yaw: at(0.0), dist: 265, primary: true },
  ]),
];

export const NODE_MAP = Object.fromEntries(NODES.map((n) => [n.id, n]));
