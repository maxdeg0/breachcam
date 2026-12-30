// BREACHCAM level data: "compound_v1" — the original vertical-slice map (kept byte-for-byte in its
// collision layout so the slice smoke test and old replays keep working).
// Coordinates: Y up, metres. Rooms are interior rectangles; walls sit on the boundary lines.
import type { Box, DecorDef, DoorDef, LightDef, MapDef, MatId, NavNode, PropDef, PropKind } from '../map.js';
import { DOOR_H, WAINSCOT_H, WALL_H, WALL_T } from '../mapkit.js';
import type { Vec3 } from '../math.js';

interface Opening {
  c: number; // centre along the wall
  w: number;
  h: number; // opening height (WALL_H = full-height gap, no lintel)
  door?: { open: number; swing: 1 | -1; hinge: 1 | -1 };
}

const boxes: Box[] = [];
const doors: DoorDef[] = [];

function wallX(
  z: number,
  x0: number,
  x1: number,
  mat: MatId,
  matNeg: MatId,
  openings: Opening[] = [],
  wainscot?: MatId,
  wainscotNeg?: MatId,
): void {
  const ops = [...openings].sort((a, b) => a.c - b.c);
  let cur = x0;
  const seg = (a: number, b: number, y0: number, y1: number): void => {
    if (b - a > 1e-4 && y1 - y0 > 1e-4) {
      boxes.push({
        min: [a, y0, z - WALL_T / 2],
        max: [b, y1, z + WALL_T / 2],
        mat,
        matNeg,
        wainscot,
        wainscotNeg,
        collide: true,
      });
    }
  };
  for (const o of ops) {
    const a = o.c - o.w / 2;
    const b = o.c + o.w / 2;
    seg(cur, a, 0, WALL_H);
    if (o.h < WALL_H) seg(a, b, o.h, WALL_H);
    if (o.door) doors.push({ x: o.c, z, y: 0, axis: 'x', width: o.w, height: o.h, ...o.door });
    cur = b;
  }
  seg(cur, x1, 0, WALL_H);
}

function wallZ(
  x: number,
  z0: number,
  z1: number,
  mat: MatId,
  matNeg: MatId,
  openings: Opening[] = [],
  wainscot?: MatId,
  wainscotNeg?: MatId,
): void {
  const ops = [...openings].sort((a, b) => a.c - b.c);
  let cur = z0;
  const seg = (a: number, b: number, y0: number, y1: number): void => {
    if (b - a > 1e-4 && y1 - y0 > 1e-4) {
      boxes.push({
        min: [x - WALL_T / 2, y0, a],
        max: [x + WALL_T / 2, y1, b],
        mat,
        matNeg,
        wainscot,
        wainscotNeg,
        collide: true,
      });
    }
  };
  for (const o of ops) {
    const a = o.c - o.w / 2;
    const b = o.c + o.w / 2;
    seg(cur, a, 0, WALL_H);
    if (o.h < WALL_H) seg(a, b, o.h, WALL_H);
    if (o.door) doors.push({ x, z: o.c, y: 0, axis: 'z', width: o.w, height: o.h, ...o.door });
    cur = b;
  }
  seg(cur, z1, 0, WALL_H);
}

function room(x0: number, z0: number, x1: number, z1: number, floor: MatId, ceil: MatId): void {
  boxes.push({ min: [x0, -0.2, z0], max: [x1, 0, z1], mat: floor, collide: false });
  boxes.push({ min: [x0, WALL_H, z0], max: [x1, WALL_H + 0.2, z1], mat: ceil, collide: false });
}

const door = (c: number, w: number, open: number, swing: 1 | -1, hinge: 1 | -1): Opening => ({
  c,
  w,
  h: DOOR_H,
  door: { open, swing, hinge },
});

// ---------------------------------------------------------------- rooms
room(-2, 2, 2, 14, 'tile', 'plaster'); // entry corridor (tiled)
room(-12, -2, 12, 2, 'boards', 'plaster'); // apartment hallway
room(-1, -8, 1.5, -2, 'boards', 'plaster'); // passage to the warehouse
room(-12, -8, -7, -2, 'tile', 'concrete'); // bathroom
room(-7, -8, -1, -2, 'boards', 'plaster'); // living room
room(1.5, -8, 7, -2, 'boards', 'plaster'); // bedroom
room(7, -8, 12, -2, 'tile', 'plaster'); // kitchen
room(-12, 2, -5, 8, 'concrete', 'concrete'); // utility room
room(5, 2, 12, 8, 'boards', 'plaster'); // office
room(-9, -20, 12, -8, 'concrete', 'concrete'); // warehouse (hostage)

// ---------------------------------------------------------------- walls (mat = +side, matNeg = -side)
// Entry corridor: tiled wainscot on the corridor side.
wallX(14, -2, 2, 'plaster', 'plaster', [], undefined, 'tile');
wallZ(-2, 2, 14, 'plaster', 'plaster', [], 'tile', undefined);
wallZ(2, 2, 14, 'plaster', 'plaster', [], undefined, 'tile');
// Hallway south wall (utility door + office door), hallway is on the -Z side.
wallX(2, -12, -2, 'concrete', 'plaster', [door(-8, 1.0, 1.8, 1, 1)]);
wallX(2, 2, 12, 'plaster', 'plaster', [door(8, 1.0, 1.75, 1, -1)]);
// Hallway north wall: bathroom (tile) | living | bedroom | kitchen.
wallX(-2, -12, -7, 'plaster', 'tile', [door(-9.5, 1.0, 1.7, -1, 1)]);
wallX(-2, -7, -1, 'plaster', 'plaster', [door(-4, 1.1, 1.85, -1, -1)]);
wallX(-2, 1.5, 12, 'plaster', 'plaster', [door(4.25, 1.0, 1.8, -1, 1), door(9.5, 1.0, 1.55, -1, -1)]);
// Warehouse south wall (two doors: passage + kitchen).
wallX(-8, -12, -7, 'tile', 'concrete');
wallX(-8, -7, 12, 'plaster', 'concrete', [door(0.25, 1.3, 1.9, -1, 1), door(9.5, 1.0, 1.8, -1, -1)]);
// Warehouse north / west / east.
wallX(-20, -9, 12, 'concrete', 'concrete');
wallZ(-9, -20, -8, 'concrete', 'concrete');
wallZ(12, -20, -8, 'concrete', 'concrete');
// Outer west / east walls (split so each room sees its own material).
wallZ(-12, -8, -2, 'tile', 'plaster');
wallZ(-12, -2, 2, 'plaster', 'plaster');
wallZ(-12, 2, 8, 'concrete', 'concrete');
wallZ(12, -8, -2, 'plaster', 'plaster');
wallZ(12, -2, 2, 'plaster', 'plaster');
wallZ(12, 2, 8, 'plaster', 'plaster');
// Interior partitions.
wallZ(-7, -8, -2, 'plaster', 'tile');
wallZ(-1, -8, -2, 'plaster', 'plaster');
wallZ(1.5, -8, -2, 'plaster', 'plaster');
wallZ(7, -8, -2, 'plaster', 'plaster');
wallZ(-5, 2, 8, 'concrete', 'concrete');
wallZ(5, 2, 8, 'plaster', 'plaster');
wallX(8, -12, -5, 'concrete', 'concrete');
wallX(8, 5, 12, 'plaster', 'plaster');

// ---------------------------------------------------------------- props (axis-aligned, also colliders)
const P = (kind: PropKind, x: number, z: number, w: number, d: number, h: number, y0 = 0): PropDef => ({
  kind,
  x,
  z,
  w,
  d,
  h,
  y0,
});

const props: PropDef[] = [
  // entry corridor + hallway cover
  P('crate', -1.45, 6.2, 0.8, 0.8, 0.8),
  P('crate', 1.5, 9.4, 0.7, 0.7, 0.6),
  P('crate', -6.0, -1.2, 1.0, 0.8, 1.0),
  P('cabinet', 6.3, 1.55, 1.4, 0.5, 1.0),
  // living room
  P('sofa', -6.45, -5.2, 0.9, 2.1, 0.8),
  P('table', -4.9, -5.2, 0.7, 1.2, 0.42),
  P('cabinet', -4.0, -7.6, 1.8, 0.5, 0.55),
  P('shelf', -1.35, -6.0, 0.4, 1.4, 2.0),
  P('armchair', -5.9, -7.3, 0.8, 0.8, 0.8),
  // bedroom
  P('bed', 5.9, -6.6, 1.7, 2.1, 0.5),
  P('cabinet', 1.9, -6.6, 0.6, 1.6, 2.0),
  P('desk', 6.55, -3.4, 0.7, 1.4, 1.15), // desk + monitor
  // kitchen
  P('counter', 11.55, -5.0, 0.7, 4.4, 0.9),
  P('table', 8.0, -5.0, 1.0, 1.4, 0.75),
  P('cabinet', 7.45, -7.3, 0.7, 0.8, 1.9),
  // bathroom
  P('toilet', -11.4, -7.2, 0.45, 0.6, 0.45),
  P('toilet', -11.4, -5.3, 0.45, 0.6, 0.45),
  P('partition', -10.5, -6.25, 0.06, 1.7, 1.9),
  P('partition', -11.2, -4.4, 1.5, 0.06, 1.9),
  P('sink', -7.4, -4.0, 0.5, 1.2, 0.85),
  // utility room
  P('shelf', -11.6, 5.0, 0.5, 3.0, 2.0),
  P('shelf', -8.5, 7.6, 3.0, 0.5, 2.0),
  P('drum', -5.6, 3.2, 0.6, 0.6, 0.9),
  P('drum', -5.6, 4.1, 0.6, 0.6, 0.9),
  P('drum', -6.0, 7.3, 0.6, 0.6, 0.9),
  P('cabinet', -11.5, 2.6, 0.7, 0.7, 0.9),
  P('crate', -6.3, 5.6, 0.8, 0.8, 0.8),
  // office
  P('desk', 10.6, 5.2, 0.9, 1.8, 1.15), // desk + monitor
  P('chair', 9.6, 5.2, 0.5, 0.5, 0.9),
  P('cabinet', 11.6, 2.8, 0.6, 1.0, 1.3),
  P('cabinet', 11.6, 3.9, 0.6, 1.0, 1.3),
  P('shelf', 5.4, 6.6, 0.5, 2.0, 2.0),
  // warehouse: the central lane (door -> hostage) and every AI nav line stay clear.
  // wooden crates for cover
  P('crate', -1.6, -10.6, 1.0, 1.0, 1.0),
  P('crate', -1.6, -10.6, 0.9, 0.9, 0.9, 1.0),
  P('crate', -2.7, -10.3, 1.0, 1.0, 0.8),
  P('crate', 2.6, -11.0, 1.2, 1.0, 1.0),
  P('crate', -6.5, -11.0, 1.4, 1.4, 1.4),
  P('crate', -7.6, -12.3, 1.0, 1.0, 1.0),
  P('crate', 6.5, -11.8, 1.0, 1.0, 1.0),
  P('crate', 10.8, -13.5, 1.2, 1.2, 1.2),
  P('crate', 10.9, -15.0, 1.0, 1.0, 0.9),
  P('crate', -0.6, -18.7, 1.2, 1.2, 1.2),
  P('crate', 1.0, -19.1, 1.0, 1.0, 1.0),
  P('crate', 2.3, -18.6, 1.0, 1.0, 1.4),
  // two full-scale hero shipping containers
  P('container', -6.2, -17.0, 1.74, 4.4, 2.3),
  P('container', 7.4, -17.9, 4.4, 1.74, 2.3),
  // steel racks along the walls
  P('rack', -5.0, -19.6, 5.0, 0.7, 2.4),
  P('rack', 6.0, -19.6, 5.0, 0.7, 2.4),
  P('rack', -8.6, -13.2, 0.7, 5.0, 2.4),
  // handling equipment
  P('forklift', 4.6, -10.4, 1.2, 2.3, 2.0),
  P('palletjack', -2.4, -12.3, 0.6, 1.5, 1.2),
  P('pallet', -3.8, -9.0, 1.2, 1.0, 0.45),
  P('pallet', 11.2, -9.3, 1.2, 1.0, 0.45),
  // stock
  P('boxstack', -8.3, -9.3, 0.9, 0.8, 1.1),
  P('boxstack', 2.2, -9.2, 0.9, 0.8, 1.1),
  P('ammocrate', -3.95, -10.2, 1.0, 0.7, 0.6),
  P('ammocrate', 3.6, -12.3, 1.0, 0.7, 0.6),
  P('ammocrate', -6.5, -11.0, 1.0, 0.7, 0.6, 1.4),
  P('ammocrate', 10.8, -13.5, 1.0, 0.7, 0.6, 1.2),
  P('ammocrate', -8.4, -17.2, 1.0, 0.7, 0.6),
  P('drum', 11.3, -11.0, 0.6, 0.6, 0.9),
  P('drum', 11.3, -11.75, 0.6, 0.6, 0.9),
  P('drum', 10.55, -11.4, 0.6, 0.6, 0.9),
  P('totes', 11.5, -12.6, 0.6, 0.45, 0.9),
  P('barrier', 6.0, -8.75, 2.0, 0.6, 0.8),
  P('generator', -8.3, -18.9, 1.4, 0.8, 1.1),
  P('workbench', 11.55, -17.6, 0.7, 1.6, 0.95),
  P('sandbags', -2.3, -15.0, 2.2, 0.6, 0.9),
  // hostage chair
  P('chair', 1.0, -16.8, 0.5, 0.5, 0.9),
];

const colliders: Box[] = [
  ...boxes.filter((b) => b.collide),
  ...props.map(
    (p): Box => ({
      min: [p.x - p.w / 2, p.y0 ?? 0, p.z - p.d / 2],
      max: [p.x + p.w / 2, (p.y0 ?? 0) + p.h, p.z + p.d / 2],
      mat: 'wood',
      collide: true,
    }),
  ),
];

// ---------------------------------------------------------------- lights (practical fixtures)
const lights: LightDef[] = [
  { pos: [0, 2.9, 11.5], color: 0xcfe0ff, intensity: 3.2, flicker: 0 },
  { pos: [0, 2.9, 6.5], color: 0xcfe0ff, intensity: 3.2, flicker: 2 },
  { pos: [0.25, 2.9, 0], color: 0xd8e4ff, intensity: 2.8, flicker: 1 },
  { pos: [-8, 2.9, 0], color: 0xffd9a8, intensity: 2.3, flicker: 0 },
  { pos: [8, 2.9, 0], color: 0xd8e4ff, intensity: 2.8, flicker: 2 },
  { pos: [0.25, 2.9, -5], color: 0xd8e4ff, intensity: 2.3, flicker: 2 },
  { pos: [-4, 2.9, -5], color: 0xffc890, intensity: 2.8, flicker: 0 },
  { pos: [4.25, 2.9, -5], color: 0xffc890, intensity: 1.5, flicker: 1 },
  { pos: [9.5, 2.9, -5], color: 0xdfe8ff, intensity: 2.3, flicker: 1 },
  { pos: [-9.5, 2.9, -5], color: 0xcfe8ff, intensity: 1.9, flicker: 2 },
  { pos: [-8.5, 2.9, 5], color: 0xffe2b8, intensity: 1.9, flicker: 0 },
  { pos: [8.5, 2.9, 5], color: 0xffe2b8, intensity: 2.3, flicker: 1 },
  { pos: [1, 2.9, -15.6], color: 0xfff0d0, intensity: 6, flicker: 0 },
  { pos: [-5, 2.9, -12], color: 0xd8e4ff, intensity: 1.9, flicker: 1 },
  { pos: [8, 2.9, -17], color: 0xd8e4ff, intensity: 1.9, flicker: 2 },
];

// ---------------------------------------------------------------- navigation graph (AI waypoints)
const N = (id: number, x: number, z: number, links: number[]): NavNode => ({ id, x, z, y: 0, links });
const nav: NavNode[] = [
  N(0, 0, 12, [1]),
  N(1, 0, 7, [0, 2]),
  N(2, 0, 1, [1, 3, 5, 7, 11, 22]),
  N(3, -8, 0, [2, 4, 9, 24]),
  N(4, -11, 0, [3]),
  N(5, 8, 0, [2, 6, 18, 26]),
  N(6, 11, 0, [5]),
  N(7, -4, -1.5, [2, 8]),
  N(8, -4, -4.5, [7]),
  N(9, -9.5, -1.5, [3, 10]),
  N(10, -9.5, -4.5, [9]),
  N(11, 0.25, -4, [2, 12]),
  N(12, 0.25, -7.2, [11, 13]),
  N(13, 0.25, -9.2, [12, 14]),
  N(14, 0.5, -13, [13, 15, 16, 17]),
  N(15, 1, -15.2, [14]),
  N(16, -5, -14, [14]),
  N(17, 8, -14, [14, 21]),
  N(18, 9.5, -1.5, [5, 19]),
  N(19, 9.5, -4.5, [18, 20]),
  N(20, 9.5, -7.2, [19, 21]),
  N(21, 9.5, -9.5, [20, 17]),
  N(22, 4.25, -1.5, [2, 23]),
  N(23, 4.25, -4.5, [22]),
  N(24, -8, 1.5, [3, 25]),
  N(25, -8.5, 5, [24]),
  N(26, 8, 1.5, [5, 27]),
  N(27, 8.5, 5, [26]),
];

const COMPOUND_V1_BASE: Omit<MapDef, 'title' | 'description' | 'theme' | 'extraction' | 'decor'> = {
  name: 'compound_v1',
  boxes,
  colliders,
  doors,
  props,
  // Both spawns look straight down the tiled corridor, through the hallway and the
  // passage to the warehouse door: one long sightline shared by every operator.
  spawns: [
    { pos: [-0.9, 0, 12.6], yaw: 0 },
    { pos: [0.9, 0, 12.6], yaw: 0 },
    { pos: [-0.9, 0, 13.4], yaw: 0 },
    { pos: [0.9, 0, 13.4], yaw: 0 },
  ],
  enemies: [
    { pos: [0.5, 0, -13], yaw: Math.PI, patrol: [14, 16, 14, 15] },
    { pos: [8, 0, -14], yaw: Math.PI, patrol: [17, 21, 17, 14] },
    { pos: [-4, 0, -4.5], yaw: 0, patrol: [8, 7] },
    { pos: [1.8, 0, -17.2], yaw: Math.PI, patrol: [15, 14] },
    { pos: [7, 0, 0], yaw: -Math.PI / 2, patrol: [5, 6] },
    { pos: [9.5, 0, -4.5], yaw: Math.PI, patrol: [19, 18] },
    { pos: [-8.5, 0, 5], yaw: 0, patrol: [25, 24] },
    { pos: [8.5, 0, 5], yaw: 0, patrol: [27, 26] },
  ],
  hostage: { pos: [1, 0, -16.8], yaw: Math.PI },
  lights,
  nav,
  bounds: { minX: -12.4, maxX: 12.4, minZ: -20.4, maxZ: 14.4 },
};

// ---------------------------------------------------------------- dressing that used to live in the renderer
const ROOF = 5.6;
const vbox = (min: Vec3, max: Vec3, mat: MatId, skip?: string): DecorDef => ({ kind: 'vboxes', boxes: [{ min, max, mat, ...(skip ? { skip } : {}) }] });
const decor: DecorDef[] = [
  { kind: 'finish', x0: -7, z0: -8, x1: -1, z1: -2, floor: 'carpet' }, // living room
  { kind: 'finish', x0: 1.5, z0: -8, x1: 7, z1: -2, floor: 'carpet' }, // bedroom
  { kind: 'finish', x0: 5, z0: 2, x1: 12, z1: 8, floor: 'carpet' }, // office
  { kind: 'finish', x0: -9, z0: -20, x1: 12, z1: -8, ceil: 'corrugated' }, // warehouse roof sheets
  // ceiling conduits / pipes: [x0, z0, x1, z1, y, radius]
  ...(
    [
      [1.72, 2.3, 1.72, 13.7, 2.84, 0.028],
      [-1.78, 2.3, -1.78, 13.7, 2.88, 0.018],
      [-1.62, 2.3, -1.62, 13.7, 2.9, 0.012],
      [-11.7, 1.72, 11.7, 1.72, 2.84, 0.028],
      [-11.7, -1.75, 11.7, -1.75, 2.88, 0.02],
      [-0.82, -2.2, -0.82, -7.8, 2.86, 0.022],
      [-8.6, -8.4, -8.6, -19.6, 2.7, 0.045],
      [11.6, -8.4, 11.6, -19.6, 2.75, 0.03],
      [-11.6, 2.4, -11.6, 7.6, 2.7, 0.035],
    ] as [number, number, number, number, number, number][]
  ).map(([x0, z0, x1, z1, y, r]) => ({ kind: 'pipe' as const, x0, z0, x1, z1, y, r })),
  // roof pipes under the warehouse roof
  ...([-17, -12, -16] as const).map((z, i) => ({ kind: 'pipe' as const, x0: -8.8, z0: z, x1: 12.8, z1: z, y: ROOF - 0.6, r: i === 1 ? 0.035 : 0.05, hang: ROOF })),
  // cartons stacked on top of the warehouse crates: [x, y, z]
  ...(
    [
      [2.95, 1.0, -10.75],
      [6.5, 1.0, -11.8],
      [-7.6, 1.0, -12.3],
      [10.9, 0.9, -15.0],
      [-0.6, 1.2, -18.7],
      [1.0, 1.0, -19.1],
      [2.3, 1.4, -18.6],
    ] as [number, number, number][]
  ).map(([x, y, z]) => ({ kind: 'carton' as const, x, y, z })),
  // cardboard boxes / debris tucked against walls (inside the 0.35 m the player cannot walk into)
  ...(
    [
      [1.7, 4.0],
      [1.68, 4.5],
      [-1.7, 10.2],
      [-10.5, 1.72],
      [-10.95, 1.68],
      [10.2, -1.7],
      [3.0, 1.72],
      [-1.32, -2.55],
      [-6.6, -2.5],
      [-2.2, -7.68],
      [2.0, -2.5],
      [6.6, -7.6],
      [3.0, -7.68],
      [11.5, -2.6],
      [7.4, -2.5],
      [-5.42, 6.6],
      [-9.5, 7.58],
      [-11.6, 7.5],
      [5.42, 2.5],
      [8.0, 7.58],
      [11.6, 7.4],
      [-8.6, -9.0],
      [-8.58, -9.6],
      [11.5, -9.2],
      [4.0, -19.45],
      [-1.5, -19.45],
      [3.2, -8.5],
      [-3.5, -8.5],
    ] as [number, number][]
  ).map(([x, z]) => ({ kind: 'clutter' as const, x, z })),
  // small ammo boxes left on furniture and crates: [x, y, z, yaw]
  ...(
    [
      [-4.9, 0.42, -5.2, 0.4], // coffee table
      [8.0, 0.75, -5.0, 1.2], // kitchen table
      [11.55, 0.9, -4.2, 1.57], // kitchen counter
      [-4.0, 0.55, -7.6, 0], // tv stand
      [-1.6, 1.9, -10.6, 1.1], // on the stacked warehouse crate
    ] as [number, number, number, number][]
  ).map(([x, y, z, rot]) => ({ kind: 'ammo' as const, x, y, z, rot })),
  // warm practical lamps in the side rooms: [x, y, z, colour, candela]
  ...(
    [
      [-6.85, 1.75, -5.2, 0xffd2a6, 1.6], // living room sconce over the sofa
      [6.55, 0.95, -3.4, 0xffcc9a, 1.2], // bedroom desk lamp
      [11.85, 1.9, -3.0, 0xffdcb8, 1.3], // kitchen wall lamp
      [10.6, 0.95, 5.6, 0xffd2a6, 1.4], // office desk lamp
      [-5.15, 2.0, 6.0, 0xffe0c0, 1.2], // utility work light
      [-7.15, 1.9, -4.0, 0xd8ecff, 1.2], // bathroom mirror lamp
    ] as [number, number, number, number, number][]
  ).map(([x, y, z, color, intensity]) => ({ kind: 'accent' as const, pos: [x, y, z] as Vec3, color, intensity })),
  // warehouse: tall visual shell (the collision walls stop at 3 m), cladding, posts, roof beams
  vbox([-9.2, 3, -20.2], [12.2, ROOF, -19.8], 'cladding', 'top,bottom'),
  vbox([-9.2, 3, -8.2], [12.2, ROOF, -7.8], 'cladding', 'top,bottom'),
  vbox([-9.2, 3, -20.2], [-8.8, ROOF, -7.8], 'cladding', 'top,bottom'),
  vbox([11.8, 3, -20.2], [12.2, ROOF, -7.8], 'cladding', 'top,bottom'),
  vbox([-9.2, ROOF, -20.2], [12.2, ROOF + 0.2, -7.8], 'roof', 'top'),
  vbox([-8.8, 0, -19.875], [11.8, 2.6, -19.845], 'cladding'),
  vbox([-8.875, 0, -19.6], [-8.845, 2.6, -8.4], 'cladding'),
  ...Array.from({ length: 7 }, (_, i): DecorDef => {
    const x = -8.6 + i * 3.35;
    return {
      kind: 'vboxes',
      boxes: [
        { min: [x - 0.045, 0, -19.825], max: [x + 0.045, ROOF, -19.735], mat: 'metal' }, // wall post
        { min: [x - 0.07, ROOF - 0.36, -20.1], max: [x + 0.07, ROOF - 0.04, -7.9], mat: 'metal' }, // roof beam
      ],
    };
  }),
  vbox([-8.7, 2.81, -14.03], [11.7, 2.87, -13.97], 'metal'), // tie rod
  { kind: 'haze', x: 1.5, z: -14, w: 21, d: 12, ys: [1.3, 2.4, 3.8], color: 0x3a4038 },
];

// The three warehouse fixtures (plus two more overhead lamps so the far bays get their own pools) are
// high-bay lamps: they hang from the tall roof on rods and throw a soft cone of light through the haze.
const allLights: LightDef[] = [
  ...COMPOUND_V1_BASE.lights.map((l) => (l.pos[2] < -8 ? { ...l, kind: 'highbay' as const, hang: ROOF } : l)),
  { pos: [-5, 2.9, -17.2], color: 0xe6ede8, intensity: 4, flicker: 1, kind: 'highbay', hang: ROOF },
  { pos: [8, 2.9, -11.4], color: 0xe6ede8, intensity: 4, flicker: 2, kind: 'highbay', hang: ROOF },
];

export const COMPOUND_V1: MapDef = {
  ...COMPOUND_V1_BASE,
  lights: allLights,
  title: 'Original Slice',
  description: 'Tiled corridor, apartment hallway and warehouse. The map the game shipped with.',
  theme: { sky: false, fog: 0.042, fogColor: 0x000000, ambient: 0.012, ambientColor: 0x8a98a8, env: 0.3, far: 70, exposure: 1 },
  extraction: [],
  decor,
};
