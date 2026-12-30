// Hostile AI. Runs server-side at the sim tick rate against the shared map colliders (real collision,
// real line of sight) and the map's waypoint graph.
//
//   PATROL ──hears/sees──▶ ALERT (investigate) ──sees──▶ ATTACK / CHASE ──loses the target──▶ ALERT ──▶ PATROL
//
// On top of that state machine a hostile can run a short "behaviour":
//   COVER       run to a spot the threat cannot see (hurt, or reloading), wait there
//   PEEK        step out to a spot with a line of fire, fire a couple of bursts, step back
//   REPOSITION  move to a new angle on the target before fighting on
// The numbers all come from the session's tuning (`MatchSession.ai`): the legacy slice and every
// campaign mission share this file, only the tuning differs.
import { ENEMY, ENEMY_STATE as S, F_ADS, F_CROUCH, F_SPRINT, PLAYER } from '../../shared/constants.js';
import { groundAt, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import { clamp, damp, dirFromYawPitch, dist2D, lerpAngle, yawPitchTo, type Vec3 } from '../../shared/math.js';
import type { MapDef } from '../../shared/map.js';
import type { Enemy, MatchSession, PlayerState } from './matchSession.js';

const ENEMY_RADIUS = 0.32;
const BODY_H = 1.7;

/** Sub-state of a hostile that is fighting. */
export const BEHAVIOR = { NONE: 0, COVER: 1, PEEK: 2, REPOSITION: 3 } as const;

export function makeEnemy(id: number, def: MapDef['enemies'][number], hp: number, startedAt: number, index: number): Enemy {
  return {
    id,
    x: def.pos[0],
    y: def.pos[1],
    z: def.pos[2],
    yaw: def.yaw,
    hp,
    state: S.PATROL,
    targetId: null,
    seesTarget: false,
    hasLastSeen: false,
    lastSeenX: def.pos[0],
    lastSeenY: def.pos[1],
    lastSeenZ: def.pos[2],
    path: [],
    patrol: def.patrol,
    patrolIdx: 0,
    waitUntil: startedAt + 1000 + index * 700,
    nextThink: startedAt + index * 40,
    reactionUntil: 0,
    nextShotAt: 0,
    burstLeft: 0,
    alertUntil: 0,
    mag: 0,
    reloadUntil: 0,
    behavior: BEHAVIOR.NONE,
    behaviorUntil: 0,
    hasCover: false,
    coverX: 0,
    coverY: 0,
    coverZ: 0,
    hasPeek: false,
    peekX: 0,
    peekY: 0,
    peekZ: 0,
    peekBursts: 0,
    peekMisses: 0,
    coverCycles: 0,
    spotBursts: 0,
    heardAt: -1e9,
    coverRollAt: -1e9,
    stuckSince: 0,
    stuckX: def.pos[0],
    stuckZ: def.pos[2],
  };
}

// ------------------------------------------------------------------ movement (real collision)
function stepToward(s: MatchSession, e: Enemy, tx: number, tz: number, speed: number, dt: number, now: number): void {
  const dx = tx - e.x;
  const dz = tz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return;
  const step = Math.min(d, speed * dt);
  const q = { x: e.x + (dx / d) * step, z: e.z + (dz / d) * step };
  resolveCircle(q, ENEMY_RADIUS, e.y + STEP_H, e.y + BODY_H, s.map.colliders);
  // follow stairs and floors; walking off a ledge drops to whatever is below
  const g = groundAt(q.x, q.z, ENEMY_RADIUS * 0.55, e.y + STEP_H, s.map.colliders);
  e.y = g >= e.y - STEP_H ? g : groundAt(q.x, q.z, ENEMY_RADIUS * 0.55, e.y, s.map.colliders);
  e.x = q.x;
  e.z = q.z;
  e.yaw = lerpAngle(e.yaw, Math.atan2(-dx, -dz), damp(9, dt));
  // stuck detection: a path that makes no headway for a while is dropped so the next think re-plans
  if (Math.hypot(e.x - e.stuckX, e.z - e.stuckZ) > 0.25) {
    e.stuckX = e.x;
    e.stuckZ = e.z;
    e.stuckSince = now;
  } else if (e.stuckSince === 0) e.stuckSince = now;
  else if (now - e.stuckSince > 1500) {
    e.path.length = 0;
    e.stuckSince = 0;
    if (e.behavior === BEHAVIOR.COVER || e.behavior === BEHAVIOR.PEEK) leaveCover(e);
  }
}

function followPath(s: MatchSession, e: Enemy, speed: number, dt: number, now: number): boolean {
  while (e.path.length > 0) {
    const n = s.nav.node(e.path[0]!);
    if (dist2D(e.x, e.z, n.x, n.z) < 0.25 && Math.abs(e.y - n.y) < 0.6) e.path.shift();
    else {
      stepToward(s, e, n.x, n.z, speed, dt, now);
      return true;
    }
  }
  return false;
}

const atSpot = (e: Enemy, x: number, y: number, z: number, tol = 0.35): boolean => dist2D(e.x, e.z, x, z) < tol && Math.abs(e.y - y) < 0.7;

function face(e: Enemy, tx: number, tz: number, dt: number, rate = 9): void {
  if (dist2D(e.x, e.z, tx, tz) < 1e-3) return;
  e.yaw = lerpAngle(e.yaw, Math.atan2(-(tx - e.x), -(tz - e.z)), damp(rate, dt));
}

/** A spot a character can really stand on: clear of every collider and on solid ground at height `y`. */
function freeSpot(s: MatchSession, x: number, y: number, z: number): boolean {
  const q = { x, z };
  resolveCircle(q, ENEMY_RADIUS, y + STEP_H, y + BODY_H, s.map.colliders);
  if (Math.hypot(q.x - x, q.z - z) > 1e-3) return false;
  return Math.abs(groundAt(x, z, ENEMY_RADIUS * 0.55, y + STEP_H, s.map.colliders) - y) < 0.05;
}

const RING = 8;
const DIRS: [number, number][] = Array.from({ length: RING }, (_, i) => [Math.cos((i / RING) * Math.PI * 2), Math.sin((i / RING) * Math.PI * 2)] as [number, number]);

function crowded(s: MatchSession, e: Enemy, x: number, y: number, z: number): boolean {
  for (const o of s.enemies) {
    if (o === e || o.state === S.DEAD) continue;
    if (Math.abs(o.y - y) < 1 && dist2D(o.x, o.z, x, z) < 1.4) return true;
  }
  return false;
}

// ------------------------------------------------------------------ cover / peek / reposition
interface Spot {
  x: number;
  y: number;
  z: number;
}

/** True when a hostile standing at (x,y,z) is out of the threat's sight at chest and at head height. */
function hiddenFrom(s: MatchSession, x: number, y: number, z: number, eye: Vec3): boolean {
  return segmentBlocked([x, y + 1.0, z], eye, s.map.colliders) && segmentBlocked([x, y + 1.55, z], eye, s.map.colliders);
}

/**
 * Nearest reachable spot the threat cannot see (chest and head height), sampled around the nearby waypoints.
 * Spots that stay hidden a step to either side are preferred: a hostile that stops short of its cover is
 * still behind it.
 */
function findCover(s: MatchSession, e: Enemy, tx: number, ty: number, tz: number): Spot | null {
  const eye: Vec3 = [tx, ty + 1.55, tz];
  const nodes = s.map.nav
    .map((n) => ({ n, d: Math.hypot(n.x - e.x, n.z - e.z) + Math.abs(n.y - e.y) * 3 }))
    .filter((c) => c.d <= 11)
    .sort((a, b) => a.d - b.d)
    .slice(0, 10);
  const MARGIN = 0.3;
  for (const margin of [MARGIN, 0]) {
    let best: Spot | null = null;
    let bestScore = Infinity;
    const consider = (x: number, y: number, z: number, base: number, fromX: number, fromZ: number): void => {
      if (!freeSpot(s, x, y, z)) return;
      if (!hiddenFrom(s, x, y, z, eye)) return;
      if (margin > 0) {
        // walkable in a straight line from the waypoint it was sampled around, and hidden all around itself
        if (segmentBlocked([fromX, y + 0.6, fromZ], [x, y + 0.6, z], s.map.colliders)) return;
        for (const [dx, dz] of DIRS) if (!hiddenFrom(s, x + dx * margin, y, z + dz * margin, eye)) return;
      }
      const threatD = dist2D(x, z, tx, tz);
      if (threatD < 3) return;
      const score = base + (threatD > 22 ? 4 : 0) + (crowded(s, e, x, y, z) ? 6 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { x, y, z };
      }
    };
    for (const { n, d } of nodes) {
      consider(n.x, n.y, n.z, d, n.x, n.z);
      for (const r of [1.0, 1.9]) for (const [dx, dz] of DIRS) consider(n.x + dx * r, n.y, n.z + dz * r, d + r, n.x, n.z);
    }
    if (best) return best;
  }
  return null;
}

/** A spot one or two steps out of cover with a line of fire to the threat. */
function findPeek(s: MatchSession, e: Enemy, tx: number, ty: number, tz: number): Spot | null {
  const eye: Vec3 = [tx, ty + 1.55, tz];
  let best: Spot | null = null;
  let bestScore = Infinity;
  const base = Math.atan2(tz - e.coverZ, tx - e.coverX);
  for (const r of [1.1, 1.9]) {
    for (let i = 0; i < 12; i++) {
      const a = base + ((i - 5.5) / 12) * Math.PI * 2; // every direction, the ones towards the threat first
      const x = e.coverX + Math.cos(a) * r;
      const z = e.coverZ + Math.sin(a) * r;
      if (!freeSpot(s, x, e.coverY, z)) continue;
      if (segmentBlocked([e.coverX, e.coverY + 0.6, e.coverZ], [x, e.coverY + 0.6, z], s.map.colliders)) continue; // has to be walkable in a straight line
      if (segmentBlocked([x, e.coverY + 1.45, z], eye, s.map.colliders)) continue;
      if (crowded(s, e, x, e.coverY, z)) continue;
      const score = r + Math.abs(Math.atan2(Math.sin(a - base), Math.cos(a - base))) * 0.4;
      if (score < bestScore) {
        bestScore = score;
        best = { x, y: e.coverY, z };
      }
    }
  }
  return best;
}

/** A new place to fight from: a waypoint with a line of fire to the threat, at a different angle. */
function findAttackSpot(s: MatchSession, e: Enemy, tx: number, ty: number, tz: number): Spot | null {
  const eye: Vec3 = [tx, ty + 1.55, tz];
  const here = Math.atan2(e.z - tz, e.x - tx);
  let best: Spot | null = null;
  let bestScore = Infinity;
  for (const n of s.map.nav) {
    const d = Math.hypot(n.x - e.x, n.z - e.z) + Math.abs(n.y - e.y) * 3;
    if (d > 14 || d < 2) continue;
    const td = dist2D(n.x, n.z, tx, tz);
    if (td < 5 || td > s.ai.attackRange) continue;
    if (segmentBlocked([n.x, n.y + 1.45, n.z], eye, s.map.colliders)) continue;
    if (crowded(s, e, n.x, n.y, n.z)) continue;
    let turn = Math.atan2(n.z - tz, n.x - tx) - here;
    turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    const score = d - turn * 2.5 + Math.abs(td - 10) * 0.3;
    if (score < bestScore) {
      bestScore = score;
      best = { x: n.x, y: n.y, z: n.z };
    }
  }
  return best;
}

function leaveCover(e: Enemy): void {
  e.behavior = BEHAVIOR.NONE;
  e.hasCover = false;
  e.hasPeek = false;
  e.coverCycles = 0;
  e.peekBursts = 0;
  e.peekMisses = 0;
  e.path.length = 0;
  e.spotBursts = 0;
}

function seekCover(s: MatchSession, e: Enemy, now: number): boolean {
  const c = findCover(s, e, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
  if (!c) return false;
  e.behavior = BEHAVIOR.COVER;
  e.hasCover = true;
  e.coverX = c.x;
  e.coverY = c.y;
  e.coverZ = c.z;
  e.path = s.nav.pathFrom(e.x, e.y, e.z, c.x, c.y, c.z);
  e.behaviorUntil = now + s.ai.hideMinMs + Math.random() * (s.ai.hideMaxMs - s.ai.hideMinMs);
  e.coverCycles = 0;
  e.peekBursts = 0;
  e.peekMisses = 0;
  e.burstLeft = 0;
  e.stuckSince = 0;
  return true;
}

function startReposition(s: MatchSession, e: Enemy, now: number): boolean {
  const spot = findAttackSpot(s, e, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
  if (!spot) return false;
  e.behavior = BEHAVIOR.REPOSITION;
  e.hasCover = false;
  e.path = s.nav.pathFrom(e.x, e.y, e.z, spot.x, spot.y, spot.z);
  e.behaviorUntil = now + 9000;
  e.burstLeft = 0;
  e.stuckSince = 0;
  return true;
}

// ------------------------------------------------------------------ senses
/**
 * Send an enemy to investigate a position (gunshot, footsteps, a squad call-out, being shot at).
 * Fighting hostiles keep fighting; unaware ones walk over and look around.
 */
export function alertEnemy(s: MatchSession, e: Enemy, x: number, y: number, z: number, now: number): void {
  if (e.state === S.DEAD || e.state === S.ATTACK || e.state === S.CHASE) return;
  e.state = S.ALERT;
  e.alertUntil = now + 10000;
  e.lastSeenX = x;
  e.lastSeenY = y;
  e.lastSeenZ = z;
  e.path = s.nav.pathFrom(e.x, e.y, e.z, x, y, z);
  e.behavior = BEHAVIOR.NONE;
}

/** Something made a sound at (x,y,z): every unaware hostile within `radius` investigates it. */
export function hearNoise(s: MatchSession, x: number, y: number, z: number, radius: number, now: number, except?: Enemy): void {
  if (radius <= 0) return;
  for (const e of s.enemies) {
    if (e === except || e.state === S.DEAD) continue;
    if (e.state !== S.PATROL && e.state !== S.IDLE && e.state !== S.ALERT) continue;
    const d = Math.hypot(e.x - x, e.z - z) + Math.abs(e.y - y) * 2.5; // other floors are further away
    if (d > radius || now - e.heardAt < 1500) continue;
    e.heardAt = now;
    // the position is never exact: a few metres off, but on the right floor
    const j = Math.min(2.5, radius * 0.2);
    alertEnemy(s, e, x + (Math.random() - 0.5) * 2 * j, y, z + (Math.random() - 0.5) * 2 * j, now);
  }
}

function canSee(s: MatchSession, e: Enemy, p: PlayerState, d: number): boolean {
  const eye = p.flags & F_CROUCH ? PLAYER.crouchEye : PLAYER.eye;
  if (segmentBlocked([e.x, e.y + ENEMY.eye, e.z], [p.x, p.y + eye, p.z], s.map.colliders)) return false;
  if (e.state === S.PATROL || e.state === S.IDLE) {
    const fx = -Math.sin(e.yaw);
    const fz = -Math.cos(e.yaw);
    const dot = ((p.x - e.x) * fx + (p.z - e.z) * fz) / Math.max(d, 1e-3);
    if (dot < s.ai.fovCos && d > 2.5) return false; // outside the view cone (close contact is always noticed)
  }
  return true;
}

function think(s: MatchSession, e: Enemy, now: number): void {
  const ai = s.ai;
  let best: PlayerState | null = null;
  let bestD = Infinity;
  for (const p of s.players.values()) {
    if (p.dead || !p.connected) continue;
    const d = dist2D(e.x, e.z, p.x, p.z);
    if (d > ai.sightRange || d >= bestD) continue;
    if (!canSee(s, e, p, d)) continue;
    best = p;
    bestD = d;
  }
  e.seesTarget = best !== null;
  if (best) {
    e.targetId = best.id;
    e.lastSeenX = best.x;
    e.lastSeenY = best.y;
    e.lastSeenZ = best.z;
    e.hasLastSeen = true;
    if (e.behavior === BEHAVIOR.COVER || e.behavior === BEHAVIOR.PEEK) return; // holding cover: the tick decides
    const inRange = bestD <= ai.attackRange;
    if (e.state === S.PATROL || e.state === S.IDLE || e.state === S.ALERT) {
      hearNoise(s, best.x, best.y, best.z, ai.squadRange, now, e); // call the squad over
      if (inRange) {
        e.state = S.ATTACK;
        e.reactionUntil = now + ai.reactionMs + Math.min(450, bestD * 14); // farther away = slower to react
        e.burstLeft = 0;
        e.nextShotAt = e.reactionUntil;
        e.spotBursts = 0;
      } else {
        e.state = S.CHASE;
        e.path.length = 0;
      }
    } else if (e.state === S.CHASE && inRange) {
      e.state = S.ATTACK;
      e.reactionUntil = Math.max(e.reactionUntil, now + ai.reactionMs * 0.5);
      e.burstLeft = 0;
      e.nextShotAt = e.reactionUntil;
      e.spotBursts = 0;
    }
    return;
  }
  if (e.behavior === BEHAVIOR.COVER || e.behavior === BEHAVIOR.PEEK) return;
  const target = e.targetId !== null ? s.players.get(e.targetId) : undefined;
  if (e.state === S.ATTACK) {
    if (!target || target.dead) {
      // nothing left to fight: stand down and look around
      e.state = S.ALERT;
      e.alertUntil = now + 4000;
      e.targetId = null;
      e.hasLastSeen = false;
      e.path.length = 0;
    } else {
      e.state = S.CHASE; // lost sight: close in on the last known position
      e.path.length = 0;
    }
  } else if (e.state === S.CHASE) {
    if (!target || target.dead || !e.hasLastSeen || atSpot(e, e.lastSeenX, e.lastSeenY, e.lastSeenZ, 1.4)) {
      e.state = S.ALERT;
      e.alertUntil = now + 5000;
      e.targetId = null;
      e.hasLastSeen = false;
      e.path.length = 0;
    } else if (e.path.length === 0) {
      e.path = s.nav.pathFrom(e.x, e.y, e.z, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
    }
  } else if (e.state === S.ALERT && now >= e.alertUntil) {
    e.state = S.PATROL;
    e.targetId = null;
    e.path.length = 0;
  }
}

function fireShot(s: MatchSession, e: Enemy, p: PlayerState, now: number, steady: number): void {
  const ai = s.ai;
  const o: Vec3 = [e.x, e.y + 1.42, e.z];
  const aim: Vec3 = [p.x, p.y + (p.flags & F_CROUCH ? 0.75 : 1.25), p.z];
  const { yaw, pitch } = yawPitchTo(o, aim);
  const d = dist2D(e.x, e.z, p.x, p.z);
  let chance = ai.baseHit * (1 - d / 40) * steady;
  if (p.flags & F_CROUCH) chance *= 0.7;
  if (p.flags & F_SPRINT) chance *= 1.25;
  if (p.flags & F_ADS) chance *= 0.9;
  chance = clamp(chance, 0.05, ai.maxHit);
  const hit = Math.random() < chance && !segmentBlocked(o, aim, s.map.colliders); // floors and walls stop rounds
  const spread = hit ? 0.012 : 0.1;
  const dir = dirFromYawPitch(yaw + (Math.random() - 0.5) * 2 * spread, pitch + (Math.random() - 0.5) * 2 * spread);
  s.broadcast({ t: 'enemy_shot', eid: e.id, o, d: dir, hit: hit ? p.id : null });
  if (hit) s.damagePlayer(p, ai.damage, e.id, o, false, false, 'enemy');
  hearNoise(s, p.x, p.y, p.z, ai.squadRange, now, e); // gunfire brings the squad
}

/** One burst cycle: returns true when the magazine ran dry. */
function fireBurst(s: MatchSession, e: Enemy, p: PlayerState, now: number, steady: number): boolean {
  const ai = s.ai;
  if (e.burstLeft === 0) e.burstLeft = ai.burst;
  fireShot(s, e, p, now, steady);
  e.mag--;
  if (e.mag <= 0) {
    e.mag = 0;
    e.reloadUntil = now + ai.reloadMs;
    e.burstLeft = 0;
    e.nextShotAt = 0;
    return true;
  }
  e.burstLeft--;
  e.nextShotAt = e.burstLeft > 0 ? now + ai.shotIntervalMs : now + ai.burstPauseMinMs + Math.random() * (ai.burstPauseMaxMs - ai.burstPauseMinMs);
  return false;
}

// ------------------------------------------------------------------ behaviours
function holdCover(s: MatchSession, e: Enemy, p: PlayerState | undefined, now: number, dt: number): void {
  const ai = s.ai;
  if (!atSpot(e, e.coverX, e.coverY, e.coverZ, 0.2)) {
    if (!followPath(s, e, ai.speed, dt, now) && e.behavior === BEHAVIOR.COVER) stepToward(s, e, e.coverX, e.coverZ, ai.speed, dt, now);
    return;
  }
  face(e, e.lastSeenX, e.lastSeenZ, dt, 4);
  // the threat walked round the cover: no point hiding any more
  if (p && !p.dead && e.seesTarget && dist2D(e.x, e.z, p.x, p.z) < 3.5) {
    leaveCover(e);
    return;
  }
  if (now < e.behaviorUntil || e.reloadUntil !== 0) return; // still hiding, or reloading
  if (e.coverCycles >= 3 || !e.hasLastSeen) {
    leaveCover(e);
    if (e.hasLastSeen) startReposition(s, e, now);
    return;
  }
  const pk = findPeek(s, e, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
  if (!pk) {
    e.coverCycles++;
    if (e.coverCycles >= 2) leaveCover(e); // this cover has no angle: fight on from where we stand
    else e.behaviorUntil = now + 600;
    return;
  }
  e.behavior = BEHAVIOR.PEEK;
  e.hasPeek = true;
  e.peekX = pk.x;
  e.peekY = pk.y;
  e.peekZ = pk.z;
  e.peekBursts = 0;
  e.burstLeft = 0;
  e.nextShotAt = now + 300; // a beat to shoulder the weapon
  e.behaviorUntil = now + 4500;
  e.stuckSince = 0;
}

function doPeek(s: MatchSession, e: Enemy, p: PlayerState | undefined, now: number, dt: number): void {
  const ai = s.ai;
  const sees = !!p && !p.dead && e.seesTarget;
  if (sees) face(e, p.x, p.z, dt, 10);
  else face(e, e.lastSeenX, e.lastSeenZ, dt, 8);
  const out = atSpot(e, e.peekX, e.peekY, e.peekZ, 0.3);
  if (!out && e.peekBursts === 0) stepToward(s, e, e.peekX, e.peekZ, ai.speed * 0.85, dt, now);
  if (sees && p && e.reloadUntil === 0 && now >= e.nextShotAt && dist2D(e.x, e.z, p.x, p.z) <= ai.attackRange + 2) {
    const empty = fireBurst(s, e, p, now, 1);
    if (e.burstLeft === 0) e.peekBursts++;
    if (empty) e.peekBursts = Math.max(e.peekBursts, 2); // out of ammunition: straight back into cover
  }
  if (e.peekBursts >= 2 || now >= e.behaviorUntil || e.reloadUntil !== 0) {
    if (e.peekBursts === 0) e.peekMisses++;
    else e.peekMisses = 0;
    e.behavior = BEHAVIOR.COVER;
    e.path.length = 0;
    e.coverCycles++;
    e.burstLeft = 0;
    e.stuckSince = 0;
    e.behaviorUntil = now + ai.hideMinMs + Math.random() * (ai.hideMaxMs - ai.hideMinMs);
    // the target never showed up from this angle twice: give up the cover and go looking
    if (e.peekMisses >= 2) {
      leaveCover(e);
      if (e.hasLastSeen) startReposition(s, e, now);
    }
  }
}

function doReposition(s: MatchSession, e: Enemy, p: PlayerState | undefined, now: number, dt: number): void {
  const ai = s.ai;
  // the waypoint graph ends exactly on the new spot; an empty path means we are there (or got stuck)
  if (!followPath(s, e, ai.speed, dt, now)) {
    e.behavior = BEHAVIOR.NONE;
    e.spotBursts = 0;
    e.stuckSince = 0;
    return;
  }
  // keep shooting on the move, badly
  if (p && !p.dead && e.seesTarget && e.reloadUntil === 0 && now >= e.nextShotAt && dist2D(e.x, e.z, p.x, p.z) <= ai.attackRange) {
    if (e.burstLeft === 0) e.burstLeft = ai.burst;
    fireShot(s, e, p, now, 0.5);
    e.mag--;
    if (e.mag <= 0) {
      e.mag = 0;
      e.reloadUntil = now + ai.reloadMs;
      e.burstLeft = 0;
      e.nextShotAt = 0;
    } else {
      e.burstLeft--;
      e.nextShotAt = e.burstLeft > 0 ? now + ai.shotIntervalMs : now + ai.burstPauseMinMs + Math.random() * (ai.burstPauseMaxMs - ai.burstPauseMinMs);
    }
  }
}

// ------------------------------------------------------------------ tick
export function tickEnemy(s: MatchSession, e: Enemy, now: number, dt: number): void {
  if (e.state === S.DEAD) return;
  const ai = s.ai;
  if (now >= e.nextThink) {
    e.nextThink = now + ENEMY.thinkTicks * s.tickMs;
    think(s, e, now);
  }
  if (e.reloadUntil !== 0 && now >= e.reloadUntil) {
    e.reloadUntil = 0;
    e.mag = ai.magSize;
  }
  const p = e.targetId !== null ? s.players.get(e.targetId) : undefined;
  const fighting = e.state === S.ATTACK || e.state === S.CHASE;

  // hurt (or out of ammunition) in a fight: run for cover. The roll happens once per few seconds.
  if (fighting && e.behavior === BEHAVIOR.NONE && ai.cover > 0 && now - e.coverRollAt > 4000) {
    const hurt = e.hp <= ai.coverHp * ai.hp && e.state === S.ATTACK;
    const reloading = e.reloadUntil !== 0;
    if (hurt || reloading) {
      e.coverRollAt = now;
      if (Math.random() < ai.cover) seekCover(s, e, now);
    }
  }

  switch (e.state) {
    case S.IDLE:
    case S.PATROL: {
      if (now < e.waitUntil) break;
      if (e.path.length === 0) {
        if (e.patrol.length === 0) break;
        e.patrolIdx = (e.patrolIdx + 1) % e.patrol.length;
        const n = s.nav.node(e.patrol[e.patrolIdx]!);
        e.path = s.nav.pathFrom(e.x, e.y, e.z, n.x, n.y, n.z);
        e.waitUntil = now + 1500 + Math.random() * 2500;
        break;
      }
      followPath(s, e, ai.patrolSpeed, dt, now);
      break;
    }
    case S.ALERT: {
      // walk to where the noise came from, then sweep the room
      if (!followPath(s, e, ai.speed * 0.8, dt, now)) e.yaw += Math.sin(now * 0.0015 + e.id) * 1.2 * dt;
      break;
    }
    case S.CHASE: {
      if (!p || p.dead) {
        // nothing left to chase: stand down
        leaveCover(e);
        e.state = S.ALERT;
        e.alertUntil = now + 4000;
        e.targetId = null;
        e.hasLastSeen = false;
        break;
      }
      if (e.behavior === BEHAVIOR.COVER) {
        holdCover(s, e, p, now, dt);
        break;
      }
      if (e.behavior === BEHAVIOR.PEEK) {
        doPeek(s, e, p, now, dt);
        break;
      }
      if (e.behavior === BEHAVIOR.REPOSITION) {
        doReposition(s, e, p, now, dt);
        break;
      }
      if (e.seesTarget && p && !p.dead && Math.abs(p.y - e.y) < 0.6) {
        // same level and in view: close in directly
        if (dist2D(e.x, e.z, p.x, p.z) > ai.standOffRange) stepToward(s, e, p.x, p.z, ai.speed, dt, now);
        else face(e, p.x, p.z, dt);
        e.path.length = 0;
      } else {
        // lost sight, or the target is on another floor: take the stairs
        if (e.path.length === 0 && e.hasLastSeen) e.path = s.nav.pathFrom(e.x, e.y, e.z, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
        if (!followPath(s, e, ai.speed, dt, now) && e.hasLastSeen && Math.abs(e.lastSeenY - e.y) < 0.6) stepToward(s, e, e.lastSeenX, e.lastSeenZ, ai.speed, dt, now);
      }
      break;
    }
    case S.ATTACK: {
      if (!p || p.dead) {
        leaveCover(e);
        e.state = S.ALERT;
        e.alertUntil = now + 4000;
        e.targetId = null;
        e.hasLastSeen = false;
        break;
      }
      if (e.behavior === BEHAVIOR.COVER) {
        holdCover(s, e, p, now, dt);
        break;
      }
      if (e.behavior === BEHAVIOR.PEEK) {
        doPeek(s, e, p, now, dt);
        break;
      }
      if (e.behavior === BEHAVIOR.REPOSITION) {
        doReposition(s, e, p, now, dt);
        break;
      }
      if (e.seesTarget) face(e, p.x, p.z, dt, 10);
      if (e.reloadUntil !== 0) break; // changing the magazine in the open: no shooting
      if (now < e.reactionUntil || now < e.nextShotAt || !e.seesTarget) break;
      const empty = fireBurst(s, e, p, now, 1);
      if (e.burstLeft === 0) e.spotBursts++;
      if (empty) break;
      // same spot for too long: move to a new angle
      if (e.burstLeft === 0 && ai.repositionAfter > 0 && e.spotBursts >= ai.repositionAfter) {
        e.spotBursts = 0;
        if (Math.random() < 0.75) startReposition(s, e, now);
      }
      break;
    }
  }
}
