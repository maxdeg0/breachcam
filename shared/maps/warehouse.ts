// WAREHOUSE — a large open industrial hall at night.
// Container lanes and rack aisles on the floor, three loading bays on the south wall, glass-fronted
// offices along the east wall (the hostage is in the north one) and a steel catwalk that runs the
// length of the north wall, down the west wall and across the office roof, reached by three stairs.
import { MapBuilder, door, gap, window, type StairOpts } from '../mapkit.js';

const CAT = 3.2; // catwalk / office-roof level
const ROOF = 9.0; // underside of the hall roof
const COOL = 0xcfe0ff;
const MOON = 0x9fb8ff;

const B = new MapBuilder('warehouse', 'Warehouse', 'Open industrial hall: container lanes, rack aisles, glass offices, catwalk over it all.', {
  sky: true,
  fog: 0.022,
  fogColor: 0x05070a,
  ambient: 0.04,
  ambientColor: 0x8090a8,
  moon: { dir: [-0.5, 0.68, 0.53], color: MOON, intensity: 2.6 },
  env: 0.3,
  far: 120,
  exposure: 1.05,
});

// ------------------------------------------------------------------ ground, yard, roof
B.slab(-24, -16.2, 24, 28, 0, 0.2, 'asphalt', 'concrete', [[-20.2, -16.2, 20.2, 16.2]], 'floor'); // yard + west alley
B.slab(-20.2, -16.2, 20.2, 16.2, 0, 0.2, 'concrete', 'concrete', [], 'floor'); // hall floor
B.slab(-20.2, -16.2, 20.2, 16.2, ROOF + 0.25, 0.25, 'roof', 'cladding', [[-9, 5, -6, 8], [5, -3, 8, 0]], 'roof'); // roof with two skylights
B.mapBounds = { minX: -23.6, maxX: 23.6, minZ: -15.8, maxZ: 27.6 };

// ------------------------------------------------------------------ hall shell (9 m walls, cladding)
const HALL = { h: ROOF, t: 0.4, mat: 'cladding' } as const;
B.wallX(16, -20.2, 20.2, { ...HALL, openings: [gap(-12, 4.5, 4.2), door(4, 1.0, 1.7, -1, 1), gap(12, 4.5, 4.2), window(-6, 3, 5.6, 1.4), window(6, 3, 5.6, 1.4)] });
B.wallX(-16, -20.2, 20.2, { ...HALL });
B.wallZ(-20, -15.8, 15.8, { ...HALL, openings: [door(-10, 1.0, 1.8, 1, -1), window(-6, 3, 5.6, 1.4), window(8, 3, 5.6, 1.4)] });
B.wallZ(20, -15.8, 15.8, { ...HALL });
// closed roller door in bay 2 (visual), hazard-striped threshold
B.vbox([-2.25, 0, 15.9], [2.25, 4.2, 16.0], 'corrugated');
// yard perimeter
B.wallX(28, -24, 24, { h: 3, t: 0.3, mat: 'concrete', cap: true });
B.wallZ(-24, -16.2, 28, { h: 3, t: 0.3, mat: 'concrete', cap: true });
B.wallZ(24, 16.2, 28, { h: 3, t: 0.3, mat: 'concrete', cap: true });
B.wallX(-16.2, -24, -20.2, { h: 3, t: 0.3, mat: 'concrete', cap: true });

// ------------------------------------------------------------------ offices (east wall, glass front)
B.wallZ(14, -7.9, -0.1, { mat: 'plaster', matNeg: 'concrete', openings: [window(-6.2, 2.6, 0.9, 1.5), door(-3.8, 1.0, 1.7, 1, -1), window(-1.6, 2.2, 0.9, 1.5)] });
B.wallZ(14, 0.1, 7.9, { mat: 'plaster', matNeg: 'concrete', openings: [window(1.6, 2.2, 0.9, 1.5), door(3.8, 1.0, 1.7, 1, 1), window(6.2, 2.6, 0.9, 1.5)] });
B.wallX(-8, 14.1, 19.8, { mat: 'plaster', matNeg: 'concrete' });
B.wallX(8, 14.1, 19.8, { mat: 'plaster', matNeg: 'concrete' });
B.wallX(0, 14.1, 19.8, { mat: 'plaster', openings: [door(17, 1.0, 1.6, 1, -1)] }); // the two offices connect
B.slab(13.9, -8, 19.8, 8, CAT, 0.2, 'concrete', 'ceil', [], 'slab'); // office roof = part of the catwalk level
for (const z of [-5.2, 3.2]) {
  B.box([16.2, CAT, z], [18.2, CAT + 0.25, z + 2], 'concrete', { tag: 'block' }); // skylight curb
  B.decor.push({ kind: 'skylight', x0: 16.2, z0: z, x1: 18.2, z1: z + 2, y: CAT + 0.25 });
}

// ------------------------------------------------------------------ catwalk (grating on steel)
B.slab(-19.8, -15.8, 19.8, -14, CAT, 0.12, 'grate', 'grate', [], 'slab'); // north wall
B.slab(-19.8, -14, -18, 4, CAT, 0.12, 'grate', 'grate', [], 'slab'); // west wall
B.slab(18, -14, 19.8, -8, CAT, 0.12, 'grate', 'grate', [], 'slab'); // link to the office roof
const post = (x: number, z: number): void => {
  B.box([x - 0.1, 0, z - 0.1], [x + 0.1, CAT - 0.12, z + 0.1], 'metal', { tag: 'block' });
};
for (const x of [-15, -9, -3, 3, 9, 15]) post(x, -14.1);
for (const z of [-8, -2, 3.9]) post(-18.1, z);
post(18.1, -11);
// stairs: open steel treads
const S1: StairOpts = { x0: -14.8, z0: -14, x1: -10, z1: -12.8, dir: 'x-', y0: 0, y1: CAT, steps: 16, solid: false, mat: 'grate' }; // along the north wall
const S2: StairOpts = { x0: -18, z0: 1.7, x1: -16.8, z1: 6.5, dir: 'z-', y0: 0, y1: CAT, steps: 16, solid: false, mat: 'grate' }; // along the west catwalk
const S3: StairOpts = { x0: 9, z0: 8, x1: 13.8, z1: 9.2, dir: 'x+', y0: 0, y1: CAT, steps: 16, solid: false, mat: 'grate' }; // up to the office roof
for (const s of [S1, S2, S3]) {
  B.stairs(s);
  B.stairRails(s);
}
B.slab(-16.4, -14, -14.8, -12.8, CAT, 0.12, 'grate', 'grate', [], 'slab'); // S1 landing
B.slab(-18, 0.1, -16.8, 1.7, CAT, 0.12, 'grate', 'grate', [], 'slab'); // S2 landing
B.slab(13.8, 8, 15.4, 9.2, CAT, 0.12, 'grate', 'grate', [], 'slab'); // S3 landing
// railings (gaps where the stairs and landings join)
B.rail(-18, -14, -16.4, -14, CAT);
B.rail(-14.8, -14, 18, -14, CAT);
B.rail(-16.4, -12.8, -14.8, -12.8, CAT);
B.rail(-16.4, -14, -16.4, -12.8, CAT);
B.rail(-18, -14, -18, 0.1, CAT);
B.rail(-18, 1.7, -18, 4, CAT);
B.rail(-19.8, 4, -18, 4, CAT);
B.rail(-18, 0.1, -16.8, 0.1, CAT);
B.rail(-16.8, 0.1, -16.8, 1.7, CAT);
B.rail(18, -14, 18, -8, CAT);
B.rail(14, -8, 18, -8, CAT);
B.rail(14, -8, 14, 8, CAT);
B.rail(15.4, 8, 19.8, 8, CAT);
B.rail(13.8, 9.2, 15.4, 9.2, CAT);
B.rail(15.4, 8, 15.4, 9.2, CAT);

// ------------------------------------------------------------------ container lanes
const C = (x: number, z: number, alongX = false, y0 = 0, color?: number): void => {
  B.prop('container', x, z, alongX ? 4.4 : 1.74, alongX ? 1.74 : 4.4, 2.3, y0, color ? { color } : {});
};
C(-13, -9.4);
C(-13, -3);
C(-13, 3.4);
C(-9, -9.4);
C(-9, -9.4, false, 2.3);
C(-9, -3);
C(-9, 3.4);
C(-5, -9.4);
C(-5, -3, false, 0, 0x2a4a6a);
C(-3.5, 9.5, true);
C(2.5, 9.5, true, 0, 0x2a4a6a);
// ------------------------------------------------------------------ rack aisles
for (const z of [-11.5, -8.2, -4.9]) B.prop('rack', 4, z, 9, 0.9, 4.2);
// ------------------------------------------------------------------ floor stock
B.prop('forklift', 1.5, 4.5, 1.2, 2.3, 2.0);
B.prop('forklift', 11, -11, 1.2, 2.3, 2.0);
B.prop('pallet', -1.5, 1.0, 1.2, 1.0, 0.45);
B.prop('pallet', -1.5, 1.0, 1.1, 0.9, 0.4, 0.45);
B.prop('boxstack', -1.5, 2.6, 0.9, 0.8, 1.1);
B.prop('ammocrate', 4.5, 1.5, 1.0, 0.7, 0.6);
B.prop('barrier', 9.5, 4.5, 2.0, 0.6, 0.8);
B.prop('barrier', -15.5, 11.5, 2.0, 0.6, 0.8);
B.prop('generator', 12.5, -13.5, 1.4, 0.8, 1.1);
B.prop('drum', 13.2, 12.6, 0.6, 0.6, 0.9);
B.prop('drum', 13.9, 12.6, 0.6, 0.6, 0.9);
B.prop('drum', 13.5, 13.3, 0.6, 0.6, 0.9);
B.prop('totes', -16.8, 12.8, 0.6, 0.45, 0.9);
B.prop('boxstack', -17.2, -12.4, 0.9, 0.8, 1.1);
B.prop('crate', -19.2, 13.8, 1.0, 1.0, 1.0);
B.prop('crate', -19.2, 13.8, 0.9, 0.9, 0.9, 1.0);
B.prop('workbench', -19.4, 10.5, 0.7, 1.6, 0.95);
B.prop('lathe', -19.45, 8.3, 0.64, 2.0, 1.0); // machine shop corner, beside the workbench
B.prop('palletjack', 8.2, 12.8, 0.6, 1.5, 1.2);
B.prop('sandbags', 0, -1.6, 2.2, 0.6, 0.9);
// ------------------------------------------------------------------ offices
B.prop('desk', 18.9, -3.0, 0.9, 1.8, 1.15);
B.prop('chair', 17.9, -3.0, 0.5, 0.5, 0.9);
B.prop('cabinet', 15.1, -7.5, 1.4, 0.5, 0.9);
B.prop('shelf', 19.5, -6.6, 0.45, 1.6, 2.0);
B.prop('chair', 17.5, -5.6, 0.5, 0.5, 0.9); // hostage
B.prop('desk', 18.9, 3.0, 0.9, 1.8, 1.15);
B.prop('chair', 17.9, 3.0, 0.5, 0.5, 0.9);
B.prop('shelf', 19.5, 6.6, 0.45, 1.6, 2.0);
B.prop('cabinet', 15.1, 7.5, 1.4, 0.5, 0.9);
B.prop('serverrack', 19.3, 0.7, 0.7, 0.7, 2.0);
// ------------------------------------------------------------------ yard + alley
B.prop('truck', 0, 20.6, 2.5, 7.4, 3.2, 0, { color: 0x3a4046 });
B.prop('van', 8.5, 24.5, 4.8, 2.0, 2.1, 0, { color: 0x5a5f58 });
B.prop('barrier', -7.2, 20.5, 2.0, 0.6, 0.8);
B.prop('barrier', -16.5, 21, 0.6, 2.0, 0.8);
B.prop('pallet', -15.5, 24.5, 1.2, 1.0, 0.45);
B.prop('crate', -13.5, 26.2, 1.0, 1.0, 1.0);
B.prop('crate', -14.6, 26.3, 0.9, 0.9, 0.8);
B.prop('drum', 16.5, 18, 0.6, 0.6, 0.9);
B.prop('drum', 17.2, 18.1, 0.6, 0.6, 0.9);
B.prop('dumpster', 21.5, 19.5, 2.0, 1.2, 1.3, 0, { color: 0x2f4a3a });
B.prop('forklift', -20.9, 13, 1.2, 2.3, 2.0);
B.prop('crate', -22.8, -6, 1.0, 1.0, 1.0);
B.prop('drum', -22.9, -13.5, 0.6, 0.6, 0.9);
B.prop('tires', -21, -14.6, 0.8, 0.8, 0.7);

// ------------------------------------------------------------------ lights
for (const x of [-14, -5, 4, 12]) {
  for (const z of [-10, 0, 10]) B.light(x, 7.4, z, COOL, 46, (x + z) % 7 === 0 ? 1 : (x * z) % 5 === 0 ? 2 : 0, { kind: 'highbay', hang: ROOF });
}
B.light(17, 2.9, -4, 0xe6eeff, 2.6); // office 1
B.light(17, 2.9, 4, 0xe6eeff, 2.6, 1); // office 2
B.light(-12, 4.8, 16.7, COOL, 9, 0, { kind: 'bulb' }); // dock lights
B.light(0, 4.8, 16.7, COOL, 9, 2, { kind: 'bulb' });
B.light(12, 4.8, 16.7, COOL, 9, 0, { kind: 'bulb' });
B.light(-22.5, 4.2, -10, 0xffb060, 7, 0, { kind: 'bulb' }); // alley door lamp
B.light(-18, 6.4, 26.6, 0xffb060, 34, 0, { kind: 'street', dir: [0.6, -0.8] });
B.light(18, 6.4, 26.6, 0xffb060, 34, 1, { kind: 'street', dir: [-0.6, -0.8] });
B.decor.push(
  { kind: 'accent', pos: [18.9, 1.0, -2.4], color: 0xffd2a6, intensity: 1.3 },
  { kind: 'accent', pos: [18.9, 1.0, 3.6], color: 0xffd2a6, intensity: 1.3 },
  { kind: 'finish', x0: 14.1, z0: -7.9, x1: 19.8, z1: -0.1, y0: -0.5, y1: 0.5, floor: 'carpet' },
  { kind: 'finish', x0: 14.1, z0: 0.1, x1: 19.8, z1: 7.9, y0: -0.5, y1: 0.5, floor: 'carpet' },
  { kind: 'sign', text: 'BAY 1', x: -12, y: 4.9, z: 16.21, axis: 'x', face: 1, w: 1.6, h: 0.5 },
  { kind: 'sign', text: 'BAY 2', x: 0, y: 4.9, z: 16.21, axis: 'x', face: 1, w: 1.6, h: 0.5 },
  { kind: 'sign', text: 'BAY 3', x: 12, y: 4.9, z: 16.21, axis: 'x', face: 1, w: 1.6, h: 0.5 },
  { kind: 'sign', text: 'OFFICE', x: 13.89, y: 2.6, z: -3.8, axis: 'z', face: -1, w: 1.0, h: 0.3 },
  { kind: 'sign', text: 'OFFICE', x: 13.89, y: 2.6, z: 3.8, axis: 'z', face: -1, w: 1.0, h: 0.3 },
  { kind: 'stripe', x0: -14.25, z0: 15.2, x1: -9.75, z1: 16.8, y: 0 },
  { kind: 'stripe', x0: 9.75, z0: 15.2, x1: 14.25, z1: 16.8, y: 0 },
  { kind: 'stripe', x0: -16.8, z0: -12, x1: -16.6, z1: 15, y: 0, color: 0xc8a020 },
  { kind: 'stripe', x0: -4.1, z0: -12, x1: -3.9, z1: 8, y: 0, color: 0xc8a020 },
  { kind: 'stripe', x0: -0.6, z0: -12, x1: -0.4, z1: -2, y: 0, color: 0xc8a020 },
  { kind: 'pipe', x0: -19.5, z0: -13.6, x1: 19.5, z1: -13.6, y: 8.3, r: 0.07, hang: ROOF },
  { kind: 'pipe', x0: -19.5, z0: 6, x1: 19.5, z1: 6, y: 8.4, r: 0.05, hang: ROOF },
  { kind: 'pipe', x0: 12.5, z0: -15.5, x1: 12.5, z1: 15.5, y: 8.2, r: 0.06, hang: ROOF },
  { kind: 'clutter', x: -19.2, z: 6.6 },
  { kind: 'clutter', x: 13.3, z: -9.5 },
  { kind: 'clutter', x: 13.2, z: 9.9 },
  { kind: 'clutter', x: 9.3, z: -15.2 },
  { kind: 'clutter', x: -4.4, z: -13.2 },
  { kind: 'clutter', x: 19.3, z: 12.5 },
  { kind: 'clutter', x: 19.3, z: -13 },
  { kind: 'clutter', x: 14.6, z: -0.6 },
  { kind: 'clutter', x: -22.9, z: 4 },
  { kind: 'clutter', x: 18, z: 22 },
  { kind: 'ammo', x: -1.5, y: 0.85, z: 1.0, rot: 0.3 },
  { kind: 'ammo', x: 18.9, y: 0.75, z: -2.6, rot: 1.4 },
  { kind: 'ammo', x: 18.9, y: 0.75, z: 2.6, rot: 1.8 },
  { kind: 'exfil', x: -8, y: 0, z: 26.6 },
  { kind: 'exfil', x: -22, y: 0, z: -13.6 },
);

// ------------------------------------------------------------------ navigation
const N = (id: number, x: number, z: number, links: number[], y = 0): void => B.node(id, x, z, links, y);
const U = (id: number, x: number, z: number, links: number[]): void => B.node(id, x, z, links, CAT);
// yard
N(0, -8, 25, [1, 2]);
N(1, -12, 19.5, [0, 4, 53]);
N(2, 4, 26.2, [0, 36]);
N(3, 12, 19.5, [2, 9]);
// hall floor
N(4, -12, 13.5, [1, 5, 6]);
N(5, -15.2, 8, [4, 6, 7, 28]);
N(6, -7, 7.2, [4, 5, 8]);
N(7, -15.2, 0.2, [5, 10, 52]);
N(8, -7, 0.2, [6, 12, 38]);
N(9, 12, 13.5, [3, 14]);
N(10, -11, 0.2, [7, 11]);
N(11, -11, -6.2, [10, 12]);
N(12, -7, -6.2, [8, 11, 16, 48]);
N(13, 6, 6, [14, 37, 38, 40]);
N(14, 7, 11, [9, 13, 34, 35]);
N(16, -7, -13.4, [12, 17]);
N(17, -9.5, -13.4, [16, 18]);
N(35, 4, 13.5, [14, 36]);
N(36, 4, 19, [35, 2]);
N(37, 9, -1, [13, 38, 45, 46]);
N(38, 2, 3, [13, 8, 37]);
N(40, 12.5, 3.8, [13, 41]);
N(41, 15.2, 3.8, [40, 42]);
N(42, 17, 1.2, [41, 43]);
N(43, 17, -1.2, [42, 44]);
N(44, 15.2, -3.8, [43, 46]);
N(45, 10, -6.5, [37, 47]);
N(46, 12.5, -3.8, [44, 37]);
N(47, 4, -6.55, [45, 48]);
N(48, -1.5, -6.55, [47, 12]);
N(52, -18, -10, [50, 7]);
// west alley
N(50, -22, -10, [51, 52]);
N(51, -22, 8, [50, 53]);
N(53, -22, 19, [51, 1]);
// catwalk level
U(18, -15.6, -13.4, [17, 19]);
U(19, -15.6, -15, [18, 20, 21]);
U(20, -19, -15, [19, 22]);
U(21, -2, -15, [19, 23]);
U(22, -19, -5, [20, 24]);
U(23, 10, -15, [21, 25]);
U(24, -19, 3, [22, 54]);
U(54, -18.9, 0.9, [26, 24]);
U(25, 19, -15, [23, 27]);
U(26, -17.4, 0.9, [54, 28]);
U(27, 19, -9, [25, 29]);
N(28, -17.4, 7.3, [5, 26]);
U(29, 18.8, -6.8, [27, 30]);
U(30, 15.2, -6.5, [29, 31]);
U(31, 15.2, 0, [30, 32]);
U(32, 15, 7.3, [31, 33]);
U(33, 14.6, 8.6, [32, 34]);
N(34, 8.4, 8.6, [33, 14]);

// ------------------------------------------------------------------ gameplay points
B.hostage = { pos: [17.5, 0, -5.6], yaw: Math.PI / 2 }; // north office
B.extraction = [
  [-8, 0, 26.6], // yard gate
  [-22, 0, -13.6], // north end of the alley
];
B.spawn(-9, 25.6, 0);
B.spawn(-7, 25.6, 0);
B.spawn(-9, 24.4, 0);
B.spawn(-7, 24.4, 0);
B.enemy(16.5, -2.5, Math.PI / 2, [43, 44]); // office 1, by the hostage
B.enemy(0, -15, Math.PI / 2, [21, 19, 23], CAT); // north catwalk
B.enemy(-19, -2, 0, [22, 24], CAT); // west catwalk
B.enemy(6, 6, Math.PI, [13, 38]); // centre floor
B.enemy(4, -6.55, Math.PI / 2, [47, 45]); // rack aisle
B.enemy(15.2, 3.8, -Math.PI / 2, [41, 42]); // office 2
B.enemy(-15.2, 0.2, 0, [7, 5]); // west lane
B.enemy(15.2, 0, Math.PI, [31, 30], CAT); // office roof
B.enemy(12, 13.5, 0, [9, 14]); // bay 3
B.enemy(-22, -10, -Math.PI / 2, [50, 51]); // alley
B.enemy(-11, -6.2, Math.PI, [11, 12]); // cross lane

export const WAREHOUSE = B.build();
