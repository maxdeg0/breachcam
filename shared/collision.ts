// Collision + ray queries against the map's axis-aligned boxes. Shared by client (movement,
// decals) and server (movement validation, AI line of sight, hitscan).
import type { Box } from './map.js';
import type { Vec3 } from './math.js';

/**
 * Push a vertical cylinder (circle in XZ) out of every collider it overlaps.
 * Mutates and returns `p` ([x, z]). `y0..y1` is the vertical span of the mover.
 */
export function resolveCircle(p: { x: number; z: number }, radius: number, y0: number, y1: number, boxes: Box[]): void {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!;
      if (b.max[1] <= y0 || b.min[1] >= y1) continue;
      const cx = p.x < b.min[0] ? b.min[0] : p.x > b.max[0] ? b.max[0] : p.x;
      const cz = p.z < b.min[2] ? b.min[2] : p.z > b.max[2] ? b.max[2] : p.z;
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        p.x += (dx / d) * push;
        p.z += (dz / d) * push;
      } else {
        // Centre is inside the box: leave through the nearest face.
        const l = p.x - b.min[0];
        const r = b.max[0] - p.x;
        const n = p.z - b.min[2];
        const f = b.max[2] - p.z;
        const m = Math.min(l, r, n, f);
        if (m === l) p.x = b.min[0] - radius;
        else if (m === r) p.x = b.max[0] + radius;
        else if (m === n) p.z = b.min[2] - radius;
        else p.z = b.max[2] + radius;
      }
      moved = true;
    }
    if (!moved) break;
  }
}

export interface RayHit {
  t: number;
  /** Surface normal at the hit (axis-aligned). */
  n: Vec3;
  box: number;
}

/** Nearest ray/box intersection (slab test). `d` must be normalised. Returns null if none within maxT. */
export function raycastBoxes(o: Vec3, d: Vec3, boxes: Box[], maxT: number): RayHit | null {
  let best: RayHit | null = null;
  let bestT = maxT;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    let tmin = 0;
    let tmax = bestT;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let miss = false;
    for (let a = 0; a < 3; a++) {
      const oa = o[a]!;
      const da = d[a]!;
      if (Math.abs(da) < 1e-9) {
        if (oa < b.min[a]! || oa > b.max[a]!) {
          miss = true;
          break;
        }
        continue;
      }
      const inv = 1 / da;
      let t1 = (b.min[a]! - oa) * inv;
      let t2 = (b.max[a]! - oa) * inv;
      let sign = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        sign = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        nx = a === 0 ? sign : 0;
        ny = a === 1 ? sign : 0;
        nz = a === 2 ? sign : 0;
      }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) {
        miss = true;
        break;
      }
    }
    if (miss || tmin <= 0 || tmin >= bestT) continue;
    bestT = tmin;
    best = { t: tmin, n: [nx, ny, nz], box: i };
  }
  return best;
}

/** True if the straight segment a→b is blocked by any box. */
export function segmentBlocked(a: Vec3, b: Vec3, boxes: Box[]): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return false;
  return raycastBoxes(a, [dx / len, dy / len, dz / len], boxes, len) !== null;
}

// ---------------------------------------------------------------- hit zones
export const HIT_HEAD = 0;
export const HIT_TORSO = 1;
export const HIT_LEGS = 2;

/**
 * Ray vs. a standing humanoid centred at (x, z) facing `yaw`. Returns the nearest hit zone
 * and distance, or null. `heightScale` shrinks the figure (crouching player).
 */
export function rayHumanoid(o: Vec3, d: Vec3, x: number, z: number, yaw: number, maxT: number, scale = 1): { zone: number; t: number } | null {
  // Head: sphere.
  const hy = 1.62 * scale;
  const hr = 0.15;
  let best: { zone: number; t: number } | null = null;
  {
    const ox = o[0] - x;
    const oy = o[1] - hy;
    const oz = o[2] - z;
    const b = ox * d[0] + oy * d[1] + oz * d[2];
    const c = ox * ox + oy * oy + oz * oz - hr * hr;
    const disc = b * b - c;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > 0 && t < maxT) best = { zone: HIT_HEAD, t };
    }
  }
  // Torso + legs: oriented boxes (rotated by yaw around Y).
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const toLocal = (v: Vec3): Vec3 => [v[0] * cy - v[2] * sy, v[1], v[0] * sy + v[2] * cy];
  const ol = toLocal([o[0] - x, o[1], o[2] - z]);
  const dl = toLocal(d);
  const zoneBox = (min: Vec3, max: Vec3, zone: number): void => {
    let tmin = 0;
    let tmax = best ? best.t : maxT;
    for (let a = 0; a < 3; a++) {
      const oa = ol[a]!;
      const da = dl[a]!;
      if (Math.abs(da) < 1e-9) {
        if (oa < min[a]! || oa > max[a]!) return;
        continue;
      }
      let t1 = (min[a]! - oa) / da;
      let t2 = (max[a]! - oa) / da;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return;
    }
    if (tmin > 0) best = { zone, t: tmin };
  };
  zoneBox([-0.26, 0.9 * scale, -0.17], [0.26, 1.5 * scale, 0.17], HIT_TORSO);
  zoneBox([-0.2, 0, -0.15], [0.2, 0.9 * scale, 0.15], HIT_LEGS);
  return best;
}
