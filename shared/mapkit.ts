// Small builder the hand-designed maps are written with: walls with doors/windows at any floor
// height, floor slabs with stairwell/atrium holes, stairs, props, lights, nav nodes and decor.
// Everything it emits is plain MapDef data (see map.ts) shared by the renderer and the server.
import type { Box, BoxTag, DecorDef, DoorDef, LightDef, MapBounds, MapDef, MapTheme, MatId, NavNode, PropDef, PropKind, VBox } from './map.js';
import type { Vec3 } from './math.js';

export const WALL_T = 0.2;
export const WALL_H = 3.0;
export const DOOR_H = 2.1;
export const WAINSCOT_H = 1.35;

export interface Opening {
  /** Centre along the wall. */
  c: number;
  w: number;
  /** Opening height (>= wall height = full-height gap, no lintel). */
  h: number;
  /** Height of the wall left below the opening (windows). */
  sill?: number;
  door?: { open: number; swing: 1 | -1; hinge: 1 | -1 };
  /** Glazed (a window pane is added as decor; the sill wall below still blocks movement). */
  glass?: boolean;
}

/** Doorway with a (visual) open leaf. */
export const door = (c: number, w: number, open: number, swing: 1 | -1, hinge: 1 | -1): Opening => ({ c, w, h: DOOR_H, door: { open, swing, hinge } });
/** Open doorway / archway without a leaf. */
export const gap = (c: number, w: number, h = DOOR_H): Opening => ({ c, w, h });
/** Window: wall below the sill, glass from `sill` up for `h` metres. */
export const window = (c: number, w: number, sill = 0.9, h = 1.3): Opening => ({ c, w, sill, h, glass: true });

export interface WallOpts {
  /** Floor height the wall stands on (default 0). */
  y?: number;
  /** Wall height (default 3.0). */
  h?: number;
  /** Thickness (default 0.2). */
  t?: number;
  /** Material of the +Z (wallX) / +X (wallZ) face. */
  mat: MatId;
  /** Material of the opposite face (default `mat`). */
  matNeg?: MatId;
  wainscot?: MatId;
  wainscotNeg?: MatId;
  openings?: Opening[];
  collide?: boolean;
  /** Free-standing wall: its top face can be seen. */
  cap?: boolean;
}

export interface StairOpts {
  /** Footprint of the flight. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Direction of ascent. */
  dir: 'x+' | 'x-' | 'z+' | 'z-';
  y0: number;
  y1: number;
  steps: number;
  /** Solid masonry (default) or open treads you can walk under. */
  solid?: boolean;
  /** Solid flights: how far down the block goes (default `y0`). */
  base?: number;
  mat?: MatId;
}

export type Rect = [number, number, number, number];

/**
 * The generated vehicle models (public/assets/models/tripo/<file>.glb), measured from the files: every
 * one is normalised to a length of 1 along X with the nose toward +X. `length` is the real-world length
 * the model is drawn at; height and width follow from the model's own proportions, so the collision box
 * and the mesh always agree. `scripts/check-maps.ts` re-reads the GLBs and verifies these numbers.
 */
export const VEHICLE_MODELS = {
  milpickup: { file: 'military_pickup', length: 5.0, height: 0.42, width: 0.46 },
  armoredsuv: { file: 'armored_suv', length: 4.8, height: 0.46, width: 0.5 },
} as const;
export type VehicleKind = keyof typeof VEHICLE_MODELS;

export class MapBuilder {
  readonly boxes: Box[] = [];
  readonly doors: DoorDef[] = [];
  readonly props: PropDef[] = [];
  readonly lights: LightDef[] = [];
  readonly nav: NavNode[] = [];
  readonly decor: DecorDef[] = [];
  spawns: MapDef['spawns'] = [];
  enemies: MapDef['enemies'] = [];
  hostage: MapDef['hostage'] = { pos: [0, 0, 0], yaw: 0 };
  extraction: Vec3[] = [];
  mapBounds: MapBounds = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };

  constructor(
    readonly name: string,
    readonly title: string,
    readonly description: string,
    readonly theme: MapTheme,
  ) {}

  // ------------------------------------------------------------------ boxes
  box(min: Vec3, max: Vec3, mat: MatId, extra: Partial<Box> = {}): Box {
    const b: Box = { min, max, mat, collide: true, ...extra };
    this.boxes.push(b);
    return b;
  }

  /** Visual-only box (no collision). */
  vbox(min: Vec3, max: Vec3, mat: MatId, skip?: string): void {
    const v: VBox = { min, max, mat, ...(skip ? { skip } : {}) };
    this.decor.push({ kind: 'vboxes', boxes: [v] });
  }

  /** Wall running along X at z = const. */
  wallX(z: number, x0: number, x1: number, o: WallOpts): void {
    const y = o.y ?? 0;
    const H = o.h ?? WALL_H;
    const t = o.t ?? WALL_T;
    const ops = [...(o.openings ?? [])].sort((a, b) => a.c - b.c);
    const seg = (a: number, b: number, ya: number, yb: number): void => {
      if (b - a > 1e-4 && yb - ya > 1e-4) {
        this.box([a, ya, z - t / 2], [b, yb, z + t / 2], o.mat, { matNeg: o.matNeg ?? o.mat, wainscot: o.wainscot, wainscotNeg: o.wainscotNeg, wainscotY: y, tag: 'wall', ...(o.collide === false ? { collide: false } : {}), ...(o.cap ? { cap: true } : {}) });
      }
    };
    let cur = x0;
    for (const op of ops) {
      const a = op.c - op.w / 2;
      const b = op.c + op.w / 2;
      const sill = op.sill ?? 0;
      seg(cur, a, y, y + H);
      if (sill > 0) seg(a, b, y, y + sill);
      if (sill + op.h < H - 1e-4) seg(a, b, y + sill + op.h, y + H);
      if (op.door) this.doors.push({ x: op.c, z, y, axis: 'x', width: op.w, height: op.h, ...op.door });
      if (op.glass) this.decor.push({ kind: 'window', axis: 'x', x: op.c, z, y: y + sill, w: op.w, h: op.h, t, floor: y });
      cur = b;
    }
    seg(cur, x1, y, y + H);
  }

  /** Wall running along Z at x = const. */
  wallZ(x: number, z0: number, z1: number, o: WallOpts): void {
    const y = o.y ?? 0;
    const H = o.h ?? WALL_H;
    const t = o.t ?? WALL_T;
    const ops = [...(o.openings ?? [])].sort((a, b) => a.c - b.c);
    const seg = (a: number, b: number, ya: number, yb: number): void => {
      if (b - a > 1e-4 && yb - ya > 1e-4) {
        this.box([x - t / 2, ya, a], [x + t / 2, yb, b], o.mat, { matNeg: o.matNeg ?? o.mat, wainscot: o.wainscot, wainscotNeg: o.wainscotNeg, wainscotY: y, tag: 'wall', ...(o.collide === false ? { collide: false } : {}), ...(o.cap ? { cap: true } : {}) });
      }
    };
    let cur = z0;
    for (const op of ops) {
      const a = op.c - op.w / 2;
      const b = op.c + op.w / 2;
      const sill = op.sill ?? 0;
      seg(cur, a, y, y + H);
      if (sill > 0) seg(a, b, y, y + sill);
      if (sill + op.h < H - 1e-4) seg(a, b, y + sill + op.h, y + H);
      if (op.door) this.doors.push({ x, z: op.c, y, axis: 'z', width: op.w, height: op.h, ...op.door });
      if (op.glass) this.decor.push({ kind: 'window', axis: 'z', x, z: op.c, y: y + sill, w: op.w, h: op.h, t, floor: y });
      cur = b;
    }
    seg(cur, z1, y, y + H);
  }

  /** Floor slab (top at `yTop`) with optional rectangular holes (stairwells, atriums). */
  slab(x0: number, z0: number, x1: number, z1: number, yTop: number, thick: number, matTop: MatId, matBottom: MatId, holes: Rect[] = [], tag: BoxTag = 'slab'): void {
    const xs = new Set<number>([x0, x1]);
    const zs = new Set<number>([z0, z1]);
    for (const h of holes) {
      for (const v of [h[0], h[2]]) if (v > x0 && v < x1) xs.add(v);
      for (const v of [h[1], h[3]]) if (v > z0 && v < z1) zs.add(v);
    }
    const X = [...xs].sort((a, b) => a - b);
    const Z = [...zs].sort((a, b) => a - b);
    for (let j = 0; j < Z.length - 1; j++) {
      let run: number | null = null;
      for (let i = 0; i < X.length - 1; i++) {
        const cx = (X[i]! + X[i + 1]!) / 2;
        const cz = (Z[j]! + Z[j + 1]!) / 2;
        const inHole = holes.some((h) => cx > h[0] && cx < h[2] && cz > h[1] && cz < h[3]);
        if (!inHole && run === null) run = X[i]!;
        if (run !== null && (inHole || i === X.length - 2)) {
          const end = inHole ? X[i]! : X[i + 1]!;
          this.box([run, yTop - thick, Z[j]!], [end, yTop, Z[j + 1]!], matTop, { matBottom, matNeg: matBottom, tag });
          run = null;
        }
      }
    }
  }

  /** Straight flight of steps filling the given footprint, rising from y0 to y1 in `dir`. */
  stairs(o: StairOpts): void {
    const rise = (o.y1 - o.y0) / o.steps;
    const alongX = o.dir[0] === 'x';
    const len = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
    const run = len / o.steps;
    const fwd = o.dir[1] === '+';
    for (let i = 0; i < o.steps; i++) {
      const top = o.y0 + (i + 1) * rise;
      const a = fwd ? i * run : len - i * run;
      const b = fwd ? a + run : a - run;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const minY = o.solid === false ? top - rise - 0.06 : (o.base ?? o.y0);
      const min: Vec3 = alongX ? [o.x0 + lo, minY, o.z0] : [o.x0, minY, o.z0 + lo];
      const max: Vec3 = alongX ? [o.x0 + hi, top, o.z1] : [o.x1, top, o.z0 + hi];
      this.box(min, max, o.mat ?? 'concrete', { tag: 'stair' });
    }
  }

  /** Thin railing / parapet wall segment (collides). */
  rail(x0: number, z0: number, x1: number, z1: number, y: number, h = 1.05, mat: MatId = 'rail'): void {
    const t = 0.06;
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    this.box(alongX ? [Math.min(x0, x1), y, z0 - t / 2] : [x0 - t / 2, y, Math.min(z0, z1)], alongX ? [Math.max(x0, x1), y + h, z0 + t / 2] : [x0 + t / 2, y + h, Math.max(z0, z1)], mat, { tag: 'rail', hidden: mat === 'rail' });
    if (mat === 'rail') this.decor.push({ kind: 'rail', x0, z0, x1, z1, y, h });
  }

  /** Guard rails along the open side(s) of a stair flight: stepped colliders + a sloped handrail. */
  stairRails(o: StairOpts, sides: ('lo' | 'hi')[] = ['lo', 'hi'], h = 0.95): void {
    const rise = (o.y1 - o.y0) / o.steps;
    const alongX = o.dir[0] === 'x';
    const len = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
    const run = len / o.steps;
    const fwd = o.dir[1] === '+';
    for (const side of sides) {
      const c = side === 'lo' ? (alongX ? o.z0 : o.x0) : alongX ? o.z1 : o.x1;
      for (let i = 0; i < o.steps; i++) {
        const top = o.y0 + (i + 1) * rise;
        const a = fwd ? i * run : len - i * run;
        const b = fwd ? a + run : a - run;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const min: Vec3 = alongX ? [o.x0 + lo, top, c - 0.03] : [c - 0.03, top, o.z0 + lo];
        const max: Vec3 = alongX ? [o.x0 + hi, top + h, c + 0.03] : [c + 0.03, top + h, o.z0 + hi];
        this.box(min, max, 'rail', { tag: 'rail', hidden: true });
      }
      const start = fwd ? 0 : len;
      const end = fwd ? len : 0;
      const p0: Vec3 = alongX ? [o.x0 + start, o.y0, c] : [c, o.y0, o.z0 + start];
      const p1: Vec3 = alongX ? [o.x0 + end, o.y1, c] : [c, o.y1, o.z0 + end];
      this.decor.push({ kind: 'srail', p0, p1, h });
    }
  }

  // ------------------------------------------------------------------ contents
  prop(kind: PropKind, x: number, z: number, w: number, d: number, h: number, y0 = 0, extra: Partial<PropDef> = {}): PropDef {
    const p: PropDef = { kind, x, z, w, d, h, y0, ...extra };
    this.props.push(p);
    return p;
  }

  /** Real vehicle model parked on the ground. `rot` (quarter turns) picks the way the nose points: 0 = +Z, 1 = +X, 2 = -Z, 3 = -X. */
  vehicle(kind: VehicleKind, x: number, z: number, rot: 0 | 1 | 2 | 3 = 0, extra: Partial<PropDef> = {}): PropDef {
    const m = VEHICLE_MODELS[kind];
    const alongX = rot % 2 === 1;
    const width = m.length * m.width; // the model is normalised to a length of 1
    const w = alongX ? m.length : width;
    const d = alongX ? width : m.length;
    const p: PropDef = { kind, x, z, w: Math.round(w * 100) / 100, d: Math.round(d * 100) / 100, h: Math.round(m.length * m.height * 100) / 100, y0: 0, rot, ...extra };
    this.props.push(p);
    return p;
  }

  light(x: number, y: number, z: number, color: number, intensity: number, flicker: 0 | 1 | 2 = 0, extra: Partial<LightDef> = {}): void {
    this.lights.push({ pos: [x, y, z], color, intensity, flicker, ...extra });
    if (extra.kind === 'street') {
      // the pole stands 1.1 m back from the lamp head
      const [dx, dz] = extra.dir ?? [1, 0];
      const px = x - dx * 1.1;
      const pz = z - dz * 1.1;
      this.box([px - 0.09, 0, pz - 0.09], [px + 0.09, y, pz + 0.09], 'metal', { tag: 'block', hidden: true });
    }
  }

  node(id: number, x: number, z: number, links: number[], y = 0): void {
    this.nav.push({ id, x, z, y, links });
  }

  spawn(x: number, z: number, yaw: number, y = 0): void {
    this.spawns.push({ pos: [x, y, z], yaw });
  }

  enemy(x: number, z: number, yaw: number, patrol: number[], y = 0): void {
    this.enemies.push({ pos: [x, y, z], yaw, patrol });
  }

  build(): MapDef {
    const colliders: Box[] = [
      ...this.boxes.filter((b) => b.collide),
      ...this.props
        .filter((p) => p.solid !== false)
        .map(
          (p): Box => ({
            min: [p.x - p.w / 2, p.y0 ?? 0, p.z - p.d / 2],
            max: [p.x + p.w / 2, (p.y0 ?? 0) + p.h, p.z + p.d / 2],
            mat: 'wood',
            collide: true,
          }),
        ),
    ];
    return {
      name: this.name,
      title: this.title,
      description: this.description,
      theme: this.theme,
      boxes: this.boxes,
      colliders,
      doors: this.doors,
      props: this.props,
      spawns: this.spawns,
      enemies: this.enemies,
      hostage: this.hostage,
      extraction: this.extraction,
      lights: this.lights,
      nav: this.nav,
      decor: this.decor,
      bounds: this.mapBounds,
    };
  }
}
