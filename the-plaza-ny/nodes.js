/**
 * The Plaza — building graph (16 connected stops).
 *
 * Bearings: a feature at horizontal photo position u (0 = left edge, 1 = right
 * edge) sits at yaw = 2π·u, so the photo centre is yaw = π and increasing yaw
 * turns right. `at(u)` keeps the data readable against the source panoramas.
 *
 * Link fields
 *   yaw      bearing of the floor ring
 *   aim      optional bearing the camera glides toward, when the ring has to sit
 *            beside furniture but the doorway itself is elsewhere
 *   dist     radial distance of the ring on the floor plane (230–310)
 *   primary  the brightest ring; always kept in the arrival view
 */
const at = (u) => u * Math.PI * 2;

const HERO = Math.PI;
const PITCH = -0.11;

export const SECTIONS = [
  { id: 'arrival', label: 'Arrival' },
  { id: 'lobby', label: 'Lobby & Atriums' },
  { id: 'penthouse', label: 'Penthouse 1802' },
];

export const LIGHTING = [
  { id: 'day', label: 'Daylight', src: './assets/ext-day.jpg' },
  { id: 'golden', label: 'Golden Hour', src: './assets/ext-golden.jpg' },
  { id: 'night', label: 'Blue Hour', src: './assets/ext-night.jpg' },
];

/** Play Tour and the W / S keys follow this order. */
export const TOUR = [
  'exterior', 'entrance', 'lobby-center', 'concierge', 'palm-court', 'champagne-bar',
  'staircase', 'elevator-hall', 'ph-foyer', 'salon-center', 'salon-window', 'dining',
  'kitchen', 'primary-suite', 'spa-bath', 'terrace',
];

const pano = (id, section, name, short, crumb, turn, links) => ({
  id,
  type: 'pano',
  section,
  name,
  short,
  crumb,
  src: `./assets/${id}.jpg`,
  initialYaw: HERO + turn, // turn stays within ±0.35 rad of the hero axis
  initialPitch: PITCH,
  links,
});

const GROUND = 'Ground Floor';
const PH = 'Penthouse 1802';

export const NODES = [
  /* ───────────── Arrival ───────────── */
  {
    id: 'exterior',
    type: 'exterior',
    section: 'arrival',
    name: 'Fifth Avenue & Grand Army Plaza',
    short: 'Fifth Avenue',
    crumb: 'Arrival — Fifth Avenue & Grand Army Plaza',
    src: LIGHTING[0].src,
    initialYaw: HERO,
    initialPitch: 0,
    links: [
      { to: 'entrance', label: 'Walk into Grand Entrance', left: 38.5, top: 86.5, primary: true },
    ],
  },

  /* ───────────── Lobby & Atriums ───────────── */
  pano('entrance', 'lobby', 'Fifth Avenue Grand Entrance', 'Entrance', `${GROUND} — Grand Entrance`, 0, [
    { to: 'lobby-center', label: 'Walk to the Main Lobby', yaw: at(0.5), dist: 262, primary: true },
    { to: 'exterior', label: 'Step out to Fifth Avenue', yaw: at(0), dist: 262 },
  ]),
  pano('lobby-center', 'lobby', 'Main Lobby — Grand Center', 'Main Lobby', `${GROUND} — Main Lobby`, 0, [
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.418), aim: at(0.485), dist: 262, primary: true },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.27), dist: 270 },
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.618), aim: at(0.66), dist: 270 },
    { to: 'staircase', label: 'Walk to the Grand Staircase', yaw: at(0.77), dist: 270 },
    { to: 'entrance', label: 'Return to the Grand Entrance', yaw: at(0), dist: 270 },
  ]),
  pano('concierge', 'lobby', 'Reception & Concierge Desk', 'Concierge', `${GROUND} — Reception & Concierge`, 0.35, [
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.655), dist: 285, primary: true },
    { to: 'elevator-hall', label: 'Walk to the Private Elevators', yaw: at(0.862), dist: 285 },
    { to: 'lobby-center', label: 'Return to the Main Lobby', yaw: at(0.985), dist: 240 },
  ]),
  pano('palm-court', 'lobby', 'The Palm Court Atrium', 'Palm Court', `${GROUND} — The Palm Court`, 0, [
    { to: 'champagne-bar', label: 'Walk to The Champagne Bar', yaw: at(0.5), dist: 285, primary: true },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.065), dist: 235 },
    { to: 'staircase', label: 'Walk to the Grand Staircase', yaw: at(0.93), dist: 250 },
    { to: 'lobby-center', label: 'Return to the Main Lobby', yaw: at(0), dist: 250 },
  ]),
  pano('champagne-bar', 'lobby', 'The Champagne Bar & Fifth Ave Lounge', 'Champagne Bar', `${GROUND} — The Champagne Bar`, -0.12, [
    { to: 'lobby-center', label: 'Walk to the Main Lobby', yaw: at(0.43), aim: at(0.385), dist: 270, primary: true },
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.02), dist: 235 },
  ]),
  pano('staircase', 'lobby', 'Grand Staircase & Mezzanine Gallery', 'Staircase', `${GROUND} — Grand Staircase`, 0.35, [
    { to: 'elevator-hall', label: 'Walk to the Private Elevators', yaw: at(0.658), dist: 270, primary: true },
    { to: 'palm-court', label: 'Walk to The Palm Court', yaw: at(0.82), dist: 270 },
    { to: 'lobby-center', label: 'Return to the Main Lobby', yaw: at(0.215), dist: 285 },
  ]),
  pano('elevator-hall', 'lobby', 'Private Residential Elevator Gallery', 'Elevators', `${GROUND} — Private Elevators`, 0, [
    { to: 'ph-foyer', label: 'Take Private Elevator to Penthouse 1802', yaw: at(0.492), dist: 262, primary: true },
    { to: 'staircase', label: 'Walk to the Grand Staircase', yaw: at(0.235), dist: 285 },
    { to: 'concierge', label: 'Walk to Reception & Concierge', yaw: at(0.95), dist: 240 },
  ]),

  /* ───────────── Penthouse 1802 ───────────── */
  pano('ph-foyer', 'penthouse', 'Penthouse 1802 — Grand Foyer', 'Foyer', `${PH} — Grand Foyer`, 0, [
    { to: 'salon-center', label: 'Walk to the Living Salon', yaw: at(0.5), dist: 285, primary: true },
    { to: 'dining', label: 'Walk to the Dining Gallery', yaw: at(0.872), dist: 262 },
    { to: 'primary-suite', label: 'Walk to the Primary Suite', yaw: at(0.335), dist: 300 },
    { to: 'elevator-hall', label: 'Take Private Elevator to the Lobby', yaw: at(0.08), dist: 240 },
  ]),
  pano('salon-center', 'penthouse', 'Central Park Living Salon', 'Living Salon', `${PH} — Living Salon`, 0, [
    { to: 'salon-window', label: 'Walk to the Fireplace & Park View', yaw: at(0.41), dist: 232, primary: true },
    { to: 'terrace', label: 'Step out to the Park Terrace', yaw: at(0.59), dist: 232 },
    { to: 'dining', label: 'Walk to the Dining Gallery', yaw: at(0.885), dist: 270 },
    { to: 'ph-foyer', label: 'Return to the Grand Foyer', yaw: at(0.125), dist: 270 },
  ]),
  pano('salon-window', 'penthouse', 'Living Salon — Fireplace & Park View', 'Park View', `${PH} — Fireplace & Park View`, 0.3, [
    { to: 'terrace', label: 'Step out to the Park Terrace', yaw: at(0.615), dist: 285, primary: true },
    { to: 'dining', label: 'Walk to the Dining Gallery', yaw: at(0.86), dist: 270 },
    { to: 'salon-center', label: 'Return to the Living Salon', yaw: at(0.965), dist: 250 },
  ]),
  pano('dining', 'penthouse', 'Formal Dining Gallery', 'Dining', `${PH} — Formal Dining`, 0.35, [
    { to: 'salon-center', label: 'Walk to the Living Salon', yaw: at(0.712), aim: at(0.8), dist: 305, primary: true },
    { to: 'kitchen', label: "Walk to the Chef's Kitchen", yaw: at(0.2), dist: 262 },
    { to: 'ph-foyer', label: 'Return to the Grand Foyer', yaw: at(0.965), dist: 235 },
  ]),
  pano('kitchen', 'penthouse', "Chef's Marble Kitchen", 'Kitchen', `${PH} — Chef's Kitchen`, 0.35, [
    { to: 'ph-foyer', label: 'Walk to the Grand Foyer', yaw: at(0.714), dist: 305, primary: true },
    { to: 'dining', label: 'Walk to the Dining Gallery', yaw: at(0.09), dist: 250 },
  ]),
  pano('primary-suite', 'penthouse', 'Primary Bedroom Suite', 'Primary Suite', `${PH} — Primary Suite`, 0.2, [
    { to: 'terrace', label: 'Step out to the Park Terrace', yaw: at(0.53), dist: 285, primary: true },
    { to: 'spa-bath', label: 'Walk to the Marble Spa Bath', yaw: at(0.64), dist: 235 },
    { to: 'ph-foyer', label: 'Return to the Grand Foyer', yaw: at(0.98), dist: 250 },
  ]),
  pano('spa-bath', 'penthouse', 'Primary Marble Spa Bath', 'Spa Bath', `${PH} — Marble Spa Bath`, -0.15, [
    { to: 'primary-suite', label: 'Return to the Primary Suite', yaw: at(0.362), dist: 232, primary: true },
  ]),
  pano('terrace', 'penthouse', 'Private Central Park Terrace', 'Terrace', `${PH} — Central Park Terrace`, 0.1, [
    { to: 'salon-window', label: 'Walk to the Fireplace & Park View', yaw: at(0.63), dist: 300, primary: true },
    { to: 'salon-center', label: 'Walk to the Living Salon', yaw: at(0.92), dist: 262 },
    { to: 'primary-suite', label: 'Walk to the Primary Suite', yaw: at(0.09), dist: 262 },
  ]),
];

export const NODE_MAP = new Map(NODES.map((n) => [n.id, n]));
