// Builds a level from a MapDef (shared/map.ts): boxes with per-side materials and tiled wainscot, door
// frames and leaves, baseboards, props (procedural stand-ins, then the real models as they load),
// decor, light fixtures and the night sky / moon. Nothing added here changes collision.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WALL_T, type MapDef, type PropDef, type PropKind } from '../../shared/map';
import { VEHICLE_MODELS, type VehicleKind } from '../../shared/mapkit';
import { mulberry32, type Vec3 } from '../../shared/math';
import { loadGLTF, loadProp } from './assets';
import { addFixture, emitBox, finishLookup, makeMaterials, matFor, FALLBACK_MAT, type Buf, type BuildCtx, type Fixture } from './build';
import { applyDecor } from './dress';
import { buildMoon, buildSky } from './env';
import { boxGeo, cylGeo } from './geo';
import { isNewPropKind, newPropGeos } from './props';
import { radialTexture } from './textures';

export { makeMaterials };

export interface Level {
  group: THREE.Group;
  fixtures: Fixture[];
  /** Flicker the fixtures, animate decor and hand the nearest lights to the pooled point lights. */
  update(time: number, cam: THREE.Vector3, pool: THREE.PointLight[]): void;
  /** Re-render the static moon shadow map (called once the late models have been placed). */
  refreshShadows(): void;
  /** Free everything this level owns (geometries, textures, materials). Shared materials stay. */
  dispose(): void;
}

let shelfCrate: THREE.BoxGeometry | null = null;
/** Shared geometry for the small crates that stock the shelf racks (never disposed: it outlives levels). */
function shelfCrateGeo(): THREE.BoxGeometry {
  shelfCrate ??= new THREE.BoxGeometry(0.26, 0.2, 0.2);
  return shelfCrate;
}

/** Ceiling fluorescents are dim practicals: the weapon light is meant to do the work. */
const FIXTURE_GAIN = 0.55;

/** Prop kinds that are swapped for a real model once it has loaded (procedural mesh until then). */
const REPLACEABLE = new Set(['sofa', 'armchair', 'shelf', 'desk', 'drum', 'container', 'rack', 'pallet', 'boxstack', 'ammocrate', 'forklift', 'palletjack', 'barrier', 'totes', 'generator', 'workbench', 'sandbags', 'milpickup', 'armoredsuv', 'watertower', 'lathe', 'kitchen', 'bedroomset', 'tyre', 'trashbag', 'utilitybox', 'propane', 'shrub', 'steelbarrel']);

/** Merged meshes that should not be drawn into the shadow maps. */
const NO_SHADOW = new Set(['debris', 'led', 'ledAmber', 'beacon', 'skylight', 'x:cage', 'silhouette', 'windowLit']);

/** Clone a model and stretch it (per axis) to fill a w x h x d box: centred on the footprint, sitting on y = 0. */
function fitBox(src: THREE.Object3D, w: number, h: number, d: number, rotY: number, shadow = true): THREE.Group {
  const obj = src.clone(true);
  if (rotY) obj.rotation.y += rotY;
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  obj.scale.set(w / Math.max(size.x, 1e-3), h / Math.max(size.y, 1e-3), d / Math.max(size.z, 1e-3));
  obj.position.set(-c.x * obj.scale.x, -box.min.y * obj.scale.y, -c.z * obj.scale.z);
  const holder = new THREE.Group();
  holder.add(obj);
  holder.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = shadow;
      o.receiveShadow = true;
    }
  });
  return holder;
}

/** Clone a model and scale it to fit a w x h x d box: centred on the footprint, sitting on y = 0. */
function fit(src: THREE.Object3D, w: number, h: number, d: number, shadow = true): THREE.Group {
  const obj = src.clone(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const k = Math.min(w / Math.max(size.x, 1e-3), h / Math.max(size.y, 1e-3), d / Math.max(size.z, 1e-3));
  obj.scale.multiplyScalar(k);
  obj.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  const holder = new THREE.Group();
  holder.add(obj);
  holder.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = shadow;
      o.receiveShadow = true;
    }
  });
  return holder;
}

type Model = NonNullable<Awaited<ReturnType<typeof loadGLTF>>>;
type ModelLoader = () => Promise<Model | null>;

const tripo = (name: string): ModelLoader => () => loadGLTF(`models/tripo/${name}.glb`);
/** Where each replaceable prop kind's model comes from. A level only downloads the kinds it actually places. */
const MODEL_SOURCE: Partial<Record<PropKind, ModelLoader>> = {
  armchair: () => loadProp('ArmChair_01'),
  shelf: () => loadProp('Shelf_01'),
  container: tripo('shipping_container'),
  rack: tripo('metal_warehouse_shelf'),
  pallet: tripo('wooden_pallet'),
  boxstack: tripo('cardboard_box_stack'),
  ammocrate: tripo('wooden_ammo_crate'),
  drum: tripo('oil_drum_barrel'),
  forklift: tripo('forklift'),
  palletjack: tripo('pallet_jack'),
  barrier: tripo('concrete_barrier'),
  totes: tripo('plastic_tote_crates'),
  generator: tripo('generator_unit'),
  workbench: tripo('work_table_clutter'),
  sandbags: tripo('sandbag_wall'),
  sofa: tripo('tactical_sofa'),
  desk: tripo('office_desk_monitor'),
  milpickup: tripo('military_pickup'),
  armoredsuv: tripo('armored_suv'),
  watertower: tripo('water_tower'),
  lathe: tripo('industrial_lathe'),
  kitchen: tripo('apartment_kitchen'),
  bedroomset: tripo('bedroom_set'),
  tyre: () => loadProp('old_tyre'),
  trashbag: () => loadProp('trashbag'),
  utilitybox: () => loadProp('utility_box_01'),
  propane: () => loadProp('propane_tank'),
  shrub: () => loadProp('shrub_sorrel_01'),
  steelbarrel: () => loadProp('barrel_03'),
};

/** One model placed in the world: uniform scale `k`, orientation `q`, bottom resting on `y`. */
interface Placement {
  x: number;
  y: number;
  z: number;
  q: THREE.Quaternion;
  k: number;
}

/**
 * Draw every placement of one model with InstancedMesh (one per mesh in the model, per map cell), so a
 * yard full of barrels, tyres and shrubs costs a handful of draw calls instead of one per object and
 * still culls what is out of view. The model's geometry and materials are shared with the cached glTF
 * (never disposed with the level).
 */
function instanceModel(src: THREE.Object3D, list: Placement[], owned: { dispose(): void }[], shadow = true): THREE.Group {
  src.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(src);
  let parts: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }[] = [];
  src.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) parts.push({ geometry: mesh.geometry, material: mesh.material as THREE.Material, matrix: mesh.matrixWorld.clone() });
  });
  // A model split into many meshes that share one material (the shrub scan has eleven) is merged into
  // one geometry, so a placement costs one draw call instead of one per piece.
  if (parts.length > 1 && new Set(parts.map((p) => p.material)).size === 1 && parts.every((p) => p.matrix.determinant() > 0)) {
    const pieces = parts.map((p) => {
      const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      g.applyMatrix4(p.matrix);
      return g;
    });
    const merged = mergeGeometries(pieces, false);
    for (const g of pieces) g.dispose();
    if (merged) {
      owned.push(merged);
      parts = [{ geometry: merged, material: parts[0]!.material, matrix: new THREE.Matrix4() }];
    }
  }
  const group = new THREE.Group();
  const corner = new THREE.Box3();
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const matrixOf = (p: Placement): THREE.Matrix4 => {
    // the model's footprint once turned (the axis-aligned box around its eight rotated corners)
    corner.makeEmpty();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyQuaternion(p.q);
      corner.expandByPoint(v);
    }
    box.getCenter(c);
    const halfH = (corner.max.y - corner.min.y) * 0.5 * p.k;
    return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + halfH, p.z), p.q, new THREE.Vector3(p.k, p.k, p.k)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  };
  // Placements are split into cells, so the renderer can cull the parts of the yard that are out of
  // view instead of drawing every barrel and tyre on the map each frame.
  const cells = new Map<string, Placement[]>();
  for (const p of list) {
    const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
    const cell = cells.get(key);
    if (cell) cell.push(p);
    else cells.set(key, [p]);
  }
  for (const cell of cells.values()) {
    const world = cell.map(matrixOf);
    for (const part of parts) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, cell.length);
      world.forEach((w, i) => im.setMatrixAt(i, m.copy(w).multiply(part.matrix)));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = shadow;
      im.receiveShadow = true;
      owned.push(im);
      group.add(im);
    }
  }
  return group;
}

/** Side of the square cells instanced props are grouped into for frustum culling (metres). */
const CELL = 13;
/** Small clutter that does not cast weapon-light shadows on touch devices (they are the bulk of the shadow pass). */
const NO_SHADOW_ON_TOUCH = new Set(['tyre', 'trashbag', 'utilitybox', 'propane', 'shrub', 'steelbarrel', 'pallet', 'boxstack', 'ammocrate', 'drum']);

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
/** Yaw about the vertical axis, then a pitch about the model's own X axis. */
function orientation(yaw: number, pitch = 0): THREE.Quaternion {
  return new THREE.Quaternion().setFromAxisAngle(AXIS_Y, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_X, pitch));
}

async function placeRealProps(ctx: BuildCtx, replaceable: Map<string, THREE.Mesh>, alive: () => boolean, onDone: () => void): Promise<void> {
  const { map, group, mats, clutter, housings, fixtures } = ctx;
  const swap = (kind: string): boolean => {
    const mesh = replaceable.get(kind);
    if (!mesh) return false;
    mesh.visible = false;
    return true;
  };
  const r = mulberry32(31);
  // Triangle budget: the scanned carton (17k triangles) and the caged lamp (23k) are only worth their
  // cost as hero pieces. The original slice map keeps them everywhere; the new, larger maps use the
  // procedural boxes for wall clutter and shelf stock, and real lamps for their first few fixtures.
  const heroClutter = map.name === 'compound_v1';
  // Only download what this level shows: one model per prop kind in use, plus the small dressing props.
  const need: [string, ModelLoader][] = [];
  for (const kind of new Set(map.props.map((p) => p.kind))) {
    const source = MODEL_SOURCE[kind];
    if (source) need.push([kind, source]);
  }
  if (ctx.cartons.length || (heroClutter && clutter.length)) need.push(['carton', () => loadProp('cardboard_box_01')]);
  if (ctx.ammo.length) need.push(['ammo', () => loadProp('ammo_box')]);
  if (fixtures.some((f) => (f.def.kind ?? 'ceil') === 'ceil' && f.tube)) need.push(['lamp', () => loadProp('caged_hanging_light')]);
  const loaded = new Map<string, Model | null>(await Promise.all(need.map(async ([key, load]) => [key, await load()] as const)));
  if (!alive()) return; // the level was swapped out while the models were loading
  const get = (key: string): Model | null => loaded.get(key) ?? null;
  const carton = get('carton');
  const ammo = get('ammo');
  const lamp = get('lamp');
  const cartonAt = (x: number, y: number, z: number, s: number): void => {
    if (!carton) return;
    const o = fit(carton.scene, 0.42 * s, 0.32 * s, 0.52 * s, false);
    o.position.set(x, y, z);
    o.rotation.y = r() * Math.PI;
    group.add(o);
  };
  const sizeOf = (model: Model): THREE.Vector3 => new THREE.Box3().setFromObject(model.scene).getSize(new THREE.Vector3());
  const batches = new Map<Model, Placement[]>();
  const noShadow = new Set<Model>();
  const queue = (model: Model, pl: Placement): void => {
    let list = batches.get(model);
    if (!list) batches.set(model, (list = []));
    list.push(pl);
  };
  /** Uniform fit inside the collision box, turned so the model's long horizontal axis follows the box's (an odd `rot` flips it end for end). */
  const place = (model: Model, p: PropDef, inset = 0.02): void => {
    const s = sizeOf(model);
    const turn = (s.x > s.z) !== (p.w > p.d);
    const k = Math.min(((turn ? p.d : p.w) - inset) / Math.max(s.x, 1e-3), (p.h - inset) / Math.max(s.y, 1e-3), ((turn ? p.w : p.d) - inset) / Math.max(s.z, 1e-3));
    queue(model, { x: p.x, y: p.y0 ?? 0, z: p.z, q: orientation((turn ? Math.PI / 2 : 0) + ((p.rot ?? 0) % 2 ? Math.PI : 0)), k });
  };
  /** Per-axis fit that fills the collision box exactly (hero containers, sofa, desk). */
  const fill = (model: Model, p: PropDef, inset = 0.02): void => {
    const s = sizeOf(model);
    const o = fitBox(model.scene, p.w - inset, p.h - inset, p.d - inset, (s.x > s.z) !== (p.w > p.d) ? Math.PI / 2 : 0);
    o.position.set(p.x, p.y0 ?? 0, p.z);
    group.add(o);
  };
  const each = (model: Model | null, kind: PropKind, fn: (p: PropDef) => void): void => {
    if (!model) return;
    swap(kind); // hides the stand-in box, if the kind has one
    for (const p of map.props) if (p.kind === kind) fn(p);
  };

  // ---- Tripo 3D props (one model per collision box; the plain-box stand-ins are hidden)
  each(get('container'), 'container', (p) => fill(get('container')!, p));
  each(get('rack'), 'rack', (p) => {
    // one rack per ~unit of length along the wall, scaled to the collider's height
    const model = get('rack')!;
    const s = sizeOf(model);
    const longX = p.w >= p.d;
    const long = longX ? p.w : p.d;
    const unit = Math.max(0.6, Math.min(long, (s.x >= s.z ? s.x : s.z) * (p.h / s.y)));
    const n = Math.max(1, Math.round(long / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * (long / n);
      const uw = longX ? long / n : p.d;
      const ud = longX ? p.d : long / n;
      const turn = (s.x >= s.z) !== longX;
      const o = fit(model.scene, turn ? ud : uw, p.h, turn ? uw : ud);
      o.position.set(p.x + (longX ? off : 0), p.y0 ?? 0, p.z + (longX ? 0 : off));
      o.rotation.y = turn ? Math.PI / 2 : 0;
      group.add(o);
    }
  });
  for (const kind of ['pallet', 'boxstack', 'ammocrate', 'drum', 'forklift', 'palletjack', 'barrier', 'totes', 'generator', 'workbench', 'sandbags', 'lathe', 'kitchen', 'bedroomset', 'watertower', 'trashbag', 'utilitybox', 'propane', 'steelbarrel'] as const) {
    const model = get(kind);
    if (model && ctx.isTouch && NO_SHADOW_ON_TOUCH.has(kind)) noShadow.add(model);
    each(model, kind, (p) => place(model!, p));
  }
  // weeds: half of them on touch devices (they are decoration only, and the densest scan in the yard)
  const shrub = get('shrub');
  if (shrub) {
    swap('shrub');
    if (ctx.isTouch) noShadow.add(shrub);
    map.props.filter((p) => p.kind === 'shrub').forEach((p, i) => {
      if (!ctx.isTouch || i % 2 === 0) place(shrub, p);
    });
  }
  each(get('sofa'), 'sofa', (p) => fill(get('sofa')!, p));
  each(get('desk'), 'desk', (p) => fill(get('desk')!, p));

  // ---- vehicles: drawn at their real length (the collision box is derived from the same numbers), nose along the prop's long side
  for (const kind of Object.keys(VEHICLE_MODELS) as VehicleKind[]) {
    const model = get(kind);
    if (!model) continue;
    swap(kind);
    const s = sizeOf(model);
    for (const p of map.props) {
      if (p.kind !== kind) continue;
      queue(model, { x: p.x, y: p.y0 ?? 0, z: p.z, q: orientation(((p.rot ?? 0) * Math.PI) / 2 - Math.PI / 2), k: VEHICLE_MODELS[kind].length / Math.max(s.x, 1e-3) });
    }
  }

  // ---- tyres lie flat (the scan stands upright), stacked by their y0
  const tyre = get('tyre');
  if (tyre) {
    swap('tyre');
    const s = sizeOf(tyre);
    for (const p of map.props) {
      if (p.kind !== 'tyre') continue;
      const q = orientation(((p.rot ?? 0) * Math.PI) / 2, Math.PI / 2);
      const ext = s.clone().applyQuaternion(q);
      queue(tyre, { x: p.x, y: p.y0 ?? 0, z: p.z, q, k: Math.min(p.w / Math.max(Math.abs(ext.x), 1e-3), p.h / Math.max(Math.abs(ext.y), 1e-3), p.d / Math.max(Math.abs(ext.z), 1e-3)) });
    }
  }

  for (const [model, list] of batches) group.add(instanceModel(model.scene, list, ctx.owned, !noShadow.has(model)));

  // ---- Poly Haven props
  each(get('armchair'), 'armchair', (p) => {
    const chair = get('armchair')!;
    const alongZ = p.d > p.w;
    const k = p.h / 1.06; // armchair scaled to the collider's height
    const unit = 0.84 * k;
    const n = Math.max(1, Math.round((alongZ ? p.d : p.w) / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * unit * 1.04;
      const o = fit(chair.scene, unit, p.h, 0.77 * k);
      o.position.set(p.x + (alongZ ? 0 : off), p.y0 ?? 0, p.z + (alongZ ? off : 0));
      o.rotation.y = alongZ ? (p.x < 0 ? Math.PI / 2 : -Math.PI / 2) : p.z < 0 ? 0 : Math.PI; // face into the room
      group.add(o);
    }
  });
  each(get('shelf'), 'shelf', (p) => {
    const shelf = get('shelf')!;
    const alongX = p.w > p.d;
    const unit = p.h / 2.08; // the model is 1 m wide at 2.08 m tall
    const n = Math.max(1, Math.round((alongX ? p.w : p.d) / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * unit;
      const o = fit(shelf.scene, unit, p.h, unit * 0.26);
      const px = p.x + (alongX ? off : 0);
      const pz = p.z + (alongX ? 0 : off);
      o.position.set(px, p.y0 ?? 0, pz);
      if (!alongX) o.rotation.y = Math.PI / 2;
      group.add(o);
      // stock the rack: cartons and small crates on three levels
      for (const f of [0.17, 0.43, 0.69]) {
        const s = (r() - 0.5) * 0.4;
        if (heroClutter && r() < 0.8) cartonAt(px + (alongX ? s : 0), p.h * f, pz + (alongX ? 0 : s), 0.62);
        if (r() < 0.5) {
          const c = new THREE.Mesh(shelfCrateGeo(), mats.crate!);
          const s2 = (r() - 0.5) * 0.4;
          c.position.set(px + (alongX ? s2 : 0), p.h * f + 0.1, pz + (alongX ? 0 : s2));
          c.rotation.y = (r() - 0.5) * 0.4;
          c.castShadow = true;
          c.receiveShadow = true;
          group.add(c);
        }
      }
    }
  });
  if (carton) {
    for (const [x, y, z] of ctx.cartons) {
      cartonAt(x, y, z, 1);
      cartonAt(x + (r() - 0.5) * 0.1, y + 0.3, z + (r() - 0.5) * 0.1, 0.8);
    }
    if (heroClutter && swap('cardboard')) for (const c of clutter) {
      const o = fit(carton.scene, c.w, c.h, c.d, false);
      o.position.set(c.x, c.y, c.z);
      o.rotation.y = c.rot;
      group.add(o);
      if (c.stacked) {
        const o2 = fit(carton.scene, c.w2, c.h2, c.d2);
        o2.position.set(c.x2, c.y + c.h, c.z2);
        o2.rotation.y = c.rot2;
        group.add(o2);
      }
    }
  }
  if (ammo) {
    for (const [x, y, z, rot] of ctx.ammo) {
      const o = fit(ammo.scene, 0.13, 0.29, 0.42, false);
      o.position.set(x, y, z);
      o.rotation.y = rot;
      group.add(o);
    }
  }
  const realLamps = fixtures.filter((f) => (f.def.kind ?? 'ceil') === 'ceil' && f.tube).slice(0, heroClutter ? 99 : 6);
  if (lamp && swap('cage') && realLamps.length) {
    for (const h of housings) h.visible = false;
    for (const f of realLamps) {
      if (!f.tube) continue;
      const o = fit(lamp.scene, 0.52, 0.34, 0.52, false);
      o.position.set(f.def.pos[0], f.def.pos[1] + 0.075 - 0.34, f.def.pos[2]); // hangs from the ceiling
      const lampMats: THREE.MeshStandardMaterial[] = [];
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        lampMats.push(mat);
      });
      f.lampMats = lampMats;
      f.tube.position.y = f.def.pos[1] - 0.27; // the glowing tube moves inside the lamp's cage
      f.tube.scale.set(0.22, 1, 1);
      group.add(o);
    }
  }
  onDone();
}

function propGeos(p: PropDef, add: (key: string, g: THREE.BufferGeometry) => void, r: () => number): void {
  const y0 = p.y0 ?? 0;
  const { x, z, w, d, h } = p;
  const uo = r();
  const vo = r();
  const box = (key: string, sx: number, sy: number, sz: number, bx: number, by: number, bz: number): void => add(key, boxGeo(key, sx, sy, sz, bx, by, bz, 0, uo, vo));
  const legs = (key: string, lx: number, lz: number, lh: number, inset: number): void => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(key, lx, lh, lz, x + sx * (w / 2 - inset), y0 + lh / 2, z + sz * (d / 2 - inset));
  };
  switch (p.kind) {
    case 'crate': {
      box('crate', w - 0.04, h - 0.02, d - 0.04, x, y0 + h / 2, z);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box('crate', 0.08, h, 0.08, x + sx * (w / 2 - 0.04), y0 + h / 2, z + sz * (d / 2 - 0.04));
      for (const yy of [y0 + 0.04, y0 + h - 0.04]) {
        for (const sz of [-1, 1]) box('crate', w, 0.08, 0.07, x, yy, z + sz * (d / 2 - 0.035));
        for (const sx of [-1, 1]) box('crate', 0.07, 0.08, d, x + sx * (w / 2 - 0.035), yy, z);
      }
      break;
    }
    case 'shelf': {
      legs('metal', 0.05, 0.05, h, 0.025);
      for (const f of [0.1, 0.36, 0.62, 0.88]) {
        box('wood', w, 0.04, d, x, y0 + h * f, z);
        if (r() < 0.75) {
          const alongX = w > d;
          const n = 1 + Math.floor(r() * 3);
          for (let i = 0; i < n; i++) {
            const s = 0.22 + r() * 0.2;
            const off = (r() - 0.5) * ((alongX ? w : d) - s - 0.1);
            box('crate', alongX ? s : w * 0.8, s * 0.8, alongX ? d * 0.8 : s, x + (alongX ? off : 0), y0 + h * f + 0.02 + s * 0.4, z + (alongX ? 0 : off));
          }
        }
      }
      break;
    }
    case 'table':
      box('wood', w, 0.05, d, x, y0 + h - 0.025, z);
      legs('wood', 0.06, 0.06, h - 0.05, 0.05);
      break;
    case 'desk':
      box('wood', w, 0.05, d, x, y0 + h - 0.025, z);
      for (const sz of [-1, 1]) box('wood', w, h - 0.05, 0.04, x, y0 + (h - 0.05) / 2, z + sz * (d / 2 - 0.02));
      box('wood', 0.03, h - 0.05, d, x + (w / 2 - 0.015) * (x > 0 ? 1 : -1), y0 + (h - 0.05) / 2, z);
      break;
    case 'sofa':
    case 'armchair': {
      box('fabric', w, 0.4, d, x, y0 + 0.2, z);
      if (w > d) box('fabric', w, h, 0.22, x, y0 + h / 2, z - d / 2 + 0.11);
      else box('fabric', 0.22, h, d, x - w / 2 + 0.11, y0 + h / 2, z);
      if (w > d) for (const sx of [-1, 1]) box('fabric', 0.16, 0.58, d, x + sx * (w / 2 - 0.08), y0 + 0.29, z);
      else for (const sz of [-1, 1]) box('fabric', w, 0.58, 0.16, x, y0 + 0.29, z + sz * (d / 2 - 0.08));
      break;
    }
    case 'bed':
      box('wood', w, 0.28, d, x, y0 + 0.14, z);
      box('linen', w - 0.08, 0.2, d - 0.1, x, y0 + 0.38, z);
      box('linen', w * 0.5, 0.1, 0.35, x, y0 + 0.53, z - d / 2 + 0.3);
      box('wood', w, 0.9, 0.06, x, y0 + 0.45, z - d / 2 + 0.03);
      break;
    case 'counter':
      box('wood', w, h - 0.05, d, x, y0 + (h - 0.05) / 2, z);
      box('metal', w + 0.04, 0.05, d + 0.04, x, y0 + h - 0.025, z);
      break;
    case 'cabinet':
      box('wood', w, h, d, x, y0 + h / 2, z);
      box('wood', w + 0.03, 0.04, d + 0.03, x, y0 + h - 0.02, z);
      box('wood', w + 0.02, 0.08, d + 0.02, x, y0 + 0.04, z);
      break;
    case 'barrel':
    case 'drum':
      add('metal', cylGeo('metal', w / 2, h, x, y0 + h / 2, z, 14));
      for (const yy of [0.2, 0.5, 0.8]) add('metal', cylGeo('metal', w / 2 + 0.012, 0.03, x, y0 + h * yy, z, 14));
      break;
    case 'chair':
      box('wood', w, 0.05, d, x, y0 + 0.45, z);
      legs('wood', 0.04, 0.04, 0.45, 0.03);
      box('wood', w, 0.45, 0.04, x, y0 + 0.7, z + d / 2 - 0.02);
      break;
    case 'sink':
      box('porcelain', w, 0.18, d, x, y0 + h - 0.09, z);
      box('porcelain', 0.14, h - 0.18, 0.14, x, y0 + (h - 0.18) / 2, z);
      break;
    case 'toilet':
      add('porcelain', cylGeo('porcelain', 0.2, 0.4, x, y0 + 0.2, z + 0.08, 12));
      box('porcelain', w, 0.42, 0.18, x, y0 + 0.62, z - d / 2 + 0.09);
      break;
    case 'partition':
      box('concrete', w, h, d, x, y0 + h / 2, z);
      break;
    case 'shrub':
      break; // weeds have no stand-in: if the scan is missing, nothing is drawn
    default:
      // Tripo props: a plain box in a sensible material until the generated model has loaded
      box(FALLBACK_MAT[p.kind] ?? 'metal', w, h, d, x, y0 + h / 2, z);
      break;
  }
}

function flickerLevel(f: number, time: number, seed: number): number {
  if (f === 0) return 0.96 + 0.04 * Math.sin(time * 60 + seed);
  if (f === 1) {
    const n = Math.sin(time * 37 + seed) * Math.sin(time * 13.3 + seed * 2.1);
    return n > 0.55 ? 0.3 : 0.9 + 0.1 * Math.sin(time * 100 + seed);
  }
  const slow = Math.sin(time * 0.7 + seed * 3.3);
  if (slow > 0.6) return 0.04; // long dropout
  const h = Math.sin(Math.floor(time * 14) * 91.7 + seed) * 43758.5453;
  const r = h - Math.floor(h);
  return r < 0.3 ? 0.06 : 0.65 + 0.35 * r;
}

export function buildLevel(map: MapDef, mats: Record<string, THREE.Material>, opts: { isTouch?: boolean } = {}): Level {
  const group = new THREE.Group();
  group.name = `level:${map.name}`;
  const owned: { dispose(): void }[] = [];
  const bufs = new Map<string, Buf>();
  const geos = new Map<string, THREE.BufferGeometry[]>();
  const addGeo = (key: string, g: THREE.BufferGeometry): void => {
    // normalise so anything can be merged with anything: non-indexed, position / normal / uv only
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') n.deleteAttribute(name);
    let list = geos.get(key);
    if (!list) geos.set(key, (list = []));
    list.push(n);
  };
  const glowTex = radialTexture(64, [
    [0, 'rgba(255,255,255,0.9)'],
    [0.35, 'rgba(255,255,255,0.35)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  owned.push(glowTex);
  const ctx: BuildCtx = { map, group, mats, bufs, geos, addGeo, owned, rand: mulberry32(7), isTouch: opts.isTouch ?? false, glowTex, fixtures: [], housings: [], clutter: [], cartons: [], ammo: [], spinners: [] };
  const rand = ctx.rand;
  const noBottom = (axis: string, sign: number): boolean => axis === 'y' && sign < 0;
  const finishOf = finishLookup(map);
  const BASEBOARD = new Set(['plaster', 'concrete', 'wood', 'boards', 'carpet']);

  for (const b of map.boxes) {
    if (b.hidden) continue;
    const legacyWall = !b.tag && b.collide && b.max[1] > 2.5 && b.min[1] < 0.01;
    const isWall = b.tag === 'wall' || legacyWall;
    const fin = finishOf(b);
    if (!b.tag && !b.collide && b.min[1] >= 3 && fin.bottom === 'corrugated') continue; // compound_v1 warehouse: the tall visual shell instead
    const top = fin.top ?? b.matTop ?? b.mat;
    const bottom = fin.bottom ?? b.matBottom ?? b.mat;
    emitBox(bufs, b.min, b.max, b.mat, b.matNeg ?? b.mat, b.wainscot, b.wainscotNeg, (axis, sign) => {
      if (b.tag === 'wall') return axis === 'y' && (sign > 0 ? !b.cap : true);
      if (b.tag === 'floor') return axis === 'y' && sign < 0;
      if (b.tag === 'stair') return axis === 'y' && sign < 0 && b.min[1] < 0.001;
      if (!b.tag) {
        if (axis === 'y' && sign > 0) return legacyWall || b.max[1] > 3.1; // wall tops and ceiling tops are never seen
        if (axis === 'y' && sign < 0) return b.min[1] < 0.001; // floor undersides
      }
      return false;
    }, top, bottom, b.wainscotY ?? 0);
    if (!isWall) continue;
    const wy = b.wainscotY ?? 0;
    if (b.min[1] - wy > 0.01 || b.cap) continue; // lintels and sills, free-standing walls
    // baseboards on every non-tiled wall face
    for (const axis of ['x', 'z'] as const) {
      for (const sign of [1, -1] as const) {
        const face = sign > 0 ? b.mat : b.matNeg ?? b.mat;
        const wain = sign > 0 ? b.wainscot : b.wainscotNeg;
        if (wain === 'tile' || face === 'tile') continue;
        if (b.tag && !BASEBOARD.has(face)) continue; // new maps: only finished interior faces
        const coord = axis === 'x' ? (sign > 0 ? b.max[0] : b.min[0]) : sign > 0 ? b.max[2] : b.min[2];
        const lo = axis === 'x' ? b.min[2] : b.min[0];
        const hi = axis === 'x' ? b.max[2] : b.max[0];
        const o = coord + sign * 0.014;
        const min: Vec3 = axis === 'x' ? [Math.min(coord, o), wy, lo] : [lo, wy, Math.min(coord, o)];
        const max: Vec3 = axis === 'x' ? [Math.max(coord, o), wy + 0.1, hi] : [hi, wy + 0.1, Math.max(coord, o)];
        emitBox(bufs, min, max, 'trim', 'trim', undefined, undefined, noBottom);
      }
    }
  }

  // ---------------------------------------------------------------- doors: frame, casings, hinges, leaf
  for (const d of map.doors) {
    const j = 0.07;
    const T = WALL_T + 0.07;
    const y0 = d.y;
    const c = d.axis === 'x' ? d.x : d.z; // centre along the wall
    const n0 = d.axis === 'x' ? d.z : d.x; // wall centre line on the normal axis
    // box given as (along the wall a0..a1, height y0..y1, across the wall n0..n1)
    const slab = (a0: number, a1: number, ya: number, yb: number, p0: number, p1: number, mat: string): void => {
      const min: Vec3 = d.axis === 'x' ? [a0, y0 + ya, p0] : [p0, y0 + ya, a0];
      const max: Vec3 = d.axis === 'x' ? [a1, y0 + yb, p1] : [p1, y0 + yb, a1];
      emitBox(bufs, min, max, mat, mat, undefined, undefined, noBottom);
    };
    slab(c - d.width / 2, c - d.width / 2 + j, 0, d.height, n0 - T / 2, n0 + T / 2, 'wood');
    slab(c + d.width / 2 - j, c + d.width / 2, 0, d.height, n0 - T / 2, n0 + T / 2, 'wood');
    slab(c - d.width / 2, c + d.width / 2, d.height - j, d.height, n0 - T / 2, n0 + T / 2, 'wood');
    for (const s of [-1, 1]) {
      const f = n0 + s * (WALL_T / 2);
      const lo = Math.min(f, f + s * 0.024);
      const hi = Math.max(f, f + s * 0.024);
      for (const sx of [-1, 1]) {
        const a = c + sx * (d.width / 2 + 0.045);
        slab(a - 0.045, a + 0.045, 0, d.height + 0.09, lo, hi, 'wood'); // side casing
        const p = c + sx * (d.width / 2 + 0.05);
        slab(p - 0.055, p + 0.055, 0, 0.22, Math.min(f, f + s * 0.034), Math.max(f, f + s * 0.034), 'wood'); // plinth block
      }
      slab(c - d.width / 2 - 0.09, c + d.width / 2 + 0.09, d.height, d.height + 0.09, lo, hi, 'wood'); // head casing
    }
    // hinges on the hinge-side jamb
    const hx = c + d.hinge * (d.width / 2 - j - 0.006);
    for (const y of [0.3, 1.05, 1.8]) {
      const p = d.axis === 'x' ? [hx, y0 + y, n0] : [n0, y0 + y, hx];
      addGeo('metal', cylGeo('metal', 0.011, 0.1, p[0]!, p[1]!, p[2]!, 8));
    }
    // leaf: panelled, with a kick plate and lever handles
    const len = d.width - 2 * j;
    const hv = d.hinge * (d.width / 2 - j);
    const dir: [number, number] = d.axis === 'x' ? [-d.hinge * Math.cos(d.open), d.swing * Math.sin(d.open)] : [d.swing * Math.sin(d.open), -d.hinge * Math.cos(d.open)];
    const hinge: [number, number] = d.axis === 'x' ? [d.x + hv, d.z] : [d.x, d.z + hv];
    const nrm: [number, number] = [-dir[1], dir[0]];
    const rot = Math.atan2(-dir[1], dir[0]);
    const at = (along: number, y: number, off = 0): [number, number, number] => [hinge[0] + dir[0] * along + nrm[0] * off, y0 + y, hinge[1] + dir[1] * along + nrm[1] * off];
    const leafH = d.height - j - 0.02;
    const lc = at(len / 2, leafH / 2);
    addGeo('wood', boxGeo('wood', len, leafH, 0.045, lc[0], lc[1], lc[2], rot, rand(), rand()));
    for (const [y, h] of [
      [0.62, 0.66],
      [1.48, 0.74],
    ] as const) {
      const p = at(len / 2, y);
      addGeo('wood', boxGeo('wood', len * 0.68, h, 0.057, p[0], p[1], p[2], rot, rand(), rand()));
    }
    const kp = at(len / 2, 0.13);
    addGeo('metal', boxGeo('metal', len * 0.9, 0.2, 0.049, kp[0], kp[1], kp[2], rot));
    for (const s of [-1, 1]) {
      const rose = at(len - 0.1, 1.0, s * 0.03);
      addGeo('metal', boxGeo('metal', 0.05, 0.05, 0.014, rose[0], rose[1], rose[2], rot));
      const lever = at(len - 0.15, 1.0, s * 0.05);
      addGeo('metal', boxGeo('metal', 0.13, 0.02, 0.02, lever[0], lever[1], lever[2], rot));
    }
    // light switch + conduit up to a junction box, on the hallway side by the latch
    if (d.axis === 'x') {
      const s = d.z > 0 ? -1 : 1;
      const a = c - d.hinge * (d.width / 2 + 0.3);
      const f = n0 + s * (WALL_T / 2);
      slab(a - 0.04, a + 0.04, 1.2, 1.32, Math.min(f, f + s * 0.014), Math.max(f, f + s * 0.014), 'switch');
      slab(a - 0.008, a + 0.008, 1.32, 2.86, Math.min(f, f + s * 0.016), Math.max(f, f + s * 0.016), 'metal');
      slab(a - 0.07, a + 0.07, 2.86, 3.0, Math.min(f, f + s * 0.04), Math.max(f, f + s * 0.04), 'metal');
    }
  }

  // ---------------------------------------------------------------- props (stand-ins; real models replace them below)
  const replaceable = new Map<string, THREE.Mesh>();
  for (const p of map.props) {
    if (isNewPropKind(p.kind)) newPropGeos(p, (key, g) => addGeo(REPLACEABLE.has(p.kind) ? `x:${p.kind}` : key, g));
    else propGeos(p, (key, g) => addGeo(REPLACEABLE.has(p.kind) ? `x:${p.kind}` : key, g), rand);
  }

  // ---------------------------------------------------------------- decor + fixtures
  applyDecor(ctx);
  map.lights.forEach((def, i) => addFixture(ctx, def, i * 12.9898 + 1));

  // ---------------------------------------------------------------- meshes
  for (const [key, b] of bufs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.idx);
    owned.push(g);
    const mesh = new THREE.Mesh(g, matFor(mats, key));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `level:${key}`;
    group.add(mesh);
  }
  for (const [key, list] of geos) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    owned.push(merged);
    const replace = key.startsWith('x:');
    const mesh = new THREE.Mesh(merged, matFor(mats, replace ? key.slice(2) : key));
    mesh.castShadow = !NO_SHADOW.has(key);
    mesh.receiveShadow = true;
    mesh.name = `props:${key}`;
    if (replace) replaceable.set(key.slice(2), mesh);
    group.add(mesh);
  }

  // ---------------------------------------------------------------- sky + moonlight
  const sky = map.theme.sky ? buildSky(map.theme) : null;
  const moon = map.theme.moon ? buildMoon(map.theme, map.bounds, ctx.isTouch ? 1024 : 2048) : null;
  if (sky) group.add(sky.mesh);
  if (moon) group.add(moon.light, moon.light.target);

  let disposed = false;
  void placeRealProps(ctx, replaceable, () => !disposed, () => moon?.refresh());

  const col = new THREE.Color();
  const order: { f: Fixture; d: number }[] = [];
  const update = (time: number, cam: THREE.Vector3, pool: THREE.PointLight[]): void => {
    for (const s of ctx.spinners) s.update(time);
    if (sky) sky.mesh.position.copy(cam);
    order.length = 0;
    for (const f of ctx.fixtures) {
      f.level = flickerLevel(f.def.flicker, time, f.seed);
      if (f.tube) {
        col.set(f.def.color).multiplyScalar(0.06 + (f.accent ? 2.4 : 1.6) * f.level);
        (f.tube.material as THREE.MeshBasicMaterial).color.copy(col);
      }
      if (f.lampMats) for (const m of f.lampMats) m.emissiveIntensity = 0.12 + 2.4 * f.level;
      if (f.cone) (f.cone.material as THREE.ShaderMaterial).uniforms.uOpacity!.value = (f.def.kind === 'street' ? 0.045 : 0.1) * f.level;
      // other floors are penalised so a lamp upstairs does not steal a light from the room you are in
      order.push({ f, d: Math.hypot(f.def.pos[0] - cam.x, f.def.pos[2] - cam.z) + Math.abs(f.def.pos[1] - cam.y) * 2.5 });
    }
    order.sort((a, b) => a.d - b.d);
    for (let i = 0; i < pool.length; i++) {
      const light = pool[i]!;
      const o = order[i];
      if (!o || o.d > 24) {
        light.intensity = 0;
        continue;
      }
      const fade = o.d < 14 ? 1 : Math.max(0, 1 - (o.d - 14) / 10);
      light.position.set(o.f.def.pos[0], o.f.def.pos[1] - (o.f.accent ? 0 : 0.12), o.f.def.pos[2]);
      light.color.set(o.f.def.color);
      light.distance = o.f.range;
      light.intensity = o.f.def.intensity * (o.f.accent ? 1 : FIXTURE_GAIN) * o.f.level * fade;
    }
  };

  return {
    group,
    fixtures: ctx.fixtures,
    update,
    refreshShadows: () => moon?.refresh(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const f of ctx.fixtures) f.lampMats?.forEach((m) => m.dispose());
      for (const o of owned) o.dispose();
      sky?.dispose();
      moon?.dispose();
    },
  };
}
