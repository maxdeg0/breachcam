// Campaign mission runtime: hostile posts and patrol routes for a mission, the sequential objectives
// (clear → rescue → escort), the countdown, health pickups and the hostage escort.
// Everything here is server-authoritative; the client only renders what it is told.
import { groundAt, resolveCircle, segmentBlocked, STEP_H } from '../../shared/collision.js';
import type { MapDef } from '../../shared/map.js';
import { dist2D, mulberry32, type Vec3 } from '../../shared/math.js';
import type { MissionDef, MissionReason, MissionState } from '../../shared/missions.js';
import type { MatchSession, PlayerState } from './matchSession.js';

export interface MissionRuntime {
  def: MissionDef;
  /** Index of the objective in progress (0 clear, 1 rescue, 2 escort). */
  stage: number;
  hostilesTotal: number;
  pickups: { pos: Vec3; heal: number; taken: boolean }[];
  extractProgress: number;
  timeLeftMs: number;
  reason: MissionReason | null;
  /** Last time a periodic `mission` message went out. */
  lastSentAt: number;
  /** Hostage path while it follows its rescuer. */
  escortPath: number[];
  escortPathAt: number;
}

const HOSTAGE_RADIUS = 0.3;
const HOSTAGE_SPEED = 5.2;
const PICKUP_RANGE = 1.3;
const EXTRACT_RANGE = 2.6;
/** How close the escorting operator has to stay to the hostage at the extraction point. */
const ESCORT_RANGE = 7;

const dist3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number => Math.hypot(ax - bx, az - bz) + Math.abs(ay - by) * 3;

/**
 * Hostile posts for a mission: the map's own posts first (most important first), then extra posts on
 * nav nodes far from the spawns, and patrol routes that reach across the floors of the building.
 */
export function missionPosts(nav: MatchSession['nav'], map: MapDef, count: number, seed: number): MapDef['enemies'] {
  const rnd = mulberry32(seed);
  const posts: MapDef['enemies'] = map.enemies.slice(0, Math.min(count, map.enemies.length));
  const spawnFar = (x: number, y: number, z: number): number => Math.min(...map.spawns.map((s) => dist3(x, y, z, s.pos[0], s.pos[1], s.pos[2])));
  const postFar = (x: number, y: number, z: number): number => (posts.length ? Math.min(...posts.map((p) => dist3(x, y, z, p.pos[0], p.pos[1], p.pos[2]))) : 99);
  while (posts.length < count) {
    let best: MapDef['nav'][number] | null = null;
    let bestScore = -Infinity;
    for (const n of map.nav) {
      const sp = spawnFar(n.x, n.y, n.z);
      const pf = postFar(n.x, n.y, n.z);
      if (sp < 9 || pf < 3) continue;
      const score = Math.min(sp, 30) + Math.min(pf, 8) * 2;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    if (!best) break;
    posts.push({ pos: [best.x, best.y, best.z], yaw: Math.atan2(-(map.spawns[0]!.pos[0] - best.x), -(map.spawns[0]!.pos[2] - best.z)), patrol: [best.id] });
  }

  // Patrol routes: every hostile walks at least three waypoints, and one of them is on another floor
  // whenever the map has one, so the whole building stays alive.
  return posts.map((p, i) => {
    const route = [...p.patrol];
    const start = route[0];
    if (start === undefined) return p;
    const depth = new Map<number, number>([[start, 0]]);
    const queue = [start];
    while (queue.length) {
      const id = queue.shift()!;
      const d = depth.get(id)!;
      if (d >= 5) continue;
      for (const nb of nav.node(id).links) {
        if (!depth.has(nb)) {
          depth.set(nb, d + 1);
          queue.push(nb);
        }
      }
    }
    const free = [...depth.keys()].filter((id) => !route.includes(id) && spawnFar(nav.node(id).x, nav.node(id).y, nav.node(id).z) > 7);
    if (!free.length) return p;
    const far = (ids: number[]): number => {
      const sorted = [...ids].sort((a, b) => depth.get(b)! - depth.get(a)!);
      return sorted[Math.min(sorted.length - 1, Math.floor(rnd() * 3))]!;
    };
    const otherFloor = free.filter((id) => Math.abs(nav.node(id).y - p.pos[1]) > 1);
    if (otherFloor.length) route.push(far(otherFloor));
    const nearby = free.filter((id) => !route.includes(id) && (depth.get(id) ?? 0) <= 3);
    if (nearby.length) route.push(far(nearby));
    return { ...p, patrol: route };
  });
}

export function createMissionRuntime(def: MissionDef, hostilesTotal: number): MissionRuntime {
  return {
    def,
    stage: 0,
    hostilesTotal,
    pickups: def.pickups.map((p) => ({ pos: p.pos, heal: p.heal, taken: false })),
    extractProgress: 0,
    timeLeftMs: def.timeLimitMs,
    reason: null,
    lastSentAt: 0,
    escortPath: [],
    escortPathAt: 0,
  };
}

export function missionState(s: MatchSession, m: MissionRuntime, now: number): MissionState {
  const alive = s.enemies.reduce((n, e) => n + (e.state === 5 ? 0 : 1), 0);
  return {
    missionId: m.def.id,
    stage: m.stage,
    objectives: m.def.objectives.map((o, i) => ({ label: o.label, done: i < m.stage || s.result === 'success' })),
    hostilesLeft: alive,
    hostilesTotal: m.hostilesTotal,
    timeLeftMs: Math.max(0, Math.round(m.timeLeftMs)),
    extractProgress: Math.round(m.extractProgress * 100) / 100,
    pickupsLeft: m.pickups.reduce((n, p) => n + (p.taken ? 0 : 1), 0),
    status: s.result ?? (s.phase === 'live' ? 'active' : 'active'),
  };
}

function sendMission(s: MatchSession, m: MissionRuntime, now: number): void {
  m.lastSentAt = now;
  s.broadcast({ t: 'mission', state: missionState(s, m, now) });
}

/** Tell the clients about a stage change right away. */
export function missionStageChanged(s: MatchSession, now: number): void {
  if (s.mission) sendMission(s, s.mission, now);
}

/** A stage was reached: advance the objective pointer (never past the last one). */
export function advanceStage(s: MatchSession, stage: number, now: number): void {
  const m = s.mission;
  if (!m || stage <= m.stage) return;
  m.stage = Math.min(stage, m.def.objectives.length - 1);
  sendMission(s, m, now);
}

function stepBody(s: MatchSession, b: { x: number; y: number; z: number; yaw: number }, tx: number, tz: number, speed: number, dt: number): void {
  const dx = tx - b.x;
  const dz = tz - b.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return;
  const step = Math.min(d, speed * dt);
  const q = { x: b.x + (dx / d) * step, z: b.z + (dz / d) * step };
  resolveCircle(q, HOSTAGE_RADIUS, b.y + STEP_H, b.y + 1.7, s.map.colliders);
  const g = groundAt(q.x, q.z, HOSTAGE_RADIUS * 0.55, b.y + STEP_H, s.map.colliders);
  b.y = g >= b.y - STEP_H ? g : groundAt(q.x, q.z, HOSTAGE_RADIUS * 0.55, b.y, s.map.colliders);
  b.x = q.x;
  b.z = q.z;
  const want = Math.atan2(-dx, -dz);
  let dy = want - b.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  b.yaw += dy * Math.min(1, 9 * dt);
}

/** The rescued hostage keeps up with its rescuer: straight when close and in view, by the nav graph otherwise. */
function followEscort(s: MatchSession, m: MissionRuntime, r: PlayerState, now: number, dt: number): void {
  const h = s.hostage;
  const d = dist2D(h.x, h.z, r.x, r.z);
  const sameLevel = Math.abs(h.y - r.y) < 0.7;
  if (d < 1.5 && sameLevel) {
    m.escortPath.length = 0;
    return;
  }
  const behindX = r.x + Math.sin(r.yaw) * 1.1;
  const behindZ = r.z + Math.cos(r.yaw) * 1.1;
  if (d < 4 && sameLevel && !segmentBlocked([h.x, h.y + 0.9, h.z], [r.x, r.y + 0.9, r.z], s.map.colliders)) {
    m.escortPath.length = 0;
    stepBody(s, h, behindX, behindZ, HOSTAGE_SPEED, dt);
    return;
  }
  if (now - m.escortPathAt > 500 || m.escortPath.length === 0) {
    m.escortPathAt = now;
    m.escortPath = s.nav.pathFrom(h.x, h.y, h.z, r.x, r.y, r.z);
  }
  while (m.escortPath.length > 0) {
    const n = s.nav.node(m.escortPath[0]!);
    if (dist2D(h.x, h.z, n.x, n.z) < 0.3 && Math.abs(h.y - n.y) < 0.6) m.escortPath.shift();
    else {
      stepBody(s, h, n.x, n.z, HOSTAGE_SPEED, dt);
      return;
    }
  }
  if (sameLevel) stepBody(s, h, r.x, r.z, HOSTAGE_SPEED, dt);
}

function tryPickups(s: MatchSession, m: MissionRuntime): void {
  for (const p of s.players.values()) {
    if (!p.connected || p.dead || p.hp >= 100) continue;
    for (let i = 0; i < m.pickups.length; i++) {
      const k = m.pickups[i]!;
      if (k.taken || dist2D(p.x, p.z, k.pos[0], k.pos[2]) > PICKUP_RANGE || Math.abs(p.y - k.pos[1]) > 1.2) continue;
      k.taken = true;
      p.hp = Math.min(100, p.hp + k.heal);
      s.broadcast({ t: 'pickup', id: i, by: p.id, hp: p.hp });
      if (p.hp >= 100) break;
    }
  }
}

/** Called once per sim tick while a mission is live. */
export function tickMission(s: MatchSession, now: number, dt: number): void {
  const m = s.mission;
  if (!m || s.phase !== 'live') return;
  const def = m.def;

  m.timeLeftMs = def.timeLimitMs - (now - s.startedAt);
  if (m.timeLeftMs <= 0) {
    m.timeLeftMs = 0;
    m.reason = 'timeout';
    s.beginOutro('failed', now);
    sendMission(s, m, now);
    return;
  }

  tryPickups(s, m);

  // objective 1: every hostile down
  if (m.stage === 0 && s.enemies.length > 0 && s.enemies.every((e) => e.state === 5)) advanceStage(s, 1, now);

  // objective 3: the hostage follows its rescuer to an extraction point
  if (m.stage === 2) {
    const h = s.hostage;
    const r = h.by !== null ? s.players.get(h.by) : undefined;
    if (r && !r.dead && r.connected) {
      followEscort(s, m, r, now, dt);
      let at = false;
      for (const e of s.map.extraction) {
        if (dist2D(h.x, h.z, e[0], e[2]) <= EXTRACT_RANGE && Math.abs(h.y - e[1]) < 1.5 && dist2D(r.x, r.z, h.x, h.z) <= ESCORT_RANGE) {
          at = true;
          break;
        }
      }
      m.extractProgress = at ? Math.min(1, m.extractProgress + (dt * 1000) / def.extractMs) : Math.max(0, m.extractProgress - dt * 1.5);
      if (m.extractProgress >= 1) {
        m.reason = 'extracted';
        s.beginOutro('success', now);
        sendMission(s, m, now);
        return;
      }
    } else {
      m.extractProgress = 0;
      // the rescuer left the match: hand the escort over to the nearest operator still standing
      if (!r || !r.connected) {
        let next: PlayerState | null = null;
        let bestD = Infinity;
        for (const p of s.players.values()) {
          if (p.bot || p.dead || !p.connected) continue;
          const d = dist2D(p.x, p.z, h.x, h.z) + Math.abs(p.y - h.y) * 3;
          if (d < bestD) {
            bestD = d;
            next = p;
          }
        }
        if (next) h.by = next.id;
      }
    }
  }

  if (now - m.lastSentAt >= 250) sendMission(s, m, now);
}

