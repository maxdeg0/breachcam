// Campaign definitions + the pure scoring rules (rank, XP, player level).
// Shared by the server (authoritative mission setup, rewards) and the client (briefing / result screens).
import { COOP } from './constants.js';
import { MAPS } from './map.js';
import type { Vec3 } from './math.js';

export type ObjectiveType = 'clear' | 'rescue' | 'escort';
/** Why a mission ended. */
export type MissionReason = 'extracted' | 'kia' | 'timeout';
export type Rank = 'S' | 'A' | 'B' | 'C';
export const RANKS: Rank[] = ['S', 'A', 'B', 'C'];

export interface MissionObjective {
  type: ObjectiveType;
  label: string;
  detail: string;
}

/** How the hostiles of a mission behave. Legacy (non-campaign) matches use `DEFAULT_TUNING`. */
export interface AiTuning {
  hp: number;
  speed: number;
  patrolSpeed: number;
  sightRange: number;
  /** Cosine of the half-angle of the view cone while unaware. */
  fovCos: number;
  /** Gunshot hearing radius (m). */
  hearRange: number;
  /** Footstep hearing radius while sprinting / walking / crouch-walking (m). 0 = silent. */
  stepSprint: number;
  stepWalk: number;
  stepCrouch: number;
  reactionMs: number;
  burst: number;
  shotIntervalMs: number;
  burstPauseMinMs: number;
  burstPauseMaxMs: number;
  attackRange: number;
  standOffRange: number;
  damage: number;
  baseHit: number;
  maxHit: number;
  /** Rounds before a reload. */
  magSize: number;
  reloadMs: number;
  /** Chance (0..1) to run for cover when hurt or reloading. */
  cover: number;
  /** Health fraction below which a hurt hostile looks for cover. */
  coverHp: number;
  /** Seconds hidden in cover between peeks (min..max). */
  hideMinMs: number;
  hideMaxMs: number;
  /** Bursts fired from a spot before the hostile relocates (0 = never). */
  repositionAfter: number;
  /** Radius (m) within which a hostile that sees an operator warns its squad. 0 = nobody. */
  squadRange: number;
}

const FOV_COS = Math.cos((55 * Math.PI) / 180); // 110° cone

/** Tuning of the original slice: identical numbers to the legacy ENEMY constants, with the new behaviours on. */
export const DEFAULT_TUNING: AiTuning = {
  hp: 100,
  speed: 2.8,
  patrolSpeed: 1.2,
  sightRange: 22,
  fovCos: FOV_COS,
  hearRange: 30,
  stepSprint: 9,
  stepWalk: 4.5,
  stepCrouch: 0,
  reactionMs: 450,
  burst: 3,
  shotIntervalMs: 200,
  burstPauseMinMs: 900,
  burstPauseMaxMs: 1600,
  attackRange: 18,
  standOffRange: 9,
  damage: 14,
  baseHit: 0.5,
  maxHit: 0.85,
  magSize: 15,
  reloadMs: 2200,
  cover: 0.75,
  coverHp: 0.6,
  hideMinMs: 1200,
  hideMaxMs: 2600,
  repositionAfter: 5,
  squadRange: 12,
};

export interface MissionDef {
  id: string;
  level: number;
  /** Cinematic operation name. */
  opName: string;
  title: string;
  mapId: string;
  difficulty: 'RECRUIT' | 'REGULAR' | 'VETERAN';
  /** 1..3 pips. */
  difficultyLevel: 1 | 2 | 3;
  enemyCount: number;
  timeLimitMs: number;
  /** Time that counts as full marks for the rank. */
  parMs: number;
  briefing: string[];
  objectives: MissionObjective[];
  rewards: { xp: number; firstClearBonus: number };
  tuning: AiTuning;
  /** Health pickups. `pos` is a free standing spot (checked by `npm run test:missions`). */
  pickups: { pos: Vec3; heal: number }[];
  /** Seconds the hostage has to be held at an extraction point. */
  extractMs: number;
}

const MIN = 60_000;

export const MISSIONS: MissionDef[] = [
  {
    id: 'm1_safehouse',
    level: 1,
    opName: 'OPERATION QUIET KNOCK',
    title: 'Safehouse',
    mapId: 'safehouse',
    difficulty: 'RECRUIT',
    difficultyLevel: 1,
    enemyCount: 5,
    timeLimitMs: 12 * MIN,
    parMs: 5 * MIN,
    briefing: [
      'A kidnapped aid worker is being held in the upstairs bedroom of a rented house on the edge of town.',
      'Five armed guards, no reinforcements and no training to speak of. They are slow to react and they shoot wide.',
      'Clear the house, cut the hostage loose and walk them out through the front gate. Blue medkits are spread around the building.',
    ],
    objectives: [
      { type: 'clear', label: 'CLEAR THE SAFEHOUSE', detail: 'Eliminate every hostile in and around the building' },
      { type: 'rescue', label: 'RESCUE THE HOSTAGE', detail: 'Reach the upstairs bedroom and hold E (or RESCUE) to cut them loose' },
      { type: 'escort', label: 'ESCORT TO EXTRACTION', detail: 'Lead the hostage to a marked extraction point and hold there' },
    ],
    rewards: { xp: 500, firstClearBonus: 250 },
    tuning: {
      ...DEFAULT_TUNING,
      speed: 2.4,
      patrolSpeed: 1.1,
      sightRange: 18,
      hearRange: 22,
      stepSprint: 8,
      stepWalk: 3.5,
      reactionMs: 950,
      burstPauseMinMs: 1400,
      burstPauseMaxMs: 2400,
      damage: 9,
      baseHit: 0.3,
      maxHit: 0.6,
      magSize: 12,
      reloadMs: 2800,
      cover: 0.5,
      coverHp: 0.5,
      hideMinMs: 1800,
      hideMaxMs: 3400,
      repositionAfter: 0,
      squadRange: 8,
    },
    pickups: [
      { pos: [-3.0, 0, 3.6], heal: 50 }, // living room
      { pos: [1, 0, -2.2], heal: 50 }, // utility room
      { pos: [1, 3.2, -2.2], heal: 50 }, // upstairs bedroom
      { pos: [4.0, 3.2, 4.5], heal: 50 }, // upstairs office
    ],
    extractMs: 2000,
  },
  {
    id: 'm2_warehouse',
    level: 2,
    opName: 'OPERATION RUST LANTERN',
    title: 'Warehouse',
    mapId: 'warehouse',
    difficulty: 'REGULAR',
    difficultyLevel: 2,
    enemyCount: 8,
    timeLimitMs: 14 * MIN,
    parMs: 7 * MIN,
    briefing: [
      'The cell that held our hostage has moved their operation into a freight warehouse by the rail yard.',
      'Eight hostiles, some on the catwalks. They reload behind cover, peek to fire and call out to each other.',
      'The hostage is in the north office. Clear the floor and the catwalks, free them and take them out through the yard gate or the west alley.',
    ],
    objectives: [
      { type: 'clear', label: 'CLEAR THE WAREHOUSE', detail: 'Eliminate every hostile on the floor and the catwalks' },
      { type: 'rescue', label: 'RESCUE THE HOSTAGE', detail: 'Reach the north office and hold E (or RESCUE) to cut them loose' },
      { type: 'escort', label: 'ESCORT TO EXTRACTION', detail: 'Lead the hostage to a marked extraction point and hold there' },
    ],
    rewards: { xp: 800, firstClearBonus: 400 },
    tuning: {
      ...DEFAULT_TUNING,
      speed: 2.8,
      sightRange: 21,
      hearRange: 26,
      stepSprint: 10,
      stepWalk: 5,
      reactionMs: 650,
      burstPauseMinMs: 1100,
      burstPauseMaxMs: 1900,
      damage: 12,
      baseHit: 0.4,
      maxHit: 0.75,
      magSize: 15,
      reloadMs: 2300,
      cover: 0.8,
      coverHp: 0.6,
      repositionAfter: 4,
      squadRange: 12,
    },
    pickups: [
      { pos: [-7, 0, 0.2], heal: 50 }, // west of the centre floor
      { pos: [-7, 0, -13.4], heal: 50 }, // north-west corner
      { pos: [-19, 3.2, 3], heal: 50 }, // west catwalk
      { pos: [7, 0, 11], heal: 50 }, // loading bay
    ],
    extractMs: 2500,
  },
  {
    id: 'm3_compound',
    level: 3,
    opName: 'OPERATION LAST LIGHT',
    title: 'Compound',
    mapId: 'compound',
    difficulty: 'VETERAN',
    difficultyLevel: 3,
    enemyCount: 12,
    timeLimitMs: 16 * MIN,
    parMs: 9 * MIN,
    briefing: [
      'The same network runs a walled compound on the old quarry road. Their commander is holding a second hostage in the command post.',
      'Twelve hostiles, a sentry in the watchtower and a gate guard who will hear you coming. They reposition, flank and reload fast.',
      'Clear the compound, free the hostage in the command post and get them out. The gate is the obvious way; the two southern corners are quieter.',
    ],
    objectives: [
      { type: 'clear', label: 'CLEAR THE COMPOUND', detail: 'Eliminate every hostile, including the watchtower sentry' },
      { type: 'rescue', label: 'RESCUE THE HOSTAGE', detail: 'Reach the command post and hold E (or RESCUE) to cut them loose' },
      { type: 'escort', label: 'ESCORT TO EXTRACTION', detail: 'Lead the hostage to a marked extraction point and hold there' },
    ],
    rewards: { xp: 1200, firstClearBonus: 600 },
    tuning: {
      ...DEFAULT_TUNING,
      speed: 3.1,
      patrolSpeed: 1.3,
      sightRange: 23,
      hearRange: 30,
      stepSprint: 11,
      stepWalk: 5.5,
      reactionMs: 450,
      burstPauseMinMs: 900,
      burstPauseMaxMs: 1600,
      damage: 15,
      baseHit: 0.48,
      maxHit: 0.85,
      magSize: 18,
      reloadMs: 1900,
      cover: 1,
      coverHp: 0.7,
      hideMinMs: 900,
      hideMaxMs: 2000,
      repositionAfter: 3,
      squadRange: 16,
    },
    pickups: [
      { pos: [4, 0, 6], heal: 50 }, // centre yard
      { pos: [16, 0, -4], heal: 50 }, // east yard
      { pos: [-16, 0, 8.5], heal: 50 }, // west yard
      { pos: [-14, 0, -19], heal: 50 }, // command post
      { pos: [-1.85, 4.8, -15.7], heal: 50 }, // watchtower platform
    ],
    extractMs: 3000,
  },
];

export const MISSION_IDS = MISSIONS.map((m) => m.id);

// ---------------------------------------------------------------- wire shapes (see shared/protocol.ts)
export interface MissionStart {
  id: string;
  level: number;
  opName: string;
  difficulty: string;
  objectives: string[];
  timeLimitMs: number;
  extractMs: number;
  pickups: { pos: Vec3; heal: number }[];
  extraction: Vec3[];
}

export interface MissionState {
  missionId: string;
  /** Index of the objective in progress. */
  stage: number;
  objectives: { label: string; done: boolean }[];
  hostilesLeft: number;
  hostilesTotal: number;
  timeLeftMs: number;
  /** 0..1 while the hostage is held at an extraction point. */
  extractProgress: number;
  pickupsLeft: number;
  status: 'active' | 'success' | 'failed';
}

export interface MissionProgressRow {
  mission_id: string;
  completed: boolean;
  attempts: number;
  completions: number;
  best_rank: Rank | null;
  best_time_ms: number | null;
}

/** One operator's share of a finished mission (the server awards it once per match). */
export interface MissionPlayerEnd {
  username: string;
  kills: number;
  shotsFired: number;
  shotsHit: number;
  accuracy: number;
  damageTaken: number;
  rank: Rank | null;
  xp: number;
  firstClear: boolean;
  /** Mission this completion unlocked, if any. */
  unlocked: string | null;
  progress: { xp: number; level: number; missions: MissionProgressRow[] };
}

export interface MissionEnd {
  id: string;
  level: number;
  opName: string;
  result: 'success' | 'failed';
  reason: MissionReason;
  duration: number;
  hostilesLeft: number;
  players: MissionPlayerEnd[];
}

/**
 * The co-op hostage rescue played on a map: the campaign mission's hostiles, tuning and objectives without
 * its rewards (co-op never touches campaign progress). Returns null for an unknown map.
 */
export function coopMission(mapId: string): MissionDef | null {
  const map = MAPS[mapId];
  if (!map) return null;
  const base = MISSIONS.find((m) => m.mapId === mapId);
  const objectives: MissionObjective[] = base?.objectives ?? [
    { type: 'clear', label: 'CLEAR THE AREA', detail: 'Eliminate every hostile' },
    { type: 'rescue', label: 'RESCUE THE HOSTAGE', detail: 'Reach the hostage and hold E (or RESCUE) to cut them loose' },
    { type: 'escort', label: 'ESCORT TO EXTRACTION', detail: 'Lead the hostage to a marked extraction point and hold there' },
  ];
  return {
    id: `coop_${mapId}`,
    level: 0,
    opName: 'CO-OP HOSTAGE RESCUE',
    title: map.title,
    mapId,
    difficulty: base?.difficulty ?? 'REGULAR',
    difficultyLevel: base?.difficultyLevel ?? 2,
    enemyCount: base ? base.enemyCount + 2 : Math.min(map.enemies.length, 8),
    timeLimitMs: COOP.timeLimitMs,
    parMs: COOP.timeLimitMs,
    briefing: [],
    objectives,
    rewards: { xp: 0, firstClearBonus: 0 },
    tuning: base?.tuning ?? DEFAULT_TUNING,
    pickups: base?.pickups ?? [],
    extractMs: base?.extractMs ?? 2500,
  };
}

export function getMission(id: unknown): MissionDef | null {
  return typeof id === 'string' ? (MISSIONS.find((m) => m.id === id) ?? null) : null;
}

/** Next mission in the campaign (null after the last one). */
export function nextMission(id: string): MissionDef | null {
  const i = MISSIONS.findIndex((m) => m.id === id);
  return i >= 0 && i + 1 < MISSIONS.length ? MISSIONS[i + 1]! : null;
}

/** Level 1 is always open; every later mission needs the previous one completed. */
export function isUnlocked(missionId: string, completed: ReadonlySet<string> | readonly string[]): boolean {
  const i = MISSIONS.findIndex((m) => m.id === missionId);
  if (i < 0) return false;
  if (i === 0) return true;
  const has = (id: string): boolean => (Array.isArray(completed) ? (completed as readonly string[]).includes(id) : (completed as ReadonlySet<string>).has(id));
  return has(MISSIONS[i - 1]!.id);
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Rank from how the mission went: 42% time against par, 30% accuracy, 28% damage taken.
 * The time score is 1 up to 0.8× par, 0 at 1.4× par and −1 at 2× par, so dawdling keeps costing.
 * S ≥ 0.85, A ≥ 0.65, B ≥ 0.45, otherwise C.
 */
export function missionScore(timeMs: number, parMs: number, accuracy: number, damageTaken: number): number {
  const time = Math.max(-1, Math.min(1, (1.4 * parMs - timeMs) / (0.6 * parMs)));
  const acc = clamp01(accuracy / 0.5);
  const dmg = clamp01(1 - damageTaken / 120);
  return clamp01(0.42 * time + 0.3 * acc + 0.28 * dmg);
}

export function missionRank(timeMs: number, parMs: number, accuracy: number, damageTaken: number): Rank {
  const s = missionScore(timeMs, parMs, accuracy, damageTaken);
  return s >= 0.85 ? 'S' : s >= 0.65 ? 'A' : s >= 0.45 ? 'B' : 'C';
}

export const RANK_XP_MULT: Record<Rank, number> = { S: 1.5, A: 1.25, B: 1, C: 0.8 };
/** Rank order, best first: used to keep the best rank on record. */
export const rankBetter = (a: Rank | null, b: Rank): boolean => a === null || RANKS.indexOf(b) < RANKS.indexOf(a);

/** XP for a completed mission: base × rank multiplier, plus the first-clear bonus once. */
export function missionXp(m: MissionDef, rank: Rank, firstClear: boolean): number {
  return Math.round(m.rewards.xp * RANK_XP_MULT[rank]) + (firstClear ? m.rewards.firstClearBonus : 0);
}

/** Player level from total XP: level L needs 200·(L−1)² XP. */
export const xpForLevel = (level: number): number => 200 * (level - 1) * (level - 1);
export const levelForXp = (xp: number): number => 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 200));
