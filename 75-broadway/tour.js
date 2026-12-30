// Camera glide and lighting schedule. yaw is degrees left of plan-up; f is focal length over
// frame width (landscape) or height (portrait); hor is the horizon position down the frame.
import { clamp, smooth } from './lib.js';
export const DURATION = 20;
const LAND = [[-.35, .4, 3.2, 21.4, .66, .56], [.3, -1.9, 3.28, 22.2, .66, .56]]; // x, z, eye, yaw, f, hor
const PORT = [[.5, -.9, 3.5, 40.2, 1.14, .505], [2.9, -6.8, 3.6, 16.8, 1.0, .575]];
const path = ([a, b], k) => a.map((v, i) => v + (b[i] - v) * k);
// long eased glide: gentle start, steady middle, gentle stop
const ease = u => { const a = .22, v = 1 / (1 - a); return u < a ? v * u * u / (2 * a) : u > 1 - a ? 1 - v * (1 - u) ** 2 / (2 * a) : v * (u - a / 2); };
export function poseAt(t, portrait) { const [x, z, y, yaw, f, hor] = path(portrait ? PORT : LAND, ease(clamp(t / DURATION))); return { x, z, y, yaw, f, hor, portrait }; }
export const lightAt = t => t < 5 ? 0 : t < 9.5 ? smooth(5, 9.5, t) : t < 12 ? 1 : t < 16.5 ? 1 + smooth(12, 16.5, t) : 2;
