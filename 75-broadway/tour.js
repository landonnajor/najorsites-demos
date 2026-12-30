// Camera glide and lighting schedule. yaw is degrees left of plan-up; f is focal length over
// frame width (landscape) or height (portrait); hor is the horizon position down the frame.
import { clamp, smooth } from './lib.js';
export const DURATION = 20;
const LAND = [[-.35, .4, 3.2, 21.4, .66, .56], [.3, -1.9, 3.28, 22.2, .66, .56]]; // x, z, eye, yaw, f, hor
// Portrait: a gentle arc toward the seating that holds the column near the right third throughout.
// Fourth value is where the column sits across the frame (0 left, 1 right).
const PORT = [[.5, -.9, 3.5, .82, 1.14, .505], [-.6, -3.1, 3.55], [-2.4, -4.6, 3.6, .74, 1.06, .545]];
const COL = [-13.24, -23.5], DEG = Math.PI / 180;
const path = ([a, b], k) => a.map((v, i) => v + (b[i] - v) * k);
// long eased glide: gentle start, steady middle, gentle stop
const ease = u => { const a = .22, v = 1 / (1 - a); return u < a ? v * u * u / (2 * a) : u > 1 - a ? 1 - v * (1 - u) ** 2 / (2 * a) : v * (u - a / 2); };
export function poseAt(t, portrait) {
  const k = ease(clamp(t / DURATION));
  if (!portrait) { const [x, z, y, yaw, f, hor] = path(LAND, k); return { x, z, y, yaw, f, hor, portrait }; }
  const [A, M, B] = PORT, q = i => (1 - k) ** 2 * A[i] + 2 * k * (1 - k) * M[i] + k * k * B[i], l = i => A[i] + (B[i] - A[i]) * k;
  const x = q(0), z = q(1), f = l(4), az = Math.atan2(-(COL[0] - x), -(COL[1] - z));
  const yaw = (az + Math.atan((l(3) - .5) * (9 / 16) / f)) / DEG;
  return { x, z, y: q(2), yaw, f, hor: l(5), portrait };
}
export const lightAt = t => t < 5 ? 0 : t < 9.5 ? smooth(5, 9.5, t) : t < 12 ? 1 : t < 16.5 ? 1 + smooth(12, 16.5, t) : 2;
