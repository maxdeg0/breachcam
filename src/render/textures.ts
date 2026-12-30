// Procedural surface textures (albedo + normal + roughness), generated on canvases at boot.
// Everything tiles, is seeded (identical on every client) and uses no image assets.
import * as THREE from 'three';
import type { MapDef } from '../../shared/map';
import { mulberry32 } from '../../shared/math';
import { ASSET_BASE } from './assets';

export interface TexSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}
export type TexId =
  | 'tile'
  | 'plaster'
  | 'ceil'
  | 'concrete'
  | 'wood'
  | 'boards'
  | 'carpet'
  | 'crate'
  | 'metal'
  | 'corrugated'
  | 'brick'
  | 'asphalt'
  | 'dirt'
  | 'grate'
  | 'fence'
  // Compound surfaces: procedural stand-ins until the Poly Haven sets arrive
  | 'brickwall'
  | 'precast'
  | 'roadasphalt'
  | 'gravel'
  | 'iron';
export type Textures = Record<TexId, TexSet>;

/** World size (metres) covered by one repeat of each texture. */
export const TEX_WORLD: Record<TexId, number> = {
  tile: 1.6,
  plaster: 3,
  ceil: 3,
  concrete: 3,
  wood: 1.2,
  boards: 2.4,
  carpet: 2,
  crate: 1,
  metal: 1,
  corrugated: 2.4,
  brick: 1.6,
  asphalt: 3,
  dirt: 3,
  grate: 0.6,
  fence: 1.2,
  // real-world size of the scans (Poly Haven lists the dimensions of each set)
  brickwall: 2,
  precast: 1.6,
  roadasphalt: 2,
  gravel: 3,
  iron: 2,
};

function valueNoise(n: number, cx: number, cy: number, seed: number): Float32Array {
  const r = mulberry32(seed);
  const lat = new Float32Array(cx * cy);
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const fy = (y / n) * cy;
    const iy = Math.floor(fy);
    let ty = fy - iy;
    ty = ty * ty * (3 - 2 * ty);
    const y0 = iy % cy;
    const y1 = (iy + 1) % cy;
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * cx;
      const ix = Math.floor(fx);
      let tx = fx - ix;
      tx = tx * tx * (3 - 2 * tx);
      const x0 = ix % cx;
      const x1 = (ix + 1) % cx;
      const a = lat[y0 * cx + x0]!;
      const b = lat[y0 * cx + x1]!;
      const c = lat[y1 * cx + x0]!;
      const d = lat[y1 * cx + x1]!;
      out[y * n + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

function fbm(n: number, cx: number, cy: number, oct: number, seed: number): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1;
  let tot = 0;
  for (let o = 0; o < oct; o++) {
    const v = valueNoise(n, cx << o, cy << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i]! += v[i]! * amp;
    tot += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= tot;
  return out;
}

/** Random-walk crack lines (1 on the crack, 0 elsewhere), wrapping at the edges. */
function cracks(n: number, count: number, seed: number, maxLen: number): Float32Array {
  const out = new Float32Array(n * n);
  const r = mulberry32(seed);
  for (let c = 0; c < count; c++) {
    let x = r() * n;
    let y = r() * n;
    let ang = r() * Math.PI * 2;
    const len = maxLen * (0.4 + r() * 0.6);
    for (let i = 0; i < len; i++) {
      ang += (r() - 0.5) * 0.8;
      x += Math.cos(ang);
      y += Math.sin(ang);
      const xi = ((Math.floor(x) % n) + n) % n;
      const yi = ((Math.floor(y) % n) + n) % n;
      out[yi * n + xi] = 1;
      if (r() < 0.35) out[yi * n + ((xi + 1) % n)] = 0.6;
    }
  }
  return out;
}

interface Texel {
  r: number;
  g: number;
  b: number;
  h: number;
  ro: number;
  /** Opacity (grating, chain-link): anything below 0.5 is cut out. */
  a: number;
}
type Fn = (x: number, y: number, i: number, t: Texel) => void;

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function make(n: number, normalStrength: number, fn: Fn): TexSet {
  const col = new Float32Array(n * n * 3);
  const hgt = new Float32Array(n * n);
  const rgh = new Float32Array(n * n);
  const t: Texel = { r: 0, g: 0, b: 0, h: 0.5, ro: 0.8, a: 1 };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      t.r = t.g = t.b = 0.5;
      t.h = 0.5;
      t.ro = 0.8;
      t.a = 1;
      fn(x, y, i, t);
      col[i * 3] = t.r;
      col[i * 3 + 1] = t.g;
      col[i * 3 + 2] = t.b;
      hgt[i] = t.h;
      rgh[i] = t.ro;
    }
  }
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    return [c, c.getContext('2d')!];
  };
  const [cc, cctx] = mk();
  const [nc, nctx] = mk();
  const [rc, rctx] = mk();
  const ci = cctx.createImageData(n, n);
  const ni = nctx.createImageData(n, n);
  const ri = rctx.createImageData(n, n);
  const cl = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const o = i * 4;
      ci.data[o] = cl(col[i * 3]!) * 255;
      ci.data[o + 1] = cl(col[i * 3 + 1]!) * 255;
      ci.data[o + 2] = cl(col[i * 3 + 2]!) * 255;
      ci.data[o + 3] = cl(t.a) * 255;
      const xl = hgt[y * n + ((x + n - 1) % n)]!;
      const xr = hgt[y * n + ((x + 1) % n)]!;
      const yu = hgt[((y + n - 1) % n) * n + x]!;
      const yd = hgt[((y + 1) % n) * n + x]!;
      let nx = -(xr - xl) * normalStrength;
      let ny = (yd - yu) * normalStrength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      nx *= inv;
      ny *= inv;
      ni.data[o] = (nx * 0.5 + 0.5) * 255;
      ni.data[o + 1] = (ny * 0.5 + 0.5) * 255;
      ni.data[o + 2] = (inv * 0.5 + 0.5) * 255;
      ni.data[o + 3] = 255;
      const r = cl(rgh[i]!) * 255;
      ri.data[o] = ri.data[o + 1] = ri.data[o + 2] = r;
      ri.data[o + 3] = 255;
    }
  }
  cctx.putImageData(ci, 0, 0);
  nctx.putImageData(ni, 0, 0);
  rctx.putImageData(ri, 0, 0);
  return { map: canvasTexture(cc, true), normalMap: canvasTexture(nc, false), roughnessMap: canvasTexture(rc, false) };
}

const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Smoothstep that also works for reversed ranges (a > b). */
const smooth = (a: number, b: number, v: number): number => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ glazed wall/floor tiles
// Cream tiles with real tile-to-tile variation, a few mismatched replacements, dirt packed into
// the grout and the lower edges, hairline cracks and chipped corners. Clean glaze stays glossy.
function tile(n: number): TexSet {
  const cells = 8;
  const tp = n / cells;
  const r = mulberry32(101);
  const val = Array.from({ length: cells * cells }, () => 0.62 + r() * 0.38);
  const hue = Array.from({ length: cells * cells }, () => r());
  const cracked = Array.from({ length: cells * cells }, () => r() < 0.16);
  const replaced = Array.from({ length: cells * cells }, () => r() < 0.1);
  const grime = fbm(n, 4, 4, 5, 11);
  const fine = fbm(n, 32, 32, 3, 12);
  const stain = fbm(n, 2, 2, 4, 13);
  const cr = cracks(n, 14, 14, 70);
  return make(n, 3.4, (x, y, i, t) => {
    const tx = Math.floor(x / tp);
    const ty = Math.floor(y / tp);
    const lx = x - tx * tp;
    const ly = y - ty * tp;
    const e = Math.min(lx, ly, tp - 1 - lx, tp - 1 - ly);
    const k = ty * cells + tx;
    const grout = sat(1 - (e - 1.2) / 1.6);
    const crack = cracked[k]! ? cr[i]! : 0;
    const chip = fine[i]! > 0.72 && e < 12 ? 1 : 0;
    const dirt = sat(grime[i]! * 0.6 + (1 - sat(e / 10)) * 0.5 + Math.max(0, stain[i]! - 0.55) * 1.2);
    const v = val[k]!;
    const hsel = hue[k]!;
    let br = 0.74 * v;
    let bg = 0.73 * v;
    let bb = 0.67 * v;
    if (replaced[k]!) {
      br = 0.5 * v; // mismatched replacement tile
      bg = 0.61 * v;
      bb = 0.59 * v;
    } else if (hsel < 0.3) {
      br *= 0.93;
      bb *= 1.06;
    } else if (hsel > 0.75) {
      br *= 1.05;
      bb *= 0.9;
    }
    const dark = (1 - 0.48 * dirt) * (1 - 0.6 * crack) * (1 - 0.5 * chip);
    t.r = br * dark;
    t.g = bg * dark;
    t.b = bb * dark;
    t.h = 0.8 + 0.06 * fine[i]! - 0.5 * crack - 0.45 * chip;
    t.ro = 0.16 + 0.5 * dirt + 0.08 * fine[i]! + 0.4 * chip;
    if (grout > 0) {
      const gv = 0.2 + 0.08 * fine[i]!;
      t.r += (gv - t.r) * grout;
      t.g += (gv * 0.96 - t.g) * grout;
      t.b += (gv * 0.9 - t.b) * grout;
      t.h += (0.15 - t.h) * grout;
      t.ro += (0.96 - t.ro) * grout;
    }
  });
}

// ------------------------------------------------------------------ aged wallpaper over plaster
// One repeat is exactly one storey (3 m): v = 0 is the floor line, v = 1 the ceiling line, so the
// grime bands and the water streaks land where they would in a real room.
function plaster(n: number): TexSet {
  const r = mulberry32(21);
  const big = fbm(n, 3, 3, 4, 21);
  const mid = fbm(n, 10, 10, 4, 22);
  const fine = fbm(n, 96, 96, 2, 23);
  const streak = valueNoise(n, 72, 1, 24);
  const yellow = fbm(n, 4, 4, 3, 26);
  const cr = cracks(n, 6, 25, 120);
  const stripes = 24;
  const sw = n / stripes; // 12.5 cm stripes
  const seamW = sw * 4; // paper is 50 cm wide
  const lifted = Array.from({ length: stripes }, () => (r() < 0.12 ? 0.12 + r() * 0.45 : 0)); // how far down the paper has peeled
  const scuffs = Array.from({ length: 8 }, () => ({ x: r() * n, y: n * (0.55 + r() * 0.22), len: 20 + r() * 70, a: 0.2 + r() * 0.3 }));
  return make(n, 1.5, (x, y, i, t) => {
    const v = 1 - y / n;
    const si = Math.min(stripes - 1, Math.floor(x / sw));
    const lx = x / sw - si;
    const even = si % 2 === 0;
    let br = even ? 0.6 : 0.57;
    let bg = even ? 0.57 : 0.555;
    let bb = even ? 0.47 : 0.465;
    if (!even) {
      const my = (y / (n / 12)) % 1;
      if (Math.abs(lx - 0.5) + Math.abs(my - 0.5) < 0.2) {
        br *= 1.07; // faint diamond motif
        bg *= 1.07;
        bb *= 1.06;
      }
    }
    const mott = 0.84 + 0.26 * big[i]! + 0.1 * (mid[i]! - 0.5);
    const yel = Math.max(0, yellow[i]! - 0.52) * 1.5;
    const st = Math.max(0, streak[i]! - 0.6) * 2.2 * Math.exp(-(1 - v) * 2.6); // water streaks from the ceiling line
    const low = smooth(0.2, 0, v); // grime creeping up from the floor
    const top = smooth(0.9, 1, v) * 0.5; // soot along the ceiling line
    let k = mott * (1 - 0.34 * st) * (1 - 0.5 * low) * (1 - 0.35 * top);
    let rub = 0;
    for (const s of scuffs) {
      const dx = x - s.x;
      if (dx >= 0 && dx < s.len && Math.abs(y - s.y) < 1.6) rub = Math.max(rub, s.a * Math.sin((dx / s.len) * Math.PI));
    }
    k *= 1 - rub;
    const seam = x % seamW < 1.3 ? 1 : 0;
    k *= 1 - 0.3 * seam;
    const c = cr[i]!;
    k *= 1 - 0.55 * c;
    br *= k * (1 + 0.1 * yel);
    bg *= k * (1 - 0.02 * yel);
    bb *= k * (1 - 0.22 * yel);
    let h = 0.6 + 0.07 * (fine[i]! - 0.5) + 0.04 * (mid[i]! - 0.5) - 0.15 * seam - 0.3 * c;
    let ro = 0.9 + 0.05 * fine[i]!;
    const edge = 1 - lifted[si]! + 0.02 * Math.sin(y * 0.21 + si * 1.7) + 0.012 * Math.sin(y * 0.63 + si);
    if (lifted[si]! > 0 && v > edge) {
      // paper has peeled away: bare plaster with a ragged, shadowed lip
      const bare = 0.9 + 0.14 * (fine[i]! - 0.5) + 0.1 * (big[i]! - 0.5);
      const lip = v < edge + 0.007 ? 0.7 : 1;
      br = 0.66 * bare * lip;
      bg = 0.65 * bare * lip;
      bb = 0.61 * bare * lip;
      h = 0.38 + 0.05 * (fine[i]! - 0.5);
      ro = 0.96;
    }
    t.r = br;
    t.g = bg;
    t.b = bb;
    t.h = h;
    t.ro = ro;
  });
}

// ------------------------------------------------------------------ stained ceiling plaster
function ceil(n: number): TexSet {
  const big = fbm(n, 3, 3, 4, 51);
  const mid = fbm(n, 12, 12, 3, 52);
  const fine = fbm(n, 96, 96, 2, 53);
  const ring = fbm(n, 4, 4, 4, 54);
  const cr = cracks(n, 6, 55, 140);
  return make(n, 1.4, (_x, _y, i, t) => {
    const inside = sat((ring[i]! - 0.6) * 6); // inside a water stain
    const tide = 1 - sat(Math.abs(ring[i]! - 0.6) * 40); // its tide line
    const c = cr[i]!;
    const v = (0.84 + 0.22 * big[i]! + 0.08 * (mid[i]! - 0.5)) * (1 - 0.12 * inside) * (1 - 0.4 * tide) * (1 - 0.6 * c);
    t.r = 0.62 * v * (1 + 0.06 * inside);
    t.g = 0.6 * v * (1 - 0.02 * inside);
    t.b = 0.55 * v * (1 - 0.2 * inside);
    t.h = 0.6 + 0.07 * (fine[i]! - 0.5) - 0.3 * c;
    t.ro = 0.92;
  });
}

// ------------------------------------------------------------------ worn poured concrete
function concrete(n: number): TexSet {
  const big = fbm(n, 3, 3, 5, 31);
  const fine = fbm(n, 48, 48, 3, 32);
  const grit = fbm(n, 128, 128, 1, 36);
  const streak = valueNoise(n, 24, 2, 33);
  const cr = cracks(n, 5, 34, 100);
  const r = mulberry32(35);
  const pore = new Float32Array(n * n);
  for (let i = 0; i < pore.length; i++) pore[i] = r() < 0.004 ? 1 : 0;
  return make(n, 2.2, (_x, y, i, t) => {
    const stain = Math.max(0, streak[i]! - 0.6) * 1.3;
    const wear = Math.max(0, big[i]! - 0.55) * 0.6; // polished, paler traffic patches
    let v = (0.3 + 0.2 * big[i]! + 0.1 * (fine[i]! - 0.5) + 0.06 * (grit[i]! - 0.5)) * (1 - 0.45 * stain) * (1 - 0.5 * pore[i]!) * (1 - 0.6 * cr[i]!) * (1 + wear);
    if (y % 256 < 2) v *= 0.65; // formwork seam
    t.r = v;
    t.g = v;
    t.b = v * 0.97;
    t.h = 0.5 + 0.3 * (fine[i]! - 0.5) + 0.12 * (grit[i]! - 0.5) - 0.5 * pore[i]! - 0.4 * cr[i]! - (y % 256 < 2 ? 0.3 : 0);
    t.ro = 0.9 - 0.25 * wear + 0.08 * fine[i]!;
  });
}

// ------------------------------------------------------------------ dark varnished wood (doors, frames, furniture)
function wood(n: number): TexSet {
  const g = valueNoise(n, 48, 3, 41);
  const g2 = fbm(n, 96, 4, 2, 42);
  const big = fbm(n, 3, 3, 3, 43);
  return make(n, 2.0, (x, _y, i, t) => {
    const ring = 0.5 + 0.5 * Math.sin((g[i]! * 6 + g2[i]! * 2) * 6.283);
    const lx = x % 128;
    const seam = Math.min(lx, 127 - lx) < 1.5 ? 1 : 0;
    const v = (0.5 + 0.34 * ring + 0.25 * (big[i]! - 0.5)) * (seam ? 0.3 : 1);
    t.r = 0.3 * v;
    t.g = 0.19 * v;
    t.b = 0.105 * v;
    t.h = seam ? 0 : 0.6 + 0.2 * ring;
    t.ro = 0.5 + 0.25 * ring;
  });
}

// ------------------------------------------------------------------ worn floor boards
function boards(n: number): TexSet {
  const count = 6;
  const pw = n / count;
  const r = mulberry32(50);
  const tint = Array.from({ length: count }, () => 0.72 + r() * 0.33);
  const joint = Array.from({ length: count }, () => Math.floor(r() * n));
  const grain = valueNoise(n, 96, 3, 51);
  const g2 = fbm(n, 24, 6, 3, 52);
  const wear = fbm(n, 5, 5, 4, 53);
  return make(n, 2.4, (x, y, i, t) => {
    const pi = Math.min(count - 1, Math.floor(x / pw));
    const lx = x - pi * pw;
    const ly = (y + joint[pi]!) % n;
    const seam = Math.min(lx, pw - lx) < 1.3 || Math.min(ly, n - ly) < 1.3 ? 1 : 0;
    const ring = 0.5 + 0.5 * Math.sin((grain[i]! * 5 + g2[i]! * 3) * 6.283);
    const v = tint[pi]! * (0.58 + 0.32 * ring) * (seam ? 0.22 : 1);
    const w = Math.max(0, wear[i]! - 0.5) * 1.4; // scuffed, dusty patches where people walk
    t.r = 0.27 * v * (1 - w) + 0.31 * v * w;
    t.g = 0.185 * v * (1 - w) + 0.28 * v * w;
    t.b = 0.12 * v * (1 - w) + 0.23 * v * w;
    t.h = seam ? 0 : 0.6 + 0.15 * ring;
    t.ro = 0.5 + 0.4 * wear[i]! + (seam ? 0.4 : 0);
  });
}

// ------------------------------------------------------------------ threadbare carpet
function carpet(n: number): TexSet {
  const big = fbm(n, 3, 3, 4, 61);
  const mid = fbm(n, 14, 14, 3, 62);
  const fine = fbm(n, 128, 128, 2, 63);
  const stain = fbm(n, 6, 6, 3, 64);
  const r = mulberry32(65);
  return make(n, 2.6, (_x, _y, i, t) => {
    const wear = sat((big[i]! - 0.45) * 2.2); // trodden paths: paler, flatter pile
    const st = Math.max(0, stain[i]! - 0.68) * 3;
    const fiber = (r() - 0.5) * 0.09 + (fine[i]! - 0.5) * 0.16;
    const v = (0.78 + 0.3 * mid[i]! + fiber) * (1 + 0.35 * wear) * (1 - 0.5 * st);
    t.r = 0.2 * v;
    t.g = 0.215 * v;
    t.b = 0.17 * v;
    t.h = 0.5 + fiber * 3 * (1 - 0.5 * wear);
    t.ro = 1;
  });
}

// ------------------------------------------------------------------ raw crate slats
function crate(n: number): TexSet {
  const slats = 4;
  const sh = n / slats;
  const r = mulberry32(60);
  const tint = Array.from({ length: slats }, () => 0.75 + r() * 0.3);
  const grain = valueNoise(n, 3, 64, 61);
  const g2 = fbm(n, 6, 48, 2, 62);
  return make(n, 2.6, (x, y, i, t) => {
    const si = Math.min(slats - 1, Math.floor(y / sh));
    const ly = y - si * sh;
    const edge = Math.min(ly, sh - 1 - ly);
    const seam = edge < 2 ? 1 : 0;
    const ring = 0.5 + 0.5 * Math.sin((grain[i]! * 5 + g2[i]! * 3) * 6.283);
    const v = tint[si]! * (0.62 + 0.32 * ring) * (0.65 + 0.35 * sat(edge / 12)) * (seam ? 0.3 : 1);
    let nail = 0;
    for (const nx of [14, n - 14]) {
      const cy = si * sh + sh / 2;
      if (Math.hypot(x - nx, y - cy) < 3) nail = 1;
    }
    t.r = 0.5 * v;
    t.g = 0.38 * v;
    t.b = 0.23 * v;
    t.h = seam ? 0 : 0.6 + 0.2 * ring + 0.2 * nail;
    t.ro = 0.85 - 0.4 * nail;
    if (nail) {
      t.r = 0.09;
      t.g = 0.085;
      t.b = 0.08;
    }
  });
}

// ------------------------------------------------------------------ brushed, rusting metal
function metal(n: number): TexSet {
  const brush = valueNoise(n, 2, 128, 71);
  const rust = fbm(n, 5, 5, 4, 72);
  const fine = fbm(n, 48, 48, 2, 73);
  return make(n, 1.4, (_x, _y, i, t) => {
    const ru = sat((rust[i]! - 0.58) * 8);
    const v = 0.15 + 0.09 * brush[i]!;
    const rv = 0.7 + 0.6 * fine[i]!;
    t.r = v * (1 - ru) + 0.27 * rv * ru;
    t.g = v * 1.03 * (1 - ru) + 0.13 * rv * ru;
    t.b = v * 1.08 * (1 - ru) + 0.06 * rv * ru;
    t.h = 0.5 + 0.1 * brush[i]! + 0.25 * ru * fine[i]!;
    t.ro = 0.38 + 0.2 * brush[i]! + 0.45 * ru;
  });
}

// ------------------------------------------------------------------ corrugated sheet metal
// Vertical ribs (8 per 1.2 m) with a strong normal map, rust blooming from the top edge downward.
function corrugated(n: number): TexSet {
  const ribs = 8;
  const big = fbm(n, 3, 3, 4, 71);
  const fine = fbm(n, 64, 64, 2, 72);
  const rust = fbm(n, 5, 5, 4, 73);
  const streak = valueNoise(n, 56, 2, 74);
  return make(n, 5, (x, y, i, t) => {
    const w = 0.5 + 0.5 * Math.cos((x / n) * Math.PI * 2 * ribs); // 1 on a ridge, 0 in a valley
    const ru = sat((rust[i]! - 0.56) * 7);
    const st = Math.max(0, streak[i]! - 0.6) * 1.6 * Math.exp(-(y / n) * 2.2);
    const k = (0.75 + 0.3 * big[i]! + 0.12 * (fine[i]! - 0.5) - 0.1 * (1 - w)) * (1 - 0.5 * st);
    const rv = 0.7 + 0.6 * fine[i]!;
    t.r = 0.34 * k * (1 - ru) + 0.3 * rv * ru;
    t.g = 0.347 * k * (1 - ru) + 0.15 * rv * ru;
    t.b = 0.36 * k * (1 - ru) + 0.07 * rv * ru;
    t.h = w;
    t.ro = 0.42 + 0.15 * fine[i]! + 0.45 * Math.max(ru, st);
  });
}

// ------------------------------------------------------------------ exterior + industrial surfaces
function brick(n: number): TexSet {
  const rows = 16;
  const cols = 8;
  const bh = n / rows;
  const bw = n / cols;
  const r = mulberry32(81);
  const val = Array.from({ length: rows * cols }, () => 0.7 + r() * 0.45);
  const dark = Array.from({ length: rows * cols }, () => r() < 0.14);
  const big = fbm(n, 3, 3, 4, 82);
  const fine = fbm(n, 64, 64, 2, 83);
  return make(n, 3.0, (x, y, i, t) => {
    const row = Math.floor(y / bh);
    const xo = (x + (row % 2) * (bw / 2)) % n;
    const ci = Math.floor(xo / bw);
    const lx = xo - ci * bw;
    const ly = y - row * bh;
    const e = Math.min(lx, ly, bw - 1 - lx, bh - 1 - ly);
    const mortar = sat(1 - (e - 1.5) / 1.5);
    const k = row * cols + ci;
    let v = val[k]! * (0.8 + 0.3 * fine[i]!) * (0.85 + 0.3 * big[i]!);
    if (dark[k]) v *= 0.6;
    t.r = 0.42 * v;
    t.g = 0.21 * v;
    t.b = 0.16 * v;
    t.h = 0.75 + 0.1 * fine[i]!;
    t.ro = 0.88;
    if (mortar > 0) {
      const g = 0.34 + 0.1 * fine[i]!;
      t.r += (g - t.r) * mortar;
      t.g += (g * 0.97 - t.g) * mortar;
      t.b += (g * 0.92 - t.b) * mortar;
      t.h += (0.2 - t.h) * mortar;
      t.ro += (0.97 - t.ro) * mortar;
    }
  });
}

function asphalt(n: number): TexSet {
  const big = fbm(n, 3, 3, 4, 91);
  const fine = fbm(n, 96, 96, 2, 92);
  const cr = cracks(n, 6, 94, 110);
  const r = mulberry32(95);
  const speck = new Float32Array(n * n);
  for (let i = 0; i < speck.length; i++) speck[i] = r() < 0.02 ? 1 : 0;
  return make(n, 2.0, (_x, _y, i, t) => {
    const v = (0.19 + 0.1 * big[i]! + 0.08 * (fine[i]! - 0.5) + 0.1 * speck[i]!) * (1 - 0.6 * cr[i]!);
    t.r = v;
    t.g = v;
    t.b = v * 1.03;
    t.h = 0.5 + 0.25 * fine[i]! + 0.3 * speck[i]! - 0.5 * cr[i]!;
    t.ro = 0.85 - 0.15 * big[i]!;
  });
}

function dirt(n: number): TexSet {
  const big = fbm(n, 3, 3, 5, 101);
  const mid = fbm(n, 12, 12, 3, 102);
  const fine = fbm(n, 96, 96, 2, 103);
  const cr = cracks(n, 4, 104, 80);
  const r = mulberry32(105);
  const peb = new Float32Array(n * n);
  for (let i = 0; i < peb.length; i++) peb[i] = r() < 0.006 ? 0.5 + r() * 0.5 : 0;
  return make(n, 2.4, (_x, _y, i, t) => {
    const v = 0.55 + 0.5 * big[i]! + 0.25 * (mid[i]! - 0.5) + 0.15 * (fine[i]! - 0.5);
    const p = peb[i]!;
    t.r = 0.21 * v * (1 - p) + 0.3 * p;
    t.g = 0.175 * v * (1 - p) + 0.29 * p;
    t.b = 0.13 * v * (1 - p) + 0.27 * p;
    t.h = 0.45 + 0.3 * mid[i]! + 0.5 * p - 0.4 * cr[i]!;
    t.ro = 0.97 - 0.2 * p;
  });
}

/** Steel bar grating: see-through between the bars (alpha cut-out). */
function grate(n: number): TexSet {
  const cells = 10;
  const cp = n / cells;
  const fine = fbm(n, 64, 64, 2, 111);
  const rust = fbm(n, 4, 4, 3, 112);
  return make(n, 2.0, (x, y, i, t) => {
    const lx = x % cp;
    const ly = y % cp;
    const bar = Math.min(lx, cp - lx) < cp * 0.14 || Math.min(ly, cp - ly) < cp * 0.09;
    const ru = sat((rust[i]! - 0.6) * 6);
    const v = 0.24 + 0.08 * fine[i]!;
    t.r = v * (1 - ru) + 0.25 * ru;
    t.g = v * 1.02 * (1 - ru) + 0.13 * ru;
    t.b = v * 1.06 * (1 - ru) + 0.07 * ru;
    t.h = bar ? 0.8 : 0.2;
    t.ro = 0.45 + 0.4 * ru;
    t.a = bar ? 1 : 0;
  });
}

/** Chain-link mesh: diagonal wires, see-through between them. */
function fence(n: number): TexSet {
  const cells = 8;
  const cp = n / cells;
  const fine = fbm(n, 64, 64, 2, 121);
  return make(n, 1.5, (x, y, i, t) => {
    const u = (x + y) % cp;
    const v = (((x - y) % cp) + cp) % cp;
    const wire = Math.min(u, cp - u) < cp * 0.1 || Math.min(v, cp - v) < cp * 0.1;
    const g = 0.32 + 0.08 * fine[i]!;
    t.r = g;
    t.g = g * 1.02;
    t.b = g * 1.04;
    t.h = wire ? 0.8 : 0.3;
    t.ro = 0.5;
    t.a = wire ? 1 : 0;
  });
}

export function makeTextures(): Textures {
  const out = {
    tile: tile(512),
    plaster: plaster(512),
    ceil: ceil(512),
    concrete: concrete(512),
    wood: wood(256),
    boards: boards(512),
    carpet: carpet(512),
    crate: crate(256),
    metal: metal(256),
    corrugated: corrugated(256),
    brick: brick(512),
    asphalt: asphalt(512),
    dirt: dirt(512),
    grate: grate(256),
    fence: fence(256),
  };
  // the Compound surfaces share the procedural sets until their own scans load (no extra boot cost)
  return { ...out, brickwall: out.brick, precast: out.concrete, roadasphalt: out.asphalt, gravel: out.dirt, iron: out.corrugated };
}

/** Radial sprite used for bullet holes, muzzle flashes and dust motes. */
export function radialTexture(size: number, stops: [number, string][]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ real 1k PBR sets (Poly Haven, CC0)
// Several surface ids share one downloaded set. Anything that fails to load keeps its procedural maps.
export const REAL_TEXTURE_SLUGS: Partial<Record<TexId, string>> = {
  tile: 'dirty_tiles',
  plaster: 'grey_plaster_02',
  ceil: 'grey_plaster_02',
  concrete: 'concrete_floor_01',
  corrugated: 'container_side',
  wood: 'black_painted_planks',
  crate: 'black_painted_planks',
  boards: 'black_painted_planks',
  metal: 'metal_plate',
  brickwall: 'worn_brick_wall',
  precast: 'precast_concrete_wall',
  roadasphalt: 'worn_asphalt',
  gravel: 'gravel_ground_01',
  iron: 'rusty_corrugated_iron',
};

export interface RealSet {
  /** Albedo, sRGB. */
  map: THREE.Texture;
  /** OpenGL-convention normal map, linear. */
  normalMap: THREE.Texture;
  /** AO (R) / roughness (G) / metalness (B), linear. */
  arm: THREE.Texture;
}

const realSets = new Map<string, Promise<RealSet | null>>();
let realLoader: THREE.TextureLoader | null = null;

/** Load one scanned set (cached for the session); null when a file is missing. */
function loadRealSet(slug: string): Promise<RealSet | null> {
  let p = realSets.get(slug);
  if (!p) {
    realLoader ??= new THREE.TextureLoader();
    const loader = realLoader;
    const base = `${ASSET_BASE}textures/${slug}/`;
    p = Promise.all([loader.loadAsync(`${base}diff.jpg`), loader.loadAsync(`${base}nor.jpg`), loader.loadAsync(`${base}arm.jpg`)])
      .then(([map, normalMap, arm]) => {
        map.colorSpace = THREE.SRGBColorSpace;
        for (const t of [map, normalMap, arm]) {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = 8;
        }
        return { map, normalMap, arm };
      })
      .catch((err: unknown) => {
        console.warn(`[assets] texture set ${slug} unavailable, keeping procedural fallback`, err);
        return null;
      });
    realSets.set(slug, p);
  }
  return p;
}

/** Texture ids a map's surfaces actually use (so a map only downloads the sets it shows). */
export function textureIdsOf(map: MapDef): TexId[] {
  const ids = new Set<TexId>();
  const add = (m: string | undefined): void => {
    if (m && Object.prototype.hasOwnProperty.call(TEX_WORLD, m)) ids.add(m as TexId);
  };
  for (const b of map.boxes) {
    add(b.mat);
    add(b.matNeg);
    add(b.matTop);
    add(b.matBottom);
    add(b.wainscot);
    add(b.wainscotNeg);
  }
  for (const d of map.decor) {
    if (d.kind === 'vboxes') for (const v of d.boxes) add(v.mat);
    else if (d.kind === 'finish') {
      add(d.floor);
      add(d.ceil);
    }
  }
  return [...ids];
}

/** Load the real sets for the given texture ids (the whole library when omitted). */
export async function loadRealTextures(ids?: TexId[], onProgress?: (done: number, total: number) => void): Promise<Partial<Record<TexId, RealSet>>> {
  const wanted = (ids ?? (Object.keys(REAL_TEXTURE_SLUGS) as TexId[])).filter((id) => REAL_TEXTURE_SLUGS[id]);
  const slugs = [...new Set(wanted.map((id) => REAL_TEXTURE_SLUGS[id]!))];
  let done = 0;
  const sets = new Map<string, RealSet | null>();
  await Promise.all(
    slugs.map(async (slug) => {
      sets.set(slug, await loadRealSet(slug));
      onProgress?.(++done, slugs.length);
    }),
  );
  const out: Partial<Record<TexId, RealSet>> = {};
  for (const id of wanted) {
    const set = sets.get(REAL_TEXTURE_SLUGS[id]!);
    if (set) out[id] = set;
  }
  return out;
}

/** Swap a standard material over to a real PBR set. `metalness`/`roughness` scale the ARM map's B/G channels. */
export function applyRealSet(mat: THREE.MeshStandardMaterial, set: RealSet, roughness = 1, metalness = 1): void {
  mat.map = set.map;
  mat.normalMap = set.normalMap;
  mat.roughnessMap = set.arm;
  mat.metalnessMap = set.arm;
  mat.aoMap = set.arm;
  mat.bumpMap = null;
  mat.roughness = roughness;
  mat.metalness = metalness;
  mat.needsUpdate = true;
}

/**
 * Re-tint a scanned albedo (luminance x colour), keeping its detail. Used for the warehouse containers:
 * the Poly Haven `container_side` scan is green paint, the containers here are rust red.
 */
export function tintedAlbedo(source: THREE.Texture, r: number, g: number, b: number): THREE.Texture {
  const img = source.image as CanvasImageSource & { width: number; height: number };
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < data.data.length; i += 4) {
    const l = (data.data[i]! * 0.3 + data.data[i + 1]! * 0.59 + data.data[i + 2]! * 0.11) / 255;
    data.data[i] = Math.min(255, l * r * 255 * 1.5);
    data.data[i + 1] = Math.min(255, l * g * 255 * 1.5);
    data.data[i + 2] = Math.min(255, l * b * 255 * 1.5);
  }
  ctx.putImageData(data, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
