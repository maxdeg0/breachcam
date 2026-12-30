// One running match: authoritative player/enemy/hostage state, tick + snapshot loops,
// hit resolution and DB persistence. Owned by a lobby room.
import {
  ENEMY_STATE as S,
  F_CROUCH,
  F_DEAD,
  F_RELOADING,
  F_SPRINT,
  HOSTAGE,
  MATCH_TIME_LIMIT_MS,
  OUTRO_MS,
  PLAYER,
  WEAPON,
} from '../../shared/constants.js';
import { HIT_HEAD, HIT_TORSO, groundAt, raycastBoxes, rayHumanoid, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import type { MapDef } from '../../shared/map.js';
import { clamp, dist2D, wrapAngle, type Vec3 } from '../../shared/math.js';
import { DEFAULT_TUNING, missionRank, type AiTuning, type MissionDef, type MissionEnd, type MissionPlayerEnd, type MissionStart } from '../../shared/missions.js';
import { HOSTAGE_CODE, type ClientMsg, type HostageState, type ServerMsg, type Standing } from '../../shared/protocol.js';
import { CONFIG } from '../config.js';
import type { ProgressRepo } from '../db/progressRepo.js';
import type { FinalRow, Repo } from '../db/repo.js';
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
  /** Campaign mission runtime (null in ordinary matches). */
  readonly mission: MissionRuntime | null;
  phase: 'live' | 'outro' | 'done' = 'live';
  result: 'success' | 'failed' | null = null;
  private outroEndsAt = 0;
  private snapSeq = 0;

  constructor(
    readonly matchId: number,
    readonly map: MapDef,
    private readonly repo: Repo,
    private readonly send: SendFn,
    readonly startedAt: number,
    roster: PlayerState[],
    mission: MissionDef | null = null,
    private readonly progress: ProgressRepo | null = null,
  ) {
    this.nav = new Nav(map);
    this.ai = mission ? mission.tuning : DEFAULT_TUNING;
    this.mission = mission ? createMissionRuntime(mission, 0) : null;
    let i = 0;
    for (const p of roster) {
      const sp = map.spawns[i % map.spawns.length]!;
      Object.assign(p, {
        spawnIndex: i,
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
      this.players.set(p.id, p);
      i++;
    }
    const posts = mission ? missionPosts(this.nav, map, mission.enemyCount, matchId) : map.enemies.slice(0, Math.min(map.enemies.length, 3 + roster.length));
    for (let e = 0; e < posts.length; e++) {
      const enemy = makeEnemy(e + 1, posts[e]!, this.ai.hp, startedAt, e);
      enemy.mag = this.ai.magSize;
      this.enemies.push(enemy);
    }
    if (this.mission) this.mission.hostilesTotal = this.enemies.length;
    this.hostage = { state: 'held', by: null, progress: 0, x: map.hostage.pos[0], y: map.hostage.pos[1], z: map.hostage.pos[2], yaw: map.hostage.yaw };
  }

  broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) if (p.connected) this.send(p.id, msg);
  }

  // ------------------------------------------------------------------ client messages
  handleState(p: PlayerState, m: Extract<ClientMsg, { t: 'state' }>, now: number): void {
    if (p.dead || this.phase !== 'live') return;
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
    p.shotsFired++;

    let o: Vec3 = [m.o[0], m.o[1], m.o[2]];
    if (Math.hypot(o[0] - p.x, o[2] - p.z) > PLAYER.originTolerance || o[1] - p.y < 0.2 || o[1] - p.y > 2.2) {
      o = [p.x, p.y + (p.flags & F_CROUCH ? PLAYER.crouchEye : PLAYER.eye), p.z];
    }
    const d: Vec3 = [m.d[0] / len, m.d[1] / len, m.d[2] / len];
    const world = raycastBoxes(o, d, this.map.colliders, 120);
    let bestT = world ? world.t : 120;
    let victim: Enemy | null = null;
    let zone = -1;
    for (const e of this.enemies) {
      if (e.state === S.DEAD) continue;
      const h = rayHumanoid(o, d, e.x, e.y, e.z, e.yaw, bestT);
      if (h) {
        bestT = h.t;
        victim = e;
        zone = h.zone;
      }
    }
    const point: Vec3 = [r3(o[0] + d[0] * bestT), r3(o[1] + d[1] * bestT), r3(o[2] + d[2] * bestT)];
    let hit: Extract<ServerMsg, { t: 'shot' }>['hit'];
    let kill = false;
    if (victim) {
      p.shotsHit++;
      const dmg = zone === HIT_HEAD ? WEAPON.dmgHead : zone === HIT_TORSO ? WEAPON.dmgTorso : WEAPON.dmgLegs;
      victim.hp -= dmg;
      hit = { k: 'enemy', p: point, eid: victim.id };
      if (victim.hp <= 0) {
        kill = true;
        victim.hp = 0;
        victim.state = S.DEAD;
        p.kills++;
        this.repo.addKill(this.matchId, p.id);
      } else {
        alertEnemy(this, victim, p.x, p.y, p.z, now);
      }
    } else {
      hit = world ? { k: 'world', p: point } : { k: 'none' };
    }
    this.broadcast({ t: 'shot', by: p.id, id: m.id, o: [r3(o[0]), r3(o[1]), r3(o[2])], d: [r3(d[0]), r3(d[1]), r3(d[2])], hit, kill });
    if (kill && victim) {
      this.broadcast({ t: 'kill', killer: p.id, victim: victim.id, victimKind: 'enemy', headshot: zone === HIT_HEAD });
    }
    hearNoise(this, p.x, p.y, p.z, this.ai.hearRange, now); // the shot carries: unaware hostiles come looking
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

  damagePlayer(p: PlayerState, amount: number, fromEnemyId: number | null, from: Vec3): void {
    if (this.phase !== 'live' || p.dead) return;
    const dmg = Math.max(0, Math.round(amount * CONFIG.enemyDamageScale));
    p.hp = Math.max(0, p.hp - dmg);
    p.damageTaken += dmg;
    const dx = from[0] - p.x;
    const dz = from[2] - p.z;
    const len = Math.hypot(dx, dz) || 1;
    this.broadcast({ t: 'damage', target: p.id, from: fromEnemyId, amount: dmg, hp: p.hp, dir: [r3(dx / len), 0, r3(dz / len)] });
    if (p.hp > 0) return;
    p.dead = true;
    p.respawnAt = Date.now() + PLAYER.respawnMs;
    p.reloadEndsAt = 0;
    p.flags &= ~F_RELOADING;
    p.deaths++;
    this.repo.addDeath(this.matchId, p.id);
    this.broadcast({ t: 'kill', killer: fromEnemyId ?? 0, victim: p.id, victimKind: 'player', headshot: false });
    this.broadcast({ t: 'player_event', id: p.id, ev: 'down' });
  }

  // ------------------------------------------------------------------ simulation
  tick(now: number): void {
    if (this.phase === 'done') return;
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
          if (!this.mission) {
            if (now >= p.respawnAt) this.respawn(p);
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
      if (this.mission) tickMission(this, now, dt);
      if (this.phase === 'live') {
        if (total > 0 && alive === 0) {
          if (this.mission) this.mission.reason = 'kia';
          this.beginOutro('failed', now);
        } else if (!this.mission && now - this.startedAt > MATCH_TIME_LIMIT_MS) this.beginOutro('failed', now);
      }
    } else if (now >= this.outroEndsAt) {
      this.finish(now);
    }
  }

  private respawn(p: PlayerState): void {
    const sp = this.map.spawns[p.spawnIndex % this.map.spawns.length]!;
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
    this.broadcast({ t: 'player_event', id: p.id, ev: 'respawn', pos: [sp.pos[0], sp.pos[1], sp.pos[2]] });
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
    let mvp: PlayerState | null = null;
    if (result === 'success') {
      const score = (p: PlayerState): number => p.kills * 1000 + (p.rescued ? 500 : 0) + (p.shotsFired > 0 ? p.shotsHit / p.shotsFired : 0);
      mvp = all.reduce((a, b) => (score(b) > score(a) ? b : a), all[0]!);
    }
    const winnerName = mvp ? mvp.username : 'HOSTILES';
    const rows: FinalRow[] = all.map((p) => ({
      playerId: p.id,
      kills: p.kills,
      deaths: p.deaths,
      shotsFired: p.shotsFired,
      shotsHit: p.shotsHit,
      rescued: p.rescued,
      won: mvp?.id === p.id,
    }));
    this.repo.finalizeMatch(this.matchId, winnerName, rows);
    const missionEnd = this.mission ? this.finishMission(now, all) : undefined;
    const standings: Standing[] = rows
      .map((r, i) => ({
        username: all[i]!.username,
        kills: r.kills,
        deaths: r.deaths,
        shotsFired: r.shotsFired,
        shotsHit: r.shotsHit,
        accuracy: r.shotsFired > 0 ? r.shotsHit / r.shotsFired : 0,
        rescuedHostage: r.rescued,
      }))
      .sort((a, b) => b.kills - a.kills || Number(b.rescuedHostage) - Number(a.rescuedHostage));
    this.broadcast({
      t: 'match_end',
      matchId: this.matchId,
      result,
      winnerName,
      duration: Math.round((now - this.startedAt) / 1000),
      standings,
      ...(missionEnd ? { mission: missionEnd } : {}),
    });
    this.phase = 'done';
  }

  /** Campaign bookkeeping: rank, XP and unlocks are awarded here, once per match and operator. */
  private finishMission(now: number, all: PlayerState[]): MissionEnd {
    const m = this.mission!;
    const def = m.def;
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
      extraction: this.map.extraction,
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
      ps.push([p.id, r3(p.x), r3(p.y), r3(p.z), r3(p.yaw), r3(p.pitch), p.flags | (p.dead ? F_DEAD : 0), p.hp]);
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
      });
    }
  }
}
