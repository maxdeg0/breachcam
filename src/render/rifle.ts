// Procedural first-person tactical carbine (dark anodized gunmetal + charcoal polymer, canvas-generated
// bump/roughness maps), jacket sleeves + gloves, a slim hollow holographic sight, and the pose rig
// (recoil springs, sway, bob, ADS, sprint, reload, multi-fin muzzle flash). Rendered in its own scene,
// in camera-local space: the rifle pose IS the offset from the eye.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, damp, mulberry32 } from '../../shared/math';
import { loadGLTF } from './assets';

/** Height of the optic window centre above the rifle origin: ADS puts this exactly on the camera axis. */
export const SIGHT_Y = 0.1185;
const BORE_Y = 0.03;
const MAG_REST: [number, number, number] = [0, -0.07, -0.062];
const FLASH_T = 0.07;

export interface ViewmodelState {
  ads: number; // 0..1
  sprint: number; // 0..1
  phase: number; // stride phase
  move: number; // 0..1 movement amount
  dx: number; // mouse delta this frame
  dy: number;
  bounce: number; // 0..1 flashlight bounce estimate
  flashlight: boolean;
  crouch: number;
}

// ------------------------------------------------------------------------------------------ textures
function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Tileable value noise in [0,1]. */
function tileNoise(size: number, cells: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const lat = new Float32Array(cells * cells);
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const iy = Math.floor(fy);
    let ty = fy - iy;
    ty = ty * ty * (3 - 2 * ty);
    const y0 = iy % cells;
    const y1 = (iy + 1) % cells;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const ix = Math.floor(fx);
      let tx = fx - ix;
      tx = tx * tx * (3 - 2 * tx);
      const x0 = ix % cells;
      const x1 = (ix + 1) % cells;
      const a = lat[y0 * cells + x0]!;
      const b = lat[y0 * cells + x1]!;
      const c = lat[y1 * cells + x0]!;
      const d = lat[y1 * cells + x1]!;
      out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

type Surface = 'metal' | 'polymer' | 'fabric' | 'glove';
interface SurfaceMaps {
  /** Height field for bumpMap. */
  bump: THREE.CanvasTexture;
  /** G = roughness, B = metalness (same texture drives roughnessMap + metalnessMap). */
  orm: THREE.CanvasTexture;
}

function surfaceMaps(kind: Surface, size: number, seed: number): SurfaceMaps {
  const n1 = tileNoise(size, 32, seed);
  const n2 = tileNoise(size, 96, seed + 1);
  const n3 = tileNoise(size, 8, seed + 2);
  const r = mulberry32(seed + 3);
  const [bc, bctx] = makeCanvas(size, size);
  const [oc, octx] = makeCanvas(size, size);
  const bi = bctx.createImageData(size, size);
  const oi = octx.createImageData(size, size);
  const cl = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v) * 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const o = i * 4;
      let h = 0.5;
      let ro = 0.8;
      let me = 0;
      if (kind === 'metal') {
        const speck = r() < 0.03 ? (r() - 0.5) * 0.5 : 0;
        // very even finish: at grazing angles coarse grain reads as streaks, so keep it fine and faint
        h = 0.5 + 0.12 * (n1[i]! - 0.5) + 0.2 * (n2[i]! - 0.5) + speck * 0.3;
        ro = 0.52 + 0.07 * (n1[i]! - 0.5) + 0.04 * (n3[i]! - 0.5) - Math.abs(speck) * 0.2;
        me = 1;
      } else if (kind === 'polymer') {
        h = 0.5 + 0.3 * (n2[i]! - 0.5) + 0.1 * (n1[i]! - 0.5);
        ro = 0.8 + 0.07 * (n1[i]! - 0.5);
      } else if (kind === 'fabric') {
        const w = Math.sin((x / size) * Math.PI * 2 * 40) * Math.sin((y / size) * Math.PI * 2 * 40);
        h = 0.5 + 0.28 * w + 0.2 * (n1[i]! - 0.5);
        ro = 0.94 + 0.06 * (n1[i]! - 0.5);
      } else {
        h = 0.5 + 0.35 * (n1[i]! - 0.5) + 0.3 * (n2[i]! - 0.5);
        ro = 0.74 + 0.2 * (n1[i]! - 0.5);
      }
      const v = cl(h);
      bi.data[o] = bi.data[o + 1] = bi.data[o + 2] = v;
      bi.data[o + 3] = 255;
      oi.data[o] = 255;
      oi.data[o + 1] = cl(ro);
      oi.data[o + 2] = me * 255;
      oi.data[o + 3] = 255;
    }
  }
  bctx.putImageData(bi, 0, 0);
  octx.putImageData(oi, 0, 0);
  const bump = canvasTexture(bc, false);
  const orm = canvasTexture(oc, false);
  for (const t of [bump, orm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
  }
  return { bump, orm };
}

/** EOTech-style reticle: fine ring with four ticks and a tiny centre dot. */
function reticleTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 128, 100, 0, Math.PI * 2);
  ctx.stroke();
  for (const [x0, y0, x1, y1] of [
    [128, 10, 128, 28],
    [128, 228, 128, 246],
    [10, 128, 28, 128],
    [228, 128, 246, 128],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(128, 128, 6, 0, Math.PI * 2);
  ctx.fill();
  const t = canvasTexture(c, true);
  t.anisotropy = 8;
  return t;
}

/** Diagonal sheen streak for the sight glass. */
function sheenTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(64, 64);
  const g = ctx.createLinearGradient(0, 0, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.38, 'rgba(255,255,255,0.15)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return canvasTexture(c, true);
}

/** Elongated incandescent flame (muzzle at the left edge) with jagged forward spikes. */
function flashTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.translate(6, 64);
  ctx.save();
  ctx.scale(3.4, 1);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 58);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,240,190,0.95)');
  g.addColorStop(0.55, 'rgba(255,160,60,0.5)');
  g.addColorStop(1, 'rgba(255,90,10,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const r = mulberry32(77);
  for (let i = 0; i < 9; i++) {
    const ang = (r() - 0.5) * 1.3;
    const len = 90 + r() * 130;
    const wd = 0.07 + r() * 0.08;
    const lg = ctx.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len);
    lg.addColorStop(0, 'rgba(255,250,220,0.9)');
    lg.addColorStop(0.5, 'rgba(255,190,90,0.5)');
    lg.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang - wd) * len * 0.5, Math.sin(ang - wd) * len * 0.5);
    ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
    ctx.lineTo(Math.cos(ang + wd) * len * 0.5, Math.sin(ang + wd) * len * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  return canvasTexture(c, true);
}

/** Front-on starburst (seen looking into the muzzle). */
function starTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.translate(64, 64);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 34);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,225,160,0.85)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fill();
  const r = mulberry32(91);
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + r() * 0.5;
    const len = 34 + r() * 28;
    const lg = ctx.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len);
    lg.addColorStop(0, 'rgba(255,245,210,0.9)');
    lg.addColorStop(1, 'rgba(255,130,30,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang + 1.57) * 5, Math.sin(ang + 1.57) * 5);
    ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
    ctx.lineTo(Math.cos(ang - 1.57) * 5, Math.sin(ang - 1.57) * 5);
    ctx.closePath();
    ctx.fill();
  }
  return canvasTexture(c, true);
}

// ------------------------------------------------------------------------------------------ geometry kit
interface Kit {
  metal: THREE.MeshStandardMaterial;
  barrel: THREE.MeshStandardMaterial;
  poly: THREE.MeshStandardMaterial;
  mag: THREE.MeshStandardMaterial;
  peq: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  glove: THREE.MeshStandardMaterial;
  pad: THREE.MeshStandardMaterial;
  sleeve: THREE.MeshStandardMaterial;
  cuff: THREE.MeshStandardMaterial;
}

function makeKit(): { kit: Kit; repeat: Map<THREE.Material, number> } {
  const metalMaps = surfaceMaps('metal', 256, 11);
  const polyMaps = surfaceMaps('polymer', 256, 12);
  const fabricMaps = surfaceMaps('fabric', 256, 13);
  const gloveMaps = surfaceMaps('glove', 256, 14);
  const std = (color: number, maps: SurfaceMaps, roughness: number, metalness: number, bumpScale: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, bumpMap: maps.bump, bumpScale, roughnessMap: maps.orm, metalnessMap: maps.orm, roughness, metalness });
  const kit: Kit = {
    metal: std(0x1d2026, metalMaps, 1.05, 0.55, 0.06), // matte black anodized aluminium (procedural micro-grain only)
    barrel: std(0x16181b, metalMaps, 0.9, 0.65, 0.05), // parkerized steel
    poly: std(0x1a1c20, polyMaps, 1, 0, 0.12), // charcoal polymer
    mag: std(0x1f2226, polyMaps, 0.95, 0, 0.12),
    peq: std(0x22211e, polyMaps, 1, 0, 0.12),
    rubber: std(0x0e0e0f, polyMaps, 1.1, 0, 0.1),
    black: new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.85 }),
    glove: std(0x161718, gloveMaps, 1, 0, 0.25),
    pad: std(0x101112, gloveMaps, 0.7, 0, 0.2),
    sleeve: std(0x1b1e19, fabricMaps, 1, 0, 0.8), // dark matte jacket
    cuff: std(0x151813, fabricMaps, 1, 0, 0.7),
  };
  kit.sleeve.side = kit.cuff.side = THREE.DoubleSide; // the sleeves are open tubes: their inside must render too
  const repeat = new Map<THREE.Material, number>([
    [kit.metal, 0.12],
    [kit.barrel, 0.12],
    [kit.poly, 0.03],
    [kit.mag, 0.03],
    [kit.peq, 0.03],
    [kit.rubber, 0.03],
    [kit.glove, 0.035],
    [kit.pad, 0.035],
    [kit.sleeve, 0.045],
    [kit.cuff, 0.045],
  ]);
  return { kit, repeat };
}

/** Collects primitives per material and merges them, so the whole rifle is a handful of draw calls. */
class Builder {
  private readonly lists = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly rng = mulberry32(42);

  constructor(private readonly repeat: Map<THREE.Material, number>) {}

  private push(mat: THREE.Material, g: THREE.BufferGeometry): void {
    let list = this.lists.get(mat);
    if (!list) this.lists.set(mat, (list = []));
    list.push(g);
  }

  box(mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const rep = this.repeat.get(mat) ?? 0.05;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const dims: [number, number][] = [
      [sz, sy],
      [sz, sy],
      [sx, sz],
      [sx, sz],
      [sx, sy],
      [sx, sy],
    ];
    const ou = this.rng();
    const ov = this.rng();
    for (let f = 0; f < 6; f++) {
      for (let v = 0; v < 4; v++) {
        const i = f * 4 + v;
        uv.setXY(i, (uv.getX(i) * dims[f]![0]) / rep + ou, (uv.getY(i) * dims[f]![1]) / rep + ov);
      }
    }
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    this.push(mat, g);
  }

  /** Cylinder along `axis`; `rFront` is the radius at the -axis end, `rRear` at the +axis end. */
  cyl(mat: THREE.Material, rFront: number, rRear: number, len: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'z', seg = 14): void {
    const g = new THREE.CylinderGeometry(rRear, rFront, len, seg);
    const rep = this.repeat.get(mat) ?? 0.05;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const circ = Math.PI * 2 * Math.max(rFront, rRear);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * circ) / rep, (uv.getY(i) * len) / rep);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    else if (axis === 'x') g.rotateZ(-Math.PI / 2);
    g.translate(x, y, z);
    this.push(mat, g);
  }

  /** Tapered sleeve between two points; `folds` > 0 wrinkles the surface like bunched fabric. */
  limb(mat: THREE.Material, from: THREE.Vector3, to: THREE.Vector3, rFrom: number, rTo: number, folds: number, seed: number, open = false): void {
    const len = from.distanceTo(to);
    const g = new THREE.CylinderGeometry(rTo, rFrom, len, 18, 16, open);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const rep = this.repeat.get(mat) ?? 0.05;
    const r = mulberry32(seed);
    const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
    const circ = Math.PI * 2 * Math.max(rFrom, rTo);
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const t = py / len + 0.5; // 0 at `from`, 1 at `to`
      uv.setXY(i, (uv.getX(i) * circ) / rep, (t * len) / rep);
      if (folds <= 0 || Math.hypot(px, pz) < 1e-5) continue;
      const ang = Math.atan2(pz, px);
      const ridge = 0.5 + 0.5 * Math.sin(t * 26 + Math.sin(ang * 2 + ph[0]!) * 1.8 + ph[1]!);
      const k = 1 + folds * (0.07 + 0.07 * t) * (ridge - 0.4) + folds * 0.03 * Math.sin(ang * 3 + ph[2]! + t * 9);
      pos.setXYZ(i, px * k, py, pz * k);
    }
    g.computeVertexNormals();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
    const mid = from.clone().add(to).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    this.push(mat, g);
  }

  build(parent: THREE.Object3D): void {
    for (const [mat, list] of this.lists) {
      const merged = mergeGeometries(list, false);
      if (merged) parent.add(new THREE.Mesh(merged, mat));
      for (const g of list) g.dispose();
    }
    this.lists.clear();
  }
}

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

// ---- real models (Poly Pizza, CC-BY 3.0): SCAR-H + rigged FPS arms
interface ArmChain {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  hand: THREE.Object3D;
}
interface RiggedArms {
  L: ArmChain;
  R: ArmChain;
  l1: number; // shoulder -> elbow
  l2: number; // elbow -> wrist
}

// Arm pose in rifle space (hip view): shoulders sit just off the bottom corners of the frame.
const SHOULDER_L = V(-0.3, -0.17, 0.12);
const SHOULDER_R = V(0.26, -0.2, 0.36);
const WRIST_R = V(0.015, -0.055, 0.16); // behind the pistol grip
const POLE_L = V(-0.7, -0.6, 0.1); // elbows out and down
const POLE_R = V(0.8, -0.5, 0.2);

const _bp = new THREE.Vector3();
const _bc = new THREE.Vector3();
const _bw = new THREE.Vector3();
const _bq = new THREE.Quaternion();
const _bpq = new THREE.Quaternion();
/** Swing a bone so its length (local +Y) points at a world-space target. */
function aimBone(bone: THREE.Object3D | undefined, target: THREE.Vector3): void {
  if (!bone || !bone.parent) return;
  bone.updateWorldMatrix(true, false);
  _bp.setFromMatrixPosition(bone.matrixWorld);
  _bc.set(0, 1, 0).transformDirection(bone.matrixWorld);
  _bw.copy(target).sub(_bp);
  if (_bw.lengthSq() < 1e-8) return;
  _bq.setFromUnitVectors(_bc, _bw.normalize());
  bone.parent.getWorldQuaternion(_bpq);
  bone.quaternion.premultiply(_bpq.clone().invert().multiply(_bq).multiply(_bpq));
}

/** Box-projected UVs for models that ship without any (1 tile per 12 cm; model units are 10 cm). */
function planarUv(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nor = g.attributes.normal as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    const u = ax >= ay && ax >= az ? pos.getZ(i) : pos.getX(i);
    const v = ax >= ay && ax >= az ? pos.getY(i) : ay >= az ? pos.getZ(i) : pos.getY(i);
    uv[i * 2] = u / 1.2;
    uv[i * 2 + 1] = v / 1.2;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ------------------------------------------------------------------------------------------ viewmodel
export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.01, 6);
  readonly root = new THREE.Group();
  readonly muzzle = new THREE.Object3D();
  private readonly mag = new THREE.Group();
  private readonly leftHand = new THREE.Group();
  private readonly proc = new THREE.Group(); // procedural rifle + right hand: shown only until the real models load
  private readonly sight = new THREE.Group(); // holographic sight, shared by the procedural rifle and the SCAR-H
  private readonly kit: Kit;
  private readonly magRest: [number, number, number] = [...MAG_REST];
  private arms: RiggedArms | null = null;
  private sightY = SIGHT_Y;
  private magUnits = 1;
  private readonly flash: THREE.Group;
  private readonly flashLight: THREE.PointLight;
  private readonly fill: THREE.PointLight;
  private readonly bounce: THREE.DirectionalLight;
  private readonly lamp: THREE.MeshBasicMaterial;
  private readonly dot: THREE.MeshBasicMaterial;
  // recoil springs (position/rotation offsets and their velocities)
  private kz = 0;
  private kzv = 0;
  private kp = 0;
  private kpv = 0;
  private ky = 0;
  private kyv = 0;
  private kr = 0;
  private krv = 0;
  private swayX = 0;
  private swayY = 0;
  private reloadT = -1;
  private flashT = 0;
  private flashScale = 1;
  private jolt = 0;

  constructor() {
    const { kit, repeat } = makeKit();
    this.kit = kit;
    const { metal, barrel, poly, mag, peq, rubber, black, glove, pad, sleeve, cuff } = kit;
    const b = new Builder(repeat);
    const wb = new Builder(repeat); // weapon light: stays on with the real rifle too
    const sb = new Builder(repeat); // holographic sight: stays on with the real rifle too

    // ---- upper receiver
    b.box(metal, 0.044, 0.05, 0.2, 0, 0.035, -0.01);
    b.box(metal, 0.03, 0.012, 0.2, 0, 0.066, -0.01);
    b.box(metal, 0.008, 0.014, 0.02, 0.024, 0.045, -0.012, 0, 0.3); // brass deflector
    b.cyl(metal, 0.006, 0.006, 0.018, 0.027, 0.04, 0.045); // forward assist
    b.box(metal, 0.003, 0.026, 0.075, 0.0235, 0.03, -0.045); // dust cover (closed)
    b.cyl(metal, 0.0028, 0.0028, 0.08, 0.0245, 0.0165, -0.045);
    b.box(metal, 0.004, 0.006, 0.01, 0.0245, 0.042, -0.045);
    b.box(black, 0.002, 0.004, 0.07, 0.0225, 0.046, -0.045); // ejection port seam
    // charging handle
    b.box(metal, 0.052, 0.007, 0.014, 0, 0.058, 0.1);
    b.box(metal, 0.012, 0.008, 0.02, -0.02, 0.058, 0.092);
    b.box(metal, 0.014, 0.006, 0.04, 0, 0.058, 0.08);

    // ---- picatinny top rail: base strip + individual lugs with a dovetail waist
    b.box(metal, 0.021, 0.006, 0.46, 0, 0.0755, -0.15);
    for (let i = 0; i < 46; i++) {
      const z = 0.075 - i * 0.01;
      b.box(metal, 0.0212, 0.0055, 0.0052, 0, 0.0825, z);
      b.box(metal, 0.0236, 0.0022, 0.0052, 0, 0.0815, z);
    }

    // ---- lower receiver, fire controls, pins
    b.box(metal, 0.04, 0.045, 0.17, 0, -0.012, 0);
    b.box(metal, 0.042, 0.062, 0.072, 0, -0.042, -0.062); // magazine well
    b.box(metal, 0.046, 0.01, 0.078, 0, -0.07, -0.062);
    b.box(metal, 0.012, 0.004, 0.062, 0, -0.068, 0.004); // trigger guard
    b.box(black, 0.006, 0.024, 0.007, 0, -0.048, 0.006, 0.3); // trigger
    b.cyl(black, 0.006, 0.006, 0.006, -0.022, -0.006, 0.04, 'x'); // selector
    b.box(metal, 0.004, 0.006, 0.02, -0.0235, -0.004, 0.05);
    b.box(metal, 0.004, 0.022, 0.012, -0.0225, 0.004, -0.03); // bolt catch
    b.box(metal, 0.004, 0.01, 0.012, 0.0225, -0.012, -0.035); // magazine release
    b.cyl(black, 0.0035, 0.0035, 0.044, 0, -0.004, 0.07, 'x'); // takedown + pivot pins
    b.cyl(black, 0.0035, 0.0035, 0.044, 0, -0.004, -0.075, 'x');
    b.box(poly, 0.03, 0.016, 0.03, 0, -0.03, 0.092); // beavertail
    b.box(metal, 0.036, 0.05, 0.02, 0, 0.022, 0.095); // buffer tower
    b.box(metal, 0.04, 0.045, 0.005, 0, 0.022, 0.107); // end plate
    b.cyl(metal, 0.0185, 0.0185, 0.012, 0, BORE_Y, 0.116); // castle nut
    b.cyl(metal, 0.0145, 0.0145, 0.2, 0, BORE_Y, 0.215); // buffer tube

    // ---- pistol grip
    b.box(poly, 0.034, 0.1, 0.046, 0, -0.085, 0.062, -0.35);
    b.box(rubber, 0.036, 0.006, 0.048, 0, -0.134, 0.081, -0.35);

    // ---- adjustable buttstock
    b.box(poly, 0.04, 0.046, 0.17, 0, 0.03, 0.3);
    b.box(poly, 0.034, 0.014, 0.13, 0, 0.058, 0.29); // cheek riser
    b.box(poly, 0.03, 0.03, 0.15, 0, -0.03, 0.325, 0.22);
    b.box(poly, 0.04, 0.12, 0.012, 0, -0.008, 0.383);
    b.box(rubber, 0.044, 0.135, 0.02, 0, -0.008, 0.395); // recoil pad
    b.box(poly, 0.022, 0.012, 0.055, 0, -0.002, 0.245); // length-of-pull lever
    b.cyl(black, 0.006, 0.006, 0.042, 0, 0.02, 0.36, 'x'); // sling socket

    // ---- free-float M-LOK handguard (ventilated) + barrel nut
    b.cyl(metal, 0.0235, 0.0235, 0.014, 0, BORE_Y, -0.118, 'z', 12);
    b.box(metal, 0.046, 0.04, 0.3, 0, BORE_Y, -0.275);
    b.box(metal, 0.03, 0.012, 0.3, 0, 0.056, -0.275);
    b.box(metal, 0.03, 0.01, 0.3, 0, 0.005, -0.275);
    b.box(metal, 0.04, 0.046, 0.006, 0, BORE_Y, -0.427);
    for (let i = 0; i < 7; i++) {
      const z = -0.155 - i * 0.04;
      for (const sx of [-1, 1]) {
        b.box(black, 0.002, 0.007, 0.03, sx * 0.0235, BORE_Y, z); // 3 / 9 o'clock
        b.box(black, 0.002, 0.007, 0.03, sx * 0.019, 0.056, z, 0, 0, sx * 0.85); // upper diagonals
        b.box(black, 0.002, 0.007, 0.03, sx * 0.019, 0.004, z, 0, 0, -sx * 0.85); // lower diagonals
      }
      b.box(black, 0.007, 0.002, 0.03, 0, -0.0005, z); // 6 o'clock
    }

    // ---- fluted barrel, gas block, muzzle brake
    b.cyl(barrel, 0.0092, 0.0092, 0.21, 0, BORE_Y, -0.53, 'z', 12);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;
      b.box(black, 0.0022, 0.0022, 0.15, Math.cos(a) * 0.0092, BORE_Y + Math.sin(a) * 0.0092, -0.535);
    }
    b.box(metal, 0.02, 0.03, 0.028, 0, 0.044, -0.445); // gas block
    b.cyl(barrel, 0.0105, 0.0105, 0.004, 0, BORE_Y, -0.637); // crush washer
    b.cyl(barrel, 0.0125, 0.0125, 0.058, 0, BORE_Y, -0.668, 'z', 12);
    for (let i = 0; i < 3; i++) b.box(black, 0.0262, 0.005, 0.008, 0, BORE_Y, -0.652 - i * 0.013); // brake ports
    b.cyl(black, 0.0055, 0.0055, 0.004, 0, BORE_Y, -0.698); // bore

    // ---- side-mounted weapon light (3 o'clock)
    wb.box(metal, 0.012, 0.022, 0.05, 0.029, BORE_Y, -0.37);
    wb.cyl(metal, 0.0135, 0.0135, 0.09, 0.047, BORE_Y, -0.37);
    wb.cyl(metal, 0.018, 0.0145, 0.035, 0.047, BORE_Y, -0.432);
    wb.cyl(metal, 0.019, 0.019, 0.006, 0.047, BORE_Y, -0.452);
    wb.cyl(metal, 0.0145, 0.0145, 0.016, 0.047, BORE_Y, -0.317);
    wb.cyl(rubber, 0.008, 0.008, 0.006, 0.047, BORE_Y, -0.306);

    // ---- PEQ laser box on the top rail
    b.box(metal, 0.03, 0.008, 0.06, 0, 0.087, -0.33);
    b.box(peq, 0.052, 0.026, 0.078, 0, 0.0985, -0.33);
    b.cyl(black, 0.005, 0.005, 0.004, 0.013, 0.1, -0.37);
    b.cyl(black, 0.005, 0.005, 0.004, -0.013, 0.1, -0.37);
    b.cyl(black, 0.007, 0.007, 0.008, 0.012, 0.115, -0.31, 'y');
    b.box(rubber, 0.016, 0.004, 0.012, -0.012, 0.113, -0.35);

    // ---- folded backup sights
    b.box(metal, 0.018, 0.008, 0.032, 0, 0.0895, -0.395);
    b.box(metal, 0.02, 0.008, 0.034, 0, 0.0895, 0.06);

    // ---- angled foregrip
    b.box(poly, 0.03, 0.018, 0.045, 0, -0.009, -0.215);
    b.box(poly, 0.028, 0.026, 0.08, 0, -0.02, -0.265, -0.35);

    // ---- holographic sight: a closed, slim matte-black rectangular frame (rail mount, two pillars, top hood)
    sb.box(metal, 0.04, 0.012, 0.07, 0, 0.089, -0.03); // rail mount
    sb.box(black, 0.044, 0.006, 0.04, 0, 0.098, -0.03); // lower frame bar
    for (const sx of [-1, 1]) sb.box(black, 0.004, 0.036, 0.04, sx * 0.02, 0.119, -0.03); // side pillars
    sb.box(black, 0.044, 0.004, 0.04, 0, 0.139, -0.03); // top hood
    for (const sz of [-1, 1]) sb.box(black, 0.044, 0.01, 0.004, 0, 0.135, -0.03 + sz * 0.02); // front / rear hood lips
    sb.cyl(metal, 0.0085, 0.0085, 0.046, 0, 0.096, -0.072, 'x', 12); // battery tube
    sb.cyl(black, 0.0095, 0.0095, 0.005, 0.025, 0.096, -0.072, 'x', 12);
    sb.box(metal, 0.034, 0.012, 0.014, 0, 0.094, 0.012);
    for (const sx of [-1, 1]) b.box(rubber, 0.008, 0.004, 0.006, sx * 0.009, 0.1, 0.014);

    // ---- gloved right hand on the pistol grip + right sleeve
    b.box(glove, 0.052, 0.092, 0.064, 0.001, -0.088, 0.066, -0.35);
    for (let i = 0; i < 3; i++) b.box(glove, 0.054, 0.02, 0.024, 0, -0.082 - i * 0.024, 0.03 - i * 0.009, -0.35);
    b.box(glove, 0.015, 0.015, 0.062, 0.028, -0.045, 0.03); // index finger along the receiver
    b.box(glove, 0.017, 0.022, 0.058, -0.028, -0.052, 0.07, -0.2); // thumb
    b.box(glove, 0.046, 0.03, 0.042, 0, -0.036, 0.097);
    b.box(pad, 0.012, 0.062, 0.05, 0.032, -0.082, 0.088, -0.35);
    b.limb(glove, V(0.004, -0.1, 0.1), V(0.05, -0.155, 0.2), 0.033, 0.041, 0, 5);
    b.limb(sleeve, V(0.028, -0.13, 0.15), V(0.19, -0.3, 0.5), 0.045, 0.064, 1, 6, true);
    b.limb(cuff, V(0.026, -0.128, 0.146), V(0.052, -0.158, 0.21), 0.05, 0.054, 0, 7, true);
    b.build(this.proc);
    wb.build(this.root);

    // ---- curved, ribbed magazine (own group so the reload can drop it)
    const mb = new Builder(repeat);
    const segs: [number, number, number][] = [
      [-0.028, 0, 0.05],
      [-0.086, -0.004, 0.15],
      [-0.141, -0.014, 0.26],
    ];
    for (const [y, z, rx] of segs) {
      mb.box(mag, 0.024, 0.062, 0.058, 0, y, z, rx);
      for (const sx of [-1, 1]) for (const k of [-1, 0, 1]) mb.box(mag, 0.0016, 0.05, 0.005, sx * 0.0125, y, z + k * 0.017, rx);
    }
    mb.box(poly, 0.028, 0.008, 0.064, 0, -0.172, -0.024, 0.3);
    mb.build(this.mag);
    this.mag.position.set(...MAG_REST);
    this.root.add(this.mag);

    // ---- gloved left hand gripping the handguard + left sleeve reaching in from the bottom-left
    const lb = new Builder(repeat);
    lb.box(glove, 0.08, 0.03, 0.1, -0.008, -0.012, -0.27, 0, 0, -0.2); // palm
    lb.box(glove, 0.03, 0.06, 0.09, -0.042, 0.008, -0.265, 0, 0, -0.25); // back of the hand
    lb.box(pad, 0.014, 0.045, 0.075, -0.058, 0.014, -0.265, 0, 0, -0.25); // knuckle guard
    lb.box(glove, 0.02, 0.02, 0.07, -0.03, 0.046, -0.3, 0.2); // thumb, forward along the rail side
    for (let i = 0; i < 4; i++) {
      const z = -0.238 - i * 0.023;
      lb.box(glove, 0.03, 0.024, 0.021, 0.022, -0.012, z); // fingers under
      lb.box(glove, 0.02, 0.045, 0.021, 0.036, 0.018, z); // fingers up the far side
      lb.box(glove, 0.018, 0.012, 0.02, 0.03, 0.05, z); // fingertips over the top edge
    }
    // one continuous arm: the glove's forearm runs well inside an open-ended sleeve, and the cuff is a band
    // around the sleeve mouth, so there is no end cap to catch the light and no gap at the wrist
    const hand = V(-0.02, -0.02, -0.225);
    const elbow = V(-0.55, -0.2, 0.05);
    const along = (t: number): THREE.Vector3 => hand.clone().lerp(elbow, t / hand.distanceTo(elbow));
    lb.limb(glove, along(0), along(0.17), 0.031, 0.043, 0, 8);
    lb.limb(sleeve, along(0.11), along(0.7), 0.046, 0.066, 1, 9, true);
    lb.limb(cuff, along(0.1), along(0.165), 0.052, 0.056, 0, 10, true);
    lb.build(this.leftHand);
    this.root.add(this.leftHand);

    // ---- sight glass, sheen, reticle
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.036, 0.034),
      new THREE.MeshBasicMaterial({ color: 0x5a8aa0, transparent: true, opacity: 0.03, depthWrite: false, side: THREE.DoubleSide }),
    );
    glass.position.set(0, SIGHT_Y, -0.03);
    const sheen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.036, 0.034),
      new THREE.MeshBasicMaterial({ map: sheenTexture(), color: 0x9fc0d0, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    sheen.position.set(0, SIGHT_Y, -0.0298);
    this.dot = new THREE.MeshBasicMaterial({ map: reticleTexture(), color: new THREE.Color(2.6, 0.13, 0.08), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const dot = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.02), this.dot);
    dot.position.set(0, SIGHT_Y, -0.0296);
    sb.build(this.sight);
    this.sight.add(glass, sheen, dot);
    this.root.add(this.sight);

    // ---- weapon light lens
    this.lamp = new THREE.MeshBasicMaterial({ color: 0x2a2f38 });
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.0165, 14), this.lamp);
    lamp.position.set(0.047, BORE_Y, -0.4555);
    lamp.rotation.y = Math.PI;
    this.root.add(lamp);

    // ---- muzzle + multi-fin flash
    this.muzzle.position.set(0, BORE_Y, -0.7);
    this.root.add(this.muzzle);
    const flashMat = (map: THREE.Texture): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({ map, color: new THREE.Color(5, 3.6, 2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const finGeo = new THREE.PlaneGeometry(0.34, 0.14).rotateY(Math.PI / 2).translate(0, 0, -0.17); // muzzle at z = 0, flame toward -Z
    const jetGeo = new THREE.PlaneGeometry(0.16, 0.08).rotateY(Math.PI / 2).translate(0, 0, -0.08);
    const fm = flashMat(flashTexture());
    this.flash = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const fin = new THREE.Mesh(finGeo, fm);
      fin.rotation.z = (i * Math.PI) / 5;
      this.flash.add(fin);
    }
    for (const s of [-1, 1]) {
      const jet = new THREE.Mesh(jetGeo, fm); // side jets from the brake ports
      jet.rotation.y = s * 1.2;
      jet.position.z = -0.02;
      this.flash.add(jet);
    }
    const star = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), flashMat(starTexture()));
    star.position.z = -0.05;
    this.flash.add(star);
    this.flash.position.copy(this.muzzle.position);
    this.flash.visible = false;
    this.root.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffb469, 0, 4.5, 2);
    this.flashLight.position.set(0, 0.07, -0.6);
    this.root.add(this.flashLight);

    this.scene.add(this.root);
    // The kit is dark matte, so it needs a decent base level to read at all: a cool ambient, a soft key
    // from over the left shoulder, and "bounce" from whatever the weapon light is hitting ahead.
    this.scene.add(new THREE.AmbientLight(0x9fb0c8, 1.5));
    const key = new THREE.DirectionalLight(0xc8d4ff, 2.6);
    key.position.set(-0.6, 1, -0.3);
    this.scene.add(key);
    this.bounce = new THREE.DirectionalLight(0xdfe8ff, 0);
    this.bounce.position.set(0.2, 0.3, -1);
    this.scene.add(this.bounce);
    this.fill = new THREE.PointLight(0xdfe8ff, 0, 3, 2);
    this.fill.position.set(0, 0.12, -0.1);
    this.scene.add(this.fill);

    this.root.add(this.proc);
    void this.loadReal();
  }

  // ------------------------------------------------------------------ real models
  /** Swap in the SCAR-H and rigged arms once both have loaded; until then the procedural set is shown. */
  private async loadReal(): Promise<void> {
    const [scar, arms] = await Promise.all([loadGLTF('models/scar_h.glb'), loadGLTF('models/fps_arms.glb')]);
    if (!scar || !arms) return; // keep the procedural set rather than mixing the two
    const rifle = this.prepareRifle(scar.scene);
    const rigged = this.prepareArms(arms.scene);
    if (!rifle || !rigged) return;
    this.root.add(rifle.group, rigged.group);
    // magazine: the SCAR-H's own mesh rides the reload
    this.mag.clear();
    this.mag.add(rifle.mag);
    rifle.group.add(this.mag);
    this.magRest[0] = this.magRest[1] = this.magRest[2] = 0;
    this.magUnits = 10; // the model's units are 10 cm
    this.mag.position.set(0, 0, 0);
    this.mag.visible = true;
    // muzzle, flash and sight follow the real geometry
    this.muzzle.position.copy(rifle.muzzle);
    this.flash.position.copy(rifle.muzzle);
    this.flashLight.position.copy(rifle.muzzle).add(V(0, 0.04, 0.1));
    this.sight.position.y = rifle.railTop - 0.085; // the sight was modelled on a rail 85 mm above the origin
    this.sightY = SIGHT_Y + this.sight.position.y;
    // arms
    this.root.updateMatrixWorld(true);
    const dist = (a: THREE.Object3D, b: THREE.Object3D): number => a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()));
    this.arms = { L: rigged.L, R: rigged.R, l1: dist(rigged.L.upper, rigged.L.lower), l2: dist(rigged.L.lower, rigged.L.hand) };
    this.proc.visible = false;
    this.leftHand.visible = false;
  }

  /** Dark matte anodized finish for the SCAR-H, by the model's own material slots. */
  private rifleMaterial(name: string): THREE.MeshStandardMaterial {
    const accent = /Material\.(006|002|003)/.test(name); // the model's tan furniture
    const primary = name === 'black'; // receiver and rail
    const src = this.kit.metal;
    const mat = src.clone();
    mat.color.set(primary ? 0x1b1e22 : accent ? 0x262a2e : 0x141619);
    mat.roughness = primary ? 1 : accent ? 1.25 : 1.1; // scales the micro-grain map (about 0.52)
    mat.metalness = primary ? 0.55 : 0.45;
    mat.bumpScale = primary ? 0.06 : accent ? 0.08 : 0.05;
    return mat;
  }

  private prepareRifle(scene: THREE.Object3D): { group: THREE.Group; mag: THREE.Object3D; railTop: number; muzzle: THREE.Vector3 } | null {
    const group = new THREE.Group();
    group.rotation.y = Math.PI / 2; // the model lies along +X with the muzzle at +X: turn it to point down -Z
    group.scale.setScalar(0.1); // 9.8 units long -> 0.98 m
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    const mats = new Map<string, THREE.MeshStandardMaterial>();
    let railTop = -Infinity;
    let frontX = -Infinity;
    let front: THREE.Mesh | null = null;
    let mag: THREE.Object3D | null = null;
    for (const m of meshes) {
      if (/iron/i.test(m.name)) continue; // flip-up iron sights would sit in the optic's sightline
      if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
      if (!m.geometry.attributes.uv) planarUv(m.geometry);
      m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox!;
      if (/^magazin/i.test(m.name)) {
        mag = m;
        continue;
      }
      if (bb.max.x > -2.1 && bb.min.x < 2.2 && bb.max.y < 1) railTop = Math.max(railTop, bb.max.y);
      if (bb.max.x > frontX) {
        frontX = bb.max.x;
        front = m;
      }
      const name = (m.material as THREE.Material).name;
      let mat = mats.get(name);
      if (!mat) mats.set(name, (mat = this.rifleMaterial(name)));
      m.material = mat;
      group.add(m);
    }
    if (!mag || !front || !Number.isFinite(railTop)) return null;
    // muzzle = centroid of the vertices at the very front of the barrel
    const pos = front.geometry.attributes.position as THREE.BufferAttribute;
    const c = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) > frontX - 0.2) {
        c.x += pos.getX(i);
        c.y += pos.getY(i);
        c.z += pos.getZ(i);
        n++;
      }
    }
    c.multiplyScalar(1 / Math.max(1, n));
    return { group, mag, railTop: railTop * 0.1, muzzle: V(c.z * 0.1, c.y * 0.1, -frontX * 0.1) }; // model (x, y, z) -> rifle (z, y, -x)
  }

  private prepareArms(scene: THREE.Object3D): { group: THREE.Group; L: ArmChain; R: ArmChain } | null {
    const bones: Record<string, THREE.Object3D> = {};
    const shirt = this.kit.sleeve.clone();
    shirt.color.set(0x1a1d19); // dark charcoal jacket
    shirt.roughness = 0.94; // x the fabric map (about 0.94) = 0.88
    shirt.metalness = 0;
    shirt.bumpScale = 0.3; // the weave is finer than a pixel at arm's length; any more and it shimmers under the muzzle flash
    const glove = this.kit.glove.clone();
    glove.color.set(0x101113);
    glove.roughness = 0.97; // x the leather map (about 0.74) = 0.72
    glove.metalnessMap = null;
    glove.metalness = 0.05;
    // the model's bare skin (wrist, back of the hand) is covered by a dark base layer rather than left as bright skin
    const skin = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.78, metalness: 0 });
    scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones[o.name] = o;
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      mesh.frustumCulled = false; // skinned bounds do not follow the pose
      // the export is flat-shaded: weld coincident vertices and recompute normals so the sleeve reads as cloth, not facets
      const geo = mesh.geometry;
      geo.deleteAttribute('normal');
      geo.deleteAttribute('uv');
      const smooth = mergeVertices(geo, 1e-4);
      smooth.computeVertexNormals();
      planarUv(smooth);
      mesh.geometry = smooth;
      const name = (mesh.material as THREE.Material).name;
      mesh.material = name === 'Shirt' ? shirt : name === 'Glove' ? glove : skin;
    });
    // GLTFLoader strips dots from node names: "UpperArm.L" -> "UpperArmL", "UpperArm.R.001" -> "UpperArmR001"
    const chain = (side: 'L' | 'R'): ArmChain | null => {
      const upper = bones[`UpperArm${side}`] ?? bones[`UpperArm${side}001`];
      const lower = bones[`LowerArm${side}`] ?? bones[`LowerArm${side}001`];
      const hand = bones[`Hand${side}`] ?? bones[`Hand${side}001`];
      return upper && lower && hand ? { upper, lower, hand } : null;
    };
    const L = chain('L');
    const R = chain('R');
    if (!L || !R) return null;
    const group = new THREE.Group();
    group.scale.setScalar(0.1); // 7 units shoulder to fingertips -> 0.7 m
    group.rotation.y = Math.PI / 2; // arms reach along +X in the model
    group.add(scene);
    return { group, L, R };
  }

  /** Two-bone IK for each arm: shoulder placed off-frame, wrist on the weapon, elbow out and down. */
  private poseArms(env: number, drop: number): void {
    const arms = this.arms;
    if (!arms) return;
    this.root.updateWorldMatrix(true, true);
    const s = new THREE.Vector3();
    const w = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const pole = new THREE.Vector3();
    const e = new THREE.Vector3();
    const t = new THREE.Vector3();
    const solve = (c: ArmChain, shoulder: THREE.Vector3, wrist: THREE.Vector3, poleDir: THREE.Vector3, fingers: THREE.Vector3): void => {
      s.copy(shoulder);
      w.copy(wrist);
      this.root.localToWorld(s);
      this.root.localToWorld(w);
      const d = clamp(s.distanceTo(w), Math.abs(arms.l1 - arms.l2) + 1e-3, arms.l1 + arms.l2 - 1e-3);
      dir.copy(w).sub(s).normalize();
      const a = (arms.l1 * arms.l1 - arms.l2 * arms.l2 + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(0, arms.l1 * arms.l1 - a * a));
      pole.copy(poleDir);
      this.root.localToWorld(pole).sub(s);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      e.copy(s).addScaledVector(dir, a).addScaledVector(pole, h);
      c.upper.parent!.worldToLocal(t.copy(s));
      c.upper.position.copy(t);
      aimBone(c.upper, e);
      aimBone(c.lower, w);
      aimBone(c.hand, this.root.localToWorld(t.copy(fingers)));
    };
    // left: sleeve in from the bottom-left, hand under the handguard; it goes to the magazine during a reload
    const wl = V(-0.03, -0.035, -0.25).lerp(V(-0.01, -0.1, 0.03), env);
    wl.y -= 0.28 * drop;
    const fl = V(0.01, 0.02, -0.42).lerp(V(0, -0.2, 0.05), env);
    fl.y -= 0.28 * drop;
    solve(arms.L, SHOULDER_L, wl, POLE_L, fl);
    solve(arms.R, SHOULDER_R, WRIST_R, POLE_R, V(0, 0, 0.05));
  }

  /** Muzzle position in camera space (the viewmodel scene is camera-local); lift it with the camera's world matrix. */
  muzzleCameraSpace(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out);
  }

  get reloading(): boolean {
    return this.reloadT >= 0;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  kick(): void {
    this.kzv += 1.7;
    this.kpv += 5.5;
    this.kyv += (Math.random() - 0.5) * 3;
    this.krv += (Math.random() - 0.5) * 4;
  }

  startReload(): void {
    if (this.reloadT < 0) this.reloadT = 0;
  }

  cancelReload(): void {
    this.reloadT = -1;
  }

  muzzleFlash(): void {
    this.flashT = FLASH_T;
    this.flashScale = 0.85 + Math.random() * 0.5;
    this.flash.rotation.z = Math.random() * Math.PI * 2;
    this.flash.visible = true;
  }

  update(dt: number, s: ViewmodelState): void {
    // critically damped springs back to rest
    const spring = (x: number, v: number, k: number, c: number): [number, number] => {
      const nv = v + (-k * x - c * v) * dt;
      return [x + nv * dt, nv];
    };
    [this.kz, this.kzv] = spring(this.kz, this.kzv, 260, 24);
    [this.kp, this.kpv] = spring(this.kp, this.kpv, 200, 20);
    [this.ky, this.kyv] = spring(this.ky, this.kyv, 200, 20);
    [this.kr, this.krv] = spring(this.kr, this.krv, 180, 18);
    this.jolt = Math.max(0, this.jolt - dt * 6);

    this.swayX += (-s.dx * 0.00010 - this.swayX) * damp(18, dt);
    this.swayY += (s.dy * 0.00010 - this.swayY) * damp(18, dt);
    this.swayX = clamp(this.swayX, -0.035, 0.035);
    this.swayY = clamp(this.swayY, -0.03, 0.03);

    // hip: canted, running diagonally from the bottom-right; ADS: sight axis on the camera axis
    const a = s.ads;
    const hip = 1 - a;
    const sp = s.sprint * hip;
    const bobK = s.move * (1 - 0.72 * a) * (1 - 0.5 * sp);
    let px = 0.135 * hip + 0.06 * sp;
    let py = -0.155 * hip - this.sightY * a - 0.05 * sp;
    let pz = -0.43 * hip - 0.3 * a + 0.04 * sp;
    let rx = 0.045 * hip - 0.25 * sp;
    let ry = 0.105 * hip + 0.5 * sp;
    let rz = -0.15 * hip - 0.35 * sp + 0.05 * s.crouch * hip;

    px += Math.sin(s.phase) * 0.0065 * bobK;
    py += Math.sin(s.phase * 2) * 0.0042 * bobK;
    pz += Math.sin(s.phase * 2 + 1) * 0.003 * bobK;

    px += this.swayX * (1 - 0.8 * a);
    py += this.swayY * (1 - 0.8 * a);
    ry += this.swayX * 2.2;
    rx += this.swayY * 2.2;

    // reload: tilt the rifle, drop the magazine, seat a fresh one, slap the bolt release
    let env = 0;
    let drop = 0;
    if (this.reloadT >= 0) {
      this.reloadT += dt / 2.2;
      const t = this.reloadT;
      const ease = (x: number, lo: number, hi: number): number => {
        const k = clamp((x - lo) / (hi - lo), 0, 1);
        return k * k * (3 - 2 * k);
      };
      env = ease(t, 0, 0.14) * (1 - ease(t, 0.84, 1));
      rz += -0.55 * env;
      rx += 0.28 * env;
      py -= 0.035 * env;
      px -= 0.02 * env;
      const out = ease(t, 0.16, 0.34);
      const back = ease(t, 0.48, 0.66);
      drop = out - back;
      this.mag.position.set(this.magRest[0], this.magRest[1] - 0.32 * drop * this.magUnits, this.magRest[2] - 0.05 * drop * this.magUnits);
      this.mag.visible = !(t > 0.35 && t < 0.47);
      this.leftHand.position.set(-0.02 * env, -0.3 * drop - 0.02 * env, 0.19 * env - 0.05 * drop);
      if (t > 0.8 && t < 0.86 && this.jolt <= 0) {
        this.jolt = 1;
        this.kzv += 0.5;
        this.krv += 1.5;
      }
      if (t >= 1) {
        this.reloadT = -1;
        this.mag.position.set(...this.magRest);
        this.mag.visible = true;
        this.leftHand.position.set(0, 0, 0);
        env = drop = 0;
      }
    }

    pz += this.kz;
    rx += this.kp;
    ry += this.ky;
    rz += this.kr;
    this.root.position.set(px, py, pz);
    this.root.rotation.set(rx, ry, rz);
    if (this.arms) this.poseArms(env, drop);

    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / FLASH_T);
      const sc = this.flashScale * (0.55 + 0.45 * k);
      this.flash.scale.set(sc, sc, sc * (0.7 + 0.5 * k));
      this.flashLight.intensity = 9 * k * k;
      if (this.flashT <= 0) {
        this.flash.visible = false;
        this.flashLight.intensity = 0;
      }
    }

    // bounce light from the flashlight on nearby surfaces keeps the rifle readable in the dark
    this.bounce.intensity = s.flashlight ? 0.5 + 3 * s.bounce : 0.1;
    this.fill.intensity = s.flashlight ? 0.2 + 0.8 * s.bounce : 0.04;
    this.lamp.color.setHex(s.flashlight ? 0xffffff : 0x2a2f38);
    this.dot.opacity = (0.45 + 0.55 * a) * (0.85 + 0.15 * Math.sin(performance.now() * 0.004));
    this.camera.fov = 50 - 8 * a;
    this.camera.updateProjectionMatrix();
  }
}
