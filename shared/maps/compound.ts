// COMPOUND — an outdoor night yard behind precast concrete walls.
// A central road runs from the south gate to a watchtower; a brick command post (north-west, hostage in
// the back room) and a precast motor pool garage (north-east) face each other across it, with a
// corrugated guard shack and storage shed near the gate. Parked vehicles (real generated pickup and
// armoured SUV models), containers, sandbags, barriers and clutter break up the long sightlines; the
// tower is climbed by a switchback steel stair and overlooks the whole yard.
// Step 15: real PBR surfaces, real vehicle and clutter models, wall dressing, razor wire, a detailed
// gate, ground decals, curbs, a brighter moonlit sky and a skyline beyond the walls.
import type { DecalSprite, MatId, PosterArt, PropKind } from '../map.js';
import { MapBuilder, door, gap, window, type Opening, type StairOpts } from '../mapkit.js';

const TOP = 4.8; // watchtower platform
const WARM = 0xffc890;
const COOL = 0xd8e4ff;
const MOON = 0x9fb8ff;
const SODIUM = 0xffb060;

const B = new MapBuilder('compound', 'Compound', 'Moonlit yard: command post, garage, guard shack, vehicles and a climbable watchtower.', {
  sky: true,
  fog: 0.011,
  fogColor: 0x0a101c,
  ambient: 0.3,
  ambientColor: 0x7f96c4,
  moon: { dir: [-0.45, 0.72, 0.52], color: MOON, intensity: 3.8 },
  env: 0.45,
  far: 180,
  exposure: 1.4,
  skyTop: 0x0b1630,
  skyHorizon: 0x26365a,
  skyGlow: 0x3a2a1a,
  clouds: 0.7,
});

// ------------------------------------------------------------------ ground
// One box per surface so each carries its own material (and footstep sound): gravel yard, asphalt road
// and apron, concrete floors inside the buildings.
const ground = (x0: number, z0: number, x1: number, z1: number, mat: MatId = 'gravel'): void => {
  B.box([x0, -0.2, z0], [x1, 0, z1], mat, { matBottom: 'concrete', tag: 'floor' });
};
ground(-26.5, -26.5, 26.5, -22.15); // behind the north buildings
ground(-26.5, -22.15, -22.15, -11.85); // west of the command post
ground(22.15, -22.15, 26.5, -9.85); // east of the garage
ground(-26.5, -11.85, -3, -9.85);
ground(3, -11.85, 9.85, -9.85);
ground(-26.5, -9.85, -3, 13.85); // west yard
ground(3, -9.85, 26.5, 13.85); // east yard
ground(-26.5, 13.85, -11.15, 20.15);
ground(-5.85, 13.85, -3, 20.15);
ground(3, 13.85, 13.85, 20.15);
ground(20.15, 13.85, 26.5, 20.15);
ground(-26.5, 20.15, -3, 26.5);
ground(3, 20.15, 26.5, 26.5);
ground(-3, -11.85, 3, 26.5, 'roadasphalt'); // the road
ground(-9.85, -22.15, 9.85, -11.85, 'roadasphalt'); // apron between the buildings
ground(-22.15, -22.15, -9.85, -11.85, 'concrete'); // command post
ground(9.85, -22.15, 22.15, -9.85, 'concrete'); // garage
ground(-11.15, 14.85, -5.85, 20.15, 'concrete'); // guard shack
ground(13.85, 13.85, 20.15, 20.15, 'concrete'); // storage shed
B.vbox([-160, -0.4, -160], [160, -0.06, 160], 'gravel', 'bottom,sides'); // the land beyond the walls
B.mapBounds = { minX: -25.4, maxX: 25.4, minZ: -25.4, maxZ: 25.4 };

// curbs along the road (15 cm: you step over them), dropped where vehicles turn into the yard
const curb = (x0: number, z0: number, x1: number, z1: number): void => {
  B.box([x0, 0, z0], [x1, 0.15, z1], 'precast', { tag: 'block' });
};
for (const [z0, z1] of [[-11.85, -7], [-1.5, 3], [9.5, 25.6]] as const) curb(-3.2, z0, -3, z1);
for (const [z0, z1] of [[-11.85, -6], [-0.5, 25.6]] as const) curb(3, z0, 3.2, z1);

// ------------------------------------------------------------------ perimeter: precast panels between pillars, plinth, coping, razor wire
const PERIM = { h: 3.4, t: 0.5, mat: 'precast', cap: true } as const;
B.wallX(26, -26.25, 26.25, { ...PERIM, openings: [gap(0, 6, 3.4)] }); // gate
B.wallX(-26, -26.25, 26.25, { ...PERIM });
B.wallZ(-26, -25.75, 25.75, { ...PERIM });
B.wallZ(26, -25.75, 25.75, { ...PERIM });
const pillar = (x: number, z: number, s = 0.7, h = 3.62): void => {
  B.vbox([x - s / 2, 0, z - s / 2], [x + s / 2, h, z + s / 2], 'precast', 'bottom');
  B.vbox([x - s / 2 - 0.06, h, z - s / 2 - 0.06], [x + s / 2 + 0.06, h + 0.12, z + s / 2 + 0.06], 'precast', 'bottom');
};
for (let k = -26; k <= 26; k += 4) {
  if (Math.abs(k) > 4) pillar(k, 26);
  pillar(k, -26);
  if (Math.abs(k) < 26) {
    pillar(-26, k);
    pillar(26, k);
  }
}
// plinth course and coping on the inner faces
B.vbox([-25.75, 0, 25.63], [-3.9, 0.35, 25.75], 'precast', 'bottom');
B.vbox([3.9, 0, 25.63], [25.75, 0.35, 25.75], 'precast', 'bottom');
B.vbox([-25.75, 0, -25.75], [25.75, 0.35, -25.63], 'precast', 'bottom');
B.vbox([-25.75, 0, -25.63], [-25.63, 0.35, 25.63], 'precast', 'bottom');
B.vbox([25.63, 0, -25.63], [25.75, 0.35, 25.63], 'precast', 'bottom');
B.vbox([-26.3, 3.4, 25.7], [-3.9, 3.48, 26.3], 'precast', 'bottom');
B.vbox([3.9, 3.4, 25.7], [26.3, 3.48, 26.3], 'precast', 'bottom');
B.vbox([-26.3, 3.4, -26.3], [26.3, 3.48, -25.7], 'precast', 'bottom');
B.vbox([-26.3, 3.4, -25.7], [-25.7, 3.48, 25.7], 'precast', 'bottom');
B.vbox([25.7, 3.4, -25.7], [26.3, 3.48, 25.7], 'precast', 'bottom');
B.decor.push(
  { kind: 'wire', x0: -26, z0: 26, x1: -3.9, z1: 26, y: 3.48 },
  { kind: 'wire', x0: 3.9, z0: 26, x1: 26, z1: 26, y: 3.48 },
  { kind: 'wire', x0: -26, z0: -26, x1: 26, z1: -26, y: 3.48 },
  { kind: 'wire', x0: -26, z0: -26, x1: -26, z1: 26, y: 3.48 },
  { kind: 'wire', x0: 26, z0: -26, x1: 26, z1: 26, y: 3.48 },
  // conduit along the west and east walls, with drops at the pillars
  { kind: 'pipe', x0: -25.66, z0: -25.5, x1: -25.66, z1: 25.5, y: 2.85, r: 0.035, hang: 0 },
  { kind: 'pipe', x0: 25.66, z0: -25.5, x1: 25.66, z1: 25.5, y: 2.85, r: 0.035, hang: 0 },
  { kind: 'vpipe', x: -25.67, z: -10, y0: 0, y1: 2.85, r: 0.04, axis: 'z', face: 1 },
  { kind: 'vpipe', x: -25.67, z: 10, y0: 0, y1: 2.85, r: 0.04, axis: 'z', face: 1 },
  { kind: 'vpipe', x: 25.67, z: -2, y0: 0, y1: 2.85, r: 0.04, axis: 'z', face: -1 },
  { kind: 'vpipe', x: 25.67, z: 14, y0: 0, y1: 2.85, r: 0.04, axis: 'z', face: -1 },
  { kind: 'vpipe', x: -14, z: -25.67, y0: 0, y1: 3.3, r: 0.05, axis: 'x', face: 1 },
  { kind: 'vpipe', x: 6, z: -25.67, y0: 0, y1: 3.3, r: 0.05, axis: 'x', face: 1 },
);

// ------------------------------------------------------------------ gate: posts, the sliding leaf parked open, track and boom
for (const s of [-1, 1]) {
  const x = s * 3.45;
  B.box([x - 0.45, 0, 25.55], [x + 0.45, 4.0, 26.45], 'precast', { tag: 'block' });
  B.vbox([x - 0.53, 4.0, 25.47], [x + 0.53, 4.14, 26.53], 'precast', 'bottom');
  B.vbox([Math.min(x - s * 0.45, x - s * 0.465), 0.15, 25.7], [Math.max(x - s * 0.45, x - s * 0.465), 1.5, 26.3], 'hazard', 'top,bottom'); // hazard plate on the road side
  B.vbox([x - 0.2, 4.14, 25.8], [x + 0.2, 4.5, 26.2], 'metal', 'bottom'); // lamp stub on the cap
}
B.box([3.3, 0, 25.26], [9.5, 2.6, 25.46], 'metal', { tag: 'block', hidden: true }); // the parked gate leaf
B.vbox([3.3, 0.12, 25.3], [9.5, 0.22, 25.42], 'metal'); // bottom rail
B.vbox([3.3, 2.5, 25.3], [9.5, 2.6, 25.42], 'metal'); // top rail
B.vbox([3.3, 1.3, 25.32], [9.5, 1.38, 25.4], 'metal'); // mid rail
B.vbox([3.3, 0.22, 25.31], [3.38, 2.5, 25.41], 'metal'); // stiles
B.vbox([9.42, 0.22, 25.31], [9.5, 2.5, 25.41], 'metal');
for (const x of [4.75, 6.4, 8.05]) B.vbox([x - 0.03, 0.22, 25.32], [x + 0.03, 2.5, 25.4], 'metal'); // mullions
B.vbox([3.38, 0.22, 25.355], [9.42, 2.5, 25.365], 'fence', 'top,bottom'); // chain-link infill
B.vbox([-3.2, 0, 25.33], [9.9, 0.025, 25.39], 'metal', 'bottom'); // track
B.vbox([9.75, 0, 25.22], [9.95, 2.75, 25.5], 'metal', 'bottom'); // guide post
B.box([-3.75, 0, 24.45], [-3.45, 1.15, 24.75], 'metal', { tag: 'block' }); // boom barrier housing
B.vbox([-3.77, 0.25, 24.43], [-3.43, 0.6, 24.77], 'hazard', 'top,bottom');
B.decor.push({ kind: 'boom', x: -3.6, z: 24.6, yaw: 0, len: 6.6, raise: 1.36 });

// ------------------------------------------------------------------ buildings
const building = (x0: number, z0: number, x1: number, z1: number, h: number, ext: MatId, open: { s?: Opening[]; n?: Opening[]; e?: Opening[]; w?: Opening[] }): void => {
  const o = { h, t: 0.3 } as const;
  B.wallX(z1, x0 - 0.15, x1 + 0.15, { ...o, mat: ext, matNeg: 'plaster', openings: open.s });
  B.wallX(z0, x0 - 0.15, x1 + 0.15, { ...o, mat: 'plaster', matNeg: ext, openings: open.n });
  B.wallZ(x1, z0 + 0.15, z1 - 0.15, { ...o, mat: ext, matNeg: 'plaster', openings: open.e });
  B.wallZ(x0, z0 + 0.15, z1 - 0.15, { ...o, mat: 'plaster', matNeg: ext, openings: open.w });
  B.slab(x0 - 0.15, z0 - 0.15, x1 + 0.15, z1 + 0.15, h + 0.3, 0.3, 'roof', 'ceil', [], 'roof');
  const p = 0.04; // proud of the wall face
  // plinth course, corner piers and an eaves band, so the elevations are not four flat planes
  B.vbox([x0 - 0.15 - p, 0, z0 - 0.15 - p], [x1 + 0.15 + p, 0.4, z0 - 0.15], 'precast', 'bottom');
  B.vbox([x0 - 0.15 - p, 0, z1 + 0.15], [x1 + 0.15 + p, 0.4, z1 + 0.15 + p], 'precast', 'bottom');
  B.vbox([x0 - 0.15 - p, 0, z0 - 0.15], [x0 - 0.15, 0.4, z1 + 0.15], 'precast', 'bottom');
  B.vbox([x1 + 0.15, 0, z0 - 0.15], [x1 + 0.15 + p, 0.4, z1 + 0.15], 'precast', 'bottom');
  for (const [cx, cz] of [[x0 - 0.15, z0 - 0.15], [x1 + 0.15, z0 - 0.15], [x0 - 0.15, z1 + 0.15], [x1 + 0.15, z1 + 0.15]] as const) {
    B.vbox([cx - 0.22, 0.4, cz - 0.22], [cx + 0.22, h + 0.3, cz + 0.22], ext, 'top,bottom');
  }
  B.vbox([x0 - 0.15 - 0.08, h - 0.12, z0 - 0.15 - 0.08], [x1 + 0.15 + 0.08, h + 0.42, z1 + 0.15 + 0.08], ext === 'iron' ? 'metal' : 'precast', 'top');
};
// A — command post (north-west): weathered brick
building(-22, -22, -10, -12, 3, 'brickwall', {
  s: [door(-18, 1.1, 1.8, -1, 1), window(-13.5, 1.6)],
  e: [door(-17, 1.1, 1.8, -1, -1), window(-20, 1.2)],
  w: [window(-17, 1.2)],
});
B.wallZ(-16, -21.85, -12.15, { mat: 'plaster', openings: [door(-19, 1.0, 1.7, 1, 1)] }); // back room
// B — motor pool garage (north-east): precast panels
building(10, -22, 22, -10, 3, 'precast', {
  s: [window(12, 1.4), gap(16, 4.2, 3)],
  w: [door(-18, 1.0, 1.8, 1, -1), window(-13.5, 1.4)],
  e: [window(-16, 1.4)],
});
B.vbox([13.7, 3.0, -10.2], [18.3, 3.46, -9.7], 'iron'); // roller-shutter housing over the big door
// C — guard shack by the gate: corrugated iron
building(-11, 15, -6, 20, 2.8, 'iron', { e: [door(17.5, 1.0, 1.7, -1, 1)], n: [window(-8.5, 1.6)], s: [window(-8.5, 1.4)] });
// D — storage shed: corrugated iron
building(14, 14, 20, 20, 2.8, 'iron', { w: [door(17, 1.1, 1.7, 1, -1)], n: [window(17, 1.2)] });
// downpipes on the buildings
B.decor.push(
  { kind: 'vpipe', x: -10.6, z: -11.78, y0: 0, y1: 3.2, r: 0.05, axis: 'x', face: 1 },
  { kind: 'vpipe', x: -22.26, z: -14, y0: 0, y1: 3.2, r: 0.05, axis: 'z', face: -1 },
  { kind: 'vpipe', x: 12.4, z: -9.78, y0: 0, y1: 3.2, r: 0.05, axis: 'x', face: 1 },
  { kind: 'vpipe', x: 22.26, z: -12, y0: 0, y1: 3.2, r: 0.05, axis: 'z', face: 1 },
  { kind: 'vpipe', x: -10.84, z: 15.6, y0: 0, y1: 3.0, r: 0.04, axis: 'x', face: -1 },
  { kind: 'vpipe', x: 14.5, z: 13.84, y0: 0, y1: 3.0, r: 0.04, axis: 'x', face: -1 },
  { kind: 'pipe', x0: -9.6, z0: -11.74, x1: -22.2, z1: -11.74, y: 2.72, r: 0.03, hang: 0 }, // conduit along the command post front
);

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
B.rail(-1.2, -19.8, -1.2, -16.2,TOP);
B.rail(-2.5, -19.8, -1.2, -19.8, TOP);
for (const [x, z] of [[-2.6, -21.2], [2.6, -21.2], [-2.6, -15.1], [2.6, -15.1]] as const) {
  B.box([x - 0.12, 0, z - 0.12], [x + 0.12, TOP - 0.12, z + 0.12], 'metal', { tag: 'block' }); // legs
  B.vbox([x - 0.06, TOP, z - 0.06], [x + 0.06, 7.0, z + 0.06], 'metal'); // roof posts
}
B.vbox([-3.0, 7.0, -21.7], [3.0, 7.12, -14.6], 'iron'); // tower roof
B.prop('sandbags', 2.0, -18.5, 0.6, 2.2, 0.9, TOP);

// ------------------------------------------------------------------ vehicles (real models), containers, cover
B.vehicle('milpickup', -5.5, 6, 2); // nose north, parked along the road
B.vehicle('milpickup', 9, -3, 3); // nose west
B.vehicle('armoredsuv', -18.5, 3, 0); // nose south
B.vehicle('milpickup', 22.5, 7, 0); // nose south, by the east wall
B.vehicle('armoredsuv', -18, 12, 1); // nose east
B.vehicle('armoredsuv', 18.4, -17.2, 2); // in the garage, nose north
B.vehicle('armoredsuv', -5.6, -17.6, 0); // command post, nose south
B.prop('watertower', 33, -33, 6.4, 6.4, 16, 0, { solid: false }); // skyline landmark beyond the north-east corner
B.prop('container', -9, -3, 4.4, 1.74, 2.3);
B.prop('container', -9, -5.2, 4.4, 1.74, 2.3, 0, { color: 0x2a4a6a });
B.prop('container', 17, 5, 1.74, 4.4, 2.3);
// sandbag checkpoints
B.prop('sandbags', -5, 21, 2.2, 0.6, 0.9);
B.prop('sandbags', 5, 21, 2.2, 0.6, 0.9);
B.prop('sandbags', 5.5, 13.5, 2.2, 0.6, 0.9);
B.prop('sandbags', -15.5, -10.8, 2.2, 0.6, 0.9);
B.prop('sandbags', 0, -13.8, 2.2, 0.6, 0.9);
B.prop('sandbags', 13.5, -8.4, 2.2, 0.6, 0.9);
// concrete barriers: a chicane on the road at the gate, cover in the yards
B.prop('barrier', -1.95, 19, 2.1, 0.6, 0.8);
B.prop('barrier', 1.95, 16.5, 2.1, 0.6, 0.8);
B.prop('barrier', -8, 14, 2.0, 0.6, 0.8);
B.prop('barrier', 8, 8, 0.6, 2.0, 0.8);
B.prop('barrier', -3, -6, 2.0, 0.6, 0.8);
B.prop('barrier', 14, -4, 2.0, 0.6, 0.8);
B.prop('crate', 8, -9, 1.0, 1.0, 1.0);
B.prop('crate', 8, -9, 0.9, 0.9, 0.9, 1.0);
B.prop('ammocrate', -13, 9, 1.0, 0.7, 0.6);
B.prop('generator', 20.5, 12.2, 1.4, 0.8, 1.1);
B.prop('tank', 23.2, -1.5, 2.4, 2.4, 2.6);
B.prop('tank', 23.2, -4.4, 2.4, 2.4, 2.6);
B.prop('floodlight', -21, -6, 0.4, 0.4, 5);
B.prop('floodlight', 21, -6, 0.4, 0.4, 5);
B.prop('floodlight', 5.2, 23.2, 0.4, 0.4, 5, 0, { rot: 2 }); // checkpoint floodlight, aimed up the road
B.prop('dumpster', -12.2, 17.5, 1.2, 2.0, 1.3, 0, { color: 0x2f4a3a });
for (const [x, z] of [[-2.7, 23], [2.7, 23], [-2.7, 20.5], [2.7, 20.5]] as const) B.prop('cone', x, z, 0.3, 0.3, 0.5, 0, { solid: false });

// ------------------------------------------------------------------ clutter: tyres, barrels, pallets, rubbish, utility boxes, gas bottles, weeds
const stack = (kind: PropKind, x: number, z: number, n: number, w: number, d: number, h: number): void => {
  for (let i = 0; i < n; i++) B.prop(kind, x, z, w, d, h, i * h, { rot: i % 4 });
};
stack('tyre', -4.9, 24.95, 3, 0.62, 0.62, 0.16); // by the gate
stack('tyre', 4.2, 24.95, 2, 0.62, 0.62, 0.16);
stack('tyre', 11.9, -2.2, 2, 0.62, 0.62, 0.16); // east yard
stack('tyre', -20.9, 6.3, 2, 0.62, 0.62, 0.16); // west yard
B.prop('tyre', -21.3, 7.05, 0.62, 0.62, 0.16);
stack('tyre', 24.7, 20.4, 2, 0.62, 0.62, 0.16); // south-east corner
B.prop('tyre', 24.05, 20.9, 0.62, 0.62, 0.16);
for (const [x, z] of [[-6.3, -4.8], [-6.25, -4.1], [21.3, -2.9], [21.25, -2.1], [21.95, -2.5], [-13.6, 24.7], [-12.9, 24.85], [21.2, 24.8], [21.9, 24.9], [6.3, -13.2], [8.6, -10.4], [-22.5, 6], [-23.2, 6.2], [11, -12], [11.7, -11.6], [18.9, 14.8]] as const) B.prop('steelbarrel', x, z, 0.64, 0.64, 0.93);
B.prop('pallet', -14.2, -2.6, 1.2, 1.0, 0.45);
B.prop('boxstack', -14.3, -0.9, 0.9, 0.8, 1.1);
B.prop('pallet', 15.2, 10.2, 1.2, 1.0, 0.45);
B.prop('ammocrate', 15.2, 10.2, 1.0, 0.7, 0.6, 0.45);
B.prop('pallet', -16.5, 22.8, 1.2, 1.0, 0.45);
B.prop('crate', -16.4, 22.8, 0.9, 0.9, 0.9, 0.45);
B.prop('crate', -17.9, 23.7, 1.0, 1.0, 1.0);
for (const [x, z] of [[-5.45, 19.4], [-5.4, 20.0], [13.55, 18.7], [13.5, 19.35], [-25.2, 9.2], [-25.15, 9.85], [20.4, 20.6], [24.9, -9.0], [24.8, -8.4]] as const) B.prop('trashbag', x, z, 0.55, 0.5, 0.55, 0, { rot: Math.round(x * 3 + z) & 3 });
B.prop('utilitybox', -5.6, 15.7, 0.45, 0.55, 1.12);
B.prop('utilitybox', -25.4, 8, 0.45, 0.55, 1.12);
B.prop('utilitybox', 18.6, 13.6, 0.55, 0.45, 1.12);
B.prop('utilitybox', -15.9, -11.6, 0.55, 0.45, 1.12);
for (const [x, z] of [[15.2, 20.42], [15.62, 20.44], [-10.4, 20.42]] as const) B.prop('propane', x, z, 0.34, 0.34, 0.55);
for (const [x, z, s] of [
  [-25.2, -8.5, 1],
  [-25.2, 1.5, 1.1],
  [-25.2, 13.5, 1],
  [-25.1, 21.8, 0.9],
  [-21, 25.2, 1],
  [-15.2, 25.2, 1],
  [11.5, 25.2, 0.9],
  [22.9, 25.2, 0.8],
  [25.2, 1.2, 1],
  [25.2, 15.5, 1],
  [25.2, -6.4, 1],
  [-5.5, -25.2, 0.9],
  [5.2, -25.2, 1],
  [6.6, -25.15, 0.8],
  [-22.8, -16, 0.9],
  [22.8, -14, 0.9],
] as const) {
  B.prop('shrub', x, z, 0.9 * s, 0.9 * s, 0.6 * s, 0, { solid: false });
}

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
stack('tyre', 11.2, -15.5, 2, 0.62, 0.62, 0.16);
// guard shack + shed
B.prop('desk', -10.4, 18.5, 0.7, 1.4, 1.15);
B.prop('chair', -9.5, 18.5, 0.5, 0.5, 0.9);
B.prop('cabinet', -10.5, 15.7, 0.5, 1.0, 1.3);
B.prop('shelf', 19.5, 17, 0.45, 2.4, 2.0);
B.prop('crate', 15, 19.2, 1.0, 1.0, 1.0);
B.prop('crate', 16.2, 19.3, 0.8, 0.8, 0.8);
B.prop('boxstack', 15.2, 14.9, 0.9, 0.8, 1.1);


// ------------------------------------------------------------------ lights
B.light(-13, 2.9, -17, WARM, 2.6); // command post
B.light(-19, 2.9, -17, WARM, 2.0, 1);
B.light(16, 2.9, -16, COOL, 3.2, 1); // garage
B.light(-8.5, 2.7, 17.5, WARM, 2.2); // guard shack
B.light(17, 2.7, 17, COOL, 1.8, 2); // shed
/** Bulkhead lamp on a bracket arm: (dx, dz) is the wall's outward normal. */
const wallLamp = (x: number, y: number, z: number, dx: number, dz: number, color: number, intensity: number, flicker: 0 | 1 | 2 = 0): void => {
  B.light(x, y, z, color, intensity, flicker, { kind: 'wall', dir: [dx, dz] });
};
// practicals over the doors
wallLamp(-18, 2.6, -11.51, 0, 1, COOL, 3);
wallLamp(-9.51, 2.6, -17, 1, 0, COOL, 3);
wallLamp(9.51, 2.6, -18, -1, 0, COOL, 3);
wallLamp(16, 3.3, -9.51, 0, 1, COOL, 4);
wallLamp(-5.51, 2.4, 17.5, 1, 0, WARM, 2.4);
wallLamp(13.51, 2.4, 17, -1, 0, WARM, 2.4);
// sodium lamps on the perimeter pillars
for (const [x, z, dx, dz] of [[-25.41, -14, 1, 0], [-25.41, 0, 1, 0], [-25.41, 14, 1, 0], [25.41, -14, -1, 0], [25.41, 2, -1, 0], [25.41, 18, -1, 0], [-14, -25.41, 0, 1], [6, -25.41, 0, 1], [-14, 25.41, 0, -1], [14, 25.41, 0, -1]] as const) {
  wallLamp(x, 2.9, z, dx, dz, SODIUM, 3.2, 1);
}
// the gate posts
wallLamp(-3.45, 3.3, 25.21, 0, -1, WARM, 4.5);
wallLamp(3.45, 3.3, 25.21, 0, -1, WARM, 4.5);
// sodium street lamps over the yards
B.light(-6, 5.6, 12, SODIUM, 32, 0, { kind: 'street', dir: [0.7, -0.7] });
B.light(6, 5.6, 4, SODIUM, 32, 1, { kind: 'street', dir: [-0.7, 0.7] });
B.light(-20, 5.6, -4, SODIUM, 32, 0, { kind: 'street', dir: [1, 0] });
B.light(20, 5.6, -7, SODIUM, 32, 2, { kind: 'street', dir: [-1, 0] });
B.light(4.5, 5.6, -9.5, SODIUM, 32, 0, { kind: 'street', dir: [-0.7, 0.7] });
B.light(-14, 5.6, 10, SODIUM, 32, 1, { kind: 'street', dir: [0.7, -0.7] });
// floodlight towers (the prop is the visible lamp; these are the light it throws)
B.light(5.2, 4.6, 22.9, 0xe6eeff, 26, 0, { kind: 'none' });
B.light(-21, 4.6, -5.6, 0xe6eeff, 22, 0, { kind: 'none' });
B.light(21, 4.6, -5.6, 0xe6eeff, 22, 0, { kind: 'none' });

// ------------------------------------------------------------------ dressing
/** Printed notice on a wall face. */
const poster = (art: PosterArt, x: number, y: number, z: number, axis: 'x' | 'z', face: 1 | -1, w = 0.6, h = 1.2): void => {
  B.decor.push({ kind: 'poster', art, x, y, z, axis, face, w, h });
};
/** Ground decal: `w` across, `d` along its own length (rotated by `rot` radians about the vertical). */
const decal = (sprite: DecalSprite, x: number, z: number, w: number, d: number, rot = 0): void => {
  B.decor.push({ kind: 'decal', sprite, x, z, w, d, rot });
};
// faded road markings
for (const z of [22.5, 11, 5, -1, -7]) decal('dash', 0, z, 0.16, 3);
for (const z of [22, 15, 8, 1, -6]) {
  decal('edge', -2.72, z, 0.13, 6);
  decal('edge', 2.72, z, 0.13, 6);
}
decal('stop', 0, 23.4, 2.6, 1.3);
decal('hatch', 0, 17.8, 5.4, 2.6);
decal('arrow', 1.4, 13.2, 0.9, 1.8);
decal('arrow', -1.4, 2.6, 0.9, 1.8);
decal('crossing', 0, -10.4, 5.4, 3);
for (const x of [12.5, 14.5, 16.5, 18.5, 20.5]) decal('bay', x, -6.9, 0.13, 5);
// tyre tracks: up the road from the gate, into the west yard, across the apron to the garage
decal('tracks', 0.9, 21, 1.9, 7);
decal('tracks', -0.8, 13.2, 1.9, 8, 0.05);
decal('tracks', -3.6, 9.4, 1.9, 5.4, -2.27);
decal('tracks', 12.4, -9.3, 1.9, 7, 1.71);
decal('tracks', -2.2, -13.6, 1.9, 6, 0.9);
// cracks
decal('crack1', -1.2, 7.5, 3, 1.5, 0.3);
decal('crack2', 1.6, 18.6, 2.6, 1.3, -0.5);
decal('crack1', 0.4, -3.6, 3.2, 1.6, 1.2);
decal('crack2', -1.7, 21.3, 2.8, 1.4, 2.2);
decal('crack2', 5.2, -15, 3.4, 1.7, 0.2);
decal('crack1', -6.2, -14.2, 3, 1.5, -0.4);
decal('crack1', 14.6, -6.6, 3, 1.5, 1.4);
// oil under the vehicles and on the road
decal('oil1', -5.4, 7.8, 1.7, 1.7);
decal('oil2', 9.6, -3.3, 1.9, 1.5, 0.4);
decal('oil1', -18.3, 3.9, 1.5, 1.5, 1.1);
decal('oil2', 18.3, -17.8, 1.5, 1.5);
decal('oil1', 22.3, 8.8, 1.6, 1.6, 2);
decal('oil2', 1.2, 1.4, 1.3, 1.3);
decal('oil1', -5.5, -16.2, 1.5, 1.5, 0.7);
// standing water
decal('puddle1', 1.6, 9.8, 2.4, 1.7);
decal('puddle2', -1.7, 15.2, 2, 1.5, 0.6);
decal('puddle1', 0.8, -6.2, 2.8, 1.8, 2.4);
decal('puddle2', -13.6, 5.2, 3, 2.2);
decal('puddle1', 14.4, -1.3, 2.4, 1.8, 1.3);
decal('puddle2', 19.8, 9.6, 2.6, 2);
decal('puddle1', 3.4, -13.4, 2.2, 1.7, 0.5);
decal('puddle2', -19, 20.4, 3.2, 2.4, 2.8);
decal('puddle1', 9.4, 21.6, 2.4, 1.8, 1.9);
// covers
decal('manhole', 1.3, 2.8, 0.9, 0.9);
decal('manhole', -1.2, -8.4, 0.9, 0.9, 0.5);
decal('manhole', -6.6, -13.6, 0.9, 0.9);
decal('drain', 2.72, 6, 0.45, 0.6);
decal('drain', -2.72, 12.5, 0.45, 0.6);
decal('drain', 2.72, -4, 0.45, 0.6);
// dirt washed off the road and out of the corners
decal('dirt1', -2.5, 3.8, 2.2, 2.2);
decal('dirt2', 2.4, 20.3, 2.2, 2.2, 1);
decal('dirt1', -2.4, -9.6, 2.2, 2.2, 2);
decal('dirt2', -24.4, 3, 3, 3);
decal('dirt1', 24.2, 14.4, 2.6, 2.6, 0.8);
decal('dirt2', -9, 12.4, 2.8, 2.8, 1.7);
decal('dirt1', 8.2, -0.8, 2.4, 2.4, 0.3);
decal('dirt2', -5.5, 24.2, 2.4, 2.4, 2.6);

B.decor.push(
  { kind: 'spot', x: 2.3, y: 7.3, z: -15.1, yaw0: Math.PI - 1.0, yaw1: Math.PI + 1.0, speed: 0.32, phase: 0, pitch: -0.3 },
  { kind: 'spot', x: 10.1, y: 3.6, z: -10.1, yaw0: 1.9, yaw1: 3.3, speed: 0.26, phase: 1.7, pitch: -0.2 },
  { kind: 'antenna', x: -14, y: 3.3, z: -20, h: 6 },
  { kind: 'antenna', x: 20.5, y: 3.3, z: -20.5, h: 3.5 },
  { kind: 'sign', text: 'CHECKPOINT', x: -8.5, y: 2.45, z: 14.84, axis: 'x', face: -1, w: 2.2, h: 0.34 },
  { kind: 'sign', text: 'MOTOR POOL', x: 16, y: 2.72, z: -9.84, axis: 'x', face: 1, w: 2.4, h: 0.3 },
  { kind: 'sign', text: 'HQ', x: -9.84, y: 2.6, z: -14.5, axis: 'z', face: 1, w: 0.8, h: 0.4 },
  { kind: 'sign', text: 'GATE 2', x: -6.3, y: 2.55, z: 25.75, axis: 'x', face: -1, w: 1.8, h: 0.45 },
  { kind: 'skyline', seed: 77, trees: 44, blocks: 14, keepOut: [[33, -33, 8]] },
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
// perimeter notices (between the pillars, which stand every 4 m)
poster('restricted', -8.2, 1.7, 25.75, 'x', -1);
poster('curfew', 8, 1.7, 25.75, 'x', -1);
poster('notice', -25.75, 1.7, 5.2, 'z', 1);
poster('hardhat', -25.75, 1.7, -1.6, 'z', 1);
poster('nosmoking', -25.75, 1.7, 17.4, 'z', 1);
poster('speed', 25.75, 1.7, 3.4, 'z', -1);
poster('keepclear', 25.75, 1.7, -9.8, 'z', -1);
poster('restricted', 25.75, 1.7, 21.4, 'z', -1);
poster('notice', 7.8, 1.7, -25.75, 'x', 1);
// on the buildings
poster('restricted', -16.2, 1.9, -11.85, 'x', 1);
poster('notice', -11.6, 1.7, -11.85, 'x', 1);
poster('curfew', -9.85, 1.7, -14.2, 'z', 1);
poster('hardhat', 20.2, 1.7, -9.85, 'x', 1);
poster('speed', 9.85, 1.7, -15.4, 'z', -1);
poster('gate', -7, 1.6, 14.85, 'x', -1);
poster('nosmoking', 15.5, 1.6, 13.85, 'x', -1);
poster('hardhat', 13.85, 1.6, 15.2, 'z', -1);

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
