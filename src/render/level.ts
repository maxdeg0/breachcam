// Builds the compound from shared/map.ts: walls with per-side materials and tiled wainscot, door
// frames with casings/hinges/panelled leaves, baseboards, ceiling conduits, light cages, switch boxes,
// clutter, warehouse cladding, and the flickering fixtures (with a fixed light pool).
// Everything added here is decorative: nothing in this file changes collision.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WAINSCOT_H, WALL_T, type Box, type LightDef, type MapDef, type PropDef, type PropKind } from '../../shared/map';
import { mulberry32, type Vec3 } from '../../shared/math';
import { loadGLTF, loadProp } from './assets';
import { beamGeometry, beamMaterial } from './beam';
import { TEX_WORLD, type TexId, type Textures } from './textures';

export interface Fixture {
  def: LightDef;
  tube: THREE.Mesh;
  level: number;
  seed: number;
  /** Warm accent lamps are not scaled down like the ceiling fluorescents. */
  accent: boolean;
  /** Emissive materials of the real caged-lamp model, so the lamp can flicker with the fixture. */
  lampMats?: THREE.MeshStandardMaterial[];
  /** Warehouse lamps throw a soft cone of light through the haze. */
  cone?: THREE.Mesh;
}

export interface Level {
  group: THREE.Group;
  fixtures: Fixture[];
  /** Flicker the fixtures and hand the nearest ones to the pooled point lights. */
  update(time: number, cam: THREE.Vector3, pool: THREE.PointLight[]): void;
}

/** Worn white stencil lettering for the shipping containers. */
function stencilTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(232,232,224,0.85)';
  ctx.font = '700 54px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('KMTU 482 913 7', 18, 70);
  ctx.font = '700 40px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('22G1', 18, 126);
  ctx.font = '600 22px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText('MAX GR  30 480 KG', 18, 176);
  ctx.fillText('TARE     2 250 KG', 18, 206);
  ctx.fillText('CU CAP   33.2 CU.M', 18, 236);
  const r = mulberry32(404);
  ctx.globalCompositeOperation = 'destination-out'; // wear: knock small holes in the paint
  for (let i = 0; i < 900; i++) {
    ctx.globalAlpha = 0.5 + r() * 0.5;
    ctx.fillRect(r() * 512, r() * 256, 1 + r() * 3, 1 + r() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function stencilPlane(w: number, h: number, x: number, y: number, z: number, rotY: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

/** Soft, cloudy alpha for the warehouse haze layers. */
function hazeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const r = mulberry32(77);
  for (let i = 0; i < 60; i++) {
    const x = r() * 256;
    const y = r() * 256;
    const rad = 24 + r() * 60;
    for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]] as const) {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1.2);
  return t;
}

/** Ceiling fluorescents are dim practicals: the weapon light is meant to do the work. */
const FIXTURE_GAIN = 0.55;

/** Prop kinds that are swapped for a real model once it has loaded (procedural mesh until then). */
const REPLACEABLE = new Set(['sofa', 'armchair', 'shelf', 'desk', 'drum', 'container', 'rack', 'pallet', 'boxstack', 'ammocrate', 'forklift', 'palletjack', 'barrier', 'totes', 'generator', 'workbench', 'sandbags']);

/** Stand-in material for each Tripo prop kind (a plain box until the generated model has loaded). */
const FALLBACK_MAT: Partial<Record<PropKind, string>> = {
  container: 'containerRed',
  rack: 'metal',
  pallet: 'crate',
  boxstack: 'cardboard',
  ammocrate: 'crate',
  forklift: 'metal',
  palletjack: 'metal',
  barrier: 'concrete',
  totes: 'black',
  generator: 'metal',
  workbench: 'wood',
  sandbags: 'linen',
};

// Small ammo boxes left on furniture and crates: [x, y, z, yaw]
const AMMO_SPOTS: [number, number, number, number][] = [
  [-4.9, 0.42, -5.2, 0.4], // coffee table
  [8.0, 0.75, -5.0, 1.2], // kitchen table
  [11.55, 0.9, -4.2, 1.57], // kitchen counter
  [-4.0, 0.55, -7.6, 0], // tv stand
  [-1.6, 1.9, -10.6, 1.1], // on the stacked warehouse crate
];

interface ClutterSlot {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rot: number;
  stacked: boolean;
  x2: number;
  z2: number;
  w2: number;
  h2: number;
  d2: number;
  rot2: number;
}

/** Clone a model and stretch it (per axis) to fill a w x h x d box: centred on the footprint, sitting on y = 0. */
function fitBox(src: THREE.Object3D, w: number, h: number, d: number, rotY: number): THREE.Group {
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
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return holder;
}

/** Clone a model and scale it to fit a w x h x d box: centred on the footprint, sitting on y = 0. */
function fit(src: THREE.Object3D, w: number, h: number, d: number): THREE.Group {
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
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return holder;
}

/**
 * Swap the procedural stand-ins for real photogrammetry models as each one loads.
 * Models are fitted inside the existing collision boxes, so shared/map.ts never changes.
 */
async function placeRealProps(map: MapDef, group: THREE.Group, replaceable: Map<string, THREE.Mesh>, clutter: ClutterSlot[], housings: THREE.Mesh[], fixtures: Fixture[], mats: Record<string, THREE.Material>): Promise<void> {
  type Model = NonNullable<Awaited<ReturnType<typeof loadGLTF>>>;
  const swap = (kind: string): boolean => {
    const mesh = replaceable.get(kind);
    if (!mesh) return false;
    mesh.visible = false;
    return true;
  };
  const r = mulberry32(31);
  const cartonAt = (x: number, y: number, z: number, s: number): void => {
    if (!carton) return;
    const o = fit(carton.scene, 0.42 * s, 0.32 * s, 0.52 * s);
    o.position.set(x, y, z);
    o.rotation.y = r() * Math.PI;
    group.add(o);
  };
  const tripo = (name: string): Promise<Model | null> => loadGLTF(`models/tripo/${name}.glb`);
  const [chair, shelf, carton, ammo, lamp, container, rack, pallet, boxstack, ammocrate, drum, forklift, jack, barrier, totes, generator, bench, sandbags, sofa, desk] = await Promise.all([
    loadProp('ArmChair_01'),
    loadProp('Shelf_01'),
    loadProp('cardboard_box_01'),
    loadProp('ammo_box'),
    loadProp('caged_hanging_light'),
    tripo('shipping_container'),
    tripo('metal_warehouse_shelf'),
    tripo('wooden_pallet'),
    tripo('cardboard_box_stack'),
    tripo('wooden_ammo_crate'),
    tripo('oil_drum_barrel'),
    tripo('forklift'),
    tripo('pallet_jack'),
    tripo('concrete_barrier'),
    tripo('plastic_tote_crates'),
    tripo('generator_unit'),
    tripo('work_table_clutter'),
    tripo('sandbag_wall'),
    tripo('tactical_sofa'),
    tripo('office_desk_monitor'),
  ]);

  const sizeOf = (scene: THREE.Object3D): THREE.Vector3 => new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
  /** Uniform fit inside the collision box, turned so the model's long horizontal axis follows the box's. */
  const place = (model: Model, p: PropDef, inset = 0.02): void => {
    const s = sizeOf(model.scene);
    const turn = (s.x > s.z) !== (p.w > p.d);
    const o = fit(model.scene, (turn ? p.d : p.w) - inset, p.h, (turn ? p.w : p.d) - inset);
    o.position.set(p.x, p.y0 ?? 0, p.z);
    o.rotation.y = turn ? Math.PI / 2 : 0;
    group.add(o);
  };
  /** Per-axis fit that fills the collision box exactly (hero containers, sofa, desk). */
  const fill = (model: Model, p: PropDef, inset = 0.02): void => {
    const s = sizeOf(model.scene);
    const o = fitBox(model.scene, p.w - inset, p.h - inset, p.d - inset, (s.x > s.z) !== (p.w > p.d) ? Math.PI / 2 : 0);
    o.position.set(p.x, p.y0 ?? 0, p.z);
    group.add(o);
  };
  const each = (model: Model | null, kind: PropKind, fn: (p: PropDef) => void): void => {
    if (!model || !swap(kind)) return;
    for (const p of map.props) if (p.kind === kind) fn(p);
  };

  // ---- Tripo 3D props (one model per collision box; the plain-box stand-ins are hidden)
  each(container, 'container', (p) => fill(container!, p));
  each(rack, 'rack', (p) => {
    // one rack per ~unit of length along the wall, scaled to the collider's height
    const s = sizeOf(rack!.scene);
    const longX = p.w >= p.d;
    const long = longX ? p.w : p.d;
    const unit = Math.max(0.6, Math.min(long, (s.x >= s.z ? s.x : s.z) * (p.h / s.y)));
    const n = Math.max(1, Math.round(long / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * (long / n);
      const uw = longX ? long / n : p.d;
      const ud = longX ? p.d : long / n;
      const turn = (s.x >= s.z) !== longX;
      const o = fit(rack!.scene, turn ? ud : uw, p.h, turn ? uw : ud);
      o.position.set(p.x + (longX ? off : 0), p.y0 ?? 0, p.z + (longX ? 0 : off));
      o.rotation.y = turn ? Math.PI / 2 : 0;
      group.add(o);
    }
  });
  each(pallet, 'pallet', (p) => place(pallet!, p));
  each(boxstack, 'boxstack', (p) => place(boxstack!, p));
  each(ammocrate, 'ammocrate', (p) => place(ammocrate!, p));
  each(drum, 'drum', (p) => place(drum!, p));
  each(forklift, 'forklift', (p) => place(forklift!, p));
  each(jack, 'palletjack', (p) => place(jack!, p));
  each(barrier, 'barrier', (p) => place(barrier!, p));
  each(totes, 'totes', (p) => place(totes!, p));
  each(generator, 'generator', (p) => place(generator!, p));
  each(bench, 'workbench', (p) => place(bench!, p));
  each(sandbags, 'sandbags', (p) => place(sandbags!, p));
  each(sofa, 'sofa', (p) => fill(sofa!, p));
  each(desk, 'desk', (p) => fill(desk!, p));

  // ---- Poly Haven props
  each(chair, 'armchair', (p) => {
    const alongZ = p.d > p.w;
    const k = p.h / 1.06; // armchair scaled to the collider's height
    const unit = 0.84 * k;
    const n = Math.max(1, Math.round((alongZ ? p.d : p.w) / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * unit * 1.04;
      const o = fit(chair!.scene, unit, p.h, 0.77 * k);
      o.position.set(p.x + (alongZ ? 0 : off), p.y0 ?? 0, p.z + (alongZ ? off : 0));
      o.rotation.y = alongZ ? (p.x < 0 ? Math.PI / 2 : -Math.PI / 2) : p.z < 0 ? 0 : Math.PI; // face into the room
      group.add(o);
    }
  });
  each(shelf, 'shelf', (p) => {
    const alongX = p.w > p.d;
    const unit = p.h / 2.08; // the model is 1 m wide at 2.08 m tall
    const n = Math.max(1, Math.round((alongX ? p.w : p.d) / unit));
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * unit;
      const o = fit(shelf!.scene, unit, p.h, unit * 0.26);
      const px = p.x + (alongX ? off : 0);
      const pz = p.z + (alongX ? 0 : off);
      o.position.set(px, p.y0 ?? 0, pz);
      if (!alongX) o.rotation.y = Math.PI / 2;
      group.add(o);
      // stock the rack: cartons and small crates on three levels
      for (const f of [0.17, 0.43, 0.69]) {
        const s = (r() - 0.5) * 0.4;
        if (r() < 0.8) cartonAt(px + (alongX ? s : 0), p.h * f, pz + (alongX ? 0 : s), 0.62);
        if (r() < 0.5) {
          const c = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.2), mats.crate);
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
  if (carton && swap('cardboard')) {
    for (const [x, y, z] of CARTON_STACKS) {
      cartonAt(x, y, z, 1);
      cartonAt(x + (r() - 0.5) * 0.1, y + 0.3, z + (r() - 0.5) * 0.1, 0.8);
    }
    for (const c of clutter) {
      const o = fit(carton.scene, c.w, c.h, c.d);
      o.position.set(c.x, 0, c.z);
      o.rotation.y = c.rot;
      group.add(o);
      if (c.stacked) {
        const o2 = fit(carton.scene, c.w2, c.h2, c.d2);
        o2.position.set(c.x2, c.h, c.z2);
        o2.rotation.y = c.rot2;
        group.add(o2);
      }
    }
  }
  if (ammo) {
    for (const [x, y, z, rot] of AMMO_SPOTS) {
      const o = fit(ammo.scene, 0.13, 0.29, 0.42);
      o.position.set(x, y, z);
      o.rotation.y = rot;
      group.add(o);
    }
  }
  if (lamp && swap('cage')) {
    for (const h of housings) h.visible = false;
    for (const f of fixtures) {
      if (f.accent) continue;
      const o = fit(lamp.scene, 0.52, 0.34, 0.52);
      o.position.set(f.def.pos[0], 3 - 0.34, f.def.pos[2]); // hangs from the ceiling
      const lampMats: THREE.MeshStandardMaterial[] = [];
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        lampMats.push(mat);
      });
      f.lampMats = lampMats;
      f.tube.position.y = 3 - 0.27; // the glowing tube moves inside the lamp's cage
      f.tube.scale.set(0.22, 1, 1);
      group.add(o);
    }
  }
}

export function makeMaterials(tex: Textures): Record<string, THREE.Material> {
  const std = (id: TexId, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ map: tex[id].map, normalMap: tex[id].normalMap, roughnessMap: tex[id].roughnessMap, roughness: 1, metalness: 0, ...extra });
  const mats: Record<string, THREE.Material> = {
    tile: std('tile'),
    plaster: std('plaster'),
    ceil: std('ceil'),
    concrete: std('concrete'),
    wood: std('wood'),
    boards: std('boards'),
    carpet: std('carpet'),
    crate: std('crate'),
    metal: std('metal', { metalness: 0.5 }),
    corrugated: std('corrugated', { metalness: 0.55 }),
    containerRed: (() => {
      const m = std('corrugated', { metalness: 0.55 }); // rust-red paint; the real albedo is re-tinted when it loads
      m.color.setRGB(0.72, 0.4, 0.3);
      return m;
    })(),
    cladding: (() => {
      const m = std('corrugated', { metalness: 0.55 }); // warehouse wall sheet: the same scan, knocked back so it does not glare green
      m.color.setRGB(0.42, 0.4, 0.38);
      return m;
    })(),
    roof: (() => {
      const m = std('concrete');
      m.color.setRGB(0.45, 0.45, 0.45); // dark concrete roof
      return m;
    })(),
    stencil: new THREE.MeshStandardMaterial({ map: stencilTexture(), transparent: true, alphaTest: 0.2, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    fabric: new THREE.MeshStandardMaterial({ color: 0x2b302c, roughness: 0.95 }),
    linen: new THREE.MeshStandardMaterial({ color: 0x8c877a, roughness: 0.9 }),
    porcelain: new THREE.MeshStandardMaterial({ color: 0xb7bbb6, roughness: 0.22 }),
    black: new THREE.MeshStandardMaterial({ color: 0x0e0f10, roughness: 0.8 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x2a2623, roughness: 0.7 }),
    cardboard: new THREE.MeshStandardMaterial({ color: 0x7a6040, roughness: 0.95 }),
    debris: new THREE.MeshStandardMaterial({ color: 0x8f8b80, roughness: 0.95 }),
    switch: new THREE.MeshStandardMaterial({ color: 0xa9a598, roughness: 0.6 }),
    pipe: new THREE.MeshStandardMaterial({ color: 0x4a5048, roughness: 0.55, metalness: 0.4 }),
  };
  // one alias per replaceable prop kind (the stand-in mesh uses the kind as its material key)
  mats.container = mats.containerRed;
  mats.sofa = mats.fabric;
  mats.armchair = mats.fabric;
  mats.shelf = mats.metal;
  mats.desk = mats.wood;
  mats.drum = mats.metal;
  mats.rack = mats.metal;
  mats.pallet = mats.crate;
  mats.boxstack = mats.cardboard;
  mats.ammocrate = mats.crate;
  mats.forklift = mats.metal;
  mats.palletjack = mats.metal;
  mats.barrier = mats.concrete;
  mats.totes = mats.black;
  mats.generator = mats.metal;
  mats.workbench = mats.wood;
  mats.sandbags = mats.linen;
  return mats;
}

interface Buf {
  pos: number[];
  nor: number[];
  uv: number[];
  idx: number[];
}

function quad(buf: Buf, a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, size: number): void {
  const base = buf.pos.length / 3;
  buf.pos.push(...a, ...b, ...c, ...d);
  buf.nor.push(...n, ...n, ...n, ...n);
  for (const p of [a, b, c, d]) {
    if (n[0] !== 0) buf.uv.push(p[2] / size, p[1] / size);
    else if (n[2] !== 0) buf.uv.push(p[0] / size, p[1] / size);
    else buf.uv.push(p[0] / size, p[2] / size);
  }
  buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Vertical face of a box on the X or Z axis at `coord`, from y0 to y1. */
function vface(buf: Buf, axis: 'x' | 'z', sign: 1 | -1, coord: number, lo: number, hi: number, y0: number, y1: number, size: number): void {
  if (axis === 'x') {
    const n: Vec3 = [sign, 0, 0];
    if (sign > 0) quad(buf, [coord, y0, hi], [coord, y0, lo], [coord, y1, lo], [coord, y1, hi], n, size);
    else quad(buf, [coord, y0, lo], [coord, y0, hi], [coord, y1, hi], [coord, y1, lo], n, size);
  } else {
    const n: Vec3 = [0, 0, sign];
    if (sign > 0) quad(buf, [lo, y0, coord], [hi, y0, coord], [hi, y1, coord], [lo, y1, coord], n, size);
    else quad(buf, [hi, y0, coord], [lo, y0, coord], [lo, y1, coord], [hi, y1, coord], n, size);
  }
}

function emitBox(bufs: Map<string, Buf>, min: Vec3, max: Vec3, mat: string, matNeg: string, wainPos?: string, wainNeg?: string, skip?: (axis: string, sign: number) => boolean): void {
  const buf = (key: string): Buf => {
    let b = bufs.get(key);
    if (!b) bufs.set(key, (b = { pos: [], nor: [], uv: [], idx: [] }));
    return b;
  };
  const size = (key: string): number => TEX_WORLD[key as TexId] ?? 1;
  const side = (axis: 'x' | 'z', sign: 1 | -1): void => {
    if (skip?.(axis, sign)) return;
    const m = sign > 0 ? mat : matNeg;
    const w = sign > 0 ? wainPos : wainNeg;
    const coord = axis === 'x' ? (sign > 0 ? max[0] : min[0]) : sign > 0 ? max[2] : min[2];
    const lo = axis === 'x' ? min[2] : min[0];
    const hi = axis === 'x' ? max[2] : max[0];
    if (w && min[1] < 0.01 && max[1] > WAINSCOT_H + 0.1) {
      vface(buf(w), axis, sign, coord + sign * 0.012, lo, hi, min[1], WAINSCOT_H, size(w));
      vface(buf(m), axis, sign, coord, lo, hi, WAINSCOT_H, max[1], size(m));
      vface(buf('wood'), axis, sign, coord + sign * 0.024, lo, hi, WAINSCOT_H, WAINSCOT_H + 0.05, TEX_WORLD.wood);
    } else vface(buf(m), axis, sign, coord, lo, hi, min[1], max[1], size(m));
  };
  side('x', 1);
  side('x', -1);
  side('z', 1);
  side('z', -1);
  if (!skip?.('y', 1)) {
    const y = max[1];
    quad(buf(mat), [min[0], y, max[2]], [max[0], y, max[2]], [max[0], y, min[2]], [min[0], y, min[2]], [0, 1, 0], size(mat));
  }
  if (!skip?.('y', -1)) {
    const y = min[1];
    quad(buf(mat), [min[0], y, min[2]], [max[0], y, min[2]], [max[0], y, max[2]], [min[0], y, max[2]], [0, -1, 0], size(mat));
  }
}

/** BoxGeometry with world-scaled UVs (so textures keep their texel density on props). */
function boxGeo(key: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, rotY = 0, uo = 0, vo = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * dims[f]![0]) / size + uo, (uv.getY(i) * dims[f]![1]) / size + vo);
    }
  }
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

function cylGeo(key: string, r: number, h: number, x: number, y: number, z: number, seg = 12): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * r * 6.283) / size, (uv.getY(i) * h) / size);
  g.translate(x, y, z);
  return g;
}

/** Horizontal pipe/conduit run along X or Z. */
function pipeGeo(key: string, r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'z'): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, 8);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * r * 6.283) / size, (uv.getY(i) * len) / size);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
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

// Visual-only floor/ceiling finishes per room (the shared map keeps its collision data untouched).
const FINISHES: { x0: number; z0: number; x1: number; z1: number; floor?: TexId; ceil?: TexId }[] = [
  { x0: -7, z0: -8, x1: -1, z1: -2, floor: 'carpet' }, // living room
  { x0: 1.5, z0: -8, x1: 7, z1: -2, floor: 'carpet' }, // bedroom
  { x0: 5, z0: 2, x1: 12, z1: 8, floor: 'carpet' }, // office
  { x0: -9, z0: -20, x1: 12, z1: -8, ceil: 'corrugated' }, // warehouse roof sheets
];

function finishOf(b: Box): TexId | null {
  if (b.collide) return null;
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  const isFloor = b.max[1] <= 0.01;
  for (const f of FINISHES) {
    if (cx > f.x0 && cx < f.x1 && cz > f.z0 && cz < f.z1) {
      const m = isFloor ? f.floor : f.ceil;
      if (m) return m;
    }
  }
  return isFloor ? null : 'ceil'; // every other ceiling is stained ceiling plaster
}

// Ceiling conduits / pipes: [x0, z0, x1, z1, y, radius]
const PIPES: [number, number, number, number, number, number][] = [
  [1.72, 2.3, 1.72, 13.7, 2.84, 0.028],
  [-1.78, 2.3, -1.78, 13.7, 2.88, 0.018],
  [-1.62, 2.3, -1.62, 13.7, 2.9, 0.012],
  [-11.7, 1.72, 11.7, 1.72, 2.84, 0.028],
  [-11.7, -1.75, 11.7, -1.75, 2.88, 0.02],
  [-0.82, -2.2, -0.82, -7.8, 2.86, 0.022],
  [-8.6, -8.4, -8.6, -19.6, 2.7, 0.045],
  [11.6, -8.4, 11.6, -19.6, 2.75, 0.03],
  [-11.6, 2.4, -11.6, 7.6, 2.7, 0.035],
];

// Cartons stacked on top of the warehouse container sections: [x, y, z]
const CARTON_STACKS: [number, number, number][] = [
  [2.95, 1.0, -10.75],
  [6.5, 1.0, -11.8],
  [-7.6, 1.0, -12.3],
  [10.9, 0.9, -15.0],
  [-0.6, 1.2, -18.7],
  [1.0, 1.0, -19.1],
  [2.3, 1.4, -18.6],
];

// Cardboard boxes / debris tucked against walls (inside the 0.35 m the player cannot walk into).
const CLUTTER: [number, number][] = [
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
];

// Warm practical lamps in the side rooms: [x, y, z, colour, candela]
const ACCENTS: [number, number, number, number, number][] = [
  [-6.85, 1.75, -5.2, 0xffd2a6, 1.6], // living room sconce over the sofa
  [6.55, 0.95, -3.4, 0xffcc9a, 1.2], // bedroom desk lamp
  [11.85, 1.9, -3.0, 0xffdcb8, 1.3], // kitchen wall lamp
  [10.6, 0.95, 5.6, 0xffd2a6, 1.4], // office desk lamp
  [-5.15, 2.0, 6.0, 0xffe0c0, 1.2], // utility work light
  [-7.15, 1.9, -4.0, 0xd8ecff, 1.2], // bathroom mirror lamp
];

export function buildLevel(map: MapDef, mats: Record<string, THREE.Material>): Level {
  const group = new THREE.Group();
  const bufs = new Map<string, Buf>();
  const geos = new Map<string, THREE.BufferGeometry[]>();
  const addGeo = (key: string, g: THREE.BufferGeometry): void => {
    let list = geos.get(key);
    if (!list) geos.set(key, (list = []));
    list.push(g);
  };
  const rand = mulberry32(7);
  const noBottom = (axis: string, sign: number): boolean => axis === 'y' && sign < 0;

  for (const b of map.boxes) {
    const isWall = b.collide && b.max[1] > 2.5 && b.min[1] < 0.01;
    const fin = finishOf(b);
    if (!b.collide && b.min[1] >= 3 && fin === 'corrugated') continue; // the warehouse gets a tall visual shell instead
    emitBox(bufs, b.min, b.max, fin ?? b.mat, fin ?? b.matNeg ?? b.mat, b.wainscot, b.wainscotNeg, (axis, sign) => {
      if (axis === 'y' && sign > 0) return isWall || b.max[1] > 3.1; // wall tops and ceiling tops are never seen
      if (axis === 'y' && sign < 0) return b.min[1] < 0.001; // floor undersides
      return false;
    });
    if (!isWall) continue;
    // baseboards on every non-tiled wall face
    for (const axis of ['x', 'z'] as const) {
      for (const sign of [1, -1] as const) {
        const face = sign > 0 ? b.mat : b.matNeg ?? b.mat;
        if (face === 'tile' || (sign > 0 ? b.wainscot : b.wainscotNeg) === 'tile') continue;
        const coord = axis === 'x' ? (sign > 0 ? b.max[0] : b.min[0]) : sign > 0 ? b.max[2] : b.min[2];
        const lo = axis === 'x' ? b.min[2] : b.min[0];
        const hi = axis === 'x' ? b.max[2] : b.max[0];
        const o = coord + sign * 0.014;
        const min: Vec3 = axis === 'x' ? [Math.min(coord, o), 0, lo] : [lo, 0, Math.min(coord, o)];
        const max: Vec3 = axis === 'x' ? [Math.max(coord, o), 0.1, hi] : [hi, 0.1, Math.max(coord, o)];
        emitBox(bufs, min, max, 'trim', 'trim', undefined, undefined, noBottom);
      }
    }
  }

  // ---------------------------------------------------------------- doors: frame, casings, hinges, leaf
  for (const d of map.doors) {
    const j = 0.07;
    const T = WALL_T + 0.07;
    const c = d.axis === 'x' ? d.x : d.z; // centre along the wall
    const n0 = d.axis === 'x' ? d.z : d.x; // wall centre line on the normal axis
    // box given as (along the wall a0..a1, height y0..y1, across the wall n0..n1)
    const slab = (a0: number, a1: number, y0: number, y1: number, p0: number, p1: number, mat: string): void => {
      const min: Vec3 = d.axis === 'x' ? [a0, y0, p0] : [p0, y0, a0];
      const max: Vec3 = d.axis === 'x' ? [a1, y1, p1] : [p1, y1, a1];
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
      const p = d.axis === 'x' ? [hx, y, n0] : [n0, y, hx];
      addGeo('metal', cylGeo('metal', 0.011, 0.1, p[0]!, p[1]!, p[2]!, 8));
    }
    // leaf: panelled, with a kick plate and lever handles
    const len = d.width - 2 * j;
    const hv = d.hinge * (d.width / 2 - j);
    const dir: [number, number] = d.axis === 'x' ? [-d.hinge * Math.cos(d.open), d.swing * Math.sin(d.open)] : [d.swing * Math.sin(d.open), -d.hinge * Math.cos(d.open)];
    const hinge: [number, number] = d.axis === 'x' ? [d.x + hv, d.z] : [d.x, d.z + hv];
    const nrm: [number, number] = [-dir[1], dir[0]];
    const rot = Math.atan2(-dir[1], dir[0]);
    const at = (along: number, y: number, off = 0): [number, number, number] => [hinge[0] + dir[0] * along + nrm[0] * off, y, hinge[1] + dir[1] * along + nrm[1] * off];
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

  const replaceable = new Map<string, THREE.Mesh>();
  for (const p of map.props) propGeos(p, (key, g) => addGeo(REPLACEABLE.has(p.kind) ? `x:${p.kind}` : key, g), rand);

  // ---------------------------------------------------------------- ceiling conduits and pipes
  for (const [x0, z0, x1, z1, y, r] of PIPES) {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    addGeo('pipe', pipeGeo('pipe', r, len, (x0 + x1) / 2, y, (z0 + z1) / 2, alongX ? 'x' : 'z'));
    for (let t = 1; t < len; t += 2.2) {
      const f = t / len - 0.5;
      const bx = alongX ? (x0 + x1) / 2 + f * len : x0;
      const bz = alongX ? z0 : (z0 + z1) / 2 + f * len;
      addGeo('metal', boxGeo('metal', alongX ? 0.03 : 0.05, 3 - y, alongX ? 0.05 : 0.03, bx, (3 + y) / 2, bz)); // hanger strap
    }
  }

  // ---------------------------------------------------------------- clutter: cardboard boxes, plaster debris
  const clutter: ClutterSlot[] = [];
  for (const [x, z] of CLUTTER) {
    const w = 0.28 + rand() * 0.22;
    const h = 0.18 + rand() * 0.16;
    const dd = 0.24 + rand() * 0.2;
    const rot = (rand() - 0.5) * 0.9;
    addGeo('x:cardboard', boxGeo('cardboard', w, h, dd, x, h / 2, z, rot));
    const slot: ClutterSlot = { x, z, w, h, d: dd, rot, stacked: rand() < 0.45, x2: 0, z2: 0, w2: 0, h2: 0, d2: 0, rot2: 0 };
    if (slot.stacked) {
      slot.w2 = w * 0.7;
      slot.h2 = h * 0.8;
      slot.d2 = dd * 0.75;
      slot.x2 = x + (rand() - 0.5) * 0.06;
      slot.z2 = z + (rand() - 0.5) * 0.06;
      slot.rot2 = rot + (rand() - 0.5) * 0.8;
      addGeo('x:cardboard', boxGeo('cardboard', slot.w2, slot.h2, slot.d2, slot.x2, h + slot.h2 / 2, slot.z2, slot.rot2));
    }
    clutter.push(slot);
    for (let k = 0; k < 2; k++) {
      const s = 0.04 + rand() * 0.09;
      addGeo('debris', boxGeo('debris', s, s * 0.4, s * (0.6 + rand() * 0.8), x + (rand() - 0.5) * 0.8, s * 0.2, z + (rand() - 0.5) * 0.8, rand() * 3));
    }
  }

  // ---------------------------------------------------------------- warehouse: tall shell, cladding, beams, pallets
  // The collision walls stop at 3 m; above them a visual-only shell makes the room read as a tall industrial bay.
  const ROOF = 5.6;
  const upper = (min: Vec3, max: Vec3, mat: string): void => emitBox(bufs, min, max, mat, mat, undefined, undefined, (axis) => axis === 'y');
  upper([-9.2, 3, -20.2], [12.2, ROOF, -19.8], 'cladding');
  upper([-9.2, 3, -8.2], [12.2, ROOF, -7.8], 'cladding');
  upper([-9.2, 3, -20.2], [-8.8, ROOF, -7.8], 'cladding');
  upper([11.8, 3, -20.2], [12.2, ROOF, -7.8], 'cladding');
  emitBox(bufs, [-9.2, ROOF, -20.2], [12.2, ROOF + 0.2, -7.8], 'roof', 'roof', undefined, undefined, (axis, sign) => axis === 'y' && sign > 0);
  addGeo('cladding', boxGeo('cladding', 20.6, 2.6, 0.03, 1.5, 1.3, -19.86));
  addGeo('cladding', boxGeo('cladding', 0.03, 2.6, 11.2, -8.86, 1.3, -14));
  for (let x = -8.6; x <= 11.6; x += 3.35) {
    addGeo('metal', boxGeo('metal', 0.09, ROOF, 0.09, x, ROOF / 2, -19.78)); // wall posts
    addGeo('metal', boxGeo('metal', 0.14, 0.32, 12.2, x, ROOF - 0.2, -14)); // roof beams
  }
  addGeo('metal', boxGeo('metal', 20.4, 0.06, 0.06, 1.5, 2.84, -14)); // tie rod
  for (const [z, r] of [[-17, 0.05], [-12, 0.035], [-16, 0.05]] as const) addGeo('pipe', pipeGeo('pipe', r, 20.6, 1.5, ROOF - 0.6, z, 'x')); // roof pipes
  // pallets leaning against the walls, inside the strip the player cannot reach

  // ---------------------------------------------------------------- meshes
  for (const [key, b] of bufs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.idx);
    const mesh = new THREE.Mesh(g, mats[key]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `level:${key}`;
    group.add(mesh);
  }
  for (const [key, list] of geos) {
    const merged = mergeGeometries(list, false);
    if (!merged) continue;
    const replace = key.startsWith('x:');
    const mesh = new THREE.Mesh(merged, mats[replace ? key.slice(2) : key]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `props:${key}`;
    if (replace) replaceable.set(key.slice(2), mesh);
    group.add(mesh);
    for (const g of list) g.dispose();
    list.length = 0;
  }

  // ---------------------------------------------------------------- fixtures
  // Ceiling fluorescents: housing, emissive tube (flickers), wire cage. Light comes from the pooled point lights.
  const fixtures: Fixture[] = [];
  const housings: THREE.Mesh[] = [];
  const housing = new THREE.BoxGeometry(1.34, 0.05, 0.2);
  const tubeGeo = new THREE.BoxGeometry(1.2, 0.035, 0.06);
  const bulbGeo = new THREE.SphereGeometry(0.035, 10, 8);
  const addFixture = (def: LightDef, seed: number): void => {
    const h = new THREE.Mesh(housing, mats.metal);
    h.position.set(def.pos[0], def.pos[1] + 0.075, def.pos[2]);
    group.add(h);
    housings.push(h);
    const tube = new THREE.Mesh(tubeGeo, new THREE.MeshBasicMaterial({ color: def.color }));
    tube.position.set(def.pos[0], def.pos[1] + 0.03, def.pos[2]);
    group.add(tube);
    const f: Fixture = { def, tube, level: 1, seed, accent: false };
    fixtures.push(f);
    // wire cage: two rails and hoops under the tube
    for (const sz of [-1, 1]) addGeo('x:cage', boxGeo('metal', 1.24, 0.006, 0.006, def.pos[0], def.pos[1] - 0.012, def.pos[2] + sz * 0.055));
    for (let k = 0; k < 6; k++) addGeo('x:cage', boxGeo('metal', 0.006, 0.045, 0.11, def.pos[0] - 0.55 + k * 0.22, def.pos[1] + 0.008, def.pos[2]));
    if (def.pos[2] < -8) {
      // warehouse lamps hang from the tall roof on rods and throw a soft cone of light through the haze
      for (const sx of [-0.45, 0.45]) addGeo('metal', boxGeo('metal', 0.012, ROOF - def.pos[1] - 0.08, 0.012, def.pos[0] + sx, (ROOF + def.pos[1] + 0.08) / 2, def.pos[2]));
      const cone = new THREE.Mesh(beamGeometry(2.85, 0.42, 24), beamMaterial(2.85, 0xe6ede8, 0.16));
      cone.rotation.x = -Math.PI / 2; // the cone opens downward
      cone.position.set(def.pos[0], def.pos[1] - 0.1, def.pos[2]);
      cone.renderOrder = 3;
      group.add(cone);
      f.cone = cone;
    }
  };
  map.lights.forEach((def, i) => addFixture(def, i * 12.9898 + 1));
  // two more overhead lamps so the far bays of the warehouse get their own pools of light
  addFixture({ pos: [-5, 2.9, -17.2], color: 0xe6ede8, intensity: 4, flicker: 1 }, 91.7);
  addFixture({ pos: [8, 2.9, -11.4], color: 0xe6ede8, intensity: 4, flicker: 2 }, 57.3);

  // thin haze layers: they only lift the blacks a little, so the tall room keeps its depth
  const hazeTex = hazeTexture();
  const hazeMat = new THREE.MeshBasicMaterial({ map: hazeTex, color: 0x3a4038, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  for (const y of [1.3, 2.4, 3.8]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(21, 12), hazeMat);
    p.rotation.x = -Math.PI / 2;
    p.position.set(1.5, y, -14);
    p.renderOrder = 2;
    group.add(p);
  }
  for (const [x, y, z, color, intensity] of ACCENTS) {
    const bulb = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color }));
    bulb.position.set(x, y, z);
    group.add(bulb);
    addGeo('black', boxGeo('black', 0.1, 0.05, 0.1, x, y + 0.055, z)); // shade
    fixtures.push({ def: { pos: [x, y, z], color, intensity, flicker: 0 }, tube: bulb, level: 1, seed: x * 3.1 + z, accent: true });
  }
  // cages/shades were queued after the merge pass above: flush them into one more mesh per material
  for (const key of ['x:cage', 'black', 'metal']) {
    const list = geos.get(key);
    if (!list || list.length === 0) continue;
    const merged = mergeGeometries(list, false);
    if (merged) {
      const mesh = new THREE.Mesh(merged, mats[key.startsWith('x:') ? key.slice(2) : key]);
      mesh.castShadow = true;
      mesh.name = `fixtures:${key}`;
      if (key === 'x:cage') replaceable.set('cage', mesh);
      group.add(mesh);
    }
    geos.delete(key);
  }
  void placeRealProps(map, group, replaceable, clutter, housings, fixtures, mats);

  const col = new THREE.Color();
  const order: { f: Fixture; d: number }[] = [];
  const update = (time: number, cam: THREE.Vector3, pool: THREE.PointLight[]): void => {
    hazeTex.offset.x = time * 0.004; // the haze drifts
    order.length = 0;
    for (const f of fixtures) {
      f.level = flickerLevel(f.def.flicker, time, f.seed);
      col.set(f.def.color).multiplyScalar(0.06 + (f.accent ? 2.4 : 1.6) * f.level);
      (f.tube.material as THREE.MeshBasicMaterial).color.copy(col);
      if (f.lampMats) for (const m of f.lampMats) m.emissiveIntensity = 0.12 + 2.4 * f.level;
      if (f.cone) (f.cone.material as THREE.ShaderMaterial).uniforms.uOpacity!.value = 0.16 * f.level;
      order.push({ f, d: Math.hypot(f.def.pos[0] - cam.x, f.def.pos[2] - cam.z) });
    }
    order.sort((a, b) => a.d - b.d);
    for (let i = 0; i < pool.length; i++) {
      const light = pool[i]!;
      const o = order[i];
      if (!o || o.d > 17) {
        light.intensity = 0;
        continue;
      }
      const fade = o.d < 12 ? 1 : Math.max(0, 1 - (o.d - 12) / 5);
      light.position.set(o.f.def.pos[0], o.f.def.pos[1] - (o.f.accent ? 0 : 0.12), o.f.def.pos[2]);
      light.color.set(o.f.def.color);
      light.intensity = o.f.def.intensity * (o.f.accent ? 1 : FIXTURE_GAIN) * o.f.level * fade;
    }
  };

  return { group, fixtures, update };
}
