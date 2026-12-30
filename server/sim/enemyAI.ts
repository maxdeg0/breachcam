// Hostile AI: patrol → alert (heard something) → chase → attack, with line-of-sight
// perception against the shared map colliders. Runs server-side at the sim tick rate.
import { ENEMY, ENEMY_STATE as S, F_ADS, F_CROUCH, F_SPRINT, PLAYER } from '../../shared/constants.js';
import { groundAt, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import { clamp, damp, dirFromYawPitch, dist2D, lerpAngle, yawPitchTo, type Vec3 } from '../../shared/math.js';
import type { Enemy, MatchSession, PlayerState } from './matchSession.js';

const ENEMY_RADIUS = 0.32;

function stepToward(s: MatchSession, e: Enemy, tx: number, tz: number, speed: number, dt: number): void {
  const dx = tx - e.x;
  const dz = tz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return;
  const step = Math.min(d, speed * dt);
  const q = { x: e.x + (dx / d) * step, z: e.z + (dz / d) * step };
  resolveCircle(q, ENEMY_RADIUS, e.y + STEP_H, e.y + 1.7, s.map.colliders);
  // follow stairs and floors; walking off a ledge drops to whatever is below
  const g = groundAt(q.x, q.z, ENEMY_RADIUS * 0.55, e.y + STEP_H, s.map.colliders);
  e.y = g >= e.y - STEP_H ? g : groundAt(q.x, q.z, ENEMY_RADIUS * 0.55, e.y, s.map.colliders);
  e.x = q.x;
  e.z = q.z;
  e.yaw = lerpAngle(e.yaw, Math.atan2(-dx, -dz), damp(9, dt));
}

function followPath(s: MatchSession, e: Enemy, speed: number, dt: number): boolean {
  while (e.path.length > 0) {
    const n = s.nav.node(e.path[0]!);
    if (dist2D(e.x, e.z, n.x, n.z) < 0.25 && Math.abs(e.y - n.y) < 0.6) e.path.shift();
    else {
      stepToward(s, e, n.x, n.z, speed, dt);
      return true;
    }
  }
  return false;
}

/** Send an enemy to investigate a position (gunshot, being shot at). */
export function alertEnemy(s: MatchSession, e: Enemy, x: number, y: number, z: number, now: number): void {
  if (e.state === S.DEAD || e.state === S.ATTACK || e.state === S.CHASE) return;
  e.state = S.ALERT;
  e.alertUntil = now + 6000;
  e.lastSeenX = x;
  e.lastSeenY = y;
  e.lastSeenZ = z;
  e.path = s.nav.pathFrom(e.x, e.y, e.z, x, y, z);
}

function think(s: MatchSession, e: Enemy, now: number): void {
  let best: PlayerState | null = null;
  let bestD = Infinity;
  for (const p of s.players.values()) {
    if (p.dead) continue;
    const d = dist2D(e.x, e.z, p.x, p.z);
    if (d > ENEMY.sightRange || d >= bestD) continue;
    const eye = p.flags & F_CROUCH ? PLAYER.crouchEye : PLAYER.eye;
    if (segmentBlocked([e.x, e.y + ENEMY.eye, e.z], [p.x, p.y + eye, p.z], s.map.colliders)) continue;
    if (e.state === S.PATROL || e.state === S.IDLE) {
      const fx = -Math.sin(e.yaw);
      const fz = -Math.cos(e.yaw);
      const dot = ((p.x - e.x) * fx + (p.z - e.z) * fz) / Math.max(d, 1e-3);
      if (dot < ENEMY.fovCos && d > 2.5) continue; // outside the view cone (close contact is always noticed)
    }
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
    if (bestD <= ENEMY.attackRange) {
      if (e.state !== S.ATTACK) {
        e.state = S.ATTACK;
        e.reactionUntil = now + ENEMY.reactionMs;
        e.burstLeft = 0;
        e.nextShotAt = e.reactionUntil;
      }
    } else if (e.state !== S.ATTACK) {
      e.state = S.CHASE;
      e.path.length = 0;
    }
    return;
  }
  if (e.state === S.CHASE) {
    if (!e.hasLastSeen || (dist2D(e.x, e.z, e.lastSeenX, e.lastSeenZ) < 1.2 && Math.abs(e.y - e.lastSeenY) < 0.6)) {
      e.state = S.ALERT;
      e.alertUntil = now + 4000;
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

function fireShot(s: MatchSession, e: Enemy, p: PlayerState): void {
  const o: Vec3 = [e.x, e.y + 1.42, e.z];
  const aim: Vec3 = [p.x, p.y + (p.flags & F_CROUCH ? 0.75 : 1.25), p.z];
  const { yaw, pitch } = yawPitchTo(o, aim);
  const d = dist2D(e.x, e.z, p.x, p.z);
  let chance = ENEMY.baseHit * (1 - d / 40);
  if (p.flags & F_CROUCH) chance *= 0.7;
  if (p.flags & F_SPRINT) chance *= 1.25;
  if (p.flags & F_ADS) chance *= 0.9;
  chance = clamp(chance, 0.05, ENEMY.maxHit);
  const hit = Math.random() < chance && !segmentBlocked(o, aim, s.map.colliders); // floors and walls stop rounds
  const spread = hit ? 0.012 : 0.1;
  const dir = dirFromYawPitch(yaw + (Math.random() - 0.5) * 2 * spread, pitch + (Math.random() - 0.5) * spread);
  s.broadcast({ t: 'enemy_shot', eid: e.id, o, d: dir, hit: hit ? p.id : null });
  if (hit) s.damagePlayer(p, ENEMY.damage, e.id, o);
}

export function tickEnemy(s: MatchSession, e: Enemy, now: number, dt: number): void {
  if (e.state === S.DEAD) return;
  if (now >= e.nextThink) {
    e.nextThink = now + ENEMY.thinkTicks * s.tickMs;
    think(s, e, now);
  }
  switch (e.state) {
    case S.IDLE:
    case S.PATROL: {
      if (now < e.waitUntil) break;
      if (e.path.length === 0) {
        e.patrolIdx = (e.patrolIdx + 1) % e.patrol.length;
        const n = s.nav.node(e.patrol[e.patrolIdx]!);
        e.path = s.nav.pathFrom(e.x, e.y, e.z, n.x, n.y, n.z);
        e.waitUntil = now + 1500 + Math.random() * 2500;
        break;
      }
      followPath(s, e, ENEMY.patrolSpeed, dt);
      break;
    }
    case S.ALERT: {
      if (!followPath(s, e, ENEMY.speed * 0.8, dt)) e.yaw += Math.sin(now * 0.0015 + e.id) * 1.2 * dt; // look around
      break;
    }
    case S.CHASE: {
      const p = e.targetId !== null ? s.players.get(e.targetId) : undefined;
      if (e.seesTarget && p && !p.dead && Math.abs(p.y - e.y) < 0.6) {
        // same level and in view: close in directly
        if (dist2D(e.x, e.z, p.x, p.z) > ENEMY.standOffRange) stepToward(s, e, p.x, p.z, ENEMY.speed, dt);
        else e.yaw = lerpAngle(e.yaw, Math.atan2(-(p.x - e.x), -(p.z - e.z)), damp(9, dt));
        e.path.length = 0;
      } else {
        // lost sight, or the target is on another floor: take the stairs
        if (e.path.length === 0 && e.hasLastSeen) e.path = s.nav.pathFrom(e.x, e.y, e.z, e.lastSeenX, e.lastSeenY, e.lastSeenZ);
        if (!followPath(s, e, ENEMY.speed, dt) && e.hasLastSeen && Math.abs(e.lastSeenY - e.y) < 0.6) stepToward(s, e, e.lastSeenX, e.lastSeenZ, ENEMY.speed, dt);
      }
      break;
    }
    case S.ATTACK: {
      const p = e.targetId !== null ? s.players.get(e.targetId) : undefined;
      if (!p || p.dead || !e.seesTarget) {
        e.state = S.CHASE;
        e.hasLastSeen = false;
        e.targetId = null;
        break;
      }
      e.yaw = lerpAngle(e.yaw, Math.atan2(-(p.x - e.x), -(p.z - e.z)), damp(10, dt));
      if (now < e.reactionUntil || now < e.nextShotAt) break;
      if (e.burstLeft === 0) e.burstLeft = ENEMY.burst;
      fireShot(s, e, p);
      e.burstLeft--;
      e.nextShotAt = e.burstLeft > 0 ? now + ENEMY.shotIntervalMs : now + ENEMY.burstPauseMinMs + Math.random() * (ENEMY.burstPauseMaxMs - ENEMY.burstPauseMinMs);
      break;
    }
  }
}
