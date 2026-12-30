// BREACHCAM level data types + the map registry.
// Every map is plain data (boxes, props, lights, nav nodes, decor) that is the single source of truth
// for BOTH the renderer (meshes) and the server (collision, line of sight, hitscan, AI, movement
// validation). Coordinates: Y up, metres. Walls sit on the lines they are given; see mapkit.ts for
// the builder the hand-designed maps are written with.
import type { Vec3 } from './math.js';
import { COMPOUND_V1 } from './maps/compound_v1.js';
import { SAFEHOUSE } from './maps/safehouse.js';
import { WAREHOUSE } from './maps/warehouse.js';
import { COMPOUND } from './maps/compound.js';


export type MatId =
  | 'tile'
  | 'plaster'
  | 'concrete'
  | 'wood'
  | 'boards'
  | 'crate'
  | 'metal'
  | 'carpet'
  | 'ceil'
  | 'corrugated'
  | 'cladding'
  | 'roof'
  | 'brick'
  | 'asphalt'
  | 'dirt'
  | 'grate'
  | 'rail'
  | 'fence'
  | 'plank'
  | 'stone'
  // real Poly Haven sets used by the upgraded Compound (see src/render/textures.ts)
  | 'brickwall'
  | 'precast'
  | 'roadasphalt'
  | 'gravel'
  | 'iron'
  /** Painted yellow/black hazard stripes (gate posts, boom housing). */
  | 'hazard';

/** What a box is, so the renderer knows which faces can never be seen. */
export type BoxTag = 'wall' | 'floor' | 'slab' | 'roof' | 'stair' | 'rail' | 'block';

export interface Box {
  min: Vec3;
  max: Vec3;
  /** Material of the +X / +Z / top faces. */
  mat: MatId;
  /** Material of the -X / -Z faces (defaults to `mat`). */
  matNeg?: MatId;
  matTop?: MatId;
  matBottom?: MatId;
  /** Optional lower-wall material (0..WAINSCOT_H above `wainscotY`) on the positive side. */
  wainscot?: MatId;
  /** Optional lower-wall material on the negative side. */
  wainscotNeg?: MatId;
  /** Height of the floor line the wainscot band starts from (default 0). */
  wainscotY?: number;
  collide: boolean;
  tag?: BoxTag;
  /** Free-standing wall: its top face can be seen. */
  cap?: boolean;
  /** Collider only: not drawn (railings, whose look comes from decor). */
  hidden?: boolean;
}

export interface DoorDef {
  x: number;
  z: number;
  /** Floor height the door stands on. */
  y: number;
  /** Direction the wall runs: 'x' = wall along X (door normal along Z). */
  axis: 'x' | 'z';
  width: number;
  height: number;
  /** Opening angle in radians. */
  open: number;
  /** +1/-1: which way (along the wall normal axis) the leaf swings. */
  swing: 1 | -1;
  /** +1/-1: which end of the opening holds the hinge. */
  hinge: 1 | -1;
}

export type PropKind =
  | 'crate'
  | 'shelf'
  | 'table'
  | 'sofa'
  | 'bed'
  | 'counter'
  | 'cabinet'
  | 'barrel'
  | 'chair'
  | 'sink'
  | 'toilet'
  | 'partition'
  | 'desk'
  // Tripo-generated props (rendered from public/assets/models/tripo; plain boxes until the models load)
  | 'armchair'
  | 'container'
  | 'rack'
  | 'pallet'
  | 'boxstack'
  | 'ammocrate'
  | 'drum'
  | 'forklift'
  | 'palletjack'
  | 'barrier'
  | 'totes'
  | 'generator'
  | 'workbench'
  | 'sandbags'
  // procedural set dressing
  | 'fridge'
  | 'stove'
  | 'tub'
  | 'washer'
  | 'safe'
  | 'serverrack'
  | 'tv'
  | 'floorlamp'
  | 'plant'
  | 'locker'
  | 'bunk'
  | 'dumpster'
  | 'tires'
  | 'acunit'
  | 'cone'
  | 'tank'
  | 'floodlight'
  | 'sedan'
  | 'pickup'
  | 'van'
  | 'truck'
  | 'suv'
  // real models (rendered from public/assets/models; a plain stand-in until the model has loaded)
  | 'milpickup'
  | 'armoredsuv'
  | 'watertower'
  | 'lathe'
  | 'kitchen'
  | 'bedroomset'
  | 'tyre'
  | 'trashbag'
  | 'utilitybox'
  | 'propane'
  | 'shrub'
  | 'steelbarrel';

export interface PropDef {
  kind: PropKind;
  x: number;
  z: number;
  w: number; // size along X
  d: number; // size along Z
  h: number;
  y0?: number; // stacking height
  /** Quarter turns (0..3) for props whose look depends on which way they face. */
  rot?: number;
  /** Paint / accent colour (vehicles, lockers). */
  color?: number;
  /** False = visual only, no collider. */
  solid?: boolean;
}

export type LightKind = 'ceil' | 'bulb' | 'accent' | 'highbay' | 'street' | 'wall' | 'none';

export interface LightDef {
  pos: Vec3;
  color: number;
  /** Candela. */
  intensity: number;
  /** 0 steady, 1 buzz, 2 dying. */
  flicker: 0 | 1 | 2;
  /** Fixture look (default 'ceil': a caged fluorescent tube). */
  kind?: LightKind;
  /** High-bay lamps hang from this height on rods. */
  hang?: number;
  /** Street lamps: unit direction (x, z) of the arm the head hangs from. Wall lamps: unit normal pointing away from the wall. */
  dir?: [number, number];
}

export interface NavNode {
  id: number;
  x: number;
  z: number;
  /** Floor height at the node. */
  y: number;
  links: number[];
}

export interface VBox {
  min: Vec3;
  max: Vec3;
  mat: MatId;
  /** Faces to leave out: any of 'top', 'bottom', 'sides'. */
  skip?: string;
}

/** Visual-only dressing. Nothing here changes collision. */
export type DecorDef =
  | { kind: 'vboxes'; boxes: VBox[] }
  | { kind: 'pipe'; x0: number; z0: number; x1: number; z1: number; y: number; r: number; hang?: number }
  | { kind: 'clutter'; x: number; z: number; y?: number }
  | { kind: 'carton'; x: number; y: number; z: number }
  | { kind: 'ammo'; x: number; y: number; z: number; rot: number }
  | { kind: 'accent'; pos: Vec3; color: number; intensity: number }
  | { kind: 'finish'; x0: number; z0: number; x1: number; z1: number; y0?: number; y1?: number; floor?: MatId; ceil?: MatId }
  | { kind: 'haze'; x: number; z: number; w: number; d: number; ys: number[]; color: number }
  | { kind: 'window'; axis: 'x' | 'z'; x: number; z: number; y: number; w: number; h: number; t: number; floor?: number }
  | { kind: 'rail'; x0: number; z0: number; x1: number; z1: number; y: number; h?: number }
  | { kind: 'srail'; p0: Vec3; p1: Vec3; h: number }
  | { kind: 'skylight'; x0: number; z0: number; x1: number; z1: number; y: number }
  | { kind: 'sign'; text: string; x: number; y: number; z: number; axis: 'x' | 'z'; face: 1 | -1; w: number; h: number; color?: number }
  | { kind: 'stripe'; x0: number; z0: number; x1: number; z1: number; y: number; color?: number }
  | { kind: 'wire'; x0: number; z0: number; x1: number; z1: number; y: number }
  | { kind: 'exfil'; x: number; y: number; z: number }
  | { kind: 'bush'; x: number; z: number; s: number; y?: number }
  | { kind: 'antenna'; x: number; y: number; z: number; h: number }
  | { kind: 'glow'; x: number; y: number; z: number; r: number; color: number }
  | { kind: 'spot'; x: number; y: number; z: number; yaw0: number; yaw1: number; speed: number; phase: number; pitch?: number }
  /** Flat ground marking / stain (a sprite from the decal atlas). `w` runs along local X, `d` along local Z. */
  | { kind: 'decal'; sprite: DecalSprite; x: number; z: number; w: number; d: number; rot?: number; y?: number }
  /** Printed notice on a wall (a cell of the poster atlas). */
  | { kind: 'poster'; art: PosterArt; x: number; y: number; z: number; axis: 'x' | 'z'; face: 1 | -1; w: number; h: number }
  /** Vertical drain pipe / conduit on a wall face, with brackets. */
  | { kind: 'vpipe'; x: number; z: number; y0: number; y1: number; r: number; axis: 'x' | 'z'; face: 1 | -1 }
  /** Trees and dark buildings beyond the perimeter (drawn as silhouettes against the sky). */
  | { kind: 'skyline'; seed: number; trees: number; blocks: number; keepOut?: [number, number, number][] }
  /** Rising-arm vehicle barrier: the arm lies along `yaw` (0 = +X) when lowered and is raised by `raise` radians. */
  | { kind: 'boom'; x: number; z: number; yaw: number; len: number; raise: number };

/** Sprites in the ground decal atlas (src/render/decals.ts). */
export type DecalSprite =
  | 'dash'
  | 'edge'
  | 'bay'
  | 'stop'
  | 'arrow'
  | 'hatch'
  | 'crossing'
  | 'tracks'
  | 'crack1'
  | 'crack2'
  | 'oil1'
  | 'oil2'
  | 'puddle1'
  | 'puddle2'
  | 'manhole'
  | 'drain'
  | 'dirt1'
  | 'dirt2';

/** Designs in the wall poster atlas (src/render/posters.ts). */
export type PosterArt = 'restricted' | 'notice' | 'speed' | 'nosmoking' | 'hardhat' | 'gate' | 'keepclear' | 'curfew';

export interface MapTheme {
  /** Draw the night sky dome (stars + moon). */
  sky: boolean;
  fog: number;
  fogColor: number;
  ambient: number;
  ambientColor: number;
  /** Moonlight: `dir` points from the ground toward the moon. */
  moon?: { dir: Vec3; color: number; intensity: number };
  /** Image-based reflection strength. */
  env: number;
  far: number;
  /** Exposure multiplier applied on top of the bodycam auto-exposure. */
  exposure: number;
  /** Sky dome colours (default: near-black zenith, the fog colour at the horizon). */
  skyTop?: number;
  skyHorizon?: number;
  /** 0..1 amount of moonlit cloud in the sky. */
  clouds?: number;
  /** Colour of the low glow along the horizon (a lit town beyond the walls). */
  skyGlow?: number;
}

export interface MapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MapDef {
  name: string;
  /** Display name + one-liner for the lobby. */
  title: string;
  description: string;
  theme: MapTheme;
  boxes: Box[];
  colliders: Box[];
  doors: DoorDef[];
  props: PropDef[];
  spawns: { pos: Vec3; yaw: number }[];
  enemies: { pos: Vec3; yaw: number; patrol: number[] }[];
  hostage: { pos: Vec3; yaw: number };
  /** Exfil points for the mission layer (walkable, checked by `npm run test:maps`). */
  extraction: Vec3[];
  lights: LightDef[];
  nav: NavNode[];
  decor: DecorDef[];
  bounds: MapBounds;
}

// (the wall/door dimension constants live in mapkit.ts and are re-exported here)
export { WALL_T, WALL_H, DOOR_H, WAINSCOT_H } from './mapkit.js';
export { COMPOUND_V1 } from './maps/compound_v1.js';

/** Every playable map, by stable id. `compound_v1` is the original slice level. */
export const MAPS: Record<string, MapDef> = {
  compound_v1: COMPOUND_V1,
  safehouse: SAFEHOUSE,
  warehouse: WAREHOUSE,
  compound: COMPOUND,
};

export const DEFAULT_MAP = 'compound_v1';

export function isMapId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(MAPS, id);
}

/** Lobby list: playable maps in display order. */
export const MAP_LIST: { id: string; title: string; description: string }[] = ['safehouse', 'warehouse', 'compound', 'compound_v1'].map((id) => ({
  id,
  title: MAPS[id]!.title,
  description: MAPS[id]!.description,
}));
