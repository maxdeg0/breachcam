// SAFEHOUSE — a two-floor apartment building at night.
// Ground floor: entry hall (open to the atrium above), living room, kitchen, central hallway, bathroom,
// utility room, back entry and two switchback staircases. Upper floor: master bedroom (hostage), office,
// second bedroom, bathroom, storage, a ring of galleries around the atrium and a balcony over the hall.
// Outside: a walled yard with a front gate, a driveway and a back door, so the building can be circled.
import type { MatId } from '../map.js';
import { MapBuilder, door, gap, window, type Rect } from '../mapkit.js';

const F2 = 3.2; // upper floor level (3.0 m clear height + 0.2 m slab)
const WARM = 0xffc890;
const COOL = 0xd8e4ff;
const MOON = 0x9fb8ff;
const SODIUM = 0xffb060;

const B = new MapBuilder('safehouse', 'Safehouse', 'Two-floor apartment: living room, kitchen, atrium, two staircases. Hostage held upstairs.', {
  sky: true,
  fog: 0.026,
  fogColor: 0x06080d,
  ambient: 0.035,
  ambientColor: 0x7f8fae,
  moon: { dir: [-0.55, 0.62, 0.56], color: MOON, intensity: 3.2 },
  env: 0.22,
  far: 110,
  exposure: 1.1,
});

// ------------------------------------------------------------------ slabs
// yard (asphalt) around the building footprint, building ground slab, upper floor with stairwell + atrium holes, roof
B.slab(-13, -10, 13, 14, 0, 0.2, 'asphalt', 'concrete', [[-9.15, -6.15, 9.15, 6.15]], 'floor');
B.slab(-9.15, -6.15, 9.15, 6.15, 0, 0.2, 'boards', 'concrete', [], 'floor');
const holes: Rect[] = [
  [-4.9, -5.85, -1.1, -1.9], // stairwell A
  [6.1, -5.85, 8.85, -1.9], // stairwell B
  [-1.4, 2.5, 1.4, 5.85], // atrium over the entry hall
];
B.slab(-8.85, -5.85, 8.85, 5.85, F2, 0.2, 'boards', 'ceil', holes, 'slab');
B.slab(-9.15, -6.15, 9.15, 6.15, 6.4, 0.2, 'roof', 'ceil', [], 'roof');

// ------------------------------------------------------------------ exterior walls (brick outside, plaster inside)
const EXT = { t: 0.3 } as const;
// ground storey
B.wallX(6, -9.15, 9.15, { ...EXT, h: 3.2, mat: 'brick', matNeg: 'plaster', openings: [door(0, 1.2, 1.9, -1, 1), window(-6.6, 1.5), window(-3.9, 1.5), window(5.2, 1.8)] });
B.wallX(-6, -9.15, 9.15, {
  ...EXT,
  h: 3.2,
  mat: 'plaster',
  matNeg: 'brick',
  openings: [door(4.5, 1.0, 1.8, 1, -1), window(1, 1.0), window(-7, 0.8, 1.5, 0.6), window(-3, 1.2, 2.5, 0.6), window(7.5, 1.0, 2.5, 0.6)],
});
B.wallZ(-9, -5.85, 5.85, { ...EXT, h: 3.2, mat: 'plaster', matNeg: 'brick', openings: [window(3.5, 1.6), window(0, 1.0), window(-3.5, 0.8, 1.5, 0.6)] });
B.wallZ(9, -5.85, 5.85, { ...EXT, h: 3.2, mat: 'brick', matNeg: 'plaster', openings: [window(3.5, 1.6), window(0, 1.0), window(-5.1, 1.0, 2.5, 0.6)] });
// upper storey
B.wallX(6, -9.15, 9.15, { ...EXT, y: F2, mat: 'brick', matNeg: 'plaster', openings: [window(-6.6, 1.5), window(-3.9, 1.5), window(-2.25, 1.0), window(0, 1.8, 0.9, 1.6), window(2.25, 1.0), window(5.2, 1.8)] });
B.wallX(-6, -9.15, 9.15, { ...EXT, y: F2, mat: 'plaster', matNeg: 'brick', openings: [window(1, 1.2), window(4.5, 1.0), window(-7, 0.8, 1.5, 0.6), window(-3, 1.2), window(7.5, 1.0)] });
B.wallZ(-9, -5.85, 5.85, { ...EXT, y: F2, mat: 'plaster', matNeg: 'brick', openings: [window(3.5, 1.6), window(0, 1.0), window(-3.5, 0.8, 1.5, 0.6)] });
B.wallZ(9, -5.85, 5.85, { ...EXT, y: F2, mat: 'brick', matNeg: 'plaster', openings: [window(3.5, 1.6), window(0, 1.0), window(-3.5, 1.0)] });

// ------------------------------------------------------------------ ground floor partitions
B.wallZ(-1.5, 1.1, 5.85, { mat: 'plaster', openings: [gap(3.6, 2.2, 2.4)] }); // living | entry (archway)
B.wallZ(1.5, 1.1, 5.85, { mat: 'plaster', openings: [door(3.5, 1.0, 1.8, 1, -1)] }); // entry | kitchen
B.wallX(1, -8.85, -1.5, { mat: 'plaster', openings: [door(-5, 1.1, 1.7, 1, -1)] }); // living | hallway
B.wallX(1, 1.5, 8.85, { mat: 'plaster', openings: [door(5, 1.0, 1.6, 1, 1)] }); // kitchen | hallway
// hallway south wall, room by room (mat = hallway side, matNeg = room side)
B.wallX(-1, -8.85, -5, { mat: 'plaster', matNeg: 'tile', wainscotNeg: 'tile', openings: [door(-7, 0.9, 1.7, -1, 1)] }); // bathroom
B.wallX(-1, -5, -1, { mat: 'plaster', openings: [gap(-4.0, 1.8, 2.4)] }); // stairwell A
B.wallX(-1, -1, 3, { mat: 'plaster', matNeg: 'concrete', openings: [door(1, 1.0, 1.8, -1, -1)] }); // utility
B.wallX(-1, 3, 6, { mat: 'plaster', matNeg: 'concrete', openings: [door(4.5, 1.0, 1.75, -1, 1)] }); // back entry
B.wallX(-1, 6, 8.85, { mat: 'plaster', openings: [gap(8.25, 1.3, 2.4)] }); // stairwell B
B.wallZ(-5, -5.85, -1.1, { mat: 'plaster', matNeg: 'tile', wainscotNeg: 'tile' }); // bathroom | stairwell A
B.wallZ(-1, -5.85, -1.1, { mat: 'plaster' }); // stairwell A | utility
B.wallZ(3, -5.85, -1.1, { mat: 'concrete' }); // utility | back entry
B.wallZ(6, -5.85, -1.1, { mat: 'plaster' }); // back entry | stairwell B

// ------------------------------------------------------------------ stairs (switchback: flight 1 up to a landing, flight 2 back)
// stairwell A (west): flight 1 x -4.9..-3.1 going north, flight 2 x -2.9..-1.1 coming back south
B.stairs({ x0: -4.9, z0: -4.3, x1: -3.1, z1: -1.9, dir: 'z-', y0: 0, y1: 1.6, steps: 8 });
B.box([-4.9, 0, -5.85], [-1.1, 1.6, -4.3], 'concrete', { tag: 'stair' }); // landing
B.stairs({ x0: -2.9, z0: -4.3, x1: -1.1, z1: -1.9, dir: 'z+', y0: 1.6, y1: F2, steps: 8, base: 0 });
B.wallZ(-3.0, -4.3, -1.9, { h: 4.2, mat: 'plaster', cap: true }); // divider between the flights
// stairwell B (east): flight 1 x 7.6..8.85 going north, flight 2 x 6.1..7.4 coming back south
B.stairs({ x0: 7.6, z0: -4.3, x1: 8.85, z1: -1.9, dir: 'z-', y0: 0, y1: 1.6, steps: 8 });
B.box([6.1, 0, -5.85], [8.85, 1.6, -4.3], 'concrete', { tag: 'stair' });
B.stairs({ x0: 6.1, z0: -4.3, x1: 7.4, z1: -1.9, dir: 'z+', y0: 1.6, y1: F2, steps: 8, base: 0 });
B.wallZ(7.5, -4.3, -1.9, { h: 4.2, mat: 'plaster', cap: true });

// ------------------------------------------------------------------ upper floor partitions
B.wallX(1, -8.85, -3, { y: F2, mat: 'plaster', openings: [door(-6, 1.1, 1.7, 1, 1)] }); // master bedroom | hallway
B.wallZ(-3, 1.1, 5.85, { y: F2, mat: 'plaster', openings: [door(4.5, 1.0, 1.8, -1, 1)] }); // master bedroom | west gallery
B.wallZ(-1.5, 2.5, 5.85, { y: F2, mat: 'plaster' }); // atrium west wall
B.wallZ(1.5, 2.5, 5.85, { y: F2, mat: 'plaster' }); // atrium east wall
B.wallX(1, 3, 8.85, { y: F2, mat: 'plaster', openings: [door(6, 1.0, 1.7, 1, -1)] }); // office | hallway
B.wallZ(3, 1.1, 5.85, { y: F2, mat: 'plaster', openings: [door(4.5, 1.0, 1.8, 1, -1)] }); // office | east gallery
B.wallX(-1, -8.85, -5, { y: F2, mat: 'plaster', matNeg: 'tile', wainscotNeg: 'tile', openings: [door(-7, 0.9, 1.7, -1, 1)] }); // bathroom 2
B.wallX(-1, -5, -1, { y: F2, mat: 'plaster', openings: [gap(-2.0, 1.8, 2.4)] }); // stairwell A (top of flight 2)
B.wallX(-1, -1, 3, { y: F2, mat: 'plaster', openings: [door(1, 1.0, 1.8, -1, -1)] }); // bedroom 2
B.wallX(-1, 3, 6, { y: F2, mat: 'plaster', matNeg: 'concrete', openings: [door(4.5, 1.0, 1.6, -1, 1)] }); // storage
B.wallX(-1, 6, 8.85, { y: F2, mat: 'plaster', openings: [gap(6.75, 1.3, 2.4)] }); // stairwell B (top of flight 2)
B.wallZ(-5, -5.85, -1.1, { y: F2, mat: 'plaster', matNeg: 'tile', wainscotNeg: 'tile' });
B.wallZ(-1, -5.85, -1.1, { y: F2, mat: 'plaster' });
B.wallZ(3, -5.85, -1.1, { y: F2, mat: 'concrete' });
B.wallZ(6, -5.85, -1.1, { y: F2, mat: 'plaster' });
// parapets: balcony over the entry hall, and the open side of each stairwell
B.box([-1.4, F2, 2.44], [1.4, F2 + 1.0, 2.56], 'plaster', { tag: 'rail' });
B.box([-4.9, F2, -1.96], [-2.95, F2 + 1.0, -1.84], 'plaster', { tag: 'rail' });
B.box([7.55, F2, -1.96], [8.85, F2 + 1.0, -1.84], 'plaster', { tag: 'rail' });

// ------------------------------------------------------------------ yard
B.wallX(14, -13, 13, { h: 2.6, t: 0.3, mat: 'brick', cap: true, openings: [gap(0, 4.4, 2.6)] });
B.wallX(-10, -13, 13, { h: 2.6, t: 0.3, mat: 'brick', cap: true });
B.wallZ(-13, -10, 14, { h: 2.6, t: 0.3, mat: 'brick', cap: true });
B.wallZ(13, -10, 14, { h: 2.6, t: 0.3, mat: 'brick', cap: true });
B.mapBounds = { minX: -12.6, maxX: 12.6, minZ: -9.6, maxZ: 13.6 };
// porch canopy
B.vbox([-1.5, 2.55, 6.15], [1.5, 2.67, 7.7], 'wood');
B.box([-1.42, 0, 7.5], [-1.3, 2.55, 7.62], 'wood', { tag: 'rail' });
B.box([1.3, 0, 7.5], [1.42, 2.55, 7.62], 'wood', { tag: 'rail' });

// ------------------------------------------------------------------ props
// yard
B.prop('sedan', -9.5, 12.3, 4.5, 1.9, 1.45, 0, { color: 0x2b3a4a });
B.prop('pickup', 9.9, 12.2, 5.0, 2.0, 1.75, 0, { color: 0x4a2a22 });
B.prop('dumpster', 11.3, -3, 1.2, 2.0, 1.3, 0, { color: 0x2f4a3a });
B.prop('acunit', -2, -6.65, 1.0, 0.5, 0.8);
B.prop('acunit', 7, -6.65, 1.0, 0.5, 0.8);
B.prop('crate', 2.9, -6.6, 0.9, 0.9, 0.9);
B.prop('crate', 6.6, -6.7, 0.7, 0.7, 0.6);
B.prop('barrel', -12.3, 2.2, 0.6, 0.6, 0.9);
B.prop('sandbags', -3.4, 9.6, 2.2, 0.6, 0.9);
B.prop('sandbags', 3.4, 9.6, 2.2, 0.6, 0.9);
B.prop('crate', -12.2, -3.2, 1.0, 1.0, 1.0);
// living room
B.prop('sofa', -8.3, 3.4, 0.9, 2.2, 0.8);
B.prop('table', -6.8, 3.4, 0.7, 1.2, 0.42);
B.prop('armchair', -6.9, 5.2, 0.85, 0.85, 0.8);
B.prop('cabinet', -3.2, 1.45, 1.8, 0.5, 0.55);
B.prop('tv', -3.2, 1.42, 1.3, 0.12, 0.8, 0.55);
B.prop('shelf', -8.55, 1.9, 0.4, 1.4, 2.0);
B.prop('floorlamp', -8.3, 5.2, 0.4, 0.4, 1.6);
B.prop('plant', -1.95, 5.4, 0.5, 0.5, 1.2);
// kitchen
B.prop('kitchen', 8.5, 3.6, 0.7, 2.0, 1.58, 0, { rot: 1 }); // kitchenette unit against the east wall (rot 1: doors face the room)
B.prop('counter', 8.45, 2.2, 0.7, 0.8, 0.9);
B.prop('counter', 8.45, 5.0, 0.7, 0.8, 0.9);
B.prop('counter', 6.9, 1.45, 2.8, 0.7, 0.9);
B.prop('stove', 8.45, 1.45, 0.7, 0.7, 0.9);
B.prop('fridge', 2.15, 5.4, 0.8, 0.75, 1.9);
B.prop('table', 5.0, 4.9, 1.6, 0.9, 0.75);
B.prop('chair', 4.6, 3.95, 0.45, 0.45, 0.9);
B.prop('chair', 5.4, 3.95, 0.45, 0.45, 0.9);
// hallway
B.prop('cabinet', 6.5, 0.62, 1.4, 0.45, 1.0);
B.prop('crate', -2.2, 0.5, 0.7, 0.7, 0.7);
// bathroom
B.prop('tub', -7.0, -5.4, 1.7, 0.75, 0.6);
B.prop('toilet', -8.5, -3.2, 0.45, 0.6, 0.45);
B.prop('sink', -5.45, -3.4, 0.5, 1.2, 0.85);
// utility
B.prop('washer', -0.45, -5.4, 0.65, 0.65, 0.9);
B.prop('washer', 0.3, -5.4, 0.65, 0.65, 0.9);
B.prop('shelf', 2.55, -3.6, 0.45, 2.0, 2.0);
B.prop('tank', 2.3, -5.3, 0.6, 0.6, 1.6);
B.prop('crate', -0.3, -2.6, 0.8, 0.8, 0.8);
// back entry
B.prop('locker', 5.55, -3.5, 0.5, 1.2, 1.9, 0, { color: 0x4b5560 });
B.prop('crate', 3.6, -4.2, 0.9, 0.9, 0.9);
// master bedroom (upper)
B.prop('bedroomset', -7.45, 2.2, 1.51, 2.1, 1.55, F2); // bunk bed in the master bedroom
B.prop('cabinet', -3.45, 2.2, 0.6, 1.6, 2.0, F2);
B.prop('desk', -5.25, 5.45, 1.4, 0.7, 1.15, F2);
B.prop('chair', -5.5, 3.6, 0.5, 0.5, 0.9, F2);
B.prop('cabinet', -8.5, 1.5, 0.5, 0.5, 0.5, F2);
B.prop('sofa', -4.0, 5.35, 1.8, 0.85, 0.8, F2);
// office (upper)
B.prop('desk', 7.9, 3.4, 0.9, 1.8, 1.15, F2);
B.prop('chair', 7.0, 3.4, 0.5, 0.5, 0.9, F2);
B.prop('desk', 4.4, 5.4, 1.6, 0.75, 1.15, F2);
B.prop('shelf', 3.45, 2.4, 0.45, 1.6, 2.0, F2);
B.prop('serverrack', 8.4, 5.4, 0.7, 0.7, 2.0, F2);
B.prop('safe', 3.6, 5.35, 0.7, 0.6, 0.9, F2);
// galleries + upper hallway
B.prop('plant', -2.5, 5.4, 0.5, 0.5, 1.2, F2);
B.prop('plant', 2.5, 5.4, 0.5, 0.5, 1.2, F2);
B.prop('crate', 3.2, 0.5, 0.8, 0.7, 0.7, F2);
B.prop('cabinet', -4.0, -0.62, 1.2, 0.45, 1.0, F2);
// bedroom 2 (upper)
B.prop('bed', 1.9, -4.7, 1.6, 2.0, 0.5, F2);
B.prop('cabinet', -0.5, -3.0, 0.6, 1.6, 2.0, F2);
B.prop('desk', 0.3, -5.45, 1.4, 0.7, 1.15, F2);
// bathroom 2 (upper)
B.prop('tub', -7.0, -5.4, 1.7, 0.75, 0.6, F2);
B.prop('toilet', -8.5, -2.2, 0.45, 0.6, 0.45, F2);
B.prop('sink', -5.45, -3.0, 0.5, 1.2, 0.85, F2);
// storage (upper)
B.prop('shelf', 5.55, -4.0, 0.45, 2.0, 2.0, F2);
B.prop('boxstack', 3.6, -5.2, 0.9, 0.8, 1.1, F2);
B.prop('crate', 3.6, -3.4, 0.8, 0.8, 0.8, F2);
B.prop('totes', 5.4, -1.6, 0.6, 0.45, 0.9, F2);

// ------------------------------------------------------------------ lights
// ground floor
B.light(-5.6, 2.9, 3.5, WARM, 3.0); // living room
B.light(5.2, 2.9, 3.4, 0xdfe8ff, 2.6); // kitchen
B.light(0, 4.9, 3.8, WARM, 7, 0, { kind: 'bulb', hang: 6.2 }); // atrium chandelier
B.light(-6, 2.9, 0, WARM, 2.0);
B.light(0, 2.9, 0, WARM, 2.0, 1);
B.light(6, 2.9, 0, WARM, 2.0);
B.light(-7, 2.9, -3.5, 0xcfe8ff, 1.8, 2); // bathroom
B.light(1, 2.9, -3.5, 0xffe2b8, 1.8); // utility
B.light(4.5, 2.9, -3.5, COOL, 1.6); // back entry
B.light(-3, 5.9, -3.5, WARM, 2.4); // stairwell A
B.light(7.5, 5.9, -3.5, WARM, 2.0, 1); // stairwell B
// upper floor
B.light(-6, 6.1, 3.5, WARM, 2.2, 1); // master bedroom
B.light(6, 6.1, 3.5, COOL, 2.4); // office
B.light(1, 6.1, -3.5, WARM, 1.8); // bedroom 2
B.light(-7, 6.1, -3.5, 0xcfe8ff, 1.6); // bathroom 2
B.light(4.5, 6.1, -3.5, WARM, 1.2, 2); // storage
B.light(-2.25, 6.1, 3.6, WARM, 1.6); // west gallery
B.light(2.25, 6.1, 3.6, WARM, 1.6); // east gallery
B.light(0, 6.1, 1.75, WARM, 1.8); // balcony
B.light(-6, 6.1, 0, WARM, 2.0);
B.light(0, 6.1, 0, WARM, 2.0);
B.light(6, 6.1, 0, WARM, 2.0);
// outside
B.light(-11.4, 5.6, 12.4, SODIUM, 30, 0, { kind: 'street', dir: [0.7, -0.7] });
B.light(0, 2.42, 6.7, WARM, 2.6, 0, { kind: 'bulb' }); // porch
B.light(4.5, 2.5, -6.5, COOL, 2.4, 0, { kind: 'bulb' }); // back door
B.decor.push(
  { kind: 'accent', pos: [-8.3, 1.5, 5.2], color: WARM, intensity: 1.4 }, // living room floor lamp
  { kind: 'accent', pos: [-8.5, F2 + 0.75, 1.5], color: WARM, intensity: 1.2 }, // master nightstand
  { kind: 'accent', pos: [7.9, F2 + 1.0, 3.0], color: WARM, intensity: 1.3 }, // office desk lamp
  { kind: 'accent', pos: [8.1, 1.65, 3.6], color: 0xffdcb8, intensity: 1.2 }, // kitchen worktop light
  { kind: 'accent', pos: [-5.6, 1.9, -3.4], color: 0xd8ecff, intensity: 1.1 }, // bathroom mirror
  { kind: 'accent', pos: [-5.6, F2 + 1.9, -3.0], color: 0xd8ecff, intensity: 1.1 },
);

// ------------------------------------------------------------------ dressing
const finish = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, floor?: MatId, ceil?: MatId): void => {
  B.decor.push({ kind: 'finish', x0, z0, x1, z1, y0, y1, ...(floor ? { floor } : {}), ...(ceil ? { ceil } : {}) });
};
finish(-8.85, 1.1, -1.6, 5.85, -0.5, 0.5, 'boards'); // living room
finish(-1.4, 1.1, 1.4, 5.85, -0.5, 0.5, 'tile'); // entry hall
finish(1.6, 1.1, 8.85, 5.85, -0.5, 0.5, 'tile'); // kitchen
finish(-8.85, -5.85, -5.1, -1.1, -0.5, 0.5, 'tile'); // bathroom
finish(-0.9, -5.85, 2.9, -1.1, -0.5, 0.5, 'concrete'); // utility
finish(3.1, -5.85, 5.9, -1.1, -0.5, 0.5, 'concrete'); // back entry
finish(-4.9, -5.85, -1.1, -1.1, -0.5, 0.5, 'concrete'); // stairwell A
finish(6.1, -5.85, 8.85, -1.1, -0.5, 0.5, 'concrete'); // stairwell B
finish(-8.85, 1.1, -3.1, 5.85, 3.0, 3.4, 'carpet'); // master bedroom
finish(3.1, 1.1, 8.85, 5.85, 3.0, 3.4, 'carpet'); // office
finish(-0.9, -5.85, 2.9, -1.1, 3.0, 3.4, 'carpet'); // bedroom 2
finish(-8.85, -5.85, -5.1, -1.1, 3.0, 3.4, 'tile'); // bathroom 2
finish(3.1, -5.85, 5.9, -1.1, 3.0, 3.4, 'concrete'); // storage
B.decor.push(
  { kind: 'pipe', x0: -8.6, z0: 0.75, x1: 8.6, z1: 0.75, y: 2.86, r: 0.028 },
  { kind: 'pipe', x0: -8.6, z0: -0.75, x1: 8.6, z1: -0.75, y: 2.9, r: 0.02 },
  { kind: 'pipe', x0: -8.6, z0: 0.75, x1: 8.6, z1: 0.75, y: 6.06, r: 0.028, hang: 6.2 },
  { kind: 'pipe', x0: -8.6, z0: -0.75, x1: 8.6, z1: -0.75, y: 6.1, r: 0.02, hang: 6.2 },
  { kind: 'clutter', x: -8.5, z: 0.6 },
  { kind: 'clutter', x: 7.9, z: -0.6 },
  { kind: 'clutter', x: -5.4, z: 5.5 },
  { kind: 'clutter', x: 3.6, z: 1.5 },
  { kind: 'clutter', x: 2.6, z: -5.5 },
  { kind: 'clutter', x: 3.5, z: -5.5, y: F2 },
  { kind: 'clutter', x: 8.5, z: 1.5, y: F2 },
  { kind: 'clutter', x: -8.5, z: 5.5, y: F2 },
  { kind: 'clutter', x: 10.2, z: 9.5 },
  { kind: 'clutter', x: -10.8, z: -8.6 },
  { kind: 'ammo', x: -6.8, y: 0.42, z: 3.4, rot: 0.5 }, // coffee table
  { kind: 'ammo', x: 5.0, y: 0.75, z: 4.9, rot: 1.2 }, // kitchen table
  { kind: 'ammo', x: 8.45, y: 0.9, z: 4.4, rot: 1.57 }, // kitchen counter
  { kind: 'ammo', x: -5.25, y: F2 + 0.75, z: 5.45, rot: 0.2 }, // master desk
  { kind: 'ammo', x: 4.4, y: F2 + 0.75, z: 5.4, rot: 2.2 }, // office desk
  { kind: 'sign', text: '2F', x: -3.0, y: 1.9, z: -1.85, axis: 'x', face: 1, w: 0.5, h: 0.3 },
  { kind: 'sign', text: '2F', x: 7.5, y: 1.9, z: -1.85, axis: 'x', face: 1, w: 0.5, h: 0.3 },
  { kind: 'bush', x: -7.6, z: 6.9, s: 0.9 },
  { kind: 'bush', x: -5.0, z: 6.9, s: 0.75 },
  { kind: 'bush', x: 3.4, z: 6.9, s: 0.8 },
  { kind: 'bush', x: 7.6, z: 6.9, s: 0.9 },
  { kind: 'bush', x: -10.2, z: -6.9, s: 0.85 },
  { kind: 'antenna', x: 6.5, y: 6.4, z: -3, h: 2.6 },
  { kind: 'exfil', x: 0, y: 0, z: 12.6 },
  { kind: 'exfil', x: -11.2, y: 0, z: -8.4 },
);

// ------------------------------------------------------------------ navigation (AI waypoints)
const N = (id: number, x: number, z: number, links: number[], y = 0): void => B.node(id, x, z, links, y);
// outside loop
N(0, 0, 11.8, [1, 17, 19]);
N(1, 0, 7.6, [0, 2]);
// entry hall
N(2, 0, 5.0, [1, 3]);
N(3, 0, 3.5, [2, 4, 20, 23]);
N(4, 0, 0, [3, 5, 8]);
// hallway (a node in front of every door)
N(5, -5, 0, [4, 6, 7, 21]);
N(6, -7, 0, [5, 24]);
N(7, -4, 0, [5, 25]);
N(8, 1, 0, [4, 9, 26]);
N(9, 4.5, 0, [8, 11, 27]);
N(11, 5, 0, [9, 10, 28]);
N(10, 8.25, 0, [11, 30]);
// living room
N(20, -3.0, 3.6, [3, 21, 22]);
N(21, -5.0, 2.2, [5, 20, 22]);
N(22, -5.6, 4.4, [20, 21]);
// kitchen
N(23, 3.0, 3.2, [3, 28, 29]);
N(28, 5.0, 2.2, [11, 23]);
N(29, 6.8, 3.0, [23, 28]);
// rooms off the hallway
N(24, -7, -2.2, [6]);
N(26, 1, -2.2, [8]);
N(27, 4.5, -2.2, [9, 13]);
N(13, 4.5, -7.5, [27, 14, 15]);
// yard loop
N(14, 9.9, -7.8, [13, 16]);
N(16, 9.9, 8.5, [14, 17]);
N(17, 4, 10.5, [16, 0]);
N(15, -11.2, -7.8, [13, 18]);
N(18, -11.2, 8.5, [15, 19]);
N(19, -4, 10.5, [18, 0]);
// stairwell A
N(25, -4.0, -1.4, [7, 31]);
N(31, -4.0, -5.1, [25, 32], 1.6);
N(32, -2.0, -5.1, [31, 33], 1.6);
N(33, -2.0, -1.5, [32, 40], F2);
// stairwell B
N(30, 8.25, -1.4, [10, 34]);
N(34, 8.25, -5.1, [30, 35], 1.6);
N(35, 6.75, -5.1, [34, 36], 1.6);
N(36, 6.75, -1.5, [35, 59], F2);
// upper hallway (U = upper-floor node)
const U = (id: number, x: number, z: number, links: number[]): void => B.node(id, x, z, links, F2);
U(40, -2.0, 0, [33, 41, 42, 43]);
U(41, 0, 0, [40, 44, 45, 54, 56]);
U(42, -7, 0, [40, 47]);
U(43, -6, 0, [40, 42, 48]);
U(44, 1, 0, [41, 49]);
U(45, 4.5, 0, [41, 50]);
U(46, 6, 0, [59, 51]);
N(59, 6.75, 0, [36, 46], F2);
// master bedroom
N(48, -5.9, 2.0, [43, 52], F2);
U(52, -4.0, 4.5, [48, 53]);
U(53, -2.25, 4.5, [52, 54]);
U(54, -2.25, 1.75, [53, 55, 41]);
U(55, 0, 1.75, [54, 56]);
U(56, 2.25, 1.75, [55, 57, 41]);
U(57, 2.25, 4.5, [56, 58]);
// office
U(58, 4.0, 4.5, [57, 51]);
U(51, 6, 2.2, [46, 58]);
// upper rooms
U(47, -7, -2.2, [42]);
U(49, 1, -2.2, [44]);
U(50, 4.5, -2.2, [45]);

// ------------------------------------------------------------------ gameplay points
B.hostage = { pos: [-5.5, F2, 3.6], yaw: -Math.PI / 2 }; // master bedroom, upstairs
B.extraction = [
  [0, 0, 12.6], // front gate
  [-11.2, 0, -8.4], // back corner of the yard
];
B.spawn(-1.2, 11.2, 0);
B.spawn(1.2, 11.2, 0);
B.spawn(-1.2, 12.4, 0);
B.spawn(1.2, 12.4, 0);
// hostiles, most important first (the server fields 3 + operators of them)
B.enemy(0, 1.75, Math.PI, [55, 54], F2); // balcony over the entry
B.enemy(-4.5, 3.2, Math.PI / 2, [48, 52], F2); // master bedroom
B.enemy(0, 0, Math.PI / 2, [41, 40, 59], F2); // upper hallway
B.enemy(6.8, 3.0, Math.PI / 2, [29, 23], 0); // kitchen
B.enemy(-5.6, 4.4, Math.PI, [22, 21], 0); // living room
B.enemy(1, -2.2, 0, [26, 8], 0); // utility
B.enemy(4.5, -7.5, 0, [13, 14], 0); // back yard
B.enemy(6, 2.2, Math.PI, [51, 58], F2); // office
B.enemy(1, -2.2, 0, [49, 44], F2); // bedroom 2
B.enemy(-7, 0, -Math.PI / 2, [6, 5], 0); // hallway

export const SAFEHOUSE = B.build();
