// Cinematic backdrop for the main menu: where the operator stands and the dolly the camera follows.
// One entry per map (keys are map ids). `npm run test:slice` checks every shot against the map's
// colliders (free space, clear dolly line, clear view of the operator); the client trusts them.
import type { Vec3 } from './math.js';

export interface MenuShot {
  /** Feet of the operator standing in the scene. */
  op: Vec3;
  /** Extra turn on top of "facing the camera" (rad). */
  turn: number;
  /** Start / end of the slow dolly (camera position). */
  from: Vec3;
  to: Vec3;
}

export const MENU_SHOTS: Record<string, MenuShot> = {
  safehouse: { op: [0.6, 0, 10.2], turn: 0.35, from: [-1.7, 1.45, 13.0], to: [0.3, 1.3, 12.8] },
  warehouse: { op: [-7.8, 0, 23.4], turn: 0.35, from: [-10.0, 1.45, 26.4], to: [-8.2, 1.3, 26.3] },
  compound: { op: [0.8, 0, 20.4], turn: 0.35, from: [-1.6, 1.45, 23.6], to: [0.3, 1.3, 23.5] },
  compound_v1: { op: [0.4, 0, 10.4], turn: 0.35, from: [-0.9, 1.45, 13.4], to: [0.5, 1.3, 13.3] },
};
