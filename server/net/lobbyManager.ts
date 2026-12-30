// Lobbies (rooms) and the match lifecycle: lobby → countdown → live → ended → lobby.
import { COUNTDOWN_MS, RESULTS_HOLD_MS, ROOM_CODE_ALPHABET, ROOM_CODE_LEN } from '../../shared/constants.js';
import { DEFAULT_MAP, isMapId, MAPS, type MapDef } from '../../shared/map.js';
import { getMission, isUnlocked, type MissionDef } from '../../shared/missions.js';
import type { LobbyInfo, LobbyPlayer, RoomStatus, ServerMsg } from '../../shared/protocol.js';
import { CONFIG } from '../config.js';
import type { ProgressRepo } from '../db/progressRepo.js';
import type { Repo } from '../db/repo.js';
import { MatchSession, type PlayerState, type SendFn } from '../sim/matchSession.js';

export interface Room {
  code: string;
  hostId: number;
  map: MapDef;
  status: RoomStatus;
  players: Map<number, PlayerState>;
  session: MatchSession | null;
  countdownEndsAt: number;
  lastCountdown: number;
  endedAt: number;
  returned: Set<number>;
  /** Campaign mission this room was opened for (null for ordinary rooms). */
  mission: MissionDef | null;
}

export type JoinError = 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'ROOM_LOCKED';

export class LobbyManager {
  readonly rooms = new Map<string, Room>();

  constructor(
    private readonly repo: Repo,
    private readonly send: SendFn,
    private readonly progress: ProgressRepo,
  ) {}

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LEN; i++) code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  roomOf(p: PlayerState): Room | undefined {
    return p.roomCode ? this.rooms.get(p.roomCode) : undefined;
  }

  /** `code` lets a client ask for a specific room code (used by ?room=CODE links); ignored if taken. */
  create(host: PlayerState, mapName?: string, code?: string, mission: MissionDef | null = null): Room {
    const map = (isMapId(mapName) ? MAPS[mapName] : MAPS[DEFAULT_MAP])!;
    const room: Room = {
      code: code && !this.rooms.has(code) ? code : this.newCode(),
      hostId: host.id,
      map,
      status: 'lobby',
      players: new Map([[host.id, host]]),
      session: null,
      countdownEndsAt: 0,
      lastCountdown: 0,
      endedAt: 0,
      returned: new Set(),
      mission,
    };
    host.roomCode = room.code;
    this.rooms.set(room.code, room);
    this.broadcastState(room);
    return room;
  }

  join(p: PlayerState, code: string): JoinError | null {
    const room = this.rooms.get(code);
    if (!room) return 'ROOM_NOT_FOUND';
    if (room.status !== 'lobby') return 'ROOM_LOCKED';
    if (room.players.size >= CONFIG.maxPlayers) return 'ROOM_FULL';
    room.players.set(p.id, p);
    p.roomCode = room.code;
    this.broadcastState(room);
    return null;
  }

  /** Join any open room (preferring the requested map), or open a new one on that map. */
  quickJoin(p: PlayerState, mapName?: string): Room {
    const want = isMapId(mapName) ? mapName : null;
    let fallback: Room | null = null;
    for (const room of this.rooms.values()) {
      if (room.status !== 'lobby' || room.players.size >= CONFIG.maxPlayers || room.mission) continue; // campaign rooms are solo
      if (want === null || room.map.name === want) {
        this.join(p, room.code);
        return room;
      }
      fallback ??= room;
    }
    if (want === null && fallback) {
      this.join(p, fallback.code);
      return fallback;
    }
    return this.create(p, want ?? undefined);
  }

  /**
   * Campaign entry: open a fresh room (its code is unique, so solo operators never collide) on the
   * mission's map and go straight into the countdown. The mission has to be unlocked for this operator.
   */
  startMission(p: PlayerState, missionId: string): 'BAD_MISSION' | 'MISSION_LOCKED' | 'ROOM_LOCKED' | null {
    const def = getMission(missionId);
    if (!def) return 'BAD_MISSION';
    if (!isUnlocked(def.id, this.progress.completed(p.id))) return 'MISSION_LOCKED';
    const current = this.roomOf(p);
    if (current && (current.status === 'live' || current.status === 'countdown')) return 'ROOM_LOCKED';
    this.leave(p);
    const room = this.create(p, def.mapId, undefined, def);
    const started = this.start(p);
    return started === 'ROOM_LOCKED' ? started : null;
  }

  /** Host changes the room's map while it is still in the lobby. */
  setMap(p: PlayerState, mapName: string): 'NOT_IN_ROOM' | 'NOT_HOST' | 'ROOM_LOCKED' | 'BAD_MAP' | null {
    const room = this.roomOf(p);
    if (!room) return 'NOT_IN_ROOM';
    if (room.hostId !== p.id) return 'NOT_HOST';
    if (room.status !== 'lobby') return 'ROOM_LOCKED';
    if (room.mission) return 'ROOM_LOCKED'; // a campaign room is pinned to its mission's map
    if (!isMapId(mapName)) return 'BAD_MAP';
    room.map = MAPS[mapName]!;
    this.broadcastState(room);
    return null;
  }

  leave(p: PlayerState): void {
    const room = this.roomOf(p);
    p.roomCode = null;
    if (!room) return;
    room.players.delete(p.id);
    room.returned.delete(p.id);
    const sp = room.session?.players.get(p.id);
    if (sp) sp.connected = false;
    if (room.players.size === 0) {
      room.session?.abort();
      this.rooms.delete(room.code);
      return;
    }
    if (room.hostId === p.id) room.hostId = room.players.keys().next().value as number;
    this.broadcastState(room);
  }

  start(p: PlayerState): 'NOT_IN_ROOM' | 'NOT_HOST' | 'ROOM_LOCKED' | null {
    const room = this.roomOf(p);
    if (!room) return 'NOT_IN_ROOM';
    if (room.hostId !== p.id) return 'NOT_HOST';
    if (room.status !== 'lobby') return 'ROOM_LOCKED';
    room.status = 'countdown';
    room.countdownEndsAt = Date.now() + COUNTDOWN_MS;
    room.lastCountdown = -1;
    this.broadcastState(room);
    return null;
  }

  /** Flip the room to 'ended' as soon as the session is done (also called from the tick). */
  private markEnded(room: Room, now: number): void {
    if (room.status !== 'live' || room.session?.phase !== 'done') return;
    room.status = 'ended';
    room.endedAt = now;
    this.broadcastState(room);
  }

  returnToLobby(p: PlayerState): void {
    const room = this.roomOf(p);
    if (!room) return;
    // A client can click "return" in the same tick the match ended, before the tick has flipped the status.
    this.markEnded(room, Date.now());
    if (room.status !== 'ended') return;
    room.returned.add(p.id);
    this.tryReset(room);
  }

  private tryReset(room: Room): void {
    if (room.status !== 'ended') return;
    const everyone = [...room.players.keys()].every((id) => room.returned.has(id));
    if (!everyone && Date.now() - room.endedAt < RESULTS_HOLD_MS) return;
    room.session = null;
    room.status = 'lobby';
    room.mission = null;
    room.returned.clear();
    for (const p of room.players.values()) {
      p.ready = false;
      p.kills = 0;
      p.deaths = 0;
    }
    this.broadcastState(room);
  }

  /** Called at the sim tick: drives countdowns, match end detection and the results hold. */
  tick(now: number): void {
    for (const room of this.rooms.values()) {
      if (room.status === 'countdown') {
        const left = Math.max(0, Math.ceil((room.countdownEndsAt - now) / 1000));
        if (left !== room.lastCountdown) {
          room.lastCountdown = left;
          this.broadcastState(room);
        }
        if (left <= 0) this.startMatch(room, now);
      } else if (room.status === 'live') {
        this.markEnded(room, now);
      } else if (room.status === 'ended') {
        this.tryReset(room);
      }
    }
  }

  private startMatch(room: Room, now: number): void {
    const roster = [...room.players.values()];
    const matchId = this.repo.startMatch(room.code, room.map.name, roster.map((p) => p.id));
    room.session = new MatchSession(matchId, room.map, this.repo, this.send, now, roster, room.mission, this.progress);
    room.status = 'live';
    this.broadcastState(room);
    const s = room.session;
    s.broadcast({
      t: 'match_start',
      matchId,
      map: room.map.name,
      seed: matchId,
      players: roster.map((p) => ({ id: p.id, username: p.username, pos: [p.x, p.y, p.z] as [number, number, number], yaw: p.yaw })),
      enemies: s.enemies.map((e) => ({ id: e.id, pos: [e.x, e.y, e.z] as [number, number, number], yaw: e.yaw })),
      hostage: { pos: [room.map.hostage.pos[0], room.map.hostage.pos[1], room.map.hostage.pos[2]] as [number, number, number], yaw: room.map.hostage.yaw },
      serverTime: now,
      ...(s.missionStart() ? { mission: s.missionStart()! } : {}),
    });
  }

  lobbyInfo(): LobbyInfo[] {
    return [...this.rooms.values()].map((r) => ({
      room_code: r.code,
      map_name: r.map.name,
      status: r.status,
      player_count: r.players.size,
      max_players: CONFIG.maxPlayers,
      host_name: r.players.get(r.hostId)?.username ?? '',
      ...(r.mission ? { mission: r.mission.id } : {}),
    }));
  }

  broadcastState(room: Room): void {
    const players: LobbyPlayer[] = [...room.players.values()].map((p) => ({
      id: p.id,
      username: p.username,
      ready: p.ready,
      kills: p.kills,
      deaths: p.deaths,
    }));
    const msg: ServerMsg = {
      t: 'lobby_state',
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      map: room.map.name,
      countdown: room.status === 'countdown' ? Math.max(0, Math.ceil((room.countdownEndsAt - Date.now()) / 1000)) : 0,
      players,
      mission: room.mission ? room.mission.id : null,
    };
    for (const p of room.players.values()) this.send(p.id, msg);
  }
}
