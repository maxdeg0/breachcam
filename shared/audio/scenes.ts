// Scene profiles (music / ambience / reverb per map) and surface lookup for footsteps.
// Pure data + helpers (no Web Audio), so the same code is used by the client, the server and the tests.
import type { MapDef } from '../map.js';

export type Surface = 'wood' | 'concrete' | 'metal' | 'gravel';
export type ReverbId = 'none' | 'apartment' | 'warehouse' | 'outdoor';
export type SceneId = string;

export interface SceneZone {
  reverb: ReverbId;
  level: number;
  /** True when the listener stands inside this zone. */
  test: (x: number, z: number) => boolean;
}

export interface SceneProfile {
  id: string;
  /** Loop that plays in this scene. */
  music: 'music_menu' | 'music_combat';
  musicGain: number;
  /** Ambience loop key (asset key) or null. */
  ambience: string | null;
  ambienceGain: number;
  reverb: ReverbId;
  /** Return level of the convolution reverb for this scene. */
  reverbLevel: number;
  /** Footstep surface used where the map has no floor under the player. */
  defaultSurface: Surface;
  /** Radio line played by `missionStart()` in the default rescue mode. */
  radioStart: string;
  /** Optional per-area reverb overrides (first match wins). */
  zones?: SceneZone[];
}

const MENU: SceneProfile = {
  id: 'menu',
  music: 'music_menu',
  musicGain: 0.9,
  ambience: null,
  ambienceGain: 0,
  reverb: 'none',
  reverbLevel: 0,
  defaultSurface: 'concrete',
  radioStart: '',
};

const SAFEHOUSE: SceneProfile = {
  id: 'safehouse',
  music: 'music_combat',
  musicGain: 0.42,
  ambience: 'amb_safehouse',
  ambienceGain: 0.7,
  reverb: 'apartment',
  reverbLevel: 0.55,
  defaultSurface: 'wood',
  radioStart: 'start_safehouse',
};

const WAREHOUSE: SceneProfile = {
  id: 'warehouse',
  music: 'music_combat',
  musicGain: 0.45,
  ambience: 'amb_warehouse',
  ambienceGain: 0.7,
  reverb: 'warehouse',
  reverbLevel: 0.8,
  defaultSurface: 'concrete',
  radioStart: 'start_warehouse',
};

const COMPOUND: SceneProfile = {
  id: 'compound',
  music: 'music_combat',
  musicGain: 0.45,
  ambience: 'amb_compound',
  ambienceGain: 0.75,
  reverb: 'outdoor',
  reverbLevel: 0.7,
  defaultSurface: 'gravel',
  radioStart: 'start_compound',
};

// The original slice map: an apartment wing (tile / boards) in front of a concrete warehouse.
const COMPOUND_V1: SceneProfile = {
  ...SAFEHOUSE,
  id: 'compound_v1',
  ambience: 'amb_safehouse',
  ambienceGain: 0.6,
  zones: [{ reverb: 'warehouse', level: 0.8, test: (_x, z) => z < -8 }],
};

const BUILT_IN: Record<string, SceneProfile> = {
  menu: MENU,
  safehouse: SAFEHOUSE,
  warehouse: WAREHOUSE,
  compound: COMPOUND,
  compound_v1: COMPOUND_V1,
};

const custom = new Map<string, SceneProfile>();

/** Register (or replace) a scene profile for a new map id. */
export function registerScene(profile: SceneProfile): void {
  custom.set(profile.id, profile);
}

/** Profile for a map id (or 'menu'); unknown ids fall back to the closest match by name. */
export function profileFor(id: SceneId): SceneProfile {
  const exact = custom.get(id) ?? BUILT_IN[id];
  if (exact) return exact;
  const n = id.toLowerCase();
  if (/ware|factory|industrial|hangar/.test(n)) return WAREHOUSE;
  if (/compound|yard|outdoor|field|street|base/.test(n)) return COMPOUND;
  if (/safe|house|apart|flat|villa|room/.test(n)) return SAFEHOUSE;
  return { ...SAFEHOUSE, id, ambience: 'amb_warehouse', reverb: 'apartment' };
}

/** Footstep surface for a floor material id (MapDef `MatId`, or any new material a map introduces). */
export function surfaceFromMat(mat: string): Surface {
  const m = mat.toLowerCase();
  if (/metal|steel|iron|grate|catwalk|container|plate|tin/.test(m)) return 'metal';
  if (/wood|board|plank|crate|pallet|parquet|oak|pine/.test(m)) return 'wood';
  if (/gravel|dirt|sand|grass|soil|asphalt|ground|yard|mud|earth/.test(m)) return 'gravel';
  // tile, plaster, concrete, stone, brick and anything unknown are hard, bright surfaces
  return 'concrete';
}

/**
 * Surface under a point: the box of the map whose footprint contains (x, z) and whose top is the
 * highest one at (or just below) the feet. Works for the original single-floor map and for maps
 * with upper floors, stairs and catwalks. A box may override its material with `surface`.
 */
export function surfaceAt(map: MapDef, x: number, y: number, z: number, fallback: Surface): Surface {
  let best = -Infinity;
  let found: Surface | null = null;
  for (const b of map.boxes) {
    if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
    const top = b.max[1];
    if (top > y + 0.3 || top < y - 0.6 || top <= best) continue;
    best = top;
    found = surfaceFromMat((b as { surface?: string }).surface ?? b.mat);
  }
  return found ?? fallback;
}
