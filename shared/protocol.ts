// Authoritative WebSocket protocol (JSON text frames: { "t": "<type>", ...fields }).
import { isFiniteVec, type Vec3 } from './math.js';
import { ROOM_CODE_LEN, USERNAME_RE } from './constants.js';
import type { MissionStart, MissionEnd, MissionState, MissionReason } from './missions.js';
export type { MissionStart, MissionEnd, MissionState, MissionReason };

export type RoomStatus = 'lobby' | 'countdown' | 'live' | 'ended';
/** `classic` is the original free-for-all slice (and every campaign mission); `tdm` / `coop` are the bot-filled multiplayer modes. */
export type RoomMode = 'classic' | 'tdm' | 'coop';
export const isRoomMode = (v: unknown): v is RoomMode => v === 'tdm' || v === 'coop';
/** Mode shown in room lists: campaign rooms are flagged separately. */
export type ListedMode = RoomMode | 'campaign';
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
  team: number;
}

/** An AI operator that fills a slot (ids are display-only in the lobby; a match assigns its own). */
export interface LobbyBot {
  id: number;
  username: string;
  team: number;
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
  mode: ListedMode;
  /** Real humans in the room. */
  humans: number;
  /** AI operators filling the empty slots. */
  bots: number;
  /** True when a player can still join (lobby, or a bot-filled match in progress). */
  joinable: boolean;
}

export interface RosterEntry {
  id: number;
  username: string;
  team: number;
  bot: boolean;
}

export interface Standing {
  username: string;
  kills: number;
  deaths: number;
  shotsFired: number;
  shotsHit: number;
  accuracy: number;
  rescuedHostage: boolean;
  id: number;
  team: number;
  bot: boolean;
}

// ---------------------------------------------------------------- client -> server
export type ClientMsg =
  | { t: 'hello'; username: string }
  | { t: 'lobby_create'; map?: string; code?: string; mode?: RoomMode }
  | { t: 'lobby_join'; code: string }
  | { t: 'lobby_quickjoin'; map?: string; mode?: RoomMode }
  | { t: 'lobby_leave' }
  | { t: 'lobby_start' }
  | { t: 'lobby_ready'; ready: boolean }
  | { t: 'lobby_setmap'; map: string }
  | { t: 'lobby_setmode'; mode: RoomMode }
  | { t: 'lobby_rematch' }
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
  | { t: 'lobby_state'; code: string; hostId: number; status: RoomStatus; map: string; countdown: number; players: LobbyPlayer[]; mission?: string | null; mode: RoomMode; bots: LobbyBot[] }
  | { t: 'lobby_list'; lobbies: LobbyInfo[]; online: number }
  /** The match roster changed mid-match (a human took a bot's slot, or a bot backfilled for a human who left). */
  | { t: 'roster'; players: RosterEntry[] }
  | { t: 'lobby_left' }
  | {
      t: 'match_start';
      matchId: number;
      map: string;
      seed: number;
      players: { id: number; username: string; pos: Vec3; yaw: number; team: number; bot: boolean }[];
      enemies: { id: number; pos: Vec3; yaw: number }[];
      /** Absent in team deathmatch. */
      hostage?: { pos: Vec3; yaw: number };
      serverTime: number;
      /** Present in campaign matches. */
      mission?: MissionStart;
    }
  | { t: 'mission'; state: MissionState }
  | { t: 'pickup'; id: number; by: number; hp: number }
  | { t: 'snapshot'; n: number; ts: number; ps: number[][]; es: number[][]; h: number[]; me: { hp: number; ammo: number; reserve: number; reload: number }; sc?: [number, number]; tl?: number }
  | { t: 'shot'; by: number; id: number; o: Vec3; d: Vec3; hit: { k: 'none' | 'world' | 'enemy'; p?: Vec3; eid?: number }; kill: boolean }
  | { t: 'enemy_shot'; eid: number; o: Vec3; d: Vec3; hit: number | null }
  | { t: 'damage'; target: number; from: number | null; amount: number; hp: number; dir?: Vec3 }
  | { t: 'kill'; killer: number; victim: number; victimKind: 'enemy' | 'player'; headshot: boolean; killerKind: 'enemy' | 'player' }
  | { t: 'player_event'; id: number; ev: 'down' | 'respawn' | 'joined' | 'left'; pos?: Vec3; ms?: number }
  | { t: 'hostage'; state: HostageState; progress: number; by: number | null }
  | {
      t: 'match_end';
      matchId: number;
      result: 'success' | 'failed';
      winnerName: string;
      duration: number;
      standings: Standing[];
      mission?: MissionEnd;
      mode: RoomMode;
      /** Team deathmatch: index of the winning team (null = draw) and the final score. */
      winnerTeam?: number | null;
      scores?: [number, number];
    }
  | { t: 'correct'; p: Vec3; yaw: number }
  | { t: 'pong'; ts: number; serverTime: number };

// Snapshot row layouts (positional arrays keep frames small).
export const PS = { ID: 0, X: 1, Y: 2, Z: 3, YAW: 4, PITCH: 5, FLAGS: 6, HP: 7, K: 8, D: 9, TEAM: 10 } as const;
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
      return { t: 'lobby_create', ...(typeof m.map === 'string' ? { map: m.map } : {}), ...(code ? { code } : {}), ...(isRoomMode(m.mode) ? { mode: m.mode } : {}) };
    }
    case 'lobby_join':
      return typeof m.code === 'string' && m.code.length <= ROOM_CODE_LEN ? { t: 'lobby_join', code: m.code.toUpperCase() } : null;
    case 'lobby_quickjoin':
      return { t: 'lobby_quickjoin', ...(typeof m.map === 'string' ? { map: m.map } : {}), ...(isRoomMode(m.mode) ? { mode: m.mode } : {}) };
    case 'lobby_setmode':
      return isRoomMode(m.mode) ? { t: 'lobby_setmode', mode: m.mode } : null;
    case 'lobby_setmap':
      return typeof m.map === 'string' ? { t: 'lobby_setmap', map: m.map } : null;
    case 'campaign_start':
      return typeof m.mission === 'string' && m.mission.length <= 40 ? { t: 'campaign_start', mission: m.mission } : null;
    case 'lobby_leave':
    case 'lobby_start':
    case 'lobby_rematch':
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
