// Shared gameplay constants (client + server). All distances in metres, times in ms.

export const PROTOCOL_VERSION = 1;

export const TICK_RATE = 30; // server simulation Hz
export const SNAP_RATE = 20; // snapshot broadcast Hz
export const MAX_PLAYERS = 4;
export const COUNTDOWN_MS = 3000;
export const MATCH_TIME_LIMIT_MS = 10 * 60 * 1000;
export const RESULTS_HOLD_MS = 15000;
export const OUTRO_MS = 4000;

export const PLAYER = {
  radius: 0.35,
  height: 1.8,
  eye: 1.62,
  crouchEye: 1.02,
  walk: 3.2,
  sprint: 5.6,
  crouch: 1.8,
  maxHp: 100,
  respawnMs: 5000,
  posTolerance: 0.3, // server correction threshold
  originTolerance: 2.0, // how far a shot origin may be from the server position
} as const;

export const WEAPON = {
  rpm: 700,
  minShotIntervalMs: 60,
  mag: 30,
  reserve: 90,
  reloadMs: 2200,
  reloadFillMs: 1600,
  dmgHead: 100,
  dmgTorso: 34,
  dmgLegs: 22,
  spreadHip: 0.028, // radians
  spreadAds: 0.0025,
  spreadMove: 0.02,
} as const;

export const ENEMY = {
  hp: 100,
  speed: 2.8,
  patrolSpeed: 1.2,
  sightRange: 22,
  fovCos: Math.cos((55 * Math.PI) / 180), // 110° cone
  hearRange: 30,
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
  eye: 1.6,
  thinkTicks: 6,
} as const;

export const HOSTAGE = {
  range: 2.2,
  secureMs: 1500,
} as const;

// Player flag bits carried in `state` and snapshots.
export const F_CROUCH = 1;
export const F_SPRINT = 2;
export const F_ADS = 4;
export const F_FLASHLIGHT = 8;
export const F_RELOADING = 16;
export const F_DEAD = 32;

export const ENEMY_STATE = { IDLE: 0, PATROL: 1, ALERT: 2, CHASE: 3, ATTACK: 4, DEAD: 5 } as const;

export const USERNAME_RE = /^[A-Za-z0-9_-]{2,16}$/;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LEN = 5;
export const MAX_WS_PAYLOAD = 8 * 1024;
export const MAX_MSGS_PER_SEC = 150;
export const MAX_STRIKES = 3;
