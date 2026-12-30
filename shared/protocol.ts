// Authoritative WebSocket protocol (JSON text frames: { "t": "<type>", ...fields }).
import { isFiniteVec, type Vec3 } from './math.js';
import { ROOM_CODE_LEN, USERNAME_RE } from './constants.js';
import type { MissionStart, MissionEnd, MissionState, MissionReason } from './missions.js';
export type { MissionStart, MissionEnd, MissionState, MissionReason };

export type RoomStatus = 'lobby' | 'countdown' | 'live' | 'ended';
export type HostageState = 'held' | 'securing' | 'rescued';
export const HOSTAGE_CODE: Record<HostageState, number> = { held: 0, securing: 1, rescued: 2 };

export interface PlayerStats {
  kills: number;
  deaths: number;
  shots_fired: number;
  shots_hit: number;
  matches_played: number;
  wins: number;
  hostages_rescued: number;
  accuracy: number;
}

export interface LobbyPlayer {
  id: number;
  username: string;
  ready: boolean;
  kills: number;
  deaths: number;
}

export interface LobbyInfo {
  room_code: string;
  map_name: string;
  status: RoomStatus;
  player_count: number;
  max_players: number;
  host_name: string;
  /** Campaign mission id when the room was opened for one. */
  mission?: string;
}

export interface Standing {
  username: string;
  kills: number;
  deaths: number;
  shotsFired: number;
  shotsHit: number;
  accuracy: number;
  rescuedHostage: boolean;
}

// ---------------------------------------------------------------- client -> server
export type ClientMsg =
  | { t: 'hello'; username: string }
  | { t: 'lobby_create'; map?: string; code?: string }
  | { t: 'lobby_join'; code: string }
  | { t: 'lobby_quickjoin'; map?: string }
  | { t: 'lobby_leave' }
  | { t: 'lobby_start' }
  | { t: 'lobby_ready'; ready: boolean }
  | { t: 'lobby_setmap'; map: string }
  | { t: 'campaign_start'; mission: string }
  | { t: 'lobby_list' }
  | { t: 'state'; n: number; p: Vec3; yaw: number; pitch: number; f: number }
  | { t: 'fire'; id: number; o: Vec3; d: Vec3 }
  | { t: 'reload' }
  | { t: 'interact' }
  | { t: 'lobby_return' }
  | { t: 'ping'; ts: number };

// ---------------------------------------------------------------- server -> client
export type ServerMsg =
  | { t: 'welcome'; pid: number; username: string; stats: PlayerStats; cfg: { tick: number; snap: number; maxPlayers: number }; serverTime: number }
  | { t: 'error'; code: string; message: string }
  | { t: 'lobby_state'; code: string; hostId: number; status: RoomStatus; map: string; countdown: number; players: LobbyPlayer[]; mission?: string | null }
  | { t: 'lobby_list'; lobbies: LobbyInfo[] }
  | { t: 'lobby_left' }
  | {
      t: 'match_start';
      matchId: number;
      map: string;
      seed: number;
      players: { id: number; username: string; pos: Vec3; yaw: number }[];
      enemies: { id: number; pos: Vec3; yaw: number }[];
      hostage: { pos: Vec3; yaw: number };
      serverTime: number;
      /** Present in campaign matches. */
      mission?: MissionStart;
    }
  | { t: 'mission'; state: MissionState }
  | { t: 'pickup'; id: number; by: number; hp: number }
  | { t: 'snapshot'; n: number; ts: number; ps: number[][]; es: number[][]; h: number[]; me: { hp: number; ammo: number; reserve: number; reload: number } }
  | { t: 'shot'; by: number; id: number; o: Vec3; d: Vec3; hit: { k: 'none' | 'world' | 'enemy'; p?: Vec3; eid?: number }; kill: boolean }
  | { t: 'enemy_shot'; eid: number; o: Vec3; d: Vec3; hit: number | null }
  | { t: 'damage'; target: number; from: number | null; amount: number; hp: number; dir?: Vec3 }
  | { t: 'kill'; killer: number; victim: number; victimKind: 'enemy' | 'player'; headshot: boolean }
  | { t: 'player_event'; id: number; ev: 'down' | 'respawn' | 'joined' | 'left'; pos?: Vec3 }
  | { t: 'hostage'; state: HostageState; progress: number; by: number | null }
  | { t: 'match_end'; matchId: number; result: 'success' | 'failed'; winnerName: string; duration: number; standings: Standing[]; mission?: MissionEnd }
  | { t: 'correct'; p: Vec3; yaw: number }
  | { t: 'pong'; ts: number; serverTime: number };

// Snapshot row layouts (positional arrays keep frames small).
export const PS = { ID: 0, X: 1, Y: 2, Z: 3, YAW: 4, PITCH: 5, FLAGS: 6, HP: 7 } as const;
export const ES = { ID: 0, X: 1, Y: 2, Z: 3, YAW: 4, STATE: 5, HP: 6 } as const;
export const HS = { STATE: 0, PROGRESS: 1, BY: 2, X: 3, Y: 4, Z: 5 } as const;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate an inbound frame. Returns null when the shape is not acceptable. */
export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return typeof m.username === 'string' && USERNAME_RE.test(m.username) ? { t: 'hello', username: m.username } : null;
    case 'lobby_create': {
      const code = typeof m.code === 'string' && /^[A-Za-z0-9]{5}$/.test(m.code) ? m.code.toUpperCase() : undefined;
      return { t: 'lobby_create', ...(typeof m.map === 'string' ? { map: m.map } : {}), ...(code ? { code } : {}) };
    }
    case 'lobby_join':
      return typeof m.code === 'string' && m.code.length <= ROOM_CODE_LEN ? { t: 'lobby_join', code: m.code.toUpperCase() } : null;
    case 'lobby_quickjoin':
      return { t: 'lobby_quickjoin', ...(typeof m.map === 'string' ? { map: m.map } : {}) };
    case 'lobby_setmap':
      return typeof m.map === 'string' ? { t: 'lobby_setmap', map: m.map } : null;
    case 'campaign_start':
      return typeof m.mission === 'string' && m.mission.length <= 40 ? { t: 'campaign_start', mission: m.mission } : null;
    case 'lobby_leave':
    case 'lobby_start':
    case 'lobby_list':
    case 'reload':
    case 'interact':
    case 'lobby_return':
      return { t: m.t } as ClientMsg;
    case 'lobby_ready':
      return typeof m.ready === 'boolean' ? { t: 'lobby_ready', ready: m.ready } : null;
    case 'state':
      return num(m.n) && isFiniteVec(m.p) && num(m.yaw) && num(m.pitch) && num(m.f)
        ? { t: 'state', n: m.n, p: m.p, yaw: m.yaw, pitch: m.pitch, f: m.f | 0 }
        : null;
    case 'fire':
      return num(m.id) && isFiniteVec(m.o) && isFiniteVec(m.d) ? { t: 'fire', id: m.id, o: m.o, d: m.d } : null;
    case 'ping':
      return num(m.ts) ? { t: 'ping', ts: m.ts } : null;
    default:
      return null;
  }
}
