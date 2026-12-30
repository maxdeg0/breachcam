// Lobbies (rooms) and the match lifecycle: lobby → countdown → live → ended → lobby.
//
// A room has a mode. `classic` rooms behave exactly like the original slice (campaign missions included).
// `tdm` and `coop` rooms are always full: AI operators fill every slot a human has not taken, a human who
// joins takes over a bot's slot (in the lobby and in a running match), and a bot takes over for a human
// who leaves a running match. The room roster is pushed to everybody whenever anything changes.
import { COOP, COUNTDOWN_MS, RESULTS_HOLD_MS, ROOM_CODE_ALPHABET, ROOM_CODE_LEN, TEAM_BLUE, TEAM_RED, TDM } from '../../shared/constants.js';
import { DEFAULT_MAP, isMapId, MAPS, type MapDef } from '../../shared/map.js';
import { getMission, isUnlocked, type MissionDef } from '../../shared/missions.js';
import type { LobbyInfo, LobbyPlayer, RoomMode, RoomStatus, ServerMsg } from '../../shared/protocol.js';
import { CONFIG } from '../config.js';
import type { ProgressRepo } from '../db/progressRepo.js';
import type { Repo } from '../db/repo.js';
import { botName } from '../sim/botAI.js';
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
  mode: RoomMode;
  /** AI operators that fill the slots no human has taken. */
  bots: { username: string; team: number }[];
  /** Ids handed to bots created during a match (negative, decreasing). */
  nextBotId: number;
}

export type JoinError = 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'ROOM_LOCKED' | 'ROOM_CLOSED';

export class LobbyManager {
  readonly rooms = new Map<string, Room>();
  /** Something a room list would show changed (rooms, players, statuses). */
  onChange: () => void = () => {};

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
  create(host: PlayerState, mapName?: string, code?: string, mission: MissionDef | null = null, mode: RoomMode = 'classic'): Room {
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
      mode: mission ? 'classic' : mode,
      bots: [],
      nextBotId: -1,
    };
    host.roomCode = room.code;
    host.team = TEAM_BLUE;
    this.rooms.set(room.code, room);
    this.fillBots(room);
    this.broadcastState(room);
    this.onChange();
    return room;
  }

  /** Humans on a team. */
  private humansOn(room: Room, team: number): number {
    let n = 0;
    for (const p of room.players.values()) if (p.team === team) n++;
    return n;
  }

  /** The team a joining human takes: the one with fewer humans (Red on a tie, so two humans end up opposed). */
  private pickTeam(room: Room): number {
    if (room.mode !== 'tdm') return TEAM_BLUE;
    const blue = this.humansOn(room, TEAM_BLUE);
    const red = this.humansOn(room, TEAM_RED);
    return blue < red ? TEAM_BLUE : TEAM_RED;
  }

  private usedNames(room: Room): Set<string> {
    const used = new Set<string>();
    for (const p of room.players.values()) used.add(p.username.toUpperCase());
    for (const b of room.bots) used.add(b.username.replace(/^\[BOT\] /, ''));
    return used;
  }

  /** Top every team up with bots: one bot per slot no human holds (existing bots are kept). */
  private fillBots(room: Room): void {
    if (room.mode === 'classic') {
      room.bots = [];
      return;
    }
    const used = this.usedNames(room);
    const next: { username: string; team: number }[] = [];
    const teams = room.mode === 'tdm' ? [TEAM_BLUE, TEAM_RED] : [TEAM_BLUE];
    const size = room.mode === 'tdm' ? TDM.teamSize : COOP.squadSize;
    for (const team of teams) {
      const want = Math.max(0, size - this.humansOn(room, team));
      const keep = room.bots.filter((b) => b.team === team).slice(0, want);
      while (keep.length < want) {
        const name = botName(used);
        used.add(name.replace(/^\[BOT\] /, ''));
        keep.push({ username: name, team });
      }
      next.push(...keep);
    }
    room.bots = next;
  }

  /** True when a human may still take a slot in a match that is already running. */
  private canJoinMatch(room: Room): boolean {
    if (room.mission || room.mode === 'classic') return false;
    if (room.status === 'countdown') return true;
    return room.status === 'live' && (room.session?.joinable ?? false);
  }

  private joinable(room: Room): boolean {
    return room.players.size < CONFIG.maxPlayers && (room.status === 'lobby' || this.canJoinMatch(room));
  }

  join(p: PlayerState, code: string): JoinError | null {
    const room = this.rooms.get(code);
    if (!room) return 'ROOM_NOT_FOUND';
    if (room.players.size >= CONFIG.maxPlayers) return 'ROOM_FULL';
    if (room.status !== 'lobby' && !this.canJoinMatch(room)) return room.status === 'ended' ? 'ROOM_CLOSED' : 'ROOM_LOCKED';
    const team = this.pickTeam(room);
    room.players.set(p.id, p);
    p.roomCode = room.code;
    p.team = team;
    if (room.status === 'lobby' || !room.session) this.fillBots(room);
    else {
      // joining a match in progress: the human takes over a bot's slot, then gets the match state
      room.session.addHuman(p, team);
      room.bots = room.session.botSlots();
    }
    this.broadcastState(room);
    if (room.session) this.send(p.id, room.session.matchStartMsg(Date.now()));
    this.onChange();
    return null;
  }

  /**
   * Quick match: the best compatible room (same mode, the requested map when one is given, room for one
   * more human) or a new room when there is none. Rooms that are already playing are open too.
   */
  quickJoin(p: PlayerState, mapName?: string, mode: RoomMode = 'classic'): Room {
    const want = isMapId(mapName) ? mapName : null;
    let best: Room | null = null;
    let bestScore = -Infinity;
    for (const room of this.rooms.values()) {
      if (room.mission || room.mode !== mode || !this.joinable(room)) continue;
      if (want !== null && room.map.name !== want) continue;
      // rooms waiting in the lobby first, then the busiest ones
      const score = (room.status === 'lobby' ? 100 : 0) + room.players.size * 10;
      if (score > bestScore) {
        bestScore = score;
        best = room;
      }
    }
    if (best) {
      this.join(p, best.code);
      return best;
    }
    return this.create(p, want ?? undefined, undefined, null, mode);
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
    this.onChange();
    return null;
  }

  /** Host switches the room between the bot-filled modes while it is still in the lobby. */
  setMode(p: PlayerState, mode: RoomMode): 'NOT_IN_ROOM' | 'NOT_HOST' | 'ROOM_LOCKED' | 'BAD_MODE' | null {
    const room = this.roomOf(p);
    if (!room) return 'NOT_IN_ROOM';
    if (room.hostId !== p.id) return 'NOT_HOST';
    if (room.status !== 'lobby' || room.mission) return 'ROOM_LOCKED';
    if (mode !== 'tdm' && mode !== 'coop') return 'BAD_MODE';
    if (room.mode === mode) return null;
    room.mode = mode;
    // teams are dealt again: first human Blue, second Red, ...
    let i = 0;
    for (const h of room.players.values()) h.team = mode === 'tdm' && i++ % 2 === 1 ? TEAM_RED : TEAM_BLUE;
    this.fillBots(room);
    this.broadcastState(room);
    this.onChange();
    return null;
  }

  leave(p: PlayerState): void {
    const room = this.roomOf(p);
    p.roomCode = null;
    if (!room) return;
    room.players.delete(p.id);
    room.returned.delete(p.id);
    if (room.players.size === 0) {
      room.session?.abort();
      this.rooms.delete(room.code);
      this.onChange();
      return;
    }
    // hosting passes to the next human in the room
    if (room.hostId === p.id) room.hostId = room.players.keys().next().value as number;
    if (room.mode === 'classic') {
      const sp = room.session?.players.get(p.id);
      if (sp) sp.connected = false; // classic / campaign: the slot simply goes empty
    } else if (room.status === 'live' && room.session?.joinable) {
      // a bot takes over the slot of a human who left a running match
      room.session.removeHuman(p);
      room.bots = room.session.botSlots();
    } else if (room.status === 'lobby' || room.status === 'countdown') {
      this.fillBots(room);
    }
    this.broadcastState(room);
    this.onChange();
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
    this.onChange();
    return null;
  }

  /** Host asks for another round: skips the results hold and goes straight into the countdown. */
  rematch(p: PlayerState): 'NOT_IN_ROOM' | 'NOT_HOST' | 'ROOM_LOCKED' | null {
    const room = this.roomOf(p);
    if (!room) return 'NOT_IN_ROOM';
    if (room.hostId !== p.id) return 'NOT_HOST';
    // A host can hit REMATCH in the same tick the round ended, before the tick has flipped the status.
    this.markEnded(room, Date.now());
    if (room.status === 'ended') this.resetRoom(room);
    return this.start(p);
  }

  /** Flip the room to 'ended' as soon as the session is done (also called from the tick). */
  private markEnded(room: Room, now: number): void {
    if (room.status !== 'live' || room.session?.phase !== 'done') return;
    room.status = 'ended';
    room.endedAt = now;
    this.broadcastState(room);
    this.onChange();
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

  private resetRoom(room: Room): void {
    room.session = null;
    room.status = 'lobby';
    room.mission = null;
    room.returned.clear();
    for (const p of room.players.values()) {
      p.ready = false;
      p.kills = 0;
      p.deaths = 0;
    }
    this.fillBots(room);
    this.broadcastState(room);
    this.onChange();
  }

  private tryReset(room: Room): void {
    if (room.status !== 'ended') return;
    const everyone = [...room.players.keys()].every((id) => room.returned.has(id));
    if (!everyone && Date.now() - room.endedAt < RESULTS_HOLD_MS) return;
    this.resetRoom(room);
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
    const matchId = this.repo.startMatch(room.code, room.map.name, roster.map((p) => p.id), room.mission ? 'campaign' : room.mode);
    room.session = new MatchSession(matchId, room.map, this.repo, this.send, now, roster, room.mission, this.progress, {
      mode: room.mode,
      bots: room.bots,
      nextBotId: () => room.nextBotId--,
      killLimit: CONFIG.tdmKillLimit,
    });
    room.status = 'live';
    this.broadcastState(room);
    room.session.broadcast(room.session.matchStartMsg(now));
    this.onChange();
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
      mode: r.mission ? 'campaign' : r.mode,
      humans: r.players.size,
      bots: r.session && r.status === 'live' ? r.session.botSlots().length : r.bots.length,
      joinable: this.joinable(r),
    }));
  }

  broadcastState(room: Room): void {
    const players: LobbyPlayer[] = [...room.players.values()].map((p) => ({
      id: p.id,
      username: p.username,
      ready: p.ready,
      kills: p.kills,
      deaths: p.deaths,
      team: p.team,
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
      mode: room.mode,
      bots: room.bots.map((b, i) => ({ id: -(i + 1), username: b.username, team: b.team })),
    };
    for (const p of room.players.values()) this.send(p.id, msg);
  }
}
