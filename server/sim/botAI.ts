// AI operators ("bots") that fill the empty slots of a multiplayer room. A bot is a normal
// PlayerState with a negative id: it is rendered, shot at, killed and respawned exactly like a human,
// only its inputs come from here instead of from a WebSocket.
//
//   think (5×/s)  perception (line of sight to the other team / to hostiles) + goal selection
//   tick  (30 Hz) movement along the nav graph with real collision, aiming, bursts, cover
//
// Team deathmatch: hunt the other team, fight, run for cover when hurt or reloading.
// Co-op: follow the humans' push (leashed), clear hostiles, then hold by the hostage / escort.
import { BOT, BOT_NAMES, ENEMY_STATE as S, F_ADS, F_CROUCH, F_RELOADING, F_SPRINT, PLAYER, TEAM_BLUE, TDM } from '../../shared/constants.js';
import { groundAt, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import type { MapDef } from '../../shared/map.js';
import { clamp, dirFromYawPitch, dist2D, lerpAngle, yawPitchTo, type Vec3 } from '../../shared/math.js';
import type { Enemy, MatchSession, PlayerState } from './matchSession.js';

export interface BotTarget {
  kind: 'op' | 'hostile';
  id: number;
}

export interface BotBrain {
  p: PlayerState;
  target: BotTarget | null;
  sees: boolean;
  hasLastSeen: boolean;
  lastX: number;
  lastY: number;
  lastZ: number;
  nextThink: number;
  reactionUntil: number;
  nextShotAt: number;
  burstLeft: number;
  fireId: number;
  path: number[];
  pathAt: number;
  hasGoal: boolean;
  goalX: number;
  goalY: number;
  goalZ: number;
  goalUntil: number;
  cover: boolean;
  coverUntil: number;
  coverRollAt: number;
  strafe: number;
  strafeUntil: number;
  stuckX: number;
  stuckZ: number;
  stuckSince: number;
  moving: boolean;
}

export interface Spawn {
  pos: Vec3;
  yaw: number;
}

const BODY_H = PLAYER.height;

/** A bot name that is not used in this room yet: `[BOT] RAVEN`. */
export function botName(used: ReadonlySet<string>): string {
  const free = BOT_NAMES.filter((n) => !used.has(n));
  const pick = free.length ? free[Math.floor(Math.random() * free.length)]! : BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)]!;
  return `[BOT] ${pick}`;
}

/**
 * Spawn points per team. Blue uses the map's own spawns; Red (team deathmatch) uses the map's hostile
 * posts, farthest from Blue first, topped up from the nav graph. Always returns at least one spot.
 */
export function teamSpawns(map: MapDef, team: number): Spawn[] {
  if (team === TEAM_BLUE) return map.spawns;
  const blue = map.spawns;
  const far = (x: number, y: number, z: number): number => Math.min(...blue.map((s) => Math.hypot(s.pos[0] - x, s.pos[2] - z) + Math.abs(s.pos[1] - y) * 3));
  const facing = (x: number, z: number): number => Math.atan2(-(blue[0]!.pos[0] - x), -(blue[0]!.pos[2] - z));
  const out: Spawn[] = [];
  const tryAdd = (x: number, y: number, z: number): void => {
    if (out.length >= TDM.teamSize) return;
    if (out.some((o) => Math.abs(o.pos[1] - y) < 1 && dist2D(o.pos[0], o.pos[2], x, z) < 1.5)) return;
    out.push({ pos: [x, y, z], yaw: facing(x, z) });
  };
  const posts = map.enemies.map((e) => ({ e, d: far(e.pos[0], e.pos[1], e.pos[2]) })).filter((p) => p.d > 8).sort((a, b) => b.d - a.d);
  for (const { e } of posts) tryAdd(e.pos[0], e.pos[1], e.pos[2]);
  if (out.length < TDM.teamSize) {
    const nodes = map.nav.map((n) => ({ n, d: far(n.x, n.y, n.z) })).filter((c) => c.d > 10).sort((a, b) => b.d - a.d);
    for (const { n } of nodes) tryAdd(n.x, n.y, n.z);
  }
  return out.length ? out : map.spawns;
}

export function makeBrain(p: PlayerState, now: number): BotBrain {
  return {
    p,
    target: null,
    sees: false,
    hasLastSeen: false,
    lastX: p.x,
    lastY: p.y,
    lastZ: p.z,
    nextThink: now + Math.random() * 150,
    reactionUntil: 0,
    nextShotAt: 0,
    burstLeft: 0,
    fireId: 0,
    path: [],
    pathAt: -1e9,
    hasGoal: false,
    goalX: p.x,
    goalY: p.y,
    goalZ: p.z,
    goalUntil: 0,
    cover: false,
    coverUntil: 0,
    coverRollAt: -1e9,
    strafe: 0,
    strafeUntil: 0,
    stuckX: p.x,
    stuckZ: p.z,
    stuckSince: now,
    moving: false,
  };
}

// ------------------------------------------------------------------ movement (real collision)
function stepToward(s: MatchSession, b: BotBrain, tx: number, tz: number, speed: number, dt: number, now: number): void {
  const e = b.p;
  const dx = tx - e.x;
  const dz = tz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return;
  const step = Math.min(d, speed * dt);
  const q = { x: e.x + (dx / d) * step, z: e.z + (dz / d) * step };
  resolveCircle(q, PLAYER.radius, e.y + STEP_H, e.y + BODY_H, s.map.colliders);
  const g = groundAt(q.x, q.z, PLAYER.radius * 0.55, e.y + STEP_H, s.map.colliders);
  e.y = g >= e.y - STEP_H ? g : groundAt(q.x, q.z, PLAYER.radius * 0.55, e.y, s.map.colliders);
  e.x = clamp(q.x, s.map.bounds.minX, s.map.bounds.maxX);
  e.z = clamp(q.z, s.map.bounds.minZ, s.map.bounds.maxZ);
  e.yaw = lerpAngle(e.yaw, Math.atan2(-dx, -dz), Math.min(1, 9 * dt));
  b.moving = true;
  // stuck detection: a path that makes no headway for a while is dropped so the next think re-plans
  if (Math.hypot(e.x - b.stuckX, e.z - b.stuckZ) > 0.25) {
    b.stuckX = e.x;
    b.stuckZ = e.z;
    b.stuckSince = now;
  } else if (now - b.stuckSince > 1500) {
    b.path.length = 0;
    b.pathAt = -1e9;
    b.stuckSince = now;
    b.cover = false;
  }
}

function followPath(s: MatchSession, b: BotBrain, speed: number, dt: number, now: number): boolean {
  const e = b.p;
  while (b.path.length > 0) {
    const n = s.nav.node(b.path[0]!);
    if (dist2D(e.x, e.z, n.x, n.z) < 0.3 && Math.abs(e.y - n.y) < 0.7) b.path.shift();
    else {
      stepToward(s, b, n.x, n.z, speed, dt, now);
      return true;
    }
  }
  return false;
}

/** Walk towards a point: along the nav graph, straight when the way is clear on the same level. */
function goTo(s: MatchSession, b: BotBrain, x: number, y: number, z: number, speed: number, dt: number, now: number): void {
  const e = b.p;
  const d = dist2D(e.x, e.z, x, z);
  if (d < 0.6 && Math.abs(e.y - y) < 1) return;
  const direct = Math.abs(e.y - y) < 0.6 && d < 9 && !segmentBlocked([e.x, e.y + 0.5, e.z], [x, y + 0.5, z], s.map.colliders);
  if (direct) {
    b.path.length = 0;
    stepToward(s, b, x, z, speed, dt, now);
    return;
  }
  if (b.path.length === 0 || now - b.pathAt > 700) {
    b.pathAt = now;
    b.path = s.nav.pathFrom(e.x, e.y, e.z, x, y, z);
  }
  if (!followPath(s, b, speed, dt, now) && Math.abs(e.y - y) < 0.6) stepToward(s, b, x, z, speed, dt, now);
}

// ------------------------------------------------------------------ senses
interface Spot {
  x: number;
  y: number;
  z: number;
  crouch: boolean;
}

function targetSpot(s: MatchSession, t: BotTarget): Spot | null {
  if (t.kind === 'op') {
    const q = s.players.get(t.id);
    if (!q || q.dead) return null;
    return { x: q.x, y: q.y, z: q.z, crouch: (q.flags & F_CROUCH) !== 0 };
  }
  const e = s.enemies.find((x) => x.id === t.id);
  if (!e || e.state === S.DEAD) return null;
  return { x: e.x, y: e.y, z: e.z, crouch: false };
}

function nearestHuman(s: MatchSession): PlayerState | null {
  let best: PlayerState | null = null;
  let bestD = Infinity;
  for (const p of s.players.values()) {
    if (p.bot || p.dead || !p.connected) continue;
    if (!best) {
      best = p;
      continue;
    }
    const d = Math.hypot(p.x - best.x, p.z - best.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** A waypoint near the bot that the threat cannot see at chest or head height. */
function findCover(s: MatchSession, p: PlayerState, tx: number, ty: number, tz: number): Spot | null {
  const eye: Vec3 = [tx, ty + 1.5, tz];
  const cands = s.map.nav
    .map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z) + Math.abs(n.y - p.y) * 3 }))
    .filter((c) => c.d <= 10 && Math.hypot(c.n.x - tx, c.n.z - tz) >= 4)
    .sort((a, b) => a.d - b.d)
    .slice(0, 12);
  for (const { n } of cands) {
    if (segmentBlocked([n.x, n.y + 1.0, n.z], eye, s.map.colliders) && segmentBlocked([n.x, n.y + 1.55, n.z], eye, s.map.colliders)) return { x: n.x, y: n.y, z: n.z, crouch: false };
  }
  return null;
}

function setGoal(b: BotBrain, x: number, y: number, z: number): void {
  if (!b.hasGoal || Math.hypot(b.goalX - x, b.goalZ - z) > 1.5 || Math.abs(b.goalY - y) > 0.7) b.path.length = 0;
  b.hasGoal = true;
  b.goalX = x;
  b.goalY = y;
  b.goalZ = z;
}

/** Where to go when nothing is in sight. */
function pickGoal(s: MatchSession, b: BotBrain, now: number): void {
  const p = b.p;
  if (s.mode === 'tdm') {
    const foes = [...s.players.values()].filter((q) => q.team !== p.team && !q.dead);
    if (!foes.length) {
      b.hasGoal = false;
      return;
    }
    // hunt: head for one of the other team's operators (nearest half, so the squads actually meet)
    foes.sort((a, c) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(c.x - p.x, c.z - p.z));
    const q = foes[Math.floor(Math.random() * Math.min(foes.length, 3))]!;
    setGoal(b, q.x, q.y, q.z);
    b.goalUntil = now + 5000 + Math.random() * 3000;
    return;
  }
  // co-op
  const m = s.mission;
  const h = s.hostage;
  const stage = m ? m.stage : 1;
  if (stage === 0) {
    const lead = nearestHuman(s);
    if (lead && Math.hypot(lead.x - p.x, lead.z - p.z) + Math.abs(lead.y - p.y) * 3 > BOT.leash) {
      setGoal(b, lead.x, lead.y, lead.z); // stay with the squad
      b.goalUntil = now + 1500;
      return;
    }
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of s.enemies) {
      if (e.state === S.DEAD) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z) + Math.abs(e.y - p.y) * 3;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best) {
      setGoal(b, best.x, best.y, best.z);
      b.goalUntil = now + 2000;
      return;
    }
  }
  // rescue / escort: stay close to the hostage (and its rescuer)
  const r = h.by !== null ? s.players.get(h.by) : null;
  if (r && !r.dead && r.connected) setGoal(b, r.x, r.y, r.z);
  else setGoal(b, h.x, h.y, h.z);
  b.goalUntil = now + 1500;
}

function think(s: MatchSession, b: BotBrain, now: number): void {
  const p = b.p;
  const eye: Vec3 = [p.x, p.y + 1.5, p.z];
  const col = s.map.colliders;
  let best: BotTarget | null = null;
  let bestD = Infinity;
  let spot: Spot | null = null;
  if (s.mode === 'tdm') {
    for (const q of s.players.values()) {
      if (q.team === p.team || q.dead) continue;
      const d = dist2D(p.x, p.z, q.x, q.z);
      if (d > BOT.sightRange || d >= bestD) continue;
      if (segmentBlocked(eye, [q.x, q.y + ((q.flags & F_CROUCH) !== 0 ? 0.8 : 1.25), q.z], col)) continue;
      best = { kind: 'op', id: q.id };
      bestD = d;
      spot = { x: q.x, y: q.y, z: q.z, crouch: (q.flags & F_CROUCH) !== 0 };
    }
  } else {
    for (const e of s.enemies) {
      if (e.state === S.DEAD) continue;
      const d = dist2D(p.x, p.z, e.x, e.z);
      if (d > BOT.sightRange || d >= bestD) continue;
      if (segmentBlocked(eye, [e.x, e.y + 1.2, e.z], col)) continue;
      best = { kind: 'hostile', id: e.id };
      bestD = d;
      spot = { x: e.x, y: e.y, z: e.z, crouch: false };
    }
  }
  if (best && spot) {
    const fresh = !b.target || b.target.kind !== best.kind || b.target.id !== best.id;
    b.target = best;
    b.sees = true;
    b.hasLastSeen = true;
    b.lastX = spot.x;
    b.lastY = spot.y;
    b.lastZ = spot.z;
    if (fresh) {
      b.reactionUntil = now + BOT.reactionMs + Math.min(400, bestD * 12); // farther away = slower to react
      b.burstLeft = 0;
      b.nextShotAt = b.reactionUntil;
    }
  } else {
    b.sees = false;
    if (b.target && !targetSpot(s, b.target)) {
      b.target = null;
      b.hasLastSeen = false;
    }
    if (b.target && b.hasLastSeen && dist2D(p.x, p.z, b.lastX, b.lastZ) < 1.6 && Math.abs(p.y - b.lastY) < 1) {
      b.target = null; // reached the last known position: nobody home
      b.hasLastSeen = false;
    }
  }

  // hurt or reloading in a fight: run for cover (one roll every few seconds)
  if (b.sees && !b.cover && now - b.coverRollAt > 3500 && (p.hp <= BOT.coverHp * PLAYER.maxHp || p.reloadEndsAt !== 0)) {
    b.coverRollAt = now;
    const c = findCover(s, p, b.lastX, b.lastY, b.lastZ);
    if (c) {
      b.cover = true;
      b.coverUntil = now + 2200 + Math.random() * 1600;
      b.path.length = 0;
      b.pathAt = -1e9;
      setGoal(b, c.x, c.y, c.z);
    }
  }
  if (b.cover && now >= b.coverUntil && p.reloadEndsAt === 0) b.cover = false;

  if (!b.sees && !b.cover) {
    if (b.target && b.hasLastSeen) {
      setGoal(b, b.lastX, b.lastY, b.lastZ);
      b.goalUntil = now + 1500;
    } else if (!b.hasGoal || now >= b.goalUntil) pickGoal(s, b, now);
  }
}

// ------------------------------------------------------------------ tick
export function tickBot(s: MatchSession, b: BotBrain, now: number, dt: number): void {
  const p = b.p;
  if (p.dead || s.phase !== 'live') return;
  if (now >= b.nextThink) {
    b.nextThink = now + BOT.thinkTicks * s.tickMs;
    think(s, b, now);
  }
  b.moving = false;
  const reloading = p.reloadEndsAt !== 0;
  const spot = b.sees && b.target ? targetSpot(s, b.target) : null;
  let aimed = false;
  let sprint = false;

  if (b.cover) {
    // break the line of sight, wait there (and reload), then come back out
    goTo(s, b, b.goalX, b.goalY, b.goalZ, BOT.speed, dt, now);
    if (spot && !reloading && dist2D(p.x, p.z, b.goalX, b.goalZ) < 0.8) b.cover = false; // the threat followed us in
  } else if (spot) {
    const d = dist2D(p.x, p.z, spot.x, spot.z);
    if (d > 17) goTo(s, b, spot.x, spot.y, spot.z, BOT.fightSpeed, dt, now);
    else if (d < 3.5) {
      // too close: back off
      const k = Math.max(d, 0.01);
      stepToward(s, b, p.x - ((spot.x - p.x) / k) * 3, p.z - ((spot.z - p.z) / k) * 3, BOT.fightSpeed * 0.8, dt, now);
    } else {
      if (now >= b.strafeUntil) {
        b.strafeUntil = now + 700 + Math.random() * 1100;
        b.strafe = Math.random() < 0.35 ? 0 : Math.random() < 0.5 ? 1 : -1;
      }
      if (b.strafe !== 0) {
        const k = Math.max(d, 0.01);
        const nx = -(spot.z - p.z) / k;
        const nz = (spot.x - p.x) / k;
        stepToward(s, b, p.x + nx * b.strafe * 2, p.z + nz * b.strafe * 2, BOT.fightSpeed * 0.7, dt, now);
      }
    }
    // aim: turn towards the target at a limited rate
    const { yaw, pitch } = yawPitchTo([p.x, p.y + 1.45, p.z], [spot.x, spot.y + (spot.crouch ? 0.75 : 1.2), spot.z]);
    const rate = Math.min(1, 7.5 * dt);
    let dy = yaw - p.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    p.yaw += dy * rate;
    p.pitch += (pitch - p.pitch) * rate;
    aimed = Math.abs(dy) < 0.16;
  } else if (b.hasGoal) {
    const d = dist2D(p.x, p.z, b.goalX, b.goalZ);
    sprint = d > 5;
    goTo(s, b, b.goalX, b.goalY, b.goalZ, sprint ? BOT.speed : BOT.fightSpeed, dt, now);
    p.pitch += (0 - p.pitch) * Math.min(1, 6 * dt);
  }

  // fire a burst when the sights are on target
  if (spot && aimed && !reloading && p.ammo > 0 && now >= b.reactionUntil && now >= b.nextShotAt) {
    if (b.burstLeft === 0) b.burstLeft = BOT.burst;
    const spread = BOT.spread * (b.moving ? 1.6 : 1);
    const dir = dirFromYawPitch(p.yaw + (Math.random() - 0.5) * 2 * spread, p.pitch + (Math.random() - 0.5) * 2 * spread);
    s.fireShot(p, ++b.fireId, [p.x, p.y + 1.45, p.z], dir, now);
    p.ammo--;
    b.burstLeft--;
    b.nextShotAt = b.burstLeft > 0 ? now + BOT.shotIntervalMs : now + BOT.burstPauseMinMs + Math.random() * (BOT.burstPauseMaxMs - BOT.burstPauseMinMs);
    if (p.ammo <= 0) {
      p.ammo = 0;
      p.reserve = BOT.magSize * 3; // bots never run dry
      p.reloadEndsAt = now + BOT.reloadMs;
      p.reloadFillAt = now + BOT.reloadMs - 300;
      p.reloadFilled = false;
    }
  }
  p.flags = (sprint && b.moving ? F_SPRINT : 0) | (p.reloadEndsAt !== 0 ? F_RELOADING : 0) | (spot ? F_ADS : 0);
}

/** Drop everything a brain remembers (respawn, slot takeover). */
export function resetBrain(b: BotBrain, now: number): void {
  const p = b.p;
  const fresh = makeBrain(p, now);
  Object.assign(b, fresh, { fireId: b.fireId });
}
