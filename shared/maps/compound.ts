// COMPOUND — an outdoor night yard behind concrete walls.
// A central road runs from the south gate to a watchtower; a command post (north-west, hostage in the
// back room) and a motor pool garage (north-east) face each other across it, with a guard shack and a
// storage shed near the gate. Parked vehicles, containers, sandbags and barriers break up the long
// sightlines; the tower is climbed by a switchback steel stair and overlooks the whole yard.
import { MapBuilder, door, gap, window, type Opening, type StairOpts } from '../mapkit.js';

const TOP = 4.8; // watchtower platform
const WARM = 0xffc890;
const COOL = 0xd8e4ff;
const MOON = 0x9fb8ff;
const SODIUM = 0xffb060;

const B = new MapBuilder('compound', 'Compound', 'Moonlit yard: command post, garage, guard shack, vehicles and a climbable watchtower.', {
  sky: true,
  fog: 0.013,
  fogColor: 0x070b14,
  ambient: 0.12,
  ambientColor: 0x6f86b0,
  moon: { dir: [-0.45, 0.72, 0.52], color: MOON, intensity: 3.0 },
  env: 0.3,
  far: 180,
  exposure: 1.3,
});

// ------------------------------------------------------------------ ground + perimeter
B.slab(-26.5, -26.5, 26.5, 26.5, 0, 0.2, 'dirt', 'concrete', [], 'floor');
B.vbox([-160, -0.4, -160], [160, -0.06, 160], 'dirt', 'bottom,sides'); // the land beyond the walls
B.mapBounds = { minX: -25.4, maxX: 25.4, minZ: -25.4, maxZ: 25.4 };
const PERIM = { h: 3.4, t: 0.5, mat: 'concrete', cap: true } as const;
B.wallX(26, -26.25, 26.25, { ...PERIM, openings: [gap(0, 6, 3.4)] }); // gate
B.wallX(-26, -26.25, 26.25, { ...PERIM });
B.wallZ(-26, -25.75, 25.75, { ...PERIM });
B.wallZ(26, -25.75, 25.75, { ...PERIM });
B.decor.push(
  { kind: 'wire', x0: -26, z0: 26, x1: -3, z1: 26, y: 3.4 },
  { kind: 'wire', x0: 3, z0: 26, x1: 26, z1: 26, y: 3.4 },
  { kind: 'wire', x0: -26, z0: -26, x1: 26, z1: -26, y: 3.4 },
  { kind: 'wire', x0: -26, z0: -26, x1: -26, z1: 26, y: 3.4 },
  { kind: 'wire', x0: 26, z0: -26, x1: 26, z1: 26, y: 3.4 },
  { kind: 'finish', x0: -3, z0: -12, x1: 3, z1: 26, y0: -0.5, y1: 0.5, floor: 'asphalt' }, // the road
  { kind: 'finish', x0: -10, z0: -22, x1: 10, z1: -12, y0: -0.5, y1: 0.5, floor: 'asphalt' }, // apron between the buildings
  { kind: 'stripe', x0: -0.08, z0: -12, x1: 0.08, z1: 25, y: 0, color: 0xb8b8a8 },
  { kind: 'stripe', x0: -3, z0: 24.6, x1: 3, z1: 25.2, y: 0 },
);

// ------------------------------------------------------------------ buildings
const building = (x0: number, z0: number, x1: number, z1: number, h: number, open: { s?: Opening[]; n?: Opening[]; e?: Opening[]; w?: Opening[] }): void => {
  const o = { h, t: 0.3 } as const;
  B.wallX(z1, x0 - 0.15, x1 + 0.15, { ...o, mat: 'concrete', matNeg: 'plaster', openings: open.s });
  B.wallX(z0, x0 - 0.15, x1 + 0.15, { ...o, mat: 'plaster', matNeg: 'concrete', openings: open.n });
  B.wallZ(x1, z0 + 0.15, z1 - 0.15, { ...o, mat: 'concrete', matNeg: 'plaster', openings: open.e });
  B.wallZ(x0, z0 + 0.15, z1 - 0.15, { ...o, mat: 'plaster', matNeg: 'concrete', openings: open.w });
  B.slab(x0 - 0.15, z0 - 0.15, x1 + 0.15, z1 + 0.15, h + 0.3, 0.3, 'roof', 'ceil', [], 'roof');
  B.decor.push({ kind: 'finish', x0: x0 + 0.15, z0: z0 + 0.15, x1: x1 - 0.15, z1: z1 - 0.15, y0: -0.5, y1: 0.5, floor: 'concrete' });
};
// A — command post (north-west)
building(-22, -22, -10, -12, 3, {
  s: [door(-18, 1.1, 1.8, -1, 1), window(-13.5, 1.6)],
  e: [door(-17, 1.1, 1.8, -1, -1), window(-20, 1.2)],
  w: [window(-17, 1.2)],
});
B.wallZ(-16, -21.85, -12.15, { mat: 'plaster', openings: [door(-19, 1.0, 1.7, 1, 1)] }); // back room
// B — motor pool garage (north-east)
building(10, -22, 22, -10, 3, {
  s: [window(12, 1.4), gap(16, 4.2, 3)],
  w: [door(-18, 1.0, 1.8, 1, -1), window(-13.5, 1.4)],
  e: [window(-16, 1.4)],
});
// C — guard shack by the gate
building(-11, 15, -6, 20, 2.8, { e: [door(17.5, 1.0, 1.7, -1, 1)], n: [window(-8.5, 1.6)], s: [window(-8.5, 1.4)] });
// D — storage shed
building(14, 14, 20, 20, 2.8, { w: [door(17, 1.1, 1.7, 1, -1)], n: [window(17, 1.2)] });

// ------------------------------------------------------------------ watchtower (switchback steel stair, platform at 4.8 m)
const T1: StairOpts = { x0: 1.2, z0: -19.8, x1: 2.5, z1: -16.2, dir: 'z-', y0: 0, y1: 2.4, steps: 12, solid: false, mat: 'grate' };
const T2: StairOpts = { x0: -2.5, z0: -19.8, x1: -1.2, z1: -16.2, dir: 'z+', y0: 2.4, y1: TOP, steps: 12, solid: false, mat: 'grate' };
B.stairs(T1);
B.stairs(T2);
B.stairRails(T1);
B.stairRails(T2);
B.slab(-2.5, -21.3, 2.5, -19.8, 2.4, 0.12, 'grate', 'grate', [], 'slab'); // landing
B.slab(-2.5, -21.3, 2.5, -15, TOP, 0.12, 'grate', 'grate', [[-2.5, -19.8, -1.2, -16.2]], 'slab'); // platform (open over flight 2)
B.rail(-2.5, -21.3, 2.5, -21.3, 2.4);
B.rail(-2.5, -21.3, -2.5, -19.8, 2.4);
B.rail(2.5, -21.3, 2.5, -19.8, 2.4);
B.rail(-1.2, -19.8, 1.2, -19.8, 2.4);
B.rail(-2.5, -21.3, 2.5, -21.3, TOP);
B.rail(2.5, -21.3, 2.5, -15, TOP);
B.rail(-2.5, -15, 2.5, -15, TOP);
B.rail(-2.5, -21.3, -2.5, -15, TOP);
B.rail(-1.2, -19.8, -1.2, -16.2, TOP);
B.rail(-2.5, -19.8, -1.2, -19.8, TOP);
for (const [x, z] of [[-2.6, -21.2], [2.6, -21.2], [-2.6, -15.1], [2.6, -15.1]] as const) {
  B.box([x - 0.12, 0, z - 0.12], [x + 0.12, TOP - 0.12, z + 0.12], 'metal', { tag: 'block' }); // legs
  B.vbox([x - 0.06, TOP, z - 0.06], [x + 0.06, 7.0, z + 0.06], 'metal'); // roof posts
}
B.vbox([-3.0, 7.0, -21.7], [3.0, 7.12, -14.6], 'corrugated'); // tower roof
B.prop('sandbags', 2.0, -18.5, 0.6, 2.2, 0.9, TOP);

// ------------------------------------------------------------------ vehicles, containers, cover
B.prop('pickup', -5.5, 6, 2.0, 5.0, 1.75, 0, { color: 0x4a4a3a });
B.prop('pickup', 9, -3, 5.0, 2.0, 1.75, 0, { color: 0x2b3a4a });
B.prop('van', -18.5, 3, 2.0, 4.8, 2.1, 0, { color: 0x5a5f58 });
B.prop('truck', 22.5, 7, 2.5, 7.4, 3.2, 0, { color: 0x3a4046 });
B.prop('suv', -18, 12, 4.7, 1.95, 1.8, 0, { color: 0x1c1e22 });
B.prop('truck', 18, -17.5, 2.5, 7.0, 3.0, 0, { color: 0x4a4436 }); // inside the garage
B.prop('container', -9, -3, 4.4, 1.74, 2.3);
B.prop('container', -9, -5.2, 4.4, 1.74, 2.3, 0, { color: 0x2a4a6a });
B.prop('container', 17, 5, 1.74, 4.4, 2.3);
B.prop('sandbags', -5, 21, 2.2, 0.6, 0.9);
B.prop('sandbags', 5, 21, 2.2, 0.6, 0.9);
B.prop('sandbags', -15.5, -10.8, 2.2, 0.6, 0.9);
B.prop('sandbags', 0, -13.8, 2.2, 0.6, 0.9);
B.prop('sandbags', 13.5, -8.4, 2.2, 0.6, 0.9);
B.prop('barrier', -8, 14, 2.0, 0.6, 0.8);
B.prop('barrier', 8, 8, 0.6, 2.0, 0.8);
B.prop('barrier', -3, -6, 2.0, 0.6, 0.8);
B.prop('barrier', 14, -4, 2.0, 0.6, 0.8);
B.prop('crate', 8, -9, 1.0, 1.0, 1.0);
B.prop('crate', 8, -9, 0.9, 0.9, 0.9, 1.0);
B.prop('drum', 8.6, -10.4, 0.6, 0.6, 0.9);
B.prop('drum', -22.5, 6, 0.6, 0.6, 0.9);
B.prop('drum', -23.2, 6.2, 0.6, 0.6, 0.9);
B.prop('ammocrate', -13, 9, 1.0, 0.7, 0.6);
B.prop('generator', 20.5, 12.2, 1.4, 0.8, 1.1);
B.prop('tank', 23.2, -1.5, 2.4, 2.4, 2.6);
B.prop('tank', 23.2, -4.4, 2.4, 2.4, 2.6);
B.prop('floodlight', -21, -6, 0.4, 0.4, 5);
B.prop('floodlight', 21, -6, 0.4, 0.4, 5);
B.prop('dumpster', -12.2, 17.5, 1.2, 2.0, 1.3, 0, { color: 0x2f4a3a });
B.prop('tires', -3.4, 24.6, 0.8, 0.8, 0.7);
B.prop('tires', 3.6, 19.5, 0.8, 0.8, 0.7);
for (const [x, z] of [[-3.3, 23], [3.3, 23], [-3.3, 20.5], [3.3, 20.5]] as const) B.prop('cone', x, z, 0.3, 0.3, 0.5, 0, { solid: false });
// command post
B.prop('desk', -11.2, -20.5, 0.9, 1.8, 1.15);
B.prop('chair', -12.2, -20.5, 0.5, 0.5, 0.9);
B.prop('table', -13.5, -15, 1.6, 1.0, 0.78);
B.prop('cabinet', -15.4, -13.2, 0.5, 1.6, 1.3);
B.prop('locker', -10.6, -13.5, 0.5, 1.4, 1.9, 0, { color: 0x4b5560 });
B.prop('shelf', -15.5, -21.5, 1.4, 0.45, 2.0);
B.prop('bunk', -21.3, -14.2, 0.95, 2.0, 1.7);
B.prop('chair', -19.5, -20.5, 0.5, 0.5, 0.9); // hostage
B.prop('crate', -17, -21.3, 0.9, 0.9, 0.9);
// garage
B.prop('workbench', 21.4, -12.5, 0.7, 1.6, 0.95);
B.prop('shelf', 10.6, -20.6, 0.5, 1.6, 2.0);
B.prop('locker', 13.5, -21.4, 1.4, 0.5, 1.9, 0, { color: 0x5a3a2a });
B.prop('drum', 11, -12, 0.6, 0.6, 0.9);
B.prop('drum', 11.7, -11.6, 0.6, 0.6, 0.9);
B.prop('tires', 11.2, -15.5, 0.8, 0.8, 0.7);
// guard shack + shed
B.prop('desk', -10.4, 18.5, 0.7, 1.4, 1.15);
B.prop('chair', -9.5, 18.5, 0.5, 0.5, 0.9);
B.prop('cabinet', -10.5, 15.7, 0.5, 1.0, 1.3);
B.prop('shelf', 19.5, 17, 0.45, 2.4, 2.0);
B.prop('crate', 15, 19.2, 1.0, 1.0, 1.0);
B.prop('crate', 16.2, 19.3, 0.8, 0.8, 0.8);
B.prop('boxstack', 15.2, 14.9, 0.9, 0.8, 1.1);
B.prop('drum', 18.9, 14.8, 0.6, 0.6, 0.9);

// ------------------------------------------------------------------ lights
B.light(-13, 2.9, -17, WARM, 2.6); // command post
B.light(-19, 2.9, -17, WARM, 2.0, 1);
B.light(16, 2.9, -16, COOL, 3.2, 1); // garage
B.light(-8.5, 2.7, 17.5, WARM, 2.2); // guard shack
B.light(17, 2.7, 17, COOL, 1.8, 2); // shed
B.light(-18, 2.6, -11.6, COOL, 3, 0, { kind: 'bulb' }); // door lamps
B.light(-9.6, 2.6, -17, COOL, 3, 0, { kind: 'bulb' });
B.light(9.6, 2.6, -18, COOL, 3, 0, { kind: 'bulb' });
B.light(16, 3.3, -9.6, COOL, 4, 0, { kind: 'bulb' });
B.light(-5.6, 2.4, 17.5, WARM, 2.4, 0, { kind: 'bulb' });
B.light(13.6, 2.4, 17, WARM, 2.4, 0, { kind: 'bulb' });
B.light(-6, 5.6, 12, SODIUM, 32, 0, { kind: 'street', dir: [0.7, -0.7] });
B.light(6, 5.6, 4, SODIUM, 32, 1, { kind: 'street', dir: [-0.7, 0.7] });
B.light(-20, 5.6, -4, SODIUM, 32, 0, { kind: 'street', dir: [1, 0] });
B.light(20, 5.6, -7, SODIUM, 32, 2, { kind: 'street', dir: [-1, 0] });
B.light(4.5, 5.6, -9.5, SODIUM, 32, 0, { kind: 'street', dir: [-0.7, 0.7] });
B.light(-14, 5.6, 10, SODIUM, 32, 1, { kind: 'street', dir: [0.7, -0.7] });
B.decor.push(
  { kind: 'spot', x: 2.3, y: 7.3, z: -15.1, yaw0: Math.PI - 1.0, yaw1: Math.PI + 1.0, speed: 0.32, phase: 0, pitch: -0.3 },
  { kind: 'spot', x: 10.1, y: 3.6, z: -10.1, yaw0: 1.9, yaw1: 3.3, speed: 0.26, phase: 1.7, pitch: -0.2 },
  { kind: 'antenna', x: -14, y: 3.3, z: -20, h: 6 },
  { kind: 'antenna', x: 20.5, y: 3.3, z: -20.5, h: 3.5 },
  { kind: 'sign', text: 'CHECKPOINT', x: -8.5, y: 2.45, z: 14.84, axis: 'x', face: -1, w: 2.2, h: 0.34 },
  { kind: 'sign', text: 'MOTOR POOL', x: 16, y: 2.72, z: -9.84, axis: 'x', face: 1, w: 2.4, h: 0.3 },
  { kind: 'sign', text: 'HQ', x: -9.84, y: 2.6, z: -14.5, axis: 'z', face: 1, w: 0.8, h: 0.4 },
  { kind: 'bush', x: -24.6, z: 14, s: 1.3 },
  { kind: 'bush', x: -24.4, z: -22.5, s: 1.5 },
  { kind: 'bush', x: 24.6, z: 22.5, s: 1.4 },
  { kind: 'bush', x: 24.5, z: -24, s: 1.2 },
  { kind: 'bush', x: -5.5, z: -24.6, s: 1.2 },
  { kind: 'clutter', x: 9.2, z: -21.2 },
  { kind: 'clutter', x: -21.3, z: -21.2 },
  { kind: 'clutter', x: -6.6, z: 19.4 },
  { kind: 'clutter', x: 19.3, z: 19.3 },
  { kind: 'ammo', x: -13.5, y: 0.78, z: -15, rot: 0.4 },
  { kind: 'ammo', x: -11.2, y: 0.75, z: -20.2, rot: 1.5 },
  { kind: 'ammo', x: 8, y: 1.9, z: -9, rot: 0.9 },
  { kind: 'exfil', x: 0, y: 0, z: 24.4 },
  { kind: 'exfil', x: 23.4, y: 0, z: 23.4 },
  { kind: 'exfil', x: -23.4, y: 0, z: 23.4 },
);

// ------------------------------------------------------------------ navigation
const N = (id: number, x: number, z: number, links: number[], y = 0): void => B.node(id, x, z, links, y);
const U = (id: number, x: number, z: number, links: number[]): void => B.node(id, x, z, links, TOP);
// gate + south yard
N(0, 0, 22, [1, 2, 3]);
N(1, -4.5, 17.5, [0, 38, 39]);
N(38, -7.8, 17.5, [1]);
N(39, -4.5, 13, [1, 3, 4]);
N(2, 6, 17, [0, 6, 37]);
N(3, 0, 12, [0, 7, 8, 23, 39]);
// west yard
N(4, -10.5, 8, [39, 5, 10, 9]);
N(5, -16, 8.5, [4, 10]);
N(10, -12.5, 1, [4, 5, 9]);
N(9, -12.5, -7, [4, 10, 15, 16]);
N(15, -18, -10.5, [9, 17]);
// command post
N(17, -18, -13.2, [15, 20]);
N(20, -17.4, -19, [17, 18]);
N(18, -14, -19, [20, 40]);
N(40, -11.2, -17, [18, 19]);
N(19, -8.5, -17, [40, 16]);
// centre
N(7, -2, 3, [3, 8, 12]);
N(8, 4, 6, [3, 7, 11]);
N(12, -3.5, -3, [7, 16, 23]);
N(16, -7.5, -9.5, [9, 12, 19, 23]);
N(23, 1.85, -11, [3, 12, 16, 21, 28]);
// watchtower
N(21, 1.85, -15.0, [23, 22]);
N(22, 1.85, -20.5, [21, 24], 2.4);
N(24, -1.85, -20.5, [22, 25], 2.4);
U(25, -1.85, -15.7, [24, 41]);
U(41, -0.3, -15.7, [25, 26]);
U(26, 0.6, -18, [41, 27]);
U(27, 0, -20.4, [26]);
// east yard
N(6, 11, 10, [2, 11, 37]);
N(11, 12.5, 3, [6, 8, 33]);
N(33, 16, -4, [11, 32]);
N(28, 11, -7.5, [23, 29, 32]);
N(29, 8, -17.5, [28, 30]);
N(30, 12, -18, [29, 31]);
N(31, 15.5, -11.5, [30, 32]);
N(32, 16, -8.5, [31, 28, 33]);
N(37, 12.5, 12, [35, 6, 2]);
N(35, 12.5, 17, [36, 37]);
N(36, 15.5, 17, [35]);

// ------------------------------------------------------------------ gameplay points
B.hostage = { pos: [-19.5, 0, -20.5], yaw: -Math.PI / 2 }; // command post, back room
B.extraction = [
  [0, 0, 24.4], // the gate
  [23.4, 0, 23.4], // south-east corner
  [-23.4, 0, 23.4], // south-west corner
];
B.spawn(-1.5, 22.5, 0);
B.spawn(1.5, 22.5, 0);
B.spawn(-1.5, 23.8, 0);
B.spawn(1.5, 23.8, 0);
B.enemy(0.6, -18, Math.PI, [26, 27], TOP); // watchtower
B.enemy(-18.5, -16, Math.PI, [17, 20]); // command post, back room
B.enemy(-13, -17.5, -Math.PI / 2, [18, 40]); // command post
B.enemy(14, -15, 0, [30, 31]); // garage
B.enemy(0, 8, Math.PI, [3, 7, 8]); // road patrol
B.enemy(-7.8, 17.5, -Math.PI / 2, [38, 1]); // guard shack
B.enemy(12.5, 6, Math.PI / 2, [11, 6]); // east yard
B.enemy(-12.5, -4, Math.PI, [9, 10]); // west yard
B.enemy(16.5, 16.5, -Math.PI / 2, [36, 35]); // shed
B.enemy(5, 19, Math.PI, [2, 0]); // gate

export const COMPOUND = B.build();
