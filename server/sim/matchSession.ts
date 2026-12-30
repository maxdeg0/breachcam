// One running match: authoritative player/enemy/hostage state, tick + snapshot loops,
// hit resolution and DB persistence. Owned by a lobby room.
//
// Modes (`mode`):
//   classic  the original slice: humans against the map's hostiles, rescue the hostage (campaign missions too)
//   tdm      two teams of humans + bots, first to the kill limit or the best score when the clock runs out
//   coop     humans + allied bots against hostiles: clear, rescue the hostage, escort to extraction
// Humans can take a bot's slot while a tdm / coop match is running, and a bot backfills for a human who leaves.
import {
  BOT,
  ENEMY_STATE as S,
  F_CROUCH,
  F_DEAD,
  F_RELOADING,
  F_SPRINT,
  HOSTAGE,
  MATCH_TIME_LIMIT_MS,
  OUTRO_MS,
  PLAYER,
  TEAM_BLUE,
  TEAM_NAMES,
  TEAM_RED,
  TDM,
  WEAPON,
} from '../../shared/constants.js';
import { HIT_HEAD, HIT_TORSO, groundAt, raycastBoxes, rayHumanoid, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import type { MapDef } from '../../shared/map.js';
import { clamp, dist2D, wrapAngle, type Vec3 } from '../../shared/math.js';
import { coopMission, DEFAULT_TUNING, missionRank, type AiTuning, type MissionDef, type MissionEnd, type MissionPlayerEnd, type MissionStart } from '../../shared/missions.js';
import { HOSTAGE_CODE, type ClientMsg, type HostageState, type RoomMode, type RosterEntry, type ServerMsg, type Standing } from '../../shared/protocol.js';
import { CONFIG } from '../config.js';
import type { ProgressRepo } from '../db/progressRepo.js';
import type { FinalRow, Repo } from '../db/repo.js';
import { botName, makeBrain, resetBrain, teamSpawns, tickBot, type BotBrain, type Spawn } from './botAI.js';
import { alertEnemy, hearNoise, makeEnemy, tickEnemy } from './enemyAI.js';
import { advanceStage, createMissionRuntime, missionPosts, missionState, tickMission, type MissionRuntime } from './missionDirector.js';
import { Nav } from './nav.js';

export interface PlayerState {
  id: number;
  username: string;
  roomCode: string | null;
  ready: boolean;
  connected: boolean;
  spawnIndex: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  flags: number;
  hp: number;
  dead: boolean;
  respawnAt: number;
  ammo: number;
  reserve: number;
  reloadEndsAt: number;
  reloadFillAt: number;
  reloadFilled: boolean;
  lastShotAt: number;
  lastFireId: number;
  lastStateAt: number;
  kills: number;
  deaths: number;
  shotsFired: number;
  shotsHit: number;
  rescued: boolean;
  /** Damage taken in the current match (drives the mission rank). */
  damageTaken: number;
  /** Team index (TEAM_BLUE / TEAM_RED). Everyone is on Blue in classic and co-op. */
  team: number;
  /** AI operator: a negative id, never written to the database. */
  bot: boolean;
}

export interface SessionOptions {
  mode?: RoomMode;
  /** AI operators to spawn, by callsign and team. */
  bots?: { username: string; team: number }[];
  /** Ids for bots created mid-match (a human left and has to be replaced). */
  nextBotId?: () => number;
  /** Team deathmatch score limit (default: TDM.killLimit). */
  killLimit?: number;
}

export interface Enemy {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  state: number;
  targetId: number | null;
  seesTarget: boolean;
  hasLastSeen: boolean;
  lastSeenX: number;
  lastSeenY: number;
  lastSeenZ: number;
  path: number[];
  patrol: number[];
  patrolIdx: number;
  waitUntil: number;
  nextThink: number;
  reactionUntil: number;
  nextShotAt: number;
  burstLeft: number;
  alertUntil: number;
  // --- smarter AI (see enemyAI.ts)
  /** Rounds left in the magazine. */
  mag: number;
  reloadUntil: number;
  /** BEHAVIOR.* in enemyAI.ts: 0 none, 1 cover, 2 peek, 3 reposition. */
  behavior: number;
  behaviorUntil: number;
  hasCover: boolean;
  coverX: number;
  coverY: number;
  coverZ: number;
  hasPeek: boolean;
  peekX: number;
  peekY: number;
  peekZ: number;
  peekBursts: number;
  peekMisses: number;
  coverCycles: number;
  spotBursts: number;
  heardAt: number;
  coverRollAt: number;
  stuckSince: number;
  stuckX: number;
  stuckZ: number;
}

export type SendFn = (playerId: number, msg: ServerMsg) => void;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export class MatchSession {
  readonly players = new Map<number, PlayerState>();
  readonly enemies: Enemy[] = [];
  readonly nav: Nav;
  readonly hostage: { state: HostageState; by: number | null; progress: number; x: number; y: number; z: number; yaw: number };
  readonly tickMs = 1000 / CONFIG.tickRate;
  /** Hostile tuning for this match: the mission's, or the legacy slice defaults. */
  readonly ai: AiTuning;
  /** Objective runtime of a campaign mission or of a co-op rescue (null in other matches). */
  readonly mission: MissionRuntime | null;
  readonly mode: RoomMode;
  phase: 'live' | 'outro' | 'done' = 'live';
  result: 'success' | 'failed' | null = null;
  /** Campaign mission this match awards progress for (null in co-op and ordinary matches). */
  readonly campaign: MissionDef | null;
  /** Team scores (team deathmatch). */
  readonly scores: [number, number] = [0, 0];
  winnerTeam: number | null = null;
  /** Extraction points of the objective layer (co-op on a map without its own exfil uses the entry). */
  readonly extraction: Vec3[];
  /** Dead operators come back: everything except a campaign mission. */
  private readonly respawns: boolean;
  private readonly spawns: [Spawn[], Spawn[]];
  private readonly brains = new Map<number, BotBrain>();
  private readonly nextBotId: () => number;
  private readonly killLimit: number;
  /** Humans who left a tdm / coop match: their partial result is still written to the database. */
  private departed: PlayerState[] = [];
  private outroEndsAt = 0;
  private snapSeq = 0;
  /** Time of the last simulation tick: every timer in the match runs on this clock. */
  private lastTick: number;

  constructor(
    readonly matchId: number,
    readonly map: MapDef,
    private readonly repo: Repo,
    private readonly send: SendFn,
    readonly startedAt: number,
    roster: PlayerState[],
    mission: MissionDef | null = null,
    private readonly progress: ProgressRepo | null = null,
    opts: SessionOptions = {},
  ) {
    this.nav = new Nav(map);
    this.lastTick = startedAt;
    this.mode = opts.mode ?? 'classic';
    this.campaign = mission;
    const def = mission ?? (this.mode === 'coop' ? coopMission(map.name) : null);
    this.ai = def ? def.tuning : DEFAULT_TUNING;
    this.mission = def ? createMissionRuntime(def, 0) : null;
    this.respawns = this.mode !== 'classic' || !mission;
    this.spawns = [teamSpawns(map, TEAM_BLUE), teamSpawns(map, TEAM_RED)];
    this.nextBotId = opts.nextBotId ?? (() => -(this.brains.size + 1));
    this.killLimit = opts.killLimit ?? CONFIG.tdmKillLimit;
    this.extraction = map.extraction.length ? map.extraction : [map.spawns[0]!.pos];
    const perTeam = [0, 0];
    for (const p of roster) {
      const team = this.mode === 'tdm' ? p.team : TEAM_BLUE;
      const sp = this.spawns[team]![perTeam[team]! % this.spawns[team]!.length]!;
      perTeam[team]!++;
      this.resetPlayer(p, team, perTeam[team]! - 1, sp);
      this.players.set(p.id, p);
    }
    for (const slot of opts.bots ?? []) {
      const team = this.mode === 'tdm' ? slot.team : TEAM_BLUE;
      const sp = this.spawns[team]![perTeam[team]! % this.spawns[team]!.length]!;
      perTeam[team]!++;
      const bot = this.makeBot(slot.username, team, perTeam[team]! - 1, sp, startedAt);
      this.players.set(bot.id, bot);
    }
    // team deathmatch has no hostiles: the other team is the enemy
    const posts = this.mode === 'tdm' ? [] : def ? missionPosts(this.nav, map, def.enemyCount, matchId) : map.enemies.slice(0, Math.min(map.enemies.length, 3 + roster.length));
    for (let e = 0; e < posts.length; e++) {
      const enemy = makeEnemy(e + 1, posts[e]!, this.ai.hp, startedAt, e);
      enemy.mag = this.ai.magSize;
      this.enemies.push(enemy);
    }
    if (this.mission) this.mission.hostilesTotal = this.enemies.length;
    this.hostage = { state: 'held', by: null, progress: 0, x: map.hostage.pos[0], y: map.hostage.pos[1], z: map.hostage.pos[2], yaw: map.hostage.yaw };
  }

  private resetPlayer(p: PlayerState, team: number, spawnIndex: number, sp: Spawn): void {
    Object.assign(p, {
      team,
      spawnIndex,
      x: sp.pos[0],
      y: sp.pos[1],
      z: sp.pos[2],
      yaw: sp.yaw,
      pitch: 0,
      flags: 0,
      hp: PLAYER.maxHp,
      dead: false,
      respawnAt: 0,
      ammo: WEAPON.mag,
      reserve: WEAPON.reserve,
      reloadEndsAt: 0,
      reloadFillAt: 0,
      reloadFilled: false,
      lastShotAt: 0,
      lastFireId: 0,
      lastStateAt: 0,
      kills: 0,
      deaths: 0,
      shotsFired: 0,
      shotsHit: 0,
      rescued: false,
      damageTaken: 0,
    });
  }

  private makeBot(username: string, team: number, spawnIndex: number, sp: Spawn, now: number): PlayerState {
    const bot: PlayerState = {
      id: this.nextBotId(),
      username,
      roomCode: null,
      ready: true,
      connected: true,
      spawnIndex,
      x: sp.pos[0],
      y: sp.pos[1],
      z: sp.pos[2],
      yaw: sp.yaw,
      pitch: 0,
      flags: 0,
      hp: PLAYER.maxHp,
      dead: false,
      respawnAt: 0,
      ammo: WEAPON.mag,
      reserve: WEAPON.reserve,
      reloadEndsAt: 0,
      reloadFillAt: 0,
      reloadFilled: false,
      lastShotAt: 0,
      lastFireId: 0,
      lastStateAt: 0,
      kills: 0,
      deaths: 0,
      shotsFired: 0,
      shotsHit: 0,
      rescued: false,
      damageTaken: 0,
      team,
      bot: true,
    };
    this.brains.set(bot.id, makeBrain(bot, now));
    return bot;
  }

  broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) if (p.connected && !p.bot) this.send(p.id, msg);
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].filter((p) => p.connected).map((p) => ({ id: p.id, username: p.username, team: p.team, bot: p.bot }));
  }

  /** The bots currently in the match (the room keeps its lobby roster in sync with this). */
  botSlots(): { username: string; team: number }[] {
    return [...this.players.values()].filter((p) => p.bot).map((p) => ({ username: p.username, team: p.team }));
  }

  /** True while a human can still take a slot (the match is running, not in its outro). */
  get joinable(): boolean {
    return this.phase === 'live' && this.mode !== 'classic';
  }

  private broadcastRoster(): void {
    this.broadcast({ t: 'roster', players: this.roster() });
  }

  /** What a client is told when it enters the match (also used for a player who joins one in progress). */
  matchStartMsg(now: number): Extract<ServerMsg, { t: 'match_start' }> {
    return {
      t: 'match_start',
      matchId: this.matchId,
      map: this.map.name,
      seed: this.matchId,
      players: [...this.players.values()].filter((p) => p.connected).map((p) => ({ id: p.id, username: p.username, pos: [p.x, p.y, p.z] as Vec3, yaw: p.yaw, team: p.team, bot: p.bot })),
      enemies: this.enemies.map((e) => ({ id: e.id, pos: [e.x, e.y, e.z] as Vec3, yaw: e.yaw })),
      ...(this.mode === 'tdm' ? {} : { hostage: { pos: [this.hostage.x, this.hostage.y, this.hostage.z] as Vec3, yaw: this.hostage.yaw } }),
      serverTime: now,
      ...(this.missionStart() ? { mission: this.missionStart()! } : {}),
    };
  }

  /**
   * A human takes over a bot's slot on `team` mid-match (the bot is removed). The human starts where the
   * bot stood, alive, with a fresh magazine.
   */
  addHuman(p: PlayerState, team: number): void {
    const bot = [...this.players.values()].find((q) => q.bot && q.team === team);
    const sp = bot ? { pos: [bot.x, bot.y, bot.z] as Vec3, yaw: bot.yaw } : this.spawns[team]![0]!;
    const spawnIndex = bot ? bot.spawnIndex : 0;
    if (bot) {
      this.players.delete(bot.id);
      this.brains.delete(bot.id);
    }
    this.resetPlayer(p, team, spawnIndex, sp);
    p.connected = true;
    this.players.set(p.id, p);
    this.departed = this.departed.filter((d) => d.id !== p.id); // back in the same match: one result, not two
    this.repo.addMatchPlayer(this.matchId, p.id, team);
    this.broadcast({ t: 'player_event', id: p.id, ev: 'joined' });
    this.broadcastRoster();
  }

  /** A human left a running tdm / coop match: a bot takes over the slot where they stood. */
  removeHuman(p: PlayerState): void {
    if (!this.players.has(p.id)) return;
    this.players.delete(p.id);
    this.departed.push(p);
    const size = this.mode === 'tdm' ? TDM.teamSize : [...this.players.values()].filter((q) => q.team === p.team).length + 1;
    const onTeam = [...this.players.values()].filter((q) => q.team === p.team).length;
    if (onTeam < size) {
      const used = new Set([...this.players.values()].map((q) => q.username.replace(/^\[BOT\] /, '')));
      const bot = this.makeBot(botName(used), p.team, p.spawnIndex, { pos: [p.x, p.y, p.z], yaw: p.yaw }, this.lastTick);
      this.players.set(bot.id, bot);
    }
    this.broadcast({ t: 'player_event', id: p.id, ev: 'left' });
    this.broadcastRoster();
  }

  // ------------------------------------------------------------------ client messages
  handleState(p: PlayerState, m: Extract<ClientMsg, { t: 'state' }>, now: number): void {
    if (p.dead || p.bot || this.phase !== 'live') return;
    const dt = clamp((now - p.lastStateAt) / 1000, 0.02, 0.5);
    const claimed = { x: clamp(m.p[0], this.map.bounds.minX, this.map.bounds.maxX), z: clamp(m.p[2], this.map.bounds.minZ, this.map.bounds.maxZ) };
    let y = clamp(m.p[1], 0, 40);
    const moving = p.lastStateAt > 0; // the very first state only places the operator on its spawn
    const fromX = p.x;
    const fromZ = p.z;
    if (moving) {
      const max = p.flags & F_CROUCH ? PLAYER.crouch : p.flags & F_SPRINT ? PLAYER.sprint : PLAYER.walk;
      const dx = claimed.x - p.x;
      const dz = claimed.z - p.z;
      const d = Math.hypot(dx, dz);
      const allowed = max * dt * 1.35 + 0.25;
      if (d > allowed) {
        claimed.x = p.x + (dx / d) * allowed;
        claimed.z = p.z + (dz / d) * allowed;
      }
      // vertical: no faster than a sprint up the steepest stairs, no faster than a fall
      y = p.y + clamp(y - p.y, -(14 * dt + 0.3), 5.5 * dt + 0.12);
    }
    // walls on whatever level the operator is on, then the floor/stair tread under the claimed spot.
    // The support is looked up from the higher of the old and the new height, so nobody can sink
    // through the slab they were standing on by claiming a lower y in one step.
    const support = (): number => groundAt(claimed.x, claimed.z, PLAYER.radius * 0.55, Math.max(y, p.y) + STEP_H, this.map.colliders);
    if (y < support()) y = support();
    resolveCircle(claimed, PLAYER.radius, y + STEP_H, y + PLAYER.height, this.map.colliders);
    if (y < support()) y = support();
    if (Math.hypot(claimed.x - m.p[0], claimed.z - m.p[2]) > PLAYER.posTolerance || Math.abs(y - m.p[1]) > 0.4) {
      this.send(p.id, { t: 'correct', p: [claimed.x, r3(y), claimed.z], yaw: p.yaw });
    }
    p.x = claimed.x;
    p.y = y;
    p.z = claimed.z;
    p.yaw = wrapAngle(m.yaw);
    p.pitch = clamp(m.pitch, -1.48, 1.48);
    p.flags = m.f & ~F_DEAD;
    p.lastStateAt = now;
    // footsteps: a sprint carries, a walk only a little, a crouch-walk is silent
    if (moving) {
      const speed = Math.hypot(claimed.x - fromX, claimed.z - fromZ) / dt;
      const radius = p.flags & F_CROUCH ? this.ai.stepCrouch : p.flags & F_SPRINT ? this.ai.stepSprint : this.ai.stepWalk;
      if (speed > 1 && radius > 0) hearNoise(this, p.x, p.y, p.z, radius, now);
    }
  }

  handleFire(p: PlayerState, m: Extract<ClientMsg, { t: 'fire' }>, now: number): void {
    if (this.phase !== 'live' || p.dead || p.reloadEndsAt !== 0) return;
    if (m.id <= p.lastFireId || now - p.lastShotAt < WEAPON.minShotIntervalMs || p.ammo <= 0) return;
    const len = Math.hypot(m.d[0], m.d[1], m.d[2]);
    if (len < 1e-6) return;
    p.lastFireId = m.id;
    p.lastShotAt = now;
    p.ammo--;

    let o: Vec3 = [m.o[0], m.o[1], m.o[2]];
    if (Math.hypot(o[0] - p.x, o[2] - p.z) > PLAYER.originTolerance || o[1] - p.y < 0.2 || o[1] - p.y > 2.2) {
      o = [p.x, p.y + (p.flags & F_CROUCH ? PLAYER.crouchEye : PLAYER.eye), p.z];
    }
    this.fireShot(p, m.id, o, [m.d[0] / len, m.d[1] / len, m.d[2] / len], now);
  }

  /**
   * One hitscan shot from an operator (human or bot): `d` is normalised. Figures of the other side are hit
   * before the first wall; there is no friendly fire. Bots hit operators softer than a human does.
   */
  fireShot(p: PlayerState, id: number, o: Vec3, d: Vec3, now: number): void {
    p.shotsFired++;
    const world = raycastBoxes(o, d, this.map.colliders, 120);
    let bestT = world ? world.t : 120;
    let victimE: Enemy | null = null;
    let victimP: PlayerState | null = null;
    let zone = -1;
    for (const e of this.enemies) {
      if (e.state === S.DEAD) continue;
      const h = rayHumanoid(o, d, e.x, e.y, e.z, e.yaw, bestT);
      if (h) {
        bestT = h.t;
        victimE = e;
        victimP = null;
        zone = h.zone;
      }
    }
    if (this.mode === 'tdm') {
      for (const q of this.players.values()) {
        if (q === p || q.team === p.team || q.dead) continue;
        const h = rayHumanoid(o, d, q.x, q.y, q.z, q.yaw, bestT, q.flags & F_CROUCH ? 0.64 : 1);
        if (h) {
          bestT = h.t;
          victimP = q;
          victimE = null;
          zone = h.zone;
        }
      }
    }
    const point: Vec3 = [r3(o[0] + d[0] * bestT), r3(o[1] + d[1] * bestT), r3(o[2] + d[2] * bestT)];
    let hit: Extract<ServerMsg, { t: 'shot' }>['hit'];
    let kill = false;
    if (victimE) {
      p.shotsHit++;
      const dmg = zone === HIT_HEAD ? WEAPON.dmgHead : zone === HIT_TORSO ? WEAPON.dmgTorso : WEAPON.dmgLegs;
      victimE.hp -= dmg;
      hit = { k: 'enemy', p: point, eid: victimE.id };
      if (victimE.hp <= 0) {
        kill = true;
        victimE.hp = 0;
        victimE.state = S.DEAD;
        this.creditKill(p, now);
      } else {
        alertEnemy(this, victimE, p.x, p.y, p.z, now);
      }
    } else if (victimP) {
      p.shotsHit++;
      const dmg = p.bot ? (zone === HIT_HEAD ? BOT.dmgHead : zone === HIT_TORSO ? BOT.dmgTorso : BOT.dmgLegs) : zone === HIT_HEAD ? WEAPON.dmgHead : zone === HIT_TORSO ? WEAPON.dmgTorso : WEAPON.dmgLegs;
      hit = { k: 'enemy', p: point, eid: victimP.id };
      kill = this.damagePlayer(victimP, dmg, p.id, o, zone === HIT_HEAD, true);
      if (kill) this.creditKill(p, now);
    } else {
      hit = world ? { k: 'world', p: point } : { k: 'none' };
    }
    this.broadcast({ t: 'shot', by: p.id, id, o: [r3(o[0]), r3(o[1]), r3(o[2])], d: [r3(d[0]), r3(d[1]), r3(d[2])], hit, kill });
    if (kill && (victimE || victimP)) {
      this.broadcast({ t: 'kill', killer: p.id, victim: victimE ? victimE.id : victimP!.id, victimKind: victimE ? 'enemy' : 'player', headshot: zone === HIT_HEAD, killerKind: 'player' });
    }
    if (this.enemies.length) hearNoise(this, p.x, p.y, p.z, this.ai.hearRange, now); // the shot carries: unaware hostiles come looking
  }

  /** A kill for the scoreboard (and the team score); only humans are written to the database. */
  private creditKill(p: PlayerState, now: number): void {
    p.kills++;
    if (!p.bot) this.repo.addKill(this.matchId, p.id);
    if (this.mode === 'tdm') {
      this.scores[p.team]!++;
      if (this.scores[p.team]! >= this.killLimit) this.endTdm(now);
    }
  }

  handleReload(p: PlayerState, now: number): void {
    if (this.phase !== 'live' || p.dead || p.reloadEndsAt !== 0 || p.ammo >= WEAPON.mag || p.reserve <= 0) return;
    p.reloadEndsAt = now + WEAPON.reloadMs;
    p.reloadFillAt = now + WEAPON.reloadFillMs;
    p.reloadFilled = false;
    p.flags |= F_RELOADING;
  }

  handleInteract(p: PlayerState): void {
    const h = this.hostage;
    if (this.phase !== 'live' || p.dead || h.state !== 'held') return;
    // missions are sequential: the hostage can only be freed once every hostile is down
    if (this.mission && this.mission.stage !== 1) return;
    if (dist2D(p.x, p.z, h.x, h.z) > HOSTAGE.range || Math.abs(p.y - h.y) > 1.5) return;
    // sight line to the hostage, stopping short of the chair they are tied to
    const len = Math.hypot(h.x - p.x, h.z - p.z);
    const k = Math.max(0, 1 - 0.5 / Math.max(len, 1e-3));
    if (segmentBlocked([p.x, p.y + 1.2, p.z], [p.x + (h.x - p.x) * k, h.y + 0.9, p.z + (h.z - p.z) * k], this.map.colliders)) return;
    h.state = 'securing';
    h.by = p.id;
    h.progress = 0;
    this.broadcast({ t: 'hostage', state: 'securing', progress: 0, by: p.id });
  }

  /**
   * Hurt an operator. `from` is the id of whoever shot (a hostile, a bot or a human). `raw` skips the
   * hostile-damage test knob. Returns true when the hit was lethal.
   */
  damagePlayer(p: PlayerState, amount: number, from: number | null, fromPos: Vec3, headshot = false, raw = false, killerKind: 'enemy' | 'player' = 'player'): boolean {
    if (this.phase !== 'live' || p.dead) return false;
    const dmg = Math.max(0, Math.round(raw ? amount : amount * CONFIG.enemyDamageScale));
    p.hp = Math.max(0, p.hp - dmg);
    p.damageTaken += dmg;
    const dx = fromPos[0] - p.x;
    const dz = fromPos[2] - p.z;
    const len = Math.hypot(dx, dz) || 1;
    this.broadcast({ t: 'damage', target: p.id, from, amount: dmg, hp: p.hp, dir: [r3(dx / len), 0, r3(dz / len)] });
    if (p.hp > 0) return false;
    const now = this.lastTick;
    const respawnMs = p.bot ? BOT.respawnMs : PLAYER.respawnMs;
    p.dead = true;
    p.respawnAt = now + respawnMs;
    p.reloadEndsAt = 0;
    p.flags &= ~F_RELOADING;
    p.deaths++;
    if (!p.bot) this.repo.addDeath(this.matchId, p.id);
    this.broadcast({ t: 'kill', killer: from ?? 0, victim: p.id, victimKind: 'player', headshot, killerKind });
    this.broadcast({ t: 'player_event', id: p.id, ev: 'down', ms: respawnMs });
    return true;
  }

  // ------------------------------------------------------------------ simulation
  tick(now: number): void {
    if (this.phase === 'done') return;
    this.lastTick = now;
    const dt = this.tickMs / 1000;
    if (this.phase === 'live') {
      let alive = 0;
      let total = 0;
      for (const p of this.players.values()) {
        if (!p.connected) continue;
        total++;
        if (p.reloadEndsAt !== 0) {
          if (!p.reloadFilled && now >= p.reloadFillAt) {
            const need = WEAPON.mag - p.ammo;
            const take = Math.min(need, p.reserve);
            p.ammo += take;
            p.reserve -= take;
            p.reloadFilled = true;
          }
          if (now >= p.reloadEndsAt) {
            p.reloadEndsAt = 0;
            p.flags &= ~F_RELOADING;
          }
        }
        if (p.dead) {
          if (this.respawns) {
            if (now >= p.respawnAt) this.respawn(p, now);
            else alive++;
          }
        } else alive++;
      }
      const h = this.hostage;
      if (h.state === 'securing') {
        const r = h.by !== null ? this.players.get(h.by) : undefined;
        if (!r || r.dead || !r.connected || dist2D(r.x, r.z, h.x, h.z) > HOSTAGE.range + 0.4 || Math.abs(r.y - h.y) > 1.5) {
          h.state = 'held';
          h.by = null;
          h.progress = 0;
          this.broadcast({ t: 'hostage', state: 'held', progress: 0, by: null });
        } else {
          h.progress = Math.min(1, h.progress + (dt * 1000) / HOSTAGE.secureMs);
          if (h.progress >= 1) {
            h.state = 'rescued';
            r.rescued = true;
            this.broadcast({ t: 'hostage', state: 'rescued', progress: 1, by: r.id });
            // ordinary matches end here; a mission goes on to the escort
            if (this.mission) advanceStage(this, 2, now);
            else this.beginOutro('success', now);
          }
        }
      }
      for (const e of this.enemies) tickEnemy(this, e, now, dt);
      for (const b of this.brains.values()) tickBot(this, b, now, dt);
      if (this.mission) tickMission(this, now, dt);
      if (this.phase === 'live') {
        if (this.mode === 'tdm') {
          if (now - this.startedAt > TDM.timeLimitMs) this.endTdm(now);
        } else if (total > 0 && alive === 0) {
          if (this.mission) this.mission.reason = 'kia';
          this.beginOutro('failed', now);
        } else if (!this.mission && now - this.startedAt > MATCH_TIME_LIMIT_MS) this.beginOutro('failed', now);
      }
    } else if (now >= this.outroEndsAt) {
      this.finish(now);
    }
  }

  private respawn(p: PlayerState, now: number): void {
    const list = this.spawns[p.team] ?? this.map.spawns;
    let idx = p.spawnIndex % list.length;
    if (this.mode === 'tdm') {
      // team deathmatch: come back at the team spawn that is farthest from the other team
      let best = -1;
      for (let i = 0; i < list.length; i++) {
        const sp = list[i]!.pos;
        let near = Infinity;
        for (const q of this.players.values()) {
          if (q.team === p.team || q.dead) continue;
          near = Math.min(near, Math.hypot(q.x - sp[0], q.z - sp[2]) + Math.abs(q.y - sp[1]) * 3);
        }
        if (near > best) {
          best = near;
          idx = i;
        }
      }
    }
    const sp = list[idx]!;
    p.dead = false;
    p.hp = PLAYER.maxHp;
    p.x = sp.pos[0];
    p.y = sp.pos[1];
    p.z = sp.pos[2];
    p.yaw = sp.yaw;
    p.pitch = 0;
    p.ammo = WEAPON.mag;
    p.reserve = WEAPON.reserve;
    p.lastStateAt = 0;
    p.flags &= ~F_RELOADING;
    const brain = this.brains.get(p.id);
    if (brain) resetBrain(brain, now);
    this.broadcast({ t: 'player_event', id: p.id, ev: 'respawn', pos: [sp.pos[0], sp.pos[1], sp.pos[2]] });
  }

  /** Team deathmatch is over: the higher score wins, a tie is a draw. */
  private endTdm(now: number): void {
    if (this.phase !== 'live') return;
    const [blue, red] = this.scores;
    this.winnerTeam = blue === red ? null : blue > red ? TEAM_BLUE : TEAM_RED;
    this.beginOutro(this.winnerTeam === TEAM_RED ? 'failed' : 'success', now);
  }

  beginOutro(result: 'success' | 'failed', now: number): void {
    if (this.phase !== 'live') return;
    this.phase = 'outro';
    this.result = result;
    if (this.mission) this.broadcast({ t: 'mission', state: missionState(this, this.mission, now) });
    this.outroEndsAt = now + (result === 'success' ? OUTRO_MS : 3000);
  }

  finish(now: number): void {
    if (this.phase === 'done') return;
    const result = this.result ?? 'failed';
    const all = [...this.players.values()];
    const tdm = this.mode === 'tdm';
    const score = (p: PlayerState): number => p.kills * 1000 + (p.rescued ? 500 : 0) + (p.shotsFired > 0 ? p.shotsHit / p.shotsFired : 0);
    let mvp: PlayerState | null = null;
    if (!tdm && result === 'success') {
      const pool = this.mode === 'coop' ? all.filter((p) => !p.bot) : all;
      if (pool.length) mvp = pool.reduce((a, b) => (score(b) > score(a) ? b : a), pool[0]!);
    }
    const winnerName = tdm ? (this.winnerTeam === null ? 'DRAW' : TEAM_NAMES[this.winnerTeam]!) : mvp ? mvp.username : 'HOSTILES';
    const won = (p: PlayerState): boolean => (tdm ? this.winnerTeam !== null && p.team === this.winnerTeam : this.mode === 'coop' ? result === 'success' : mvp?.id === p.id);
    const row = (p: PlayerState): FinalRow => ({
      playerId: p.id,
      kills: p.kills,
      deaths: p.deaths,
      shotsFired: p.shotsFired,
      shotsHit: p.shotsHit,
      rescued: p.rescued,
      won: won(p),
      team: p.team,
    });
    // only real humans are written: bots never touch the players table or the leaderboard
    const rows: FinalRow[] = this.mode === 'classic' ? all.map(row) : [...all.filter((p) => !p.bot), ...this.departed].map(row);
    this.repo.finalizeMatch(this.matchId, winnerName, rows, this.scores);
    const missionEnd = this.campaign ? this.finishMission(now, all) : undefined;
    const standings: Standing[] = all
      .map((p) => ({
        username: p.username,
        kills: p.kills,
        deaths: p.deaths,
        shotsFired: p.shotsFired,
        shotsHit: p.shotsHit,
        accuracy: p.shotsFired > 0 ? p.shotsHit / p.shotsFired : 0,
        rescuedHostage: p.rescued,
        id: p.id,
        team: p.team,
        bot: p.bot,
      }))
      .sort((a, b) => b.kills - a.kills || Number(b.rescuedHostage) - Number(a.rescuedHostage));
    this.broadcast({
      t: 'match_end',
      matchId: this.matchId,
      result,
      winnerName,
      duration: Math.round((now - this.startedAt) / 1000),
      standings,
      mode: this.mode,
      ...(tdm ? { winnerTeam: this.winnerTeam, scores: [this.scores[0], this.scores[1]] } : {}),
      ...(missionEnd ? { mission: missionEnd } : {}),
    });
    this.phase = 'done';
  }

  /** Campaign bookkeeping: rank, XP and unlocks are awarded here, once per match and operator. */
  private finishMission(now: number, all: PlayerState[]): MissionEnd {
    const m = this.mission!;
    const def = this.campaign!;
    const result = this.result ?? 'failed';
    const reason = m.reason ?? (result === 'success' ? 'extracted' : 'kia');
    // whole seconds: the clock the players see, the rank and the stored best time all agree
    const timeMs = Math.round((now - this.startedAt) / 1000) * 1000;
    const players: MissionPlayerEnd[] = all.map((p) => {
      const accuracy = p.shotsFired > 0 ? p.shotsHit / p.shotsFired : 0;
      const rank = result === 'success' ? missionRank(timeMs, def.parMs, accuracy, p.damageTaken) : null;
      const award = this.progress
        ? this.progress.award({ matchId: this.matchId, playerId: p.id, mission: def, result, reason, rank, timeMs, kills: p.kills, accuracy })
        : null;
      return {
        username: p.username,
        kills: p.kills,
        shotsFired: p.shotsFired,
        shotsHit: p.shotsHit,
        accuracy,
        damageTaken: p.damageTaken,
        rank,
        xp: award?.xp ?? 0,
        firstClear: award?.firstClear ?? false,
        unlocked: award?.unlocked ?? null,
        progress: award ? { xp: award.xp, level: award.level, missions: award.missions } : { xp: 0, level: 1, missions: [] },
      };
    });
    return {
      id: def.id,
      level: def.level,
      opName: def.opName,
      result,
      reason,
      duration: Math.round(timeMs / 1000),
      hostilesLeft: this.enemies.reduce((n, e) => n + (e.state === S.DEAD ? 0 : 1), 0),
      players,
    };
  }

  /** What the clients are told about the mission when the match starts. */
  missionStart(): MissionStart | null {
    const def = this.mission?.def;
    if (!def) return null;
    return {
      id: def.id,
      level: def.level,
      opName: def.opName,
      difficulty: def.difficulty,
      objectives: def.objectives.map((o) => o.label),
      timeLimitMs: def.timeLimitMs,
      extractMs: def.extractMs,
      pickups: def.pickups.map((p) => ({ pos: p.pos, heal: p.heal })),
      extraction: this.extraction,
    };
  }

  /** Abort (everyone left): DB row is closed, partial stats are not rolled into career totals. */
  abort(): void {
    if (this.phase === 'done') return;
    this.repo.abortMatch(this.matchId);
    this.phase = 'done';
  }

  snapshot(now: number): void {
    if (this.phase === 'done') return;
    const ps: number[][] = [];
    const es: number[][] = [];
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      ps.push([p.id, r3(p.x), r3(p.y), r3(p.z), r3(p.yaw), r3(p.pitch), p.flags | (p.dead ? F_DEAD : 0), p.hp, p.kills, p.deaths, p.team]);
    }
    for (const e of this.enemies) es.push([e.id, r3(e.x), r3(e.y), r3(e.z), r3(e.yaw), e.state, e.hp]);
    const h = this.hostage;
    const hrow = [HOSTAGE_CODE[h.state], r3(h.progress), h.by ?? -1, h.x, h.y, h.z];
    const n = ++this.snapSeq;
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      this.send(p.id, {
        t: 'snapshot',
        n,
        ts: now,
        ps,
        es,
        h: hrow,
        me: { hp: p.hp, ammo: p.ammo, reserve: p.reserve, reload: p.reloadEndsAt ? Math.max(0, (p.reloadEndsAt - now) / 1000) : 0 },
        ...(this.mode === 'tdm' ? { sc: [this.scores[0], this.scores[1]] as [number, number] } : {}),
        ...(this.campaign ? {} : { tl: Math.max(0, Math.round((this.mode === 'tdm' ? TDM.timeLimitMs : MATCH_TIME_LIMIT_MS) - (now - this.startedAt))) }),
      });
    }
  }
}
