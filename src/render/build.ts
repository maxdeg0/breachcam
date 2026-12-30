// Low-level pieces shared by the level builder and the decor pass: quad buffers with world-scaled
// UVs, the material library, and the practical light fixtures.
import * as THREE from 'three';
import type { Box, DecorDef, LightDef, MapDef, MatId, PropKind } from '../../shared/map';
import type { Vec3 } from '../../shared/math';
import { beamGeometry, beamMaterial } from './beam';
import { barGeo, boxGeo, cylGeo } from './geo';
import { TEX_WORLD, type TexId, type Textures } from './textures';

export interface Buf {
  pos: number[];
  nor: number[];
  uv: number[];
  idx: number[];
}

export function quad(buf: Buf, a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, size: number): void {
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
export function vface(buf: Buf, axis: 'x' | 'z', sign: 1 | -1, coord: number, lo: number, hi: number, y0: number, y1: number, size: number): void {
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

export function emitBox(bufs: Map<string, Buf>, min: Vec3, max: Vec3, mat: string, matNeg: string, wainPos?: string, wainNeg?: string, skip?: (axis: string, sign: number) => boolean, matTop?: string, matBottom?: string, wainY = 0): void {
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
    if (w && min[1] < wainY + 0.01 && max[1] > wainY + WAINSCOT_H + 0.1) {
      vface(buf(w), axis, sign, coord + sign * 0.012, lo, hi, min[1], wainY + WAINSCOT_H, size(w));
      vface(buf(m), axis, sign, coord, lo, hi, wainY + WAINSCOT_H, max[1], size(m));
      vface(buf('wood'), axis, sign, coord + sign * 0.024, lo, hi, wainY + WAINSCOT_H, wainY + WAINSCOT_H + 0.05, TEX_WORLD.wood);
    } else vface(buf(m), axis, sign, coord, lo, hi, min[1], max[1], size(m));
  };
  side('x', 1);
  side('x', -1);
  side('z', 1);
  side('z', -1);
  const top = matTop ?? mat;
  const bottom = matBottom ?? mat;
  if (!skip?.('y', 1)) {
    const y = max[1];
    quad(buf(top), [min[0], y, max[2]], [max[0], y, max[2]], [max[0], y, min[2]], [min[0], y, min[2]], [0, 1, 0], size(top));
  }
  if (!skip?.('y', -1)) {
    const y = min[1];
    quad(buf(bottom), [min[0], y, min[2]], [max[0], y, min[2]], [max[0], y, max[2]], [min[0], y, max[2]], [0, -1, 0], size(bottom));
  }
}

const WAINSCOT_H = 1.35;

// ------------------------------------------------------------------ materials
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
  let s = 404;
  const r = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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

/** Diagonal yellow/black hazard stripes for bay thresholds. */
function hazardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#b8901c';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#141414';
  for (let i = -2; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 64, 128);
    ctx.lineTo(i * 64 + 32, 128);
    ctx.lineTo(i * 64 + 160, 0);
    ctx.lineTo(i * 64 + 128, 0);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

export function makeMaterials(tex: Textures): Record<string, THREE.Material> {
  const std = (id: TexId, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ map: tex[id].map, normalMap: tex[id].normalMap, roughnessMap: tex[id].roughnessMap, roughness: 1, metalness: 0, ...extra });
  const flat = (color: number, roughness = 0.8, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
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
    brick: std('brick'),
    brickwall: std('brickwall'),
    precast: std('precast'),
    roadasphalt: std('roadasphalt'),
    gravel: std('gravel'),
    iron: std('iron', { metalness: 0.55 }),
    asphalt: std('asphalt'),
    dirt: std('dirt'),
    grate: std('grate', { metalness: 0.6, alphaTest: 0.5, side: THREE.DoubleSide }),
    fence: std('fence', { metalness: 0.5, alphaTest: 0.5, side: THREE.DoubleSide }),
    containerRed: (() => {
      const m = std('corrugated', { metalness: 0.55 }); // rust-red paint; the real albedo is re-tinted when it loads
      m.color.setRGB(0.72, 0.4, 0.3);
      return m;
    })(),
    cladding: (() => {
      const m = std('corrugated', { metalness: 0.55 }); // wall sheet: the same scan, knocked back so it does not glare green
      m.color.setRGB(0.42, 0.4, 0.38);
      return m;
    })(),
    roof: (() => {
      const m = std('concrete');
      m.color.setRGB(0.45, 0.45, 0.45); // dark concrete roof
      return m;
    })(),
    cargo: (() => {
      const m = std('corrugated', { metalness: 0.4 });
      m.color.setRGB(0.62, 0.62, 0.6);
      return m;
    })(),
    tank: (() => {
      const m = std('metal', { metalness: 0.5 });
      m.color.setRGB(1.5, 1.45, 1.3);
      return m;
    })(),
    hazard: new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    stencil: new THREE.MeshStandardMaterial({ map: stencilTexture(), transparent: true, alphaTest: 0.2, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    fabric: flat(0x2b302c, 0.95),
    linen: flat(0x8c877a, 0.9),
    porcelain: flat(0xb7bbb6, 0.22),
    black: flat(0x0e0f10, 0.8),
    trim: flat(0x2a2623, 0.7),
    cardboard: flat(0x7a6040, 0.95),
    debris: flat(0x8f8b80, 0.95),
    switch: flat(0xa9a598, 0.6),
    pipe: flat(0x4a5048, 0.55, 0.4),
    rail: flat(0xb08a1a, 0.55, 0.35),
    appliance: flat(0xc9ccc6, 0.35, 0.15),
    carglass: flat(0x0a0f14, 0.08, 0.6),
    rubber: flat(0x0d0d0e, 0.95),
    chrome: flat(0x9aa0a6, 0.25, 0.9),
    headlight: flat(0xd8d4c0, 0.2, 0.5, { emissive: 0x2a2820 }),
    taillight: flat(0x5a0c0c, 0.3, 0.2, { emissive: 0x1a0202 }),
    screen: flat(0x0c1218, 0.15, 0.3, { emissive: 0x06101c }),
    shade: flat(0xd8c8a8, 0.9, 0, { emissive: 0x6a5030 }),
    leaf: flat(0x1f3a22, 0.9),
    cone: flat(0xd4581a, 0.7),
    white: flat(0x7c7c74, 0.8),
    glass: new THREE.MeshStandardMaterial({ color: 0x5a7a8c, transparent: true, opacity: 0.09, roughness: 0.12, metalness: 0, envMapIntensity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
    led: new THREE.MeshBasicMaterial({ color: 0x39ff7a }),
    ledAmber: new THREE.MeshBasicMaterial({ color: 0xffa030 }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.4, 2.2) }),
    beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.15), fog: false }),
    skylight: new THREE.MeshBasicMaterial({ color: 0x1a2740 }),
    // beyond the perimeter: near-black shapes that only read against the sky
    silhouette: new THREE.MeshBasicMaterial({ color: 0x04060a, fog: true }),
    windowLit: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.05, 0.55), fog: true }),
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
  mats.plank = mats.wood;
  mats.stone = mats.concrete;
  mats.milpickup = mats.metal;
  mats.armoredsuv = mats.metal;
  mats.watertower = mats.metal;
  mats.lathe = mats.metal;
  mats.kitchen = mats.appliance;
  mats.bedroomset = mats.linen;
  mats.tyre = mats.rubber;
  mats.trashbag = mats.black;
  mats.utilitybox = mats.metal;
  mats.propane = mats.appliance;
  mats.shrub = mats.leaf;
  mats.steelbarrel = mats.metal;
  return mats;
}

/** Material for a key, creating the per-colour vehicle paints on first use. */
export function matFor(mats: Record<string, THREE.Material>, key: string): THREE.Material {
  let m = mats[key];
  if (!m && key.startsWith('paint:')) {
    m = new THREE.MeshStandardMaterial({ color: parseInt(key.slice(6), 16), roughness: 0.45, metalness: 0.45 });
    mats[key] = m;
  }
  return m ?? mats.metal!;
}

// ------------------------------------------------------------------ fixtures
export interface Fixture {
  def: LightDef;
  /** The glowing part (null for lights with no visible source). */
  tube: THREE.Mesh | null;
  level: number;
  seed: number;
  /** Warm accent lamps are not scaled down like the ceiling fluorescents. */
  accent: boolean;
  /** Emissive materials of the real caged-lamp model, so the lamp can flicker with the fixture. */
  lampMats?: THREE.MeshStandardMaterial[];
  /** High-bay and street lamps throw a soft cone of light through the haze. */
  cone?: THREE.Mesh;
  /** Reach of the pooled point light when this fixture is one of the nearest. */
  range: number;
}

export interface ClutterSlot {
  x: number;
  y: number;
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

export interface BuildCtx {
  map: MapDef;
  group: THREE.Group;
  mats: Record<string, THREE.Material>;
  bufs: Map<string, Buf>;
  geos: Map<string, THREE.BufferGeometry[]>;
  addGeo(key: string, g: THREE.BufferGeometry): void;
  /** Level-owned resources (geometries, textures, materials) to free on dispose. */
  owned: { dispose(): void }[];
  rand: () => number;
  isTouch: boolean;
  glowTex: THREE.Texture;
  fixtures: Fixture[];
  housings: THREE.Mesh[];
  clutter: ClutterSlot[];
  cartons: [number, number, number][];
  ammo: [number, number, number, number][];
  spinners: { update(time: number): void }[];
}

let housingGeo: THREE.BoxGeometry | null = null;
let tubeGeo: THREE.BoxGeometry | null = null;
let bulbGeo: THREE.SphereGeometry | null = null;

/** A practical light: visible fixture + an entry for the pooled point lights. */
export function addFixture(ctx: BuildCtx, def: LightDef, seed: number): void {
  const { group, mats } = ctx;
  const kind = def.kind ?? 'ceil';
  const [x, y, z] = def.pos;
  const glow = (sx: number, sy: number, sz: number, gx = 0, gy = 0, gz = 0): THREE.Mesh => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    ctx.owned.push(g);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: def.color }));
    ctx.owned.push(m.material as THREE.Material);
    m.position.set(x + gx, y + gy, z + gz);
    group.add(m);
    return m;
  };
  if (kind === 'none') {
    ctx.fixtures.push({ def, tube: null, level: 1, seed, accent: false, range: 16 });
    return;
  }
  if (kind === 'ceil') {
    housingGeo ??= new THREE.BoxGeometry(1.34, 0.05, 0.2);
    tubeGeo ??= new THREE.BoxGeometry(1.2, 0.035, 0.06);
    const h = new THREE.Mesh(housingGeo, mats.metal!);
    h.position.set(x, y + 0.075, z);
    group.add(h);
    ctx.housings.push(h);
    const tube = glow(1.2, 0.035, 0.06, 0, 0.03, 0);
    // wire cage: two rails and hoops under the tube
    for (const sz of [-1, 1]) ctx.addGeo('x:cage', boxGeo('metal', 1.24, 0.006, 0.006, x, y - 0.012, z + sz * 0.055));
    for (let k = 0; k < 6; k++) ctx.addGeo('x:cage', boxGeo('metal', 0.006, 0.045, 0.11, x - 0.55 + k * 0.22, y + 0.008, z));
    ctx.fixtures.push({ def, tube, level: 1, seed, accent: false, range: 11 });
    return;
  }
  if (kind === 'highbay') {
    const hang = def.hang ?? y + 2;
    ctx.addGeo('metal', cylGeo('metal', 0.34, 0.24, x, y + 0.13, z, 14, 0.1)); // reflector
    for (const sx of [-0.12, 0.12]) ctx.addGeo('metal', boxGeo('metal', 0.012, hang - y - 0.25, 0.012, x + sx, (hang + y + 0.25) / 2, z)); // rods
    const tube = glow(0.44, 0.02, 0.44, 0, 0.0, 0);
    const len = Math.min(6, y - 0.1);
    const cone = new THREE.Mesh(beamGeometry(len, 0.42, 24), beamMaterial(len, 0xe6ede8, 0.1));
    ctx.owned.push(cone.geometry, cone.material as THREE.Material);
    cone.rotation.x = -Math.PI / 2; // the cone opens downward
    cone.position.set(x, y - 0.05, z);
    cone.renderOrder = 3;
    group.add(cone);
    ctx.fixtures.push({ def, tube, level: 1, seed, accent: true, cone, range: 20 });
    return;
  }
  if (kind === 'street') {
    const [dx, dz] = def.dir ?? [1, 0];
    const px = x - dx * 1.1;
    const pz = z - dz * 1.1;
    ctx.addGeo('metal', cylGeo('metal', 0.07, y - 0.1, px, (y - 0.1) / 2, pz, 8, 0.05));
    ctx.addGeo('metal', barGeo('metal', [px, y + 0.12, pz], [x, y + 0.12, z], 0.06));
    ctx.addGeo('black', boxGeo('black', 0.26, 0.1, 0.56, x, y + 0.1, z, Math.atan2(dx, dz)));
    const tube = glow(0.2, 0.03, 0.46, 0, 0.035, 0);
    tube.rotation.y = Math.atan2(dx, dz);
    const cone = new THREE.Mesh(beamGeometry(4.6, 0.5, 20), beamMaterial(4.6, def.color, 0.045));
    ctx.owned.push(cone.geometry, cone.material as THREE.Material);
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(x, y, z);
    cone.renderOrder = 3;
    group.add(cone);
    const pg = new THREE.PlaneGeometry(10, 10);
    const pm = new THREE.MeshBasicMaterial({ map: ctx.glowTex, color: def.color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    ctx.owned.push(pg, pm);
    const pool = new THREE.Mesh(pg, pm);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, 0.03, z);
    pool.renderOrder = 2;
    group.add(pool);
    ctx.fixtures.push({ def, tube, level: 1, seed, accent: true, cone, range: 18 });
    return;
  }
  if (kind === 'wall') {
    // bulkhead lamp on a bracket arm reaching out from the wall (def.dir = wall normal)
    const [dx, dz] = def.dir ?? [1, 0];
    const wx = x - dx * 0.34;
    const wz = z - dz * 0.34;
    const yaw = Math.atan2(dx, dz);
    ctx.addGeo('black', boxGeo('black', 0.14, 0.2, 0.03, wx + dx * 0.015, y + 0.14, wz + dz * 0.015, yaw)); // back plate
    ctx.addGeo('black', barGeo('black', [wx, y + 0.2, wz], [x, y + 0.2, z], 0.03)); // arm
    ctx.addGeo('black', barGeo('black', [wx, y + 0.14, wz], [x, y + 0.09, z], 0.012)); // brace
    ctx.addGeo('black', cylGeo('black', 0.17, 0.09, x, y + 0.075, z, 12, 0.05)); // enamel shade
    const tube = new THREE.Mesh(bulbGeo ?? (bulbGeo = new THREE.SphereGeometry(0.045, 10, 8)), new THREE.MeshBasicMaterial({ color: def.color }));
    ctx.owned.push(tube.material as THREE.Material);
    tube.position.set(x, y, z);
    group.add(tube);
    // a faint pool on the ground under the lamp: the nearest six fixtures get a real light, the rest only glow
    const pg = new THREE.PlaneGeometry(5, 5);
    const pm = new THREE.MeshBasicMaterial({ map: ctx.glowTex, color: def.color, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    ctx.owned.push(pg, pm);
    const pool = new THREE.Mesh(pg, pm);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x + dx * 0.5, 0.03, z + dz * 0.5);
    pool.renderOrder = 2;
    group.add(pool);
    ctx.fixtures.push({ def, tube, level: 1, seed, accent: true, range: 12 });
    return;
  }
  // 'bulb' and 'accent': a bare bulb under a small shade
  bulbGeo ??= new THREE.SphereGeometry(0.045, 10, 8);
  const tube = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color: def.color }));
  ctx.owned.push(tube.material as THREE.Material);
  tube.position.set(x, y, z);
  group.add(tube);
  ctx.addGeo('black', boxGeo('black', 0.12, 0.05, 0.12, x, y + 0.07, z));
  const cord = def.hang ?? y + 0.5;
  ctx.addGeo('black', boxGeo('black', 0.012, Math.max(0.02, cord - y - 0.09), 0.012, x, (cord + y + 0.09) / 2, z));
  ctx.fixtures.push({ def, tube, level: 1, seed, accent: true, range: 10 });
}

/** Floor / ceiling material overrides for a slab-like box (decor 'finish' entries). */
export function finishLookup(map: MapDef): (b: Box) => { top?: MatId; bottom?: MatId } {
  const finishes = map.decor.filter((d): d is Extract<DecorDef, { kind: 'finish' }> => d.kind === 'finish');
  return (b) => {
    const slabLike = b.tag === 'floor' || b.tag === 'slab' || (!b.tag && !b.collide);
    if (!slabLike) return {};
    const isFloor = b.tag ? true : b.max[1] <= 0.01;
    const y = isFloor ? b.max[1] : b.min[1];
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    for (const f of finishes) {
      if (f.y0 !== undefined && (y < f.y0 || y > (f.y1 ?? f.y0))) continue;
      if (cx > f.x0 && cx < f.x1 && cz > f.z0 && cz < f.z1) {
        const m = isFloor ? f.floor : f.ceil;
        if (m) return isFloor ? { top: m } : { bottom: m };
      }
    }
    return !isFloor && !b.tag ? { bottom: 'ceil' } : {};
  };
}

/** Stand-in material for each replaceable prop kind (a plain box until the generated model has loaded). */
export const FALLBACK_MAT: Partial<Record<PropKind, string>> = {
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
  milpickup: 'metal',
  armoredsuv: 'metal',
  watertower: 'metal',
  lathe: 'metal',
  kitchen: 'appliance',
  bedroomset: 'linen',
  tyre: 'rubber',
  trashbag: 'black',
  utilitybox: 'metal',
  propane: 'appliance',
  shrub: 'leaf',
  steelbarrel: 'metal',
};
