// Campaign gate (no browser needed): mission setup, objective sequencing, failure, unlocking, rewards,
// persistence and the smarter hostile AI. Boots the real server on a temporary database and drives
// WebSocket clients through whole missions.
// Run with: npm run test:missions
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { groundAt, moveCharacter, resolveCircle, segmentBlocked, STEP_H, type Body } from '../shared/collision.js';
import { ENEMY, ENEMY_STATE, F_CROUCH, F_SPRINT, PLAYER } from '../shared/constants.js';
import { MAPS, type MapDef } from '../shared/map.js';
import { yawPitchTo, type Vec3 } from '../shared/math.js';
import { getMission, isUnlocked, levelForXp, MISSIONS, missionRank, missionXp, xpForLevel, type MissionDef } from '../shared/missions.js';
import { ES, PS, type ClientMsg, type ServerMsg } from '../shared/protocol.js';
import { openDatabase } from '../server/db/index.js';
import { ProgressRepo } from '../server/db/progressRepo.js';
import { Repo } from '../server/db/repo.js';
import { Nav } from '../server/sim/nav.js';
import { MatchSession, type Enemy, type PlayerState } from '../server/sim/matchSession.js';
import { missionPosts } from '../server/sim/missionDirector.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
type Snap = Msg<'snapshot'>;

class TestClient {
  readonly ws: WebSocket;
  readonly log: ServerMsg[] = [];
  pid = 0;
  snap: Snap | null = null;
  matchEnd: Msg<'match_end'> | null = null;
  mission: Msg<'mission'> | null = null;
  corrected: { p: Vec3; yaw: number } | null = null;
  readonly waiters: { t: string; pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }[] = [];

  constructor(
    readonly name: string,
    readonly port: number,
  ) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as ServerMsg;
      this.log.push(m);
      if (m.t === 'welcome') this.pid = m.pid;
      else if (m.t === 'snapshot') this.snap = m;
      else if (m.t === 'match_end') this.matchEnd = m;
      else if (m.t === 'mission') this.mission = m;
      else if (m.t === 'correct') this.corrected = { p: m.p, yaw: m.yaw };
      for (const w of [...this.waiters]) {
        if (w.t === m.t && w.pred(m)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(m);
        }
      }
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(m: ClientMsg): void {
    this.ws.send(JSON.stringify(m));
  }

  wait<T extends ServerMsg['t']>(t: T, pred: (m: Msg<T>) => boolean = () => true, timeout = 15000): Promise<Msg<T>> {
    const hit = this.log.find((m) => m.t === t && pred(m as Msg<T>)) as Msg<T> | undefined;
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: timed out waiting for "${t}"`)), timeout);
      this.waiters.push({ t, pred: (m) => pred(m as Msg<T>), resolve: (m) => ((clearTimeout(timer), resolve(m as Msg<T>)) as unknown as void) });
    });
  }

  /** Forget everything received so far (so the next wait() blocks for a fresh message). */
  clearLog(): void {
    this.log.length = 0;
  }

  row(id: number, enemy = false): number[] | undefined {
    const rows = this.snap ? (enemy ? this.snap.es : this.snap.ps) : [];
    return rows.find((r) => r[enemy ? ES.ID : PS.ID] === id);
  }

  close(): void {
    this.ws.close();
  }
}

async function getJson<T>(port: number, url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(`http://127.0.0.1:${port}${url}`);
  return { status: res.status, body: (await res.json()) as T };
}

function startServer(port: number, db: string, damageScale: string, log: { text: string }): ChildProcess {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', BREACHCAM_DB: db, ENEMY_DAMAGE_SCALE: damageScale },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (d) => (log.text += String(d)));
  server.stderr?.on('data', (d) => (log.text += String(d)));
  return server;
}

async function waitForHealth(port: number): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    try {
      const h = await getJson<{ status: string }>(port, '/api/health');
      if (h.body.status === 'ok') return true;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  return false;
}

/** Drives one operator through a mission over the real protocol: walks the nav graph, shoots what it sees. */
class Bot {
  /** The operator's own character controller, exactly like the browser client: walls, stairs, gravity. */
  readonly body: Body = { x: 0, y: 0, z: 0, vy: 0, grounded: true };
  n = 0;
  fireId = 0;
  shots = 0;
  private lastRow: number[] | null = null;
  constructor(
    readonly c: TestClient,
    readonly map: MapDef,
    readonly nav: Nav,
  ) {}

  get x(): number {
    return this.body.x;
  }
  get y(): number {
    return this.body.y;
  }
  get z(): number {
    return this.body.z;
  }

  /** Start from the position the server reports (spawn). */
  sync(): void {
    const r = this.c.row(this.c.pid);
    if (!r) return;
    Object.assign(this.body, { x: r[PS.X]!, y: r[PS.Y]!, z: r[PS.Z]!, vy: 0, grounded: true });
    this.lastRow = r;
  }

  sendState(sprint: boolean): void {
    this.c.send({ t: 'state', n: ++this.n, p: [this.body.x, this.body.y, this.body.z], yaw: 0, pitch: 0, f: sprint ? 2 : 0 });
  }

  /** One 50 ms step towards (gx, gz); the server may pull us back with a `correct`. */
  private step(gx: number, gz: number, sprint: boolean): void {
    const d = Math.hypot(gx - this.body.x, gz - this.body.z);
    if (d > 1e-4) moveCharacter(this.body, ((gx - this.body.x) / d) * Math.min(d, (sprint ? PLAYER.sprint : PLAYER.walk) * 0.05), ((gz - this.body.z) / d) * Math.min(d, (sprint ? PLAYER.sprint : PLAYER.walk) * 0.05), 0.05, PLAYER.radius, PLAYER.height, this.map.colliders, this.map.bounds);
    this.sendState(sprint);
  }

  /** Adopt a server position when it differs from ours (corrections, or a respawn). */
  private followServer(): void {
    const r = this.c.row(this.c.pid);
    if (r && r !== this.lastRow) {
      this.lastRow = r;
      if (Math.hypot(r[PS.X]! - this.body.x, r[PS.Z]! - this.body.z) > 0.8 || Math.abs(r[PS.Y]! - this.body.y) > 0.8) Object.assign(this.body, { x: r[PS.X]!, y: r[PS.Y]!, z: r[PS.Z]!, vy: 0, grounded: true });
    }
    if (this.c.corrected) {
      Object.assign(this.body, { x: this.c.corrected.p[0], y: this.c.corrected.p[1], z: this.c.corrected.p[2] });
      this.c.corrected = null;
    }
  }

  shoot(tx: number, ty: number, tz: number): void {
    const me = this.c.snap?.me;
    if (me && me.ammo === 0 && me.reload === 0) {
      this.c.send({ t: 'reload' }); // empty magazine: change it before the next shot
      return;
    }
    const o: Vec3 = [this.x, this.y + PLAYER.eye, this.z];
    const { yaw, pitch } = yawPitchTo(o, [tx, ty, tz]);
    const cp = Math.cos(pitch);
    this.c.send({ t: 'fire', id: ++this.fireId, o, d: [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp] });
    this.shots++;
  }

  /** Nearest living hostile with a clear line to its head. */
  visibleEnemy(maxDist = 40): { id: number; x: number; y: number; z: number } | null {
    let best: { id: number; x: number; y: number; z: number } | null = null;
    let bestD = maxDist;
    for (const r of this.c.snap?.es ?? []) {
      if (r[ES.STATE] === ENEMY_STATE.DEAD) continue;
      const d = Math.hypot(r[ES.X]! - this.x, r[ES.Z]! - this.z);
      if (d >= bestD) continue;
      if (segmentBlocked([this.x, this.y + PLAYER.eye, this.z], [r[ES.X]!, r[ES.Y]! + 1.62, r[ES.Z]!], this.map.colliders)) continue;
      best = { id: r[ES.ID]!, x: r[ES.X]!, y: r[ES.Y]!, z: r[ES.Z]! };
      bestD = d;
    }
    return best;
  }

  /** Walk the nav graph to (tx, ty, tz). `each` runs every step; return true to stop early. */
  async walkTo(tx: number, ty: number, tz: number, stopDist: number, each: () => boolean | void, timeoutMs = 90000): Promise<boolean> {
    const t0 = Date.now();
    let path = this.nav.pathFrom(this.x, this.y, this.z, tx, ty, tz);
    let i = 0;
    let lastX = this.x;
    let lastZ = this.z;
    let stuckAt = Date.now();
    let replanAt = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      this.sync();
      if (each() === true) return true;
      const wp = i < path.length ? this.nav.node(path[i]!) : null;
      const gx = wp ? wp.x : tx;
      const gz = wp ? wp.z : tz;
      const gy = wp ? wp.y : ty;
      const d = Math.hypot(gx - this.x, gz - this.z);
      const last = i >= path.length;
      if (last ? d <= stopDist && Math.abs(this.y - ty) < 1.2 : d < 0.4 && Math.abs(this.y - gy) < 0.8) {
        if (last) return true;
        i++;
        continue;
      }
      this.step(gx, gz, true);
      this.followServer();
      if (Math.hypot(this.x - lastX, this.z - lastZ) > 0.2) {
        lastX = this.x;
        lastZ = this.z;
        stuckAt = Date.now();
      } else if (Date.now() - stuckAt > 1500) {
        // blocked: skip the waypoint, or plan again from where the server put us
        stuckAt = Date.now();
        if (!last) i++;
        else {
          this.sync();
          path = this.nav.pathFrom(this.x, this.y, this.z, tx, ty, tz);
          i = 0;
        }
      }
      if (Date.now() - replanAt > 6000) {
        replanAt = Date.now();
        path = this.nav.pathFrom(this.x, this.y, this.z, tx, ty, tz);
        i = 0;
      }
      await sleep(50);
    }
    return false;
  }

  /** Shoot every hostile that shows itself, walk to the ones that hide. */
  async clearHostiles(timeoutMs = 240000): Promise<boolean> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      this.sync();
      const alive = (this.c.snap?.es ?? []).filter((r) => r[ES.STATE] !== ENEMY_STATE.DEAD);
      if (!alive.length) return true;
      const seen = this.visibleEnemy();
      if (seen) {
        this.shoot(seen.x, seen.y + 1.62, seen.z);
        await sleep(100);
        continue;
      }
      // closest one by straight line: go and find it
      let target = alive[0]!;
      for (const r of alive) if (Math.hypot(r[ES.X]! - this.x, r[ES.Z]! - this.z) < Math.hypot(target[ES.X]! - this.x, target[ES.Z]! - this.z)) target = r;
      await this.walkTo(target[ES.X]!, target[ES.Y]!, target[ES.Z]!, 3, () => this.visibleEnemy() !== null, 20000);
    }
    return false;
  }
}

// ------------------------------------------------------------------ static checks
function freeSpot(map: MapDef, p: Vec3): string | null {
  const q = { x: p[0], z: p[2] };
  resolveCircle(q, PLAYER.radius, p[1] + STEP_H, p[1] + PLAYER.height, map.colliders);
  if (Math.hypot(q.x - p[0], q.z - p[2]) > 1e-3) return 'inside a collider';
  const g = groundAt(p[0], p[2], PLAYER.radius * 0.55, p[1] + STEP_H, map.colliders);
  return Math.abs(g - p[1]) > 0.02 ? `not on the ground (ground ${g.toFixed(2)})` : null;
}

/** Nav nodes reachable from the first spawn. */
function reachableNodes(map: MapDef, nav: Nav): Set<number> {
  const sp = map.spawns[0]!.pos;
  const start = nav.nearest(sp[0], sp[1], sp[2]);
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length) {
    const id = queue.shift()!;
    for (const nb of nav.node(id).links) {
      if (!seen.has(nb)) {
        seen.add(nb);
        queue.push(nb);
      }
    }
  }
  return seen;
}

function staticChecks(): void {
  console.log('\n1. Mission definitions (static)');
  const counts = MISSIONS.map((m) => m.enemyCount);
  check('three missions, levels 1-3, on safehouse / warehouse / compound', MISSIONS.length === 3 && MISSIONS.every((m, i) => m.level === i + 1) && MISSIONS.map((m) => m.mapId).join() === 'safehouse,warehouse,compound');
  check('enemy count rises with the level', counts[0]! < counts[1]! && counts[1]! < counts[2]!, counts.join(' → '));
  check(
    'difficulty rises: faster reactions, harder hits, more damage',
    MISSIONS.every((m, i) => i === 0 || (m.tuning.reactionMs < MISSIONS[i - 1]!.tuning.reactionMs && m.tuning.baseHit > MISSIONS[i - 1]!.tuning.baseHit && m.tuning.damage > MISSIONS[i - 1]!.tuning.damage)),
    MISSIONS.map((m) => `${m.tuning.reactionMs}ms/${m.tuning.baseHit}/${m.tuning.damage}`).join(' · '),
  );
  check('level 1 is gentle: 5 hostiles, 0.95 s reaction, 9 damage, 50% cover', MISSIONS[0]!.enemyCount === 5 && MISSIONS[0]!.tuning.reactionMs >= 900 && MISSIONS[0]!.tuning.damage <= 10 && MISSIONS[0]!.tuning.cover <= 0.5);
  check('every mission has the three sequential objectives', MISSIONS.every((m) => m.objectives.map((o) => o.type).join() === 'clear,rescue,escort'));
  check('every mission has a briefing, an operation name, a time limit and rewards', MISSIONS.every((m) => m.opName.length > 8 && m.briefing.length >= 2 && m.timeLimitMs > 0 && m.rewards.xp > 0));
  for (const m of MISSIONS) {
    const map = MAPS[m.mapId]!;
    const nav = new Nav(map);
    const reach = reachableNodes(map, nav);
    const bad = m.pickups.filter((p) => freeSpot(map, p.pos) !== null);
    check(`${m.mapId}: ${m.pickups.length} health pickups are free standing spots`, bad.length === 0, bad.map((p) => `${p.pos}: ${freeSpot(map, p.pos)}`).join('; '));
    const unreachable = m.pickups.filter((p) => !reach.has(nav.nearest(p.pos[0], p.pos[1], p.pos[2])));
    check(`${m.mapId}: every pickup is reachable on foot from the spawn`, unreachable.length === 0, unreachable.map((p) => p.pos.join(',')).join(' '));
    const floors = new Set(m.pickups.map((p) => (p.pos[1] > 1 ? 'upper' : 'ground')));
    check(`${m.mapId}: pickups on both floors`, floors.size === 2);
    const posts = missionPosts(nav, map, m.enemyCount, 1);
    check(`${m.mapId}: ${m.enemyCount} hostile posts`, posts.length === m.enemyCount, `${posts.length}`);
    const postsOk = posts.every((p) => freeSpot(map, p.pos) === null && p.patrol.length >= 2 && p.patrol.every((id) => reach.has(id)));
    check(`${m.mapId}: posts are free standing spots with reachable patrol waypoints`, postsOk);
    const upper = posts.filter((p) => p.patrol.some((id) => nav.node(id).y > 1)).length;
    check(`${m.mapId}: patrol routes reach the upper floors`, upper >= 1, `${upper}/${posts.length} routes include an upper waypoint`);
    check(`${m.mapId}: has extraction points`, map.extraction.length >= 1, `${map.extraction.length}`);
  }

  console.log('\n2. Rank / XP rules (pure)');
  check('rank S for a fast, accurate, clean run', missionRank(60_000, 300_000, 0.6, 0) === 'S');
  check('rank C for a slow, inaccurate, costly run', missionRank(580_000, 300_000, 0.05, 140) === 'C');
  const ranks = [100_000, 330_000, 420_000, 580_000].map((t) => missionRank(t, 300_000, 0.5, 30));
  check('rank falls as the clock runs', ranks.join('') === 'SABC' && missionRank(100_000, 300_000, 0.45, 40) === 'S' && missionRank(100_000, 300_000, 0.2, 100) === 'B', ranks.join(' → '));
  check('XP: base × rank multiplier, first-clear bonus once', missionXp(MISSIONS[0]!, 'B', false) === 500 && missionXp(MISSIONS[0]!, 'S', false) === 750 && missionXp(MISSIONS[0]!, 'B', true) === 750);
  check('level curve', levelForXp(0) === 1 && levelForXp(199) === 1 && levelForXp(200) === 2 && levelForXp(xpForLevel(5)) === 5 && levelForXp(xpForLevel(5) - 1) === 4);
  check('unlocking is sequential', isUnlocked('m1_safehouse', []) && !isUnlocked('m2_warehouse', []) && isUnlocked('m2_warehouse', ['m1_safehouse']) && !isUnlocked('m3_compound', ['m1_safehouse']) && isUnlocked('m3_compound', ['m1_safehouse', 'm2_warehouse']));
  check('unknown mission ids are rejected', getMission('nope') === null && getMission(42) === null);
}

// ------------------------------------------------------------------ unit checks against the session (fake clock)
function makePlayer(id: number, username: string): PlayerState {
  return {
    id,
    username,
    roomCode: null,
    ready: false,
    connected: true,
    spawnIndex: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    flags: 0,
    hp: PLAYER.maxHp,
    dead: false,
    respawnAt: 0,
    ammo: 30,
    reserve: 90,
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
    team: 0,
    bot: false,
  };
}

function unitChecks(tmp: string): void {
  console.log('\n3. Session unit checks (fake clock, temporary database)');
  const dbPath = path.join(tmp, `unit-${process.pid}.db`);
  const db = openDatabase(dbPath);
  const repo = new Repo(db);
  const progress = new ProgressRepo(db);
  const sent: { id: number; msg: ServerMsg }[] = [];
  const send = (id: number, msg: ServerMsg): void => {
    sent.push({ id, msg });
  };
  const row = repo.getOrCreatePlayer('Clock');
  const def: MissionDef = { ...MISSIONS[0]!, tuning: { ...MISSIONS[0]!.tuning, cover: 1 } };
  const map = MAPS[def.mapId]!;
  const matchId = repo.startMatch('UNIT1', map.name, [row.id]);
  const p = makePlayer(row.id, 'Clock');
  const s = new MatchSession(matchId, map, repo, send, 0, [p], def, progress);
  const dt = 1000 / 30;
  let now = 0;
  const run = (seconds: number, each?: () => void): void => {
    for (let t = 0; t < seconds * 1000; t += dt) {
      now += dt;
      each?.();
      if (s.phase === 'live') p.hp = PLAYER.maxHp; // the operator is only a target for the AI here
      s.tick(now);
    }
  };

  check('mission starts with the full hostile count and the clear objective', s.enemies.length === def.enemyCount && s.mission?.stage === 0 && s.missionStart()?.objectives.length === 3, `${s.enemies.length} hostiles`);

  // patrol: over two minutes every hostile leaves its post, and some climb to another floor
  p.x = 100; // far outside the map: nobody can see the operator while they patrol
  p.z = 100;
  const visited = s.enemies.map((e) => new Set<string>([`${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)}`]));
  const floors = new Set<number>();
  run(120, () => {
    s.enemies.forEach((e, i) => {
      visited[i]!.add(`${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)}`);
      floors.add(Math.round(e.y));
    });
  });
  check('hostiles patrol between waypoints', visited.every((v) => v.size >= 3), visited.map((v) => v.size).join(','));
  check('patrols cover more than one floor', floors.size >= 2, [...floors].sort().join(' / '));
  check('no hostile left the map or fell through the floor', s.enemies.every((e) => e.y >= -0.01 && e.x > map.bounds.minX && e.x < map.bounds.maxX && e.z > map.bounds.minZ && e.z < map.bounds.maxZ));

  // footsteps: sprinting past an unaware hostile that cannot see the operator brings it over
  // (every hostile goes back to its patrol first, so both runs below start from the same state)
  const calm = (): void => {
    for (const e of s.enemies) {
      e.state = ENEMY_STATE.PATROL;
      e.path.length = 0;
      e.targetId = null;
      e.hasLastSeen = false;
      e.behavior = 0;
      e.heardAt = -1e9;
    }
  };
  // a hostile and a spot 6 m from it with a wall between them and two metres of clear floor to run on
  let spot: { e: Enemy; from: Vec3 } | null = null;
  const free = (x: number, y: number, z: number): boolean => {
    const q = { x, z };
    resolveCircle(q, PLAYER.radius, y + STEP_H, y + PLAYER.height, map.colliders);
    return Math.hypot(q.x - x, q.z - z) < 1e-3 && Math.abs(groundAt(x, z, PLAYER.radius * 0.55, y + STEP_H, map.colliders) - y) < 0.02;
  };
  for (const e of s.enemies) {
    for (let a = 0; a < 16 && !spot; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const sx = e.x + Math.cos(ang) * 6;
      const sz = e.z + Math.sin(ang) * 6;
      const tx = e.x + Math.cos(ang) * 4;
      const tz = e.z + Math.sin(ang) * 4;
      if (!free(sx, e.y, sz) || !free((sx + tx) / 2, e.y, (sz + tz) / 2) || !free(tx, e.y, tz)) continue;
      // the whole run stays out of the hostile's sight
      if (!segmentBlocked([sx, e.y + ENEMY.eye, sz], [e.x, e.y + ENEMY.eye, e.z], map.colliders)) continue;
      if (!segmentBlocked([tx, e.y + ENEMY.eye, tz], [e.x, e.y + ENEMY.eye, e.z], map.colliders)) continue;
      spot = { e, from: [sx, e.y, sz] };
    }
    if (spot) break;
  }
  check('test setup: found a spot to sprint near a hostile', spot !== null);
  if (spot) {
    const listener = spot.e;
    let n = 0;
    // six steps of 0.3 m (6 m/s) from the spot towards the listener: each state is the next position,
    // the server owns the old one and measures how far the operator moved since
    const walk = (f: number): void => {
      let x = spot.from[0];
      const y = spot.from[1];
      let z = spot.from[2];
      p.x = x;
      p.y = y;
      p.z = z;
      p.lastStateAt = 0; // the first state only places the operator
      now += 50;
      s.handleState(p, { t: 'state', n: ++n, p: [x, y, z], yaw: 0, pitch: 0, f }, now);
      const k = Math.hypot(listener.x - x, listener.z - z);
      for (let i = 0; i < 6; i++) {
        now += 50;
        x += ((listener.x - x) / k) * 0.3;
        z += ((listener.z - z) / k) * 0.3;
        s.handleState(p, { t: 'state', n: ++n, p: [x, y, z], yaw: 0, pitch: 0, f }, now);
      }
    };
    calm();
    walk(F_SPRINT);
    check('sprinting footsteps alert a nearby hostile that cannot see the operator', listener.state === ENEMY_STATE.ALERT, `state ${listener.state}`);
    // the same steps taken crouched are silent
    calm();
    now += 2000;
    walk(F_CROUCH);
    check('crouch-walking is silent', s.enemies.every((e) => e.state === ENEMY_STATE.PATROL), `state ${listener.state}`);
  }

  // gunshot: everyone in earshot investigates
  for (const e of s.enemies) e.state = ENEMY_STATE.PATROL;
  p.x = map.spawns[0]!.pos[0];
  p.y = map.spawns[0]!.pos[1];
  p.z = map.spawns[0]!.pos[2];
  now += 2000;
  s.handleFire(p, { t: 'fire', id: 1, o: [p.x, p.y + 1.62, p.z], d: [0, 0, 1] }, now);
  const alerted = s.enemies.filter((e) => e.state === ENEMY_STATE.ALERT).length;
  check('a gunshot sends the hostiles in earshot to investigate', alerted >= 1, `${alerted}/${s.enemies.length} alerted`);

  // hurt → cover → peek → shoot → back to cover
  const fighter = s.enemies.find((e) => e.state === ENEMY_STATE.ALERT) ?? s.enemies[0]!;
  const sp = map.spawns[0]!.pos;
  // put the operator in view of the hostile, a few metres away on the same floor
  fighter.x = sp[0];
  fighter.y = sp[1];
  fighter.z = sp[2] - 2.5;
  fighter.path.length = 0;
  fighter.state = ENEMY_STATE.PATROL;
  p.x = sp[0];
  p.y = sp[1];
  p.z = sp[2];
  p.lastStateAt = 0;
  s.handleState(p, { t: 'state', n: 100, p: [p.x, p.y, p.z], yaw: 0, pitch: 0, f: 0 }, now);
  run(1.5);
  check('a hostile that sees an operator turns to fight', fighter.state === ENEMY_STATE.ATTACK || fighter.state === ENEMY_STATE.CHASE, `state ${fighter.state}`);
  fighter.hp = 30;
  fighter.state = ENEMY_STATE.ATTACK;
  fighter.lastSeenX = p.x;
  fighter.lastSeenY = p.y;
  fighter.lastSeenZ = p.z;
  fighter.hasLastSeen = true;
  const before = sent.length;
  let sawCover = false;
  let sawPeek = false;
  let shotFromPeek = false;
  let coverHidden = false;
  run(25, () => {
    if (fighter.behavior === 1 && !sawCover) {
      sawCover = true;
      // reaching the cover spot must really hide it from the operator's eye
      for (let t = 0; t < 6 && fighter.behavior === 1 && Math.hypot(fighter.x - fighter.coverX, fighter.z - fighter.coverZ) > 0.4; t++) run(1);
      coverHidden = segmentBlocked([fighter.x, fighter.y + 1.55, fighter.z], [p.x, p.y + 1.62, p.z], map.colliders) || segmentBlocked([fighter.x, fighter.y + 1.0, fighter.z], [p.x, p.y + 1.62, p.z], map.colliders);
    }
    if (fighter.behavior === 2) {
      sawPeek = true;
      if (sent.slice(before).some((m) => m.msg.t === 'enemy_shot' && m.msg.eid === fighter.id)) shotFromPeek = true;
    }
  });
  check('a hurt hostile runs for cover that really blocks the line of sight', sawCover && coverHidden, `cover (${fighter.coverX.toFixed(1)}, ${fighter.coverY.toFixed(1)}, ${fighter.coverZ.toFixed(1)})`);
  check('it peeks out of cover and shoots back', sawPeek && shotFromPeek);
  check('it survives the fight in cover (not stuck in the open)', fighter.state !== ENEMY_STATE.DEAD);

  // timeout: the clock runs out → failed, nothing awarded
  const deadline = s.startedAt + def.timeLimitMs;
  now = Math.max(now, deadline) + 1;
  s.tick(now);
  now += 5000;
  s.tick(now);
  const end = sent.find((m) => m.msg.t === 'match_end')?.msg as Msg<'match_end'> | undefined;
  check('running out of time fails the mission', s.phase === 'done' && end?.result === 'failed' && end.mission?.reason === 'timeout', `result ${end?.result}, reason ${end?.mission?.reason}`);
  check('a failed mission awards no XP and no rank', !!end?.mission && end.mission.players[0]!.xp === 0 && end.mission.players[0]!.rank === null);
  check('a failed mission is recorded as an attempt', progress.progress(row.id).missions[0]!.attempts === 1 && progress.progress(row.id).missions[0]!.completed === false);
  const again = progress.award({ matchId, playerId: row.id, mission: def, result: 'failed', reason: 'timeout', rank: null, timeMs: 1000, kills: 0, accuracy: 0 });
  check('a match pays out exactly once (second award is a no-op)', again.awarded === false && progress.progress(row.id).missions[0]!.attempts === 1);
  db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
}

/** An old database (schema version 1, with data) must survive the upgrade untouched. */
function migrationCheck(tmp: string): void {
  console.log('\n4. Migration (old database → new schema)');
  const dbPath = path.join(tmp, `legacy-${process.pid}.db`);
  const old = new DatabaseSync(dbPath);
  old.exec('CREATE TABLE players (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, kills INTEGER NOT NULL DEFAULT 0, deaths INTEGER NOT NULL DEFAULT 0, shots_fired INTEGER NOT NULL DEFAULT 0, shots_hit INTEGER NOT NULL DEFAULT 0, matches_played INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, hostages_rescued INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')))');
  old.exec('CREATE TABLE matches (id INTEGER PRIMARY KEY AUTOINCREMENT, room_code TEXT NOT NULL, map_name TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN (\'live\',\'ended\',\'aborted\')), started_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')), ended_at TEXT, winner_name TEXT)');
  old.exec('CREATE TABLE match_players (match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE, player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, kills INTEGER NOT NULL DEFAULT 0, deaths INTEGER NOT NULL DEFAULT 0, accuracy REAL NOT NULL DEFAULT 0, rescued_hostage INTEGER NOT NULL DEFAULT 0 CHECK (rescued_hostage IN (0,1)), PRIMARY KEY (match_id, player_id))');
  old.exec("INSERT INTO players (username, kills, wins) VALUES ('OldTimer', 41, 7)");
  old.exec("INSERT INTO matches (room_code, map_name, status, winner_name) VALUES ('ABCDE', 'compound_v1', 'ended', 'OldTimer')");
  old.exec('INSERT INTO match_players (match_id, player_id, kills, accuracy) VALUES (1, 1, 41, 0.5)');
  old.exec('PRAGMA user_version = 1');
  old.close();
  const db = openDatabase(dbPath);
  const p = db.prepare('SELECT username, kills, wins FROM players').get() as { username: string; kills: number; wins: number };
  const m = db.prepare('SELECT room_code, status FROM matches').get() as { room_code: string; status: string };
  const mp = db.prepare('SELECT kills, accuracy FROM match_players').get() as { kills: number; accuracy: number };
  check('existing rows survive the upgrade', p.username === 'OldTimer' && p.kills === 41 && p.wins === 7 && m.room_code === 'ABCDE' && m.status === 'ended' && mp.kills === 41);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
  check('campaign tables are added', ['player_progress', 'mission_progress', 'mission_awards'].every((t) => tables.includes(t)));
  check('re-opening the migrated database is a no-op', (openDatabase(dbPath).prepare('PRAGMA user_version').get() as { user_version: number }).user_version >= 2);
  const pr = new ProgressRepo(db);
  const oldRow = new Repo(db).getPlayer('OldTimer')!;
  check('an existing operator starts at level 1 with no missions done', pr.progress(oldRow.id).level === 1 && pr.progress(oldRow.id).xp === 0 && pr.progress(oldRow.id).missions.every((x) => !x.completed));
  db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
}

// ------------------------------------------------------------------ end to end
async function main(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'breachcam-missions-'));
  const log = { text: '' };
  const portA = 3471 + Math.floor(Math.random() * 40);
  const portB = portA + 1;
  const dbA = path.join(tmp, 'campaign.db');
  const dbB = path.join(tmp, 'doomed.db');
  let serverA: ChildProcess | null = null;
  let serverB: ChildProcess | null = null;
  const clients: TestClient[] = [];

  try {
    staticChecks();
    unitChecks(tmp);
    migrationCheck(tmp);

    console.log('\n5. End to end: completing a mission');
    serverA = startServer(portA, dbA, '0', log);
    check('server boots on a temporary database', await waitForHealth(portA));
    const campaign = await getJson<{ missions: { id: string; level: number; op_name: string; enemy_count: number; time_limit_s: number; objectives: unknown[]; rewards: { xp: number }; briefing: string[] }[] }>(portA, '/api/campaign');
    check('GET /api/campaign lists the three missions with briefing data', campaign.status === 200 && campaign.body.missions.length === 3 && campaign.body.missions.every((m) => m.op_name && m.enemy_count > 0 && m.time_limit_s > 0 && m.objectives.length === 3 && m.rewards.xp > 0 && m.briefing.length > 0));

    const solo = new TestClient('Solo', portA);
    clients.push(solo);
    await solo.open();
    solo.send({ t: 'hello', username: 'Solo' });
    await solo.wait('welcome');
    const before = await getJson<{ player: { xp: number; level: number }; missions: { mission_id: string; unlocked: boolean; completed: boolean }[] }>(portA, '/api/players/Solo/progress');
    check('GET /api/players/:name/progress: level 1, nothing done, only mission 1 open', before.status === 200 && before.body.player.level === 1 && before.body.player.xp === 0 && before.body.missions.map((m) => m.unlocked).join() === 'true,false,false');

    solo.send({ t: 'campaign_start', mission: 'm2_warehouse' });
    const locked = await solo.wait('error');
    check('a locked mission is refused by the server', locked.code === 'MISSION_LOCKED');
    solo.clearLog();
    solo.send({ t: 'campaign_start', mission: 'nope' });
    check('an unknown mission is refused', (await solo.wait('error')).code === 'BAD_MISSION');

    // two operators starting the same mission never share a room
    const other = new TestClient('Other', portA);
    clients.push(other);
    await other.open();
    other.send({ t: 'hello', username: 'Other' });
    await other.wait('welcome');
    solo.clearLog();
    other.clearLog();
    solo.send({ t: 'campaign_start', mission: 'm1_safehouse' });
    other.send({ t: 'campaign_start', mission: 'm1_safehouse' });
    const [roomA, roomB] = await Promise.all([solo.wait('lobby_state'), other.wait('lobby_state')]);
    check('campaign entry opens a unique room per operator', roomA.code !== roomB.code && roomA.mission === 'm1_safehouse' && roomB.mission === 'm1_safehouse', `${roomA.code} / ${roomB.code}`);
    const lobbies = await getJson<{ lobbies: { room_code: string; status: string; mission?: string }[] }>(portA, '/api/lobbies');
    check('the campaign rooms are listed as in countdown, not joinable', lobbies.body.lobbies.filter((l) => l.mission === 'm1_safehouse').every((l) => l.status === 'countdown'));
    other.send({ t: 'lobby_leave' });
    await other.wait('lobby_left');

    const start = await solo.wait('match_start');
    const def = MISSIONS[0]!;
    const map = MAPS[def.mapId]!;
    const nav = new Nav(map);
    check('match_start carries the mission and the right map', start.map === 'safehouse' && start.mission?.id === def.id && start.mission.pickups.length === def.pickups.length && start.enemies.length === def.enemyCount, `${start.enemies.length} hostiles, ${start.mission?.pickups.length} pickups`);
    const bot = new Bot(solo, map, nav);
    await solo.wait('snapshot');
    bot.sync();
    const first = solo.mission!;
    check('the mission starts on "clear" with a running clock', first.state.stage === 0 && first.state.hostilesLeft === def.enemyCount && first.state.timeLeftMs > def.timeLimitMs - 5000);

    // the hostage cannot be freed before the house is clear
    const h = map.hostage.pos;
    await bot.walkTo(h[0], h[1], h[2], 1.6, () => false, 60000);
    solo.send({ t: 'interact' });
    await sleep(400);
    check('the hostage cannot be secured before every hostile is down', !solo.log.some((m) => m.t === 'hostage' && m.state === 'securing') && solo.mission?.state.stage === 0);

    const cleared = await bot.clearHostiles();
    if (!cleared) console.log('    bot at', [bot.x, bot.y, bot.z].map((v) => v.toFixed(1)).join(','), 'shots', bot.shots, 'hostiles', (solo.snap?.es ?? []).filter((r) => r[ES.STATE] !== ENEMY_STATE.DEAD).map((r) => `#${r[ES.ID]} st${r[ES.STATE]} hp${r[ES.HP]} (${r[ES.X]},${r[ES.Y]},${r[ES.Z]})`).join(' '), 'ammo', solo.snap?.me.ammo, solo.snap?.me.reserve);
    const stage1 = await solo.wait('mission', (m) => m.state.stage === 1);
    check('clearing every hostile advances to the rescue objective', cleared && stage1.state.hostilesLeft === 0 && stage1.state.objectives[0]!.done && !stage1.state.objectives[1]!.done, `${bot.shots} shots`);

    await bot.walkTo(h[0], h[1], h[2], 1.6, () => false, 60000);
    solo.send({ t: 'interact' });
    await solo.wait('hostage', (m) => m.state === 'securing');
    const stage2 = await solo.wait('mission', (m) => m.state.stage === 2);
    check('securing the hostage (interact) advances to the escort objective', stage2.state.objectives[1]!.done && !stage2.state.objectives[2]!.done);

    // health pickup: only when hurt
    const ex = map.extraction[0]!;
    await bot.walkTo(ex[0], ex[1], ex[2], 0.5, () => false, 90000);
    const done = await solo.wait('match_end', undefined, 30000);
    const me = done.mission!.players[0]!;
    check('escorting the hostage to extraction completes the mission', done.result === 'success' && done.mission!.reason === 'extracted' && done.mission!.result === 'success');
    check('the result carries kills, accuracy, time, rank and XP', me.kills === def.enemyCount && me.accuracy > 0 && me.accuracy <= 1 && done.duration > 0 && ['S', 'A', 'B', 'C'].includes(me.rank ?? '') && me.xp > 0, `K${me.kills} acc ${(me.accuracy * 100).toFixed(0)}% ${done.duration}s rank ${me.rank} xp ${me.xp}`);
    check('first clear is flagged and unlocks mission 2', me.firstClear && me.unlocked === 'm2_warehouse');
    check('XP follows the rank rule', me.xp === missionXp(def, me.rank!, true));

    const after = await getJson<{ player: { xp: number; level: number }; missions: { mission_id: string; unlocked: boolean; completed: boolean; best_rank: string | null; best_time_ms: number | null; attempts: number }[]; recent: { result: string; xp: number }[] }>(portA, '/api/players/Solo/progress');
    const m1 = after.body.missions.find((m) => m.mission_id === 'm1_safehouse')!;
    check('progress is persisted: mission 1 completed, best rank and time stored', after.body.player.xp === me.xp && m1.completed && m1.best_rank === me.rank && m1.best_time_ms === done.duration * 1000 && m1.attempts === 1, JSON.stringify(after.body.player));
    check('mission 2 is now unlocked, mission 3 is not', after.body.missions.find((m) => m.mission_id === 'm2_warehouse')!.unlocked && !after.body.missions.find((m) => m.mission_id === 'm3_compound')!.unlocked);
    check('the award shows up in the recent list', after.body.recent.length === 1 && after.body.recent[0]!.result === 'success' && after.body.recent[0]!.xp === me.xp);
    const profile = await getJson<{ progress: { xp: number; missions: { mission_id: string; unlocked: boolean }[] } }>(portA, '/api/players/Solo');
    check('GET /api/players/:name embeds the campaign progress', profile.body.progress.xp === me.xp && profile.body.progress.missions.length === 3);
    check('unknown operator progress → 404', (await getJson(portA, '/api/players/Nobody/progress')).status === 404);

    console.log('\n6. End to end: replay, best score and a locked mission');
    solo.send({ t: 'lobby_return' });
    await solo.wait('lobby_state', (m) => m.status === 'lobby');
    solo.clearLog();
    solo.send({ t: 'campaign_start', mission: 'm1_safehouse' });
    const start2 = await solo.wait('match_start');
    const bot2 = new Bot(solo, map, nav);
    await solo.wait('snapshot');
    bot2.sync();
    // leave one hostile alive and quit: the match is aborted and nothing is awarded
    const alive = (solo.snap?.es ?? []).filter((r) => r[ES.STATE] !== ENEMY_STATE.DEAD);
    let victim = alive[0]!;
    for (const r of alive) if (r[ES.Y]! < 1) victim = r; // a ground-floor one is quick to reach
    await bot2.walkTo(victim[ES.X]!, victim[ES.Y]!, victim[ES.Z]!, 4, () => {
      const v = bot2.visibleEnemy();
      if (v) bot2.shoot(v.x, v.y + 1.62, v.z);
    }, 60000);
    await sleep(500);
    solo.send({ t: 'lobby_leave' });
    await solo.wait('lobby_left');
    const mid = await getJson<{ player: { xp: number }; missions: { mission_id: string; attempts: number; best_time_ms: number | null }[] }>(portA, '/api/players/Solo/progress');
    check('abandoning a mission awards nothing', mid.body.player.xp === me.xp && mid.body.missions[0]!.attempts === 1 && start2.matchId !== start.matchId);
    const matches = await getJson<{ matches: { id: number; status: string }[] }>(portA, '/api/matches');
    check('the abandoned match is closed as aborted', matches.body.matches.find((m) => m.id === start2.matchId)?.status === 'aborted');

    console.log('\n7. End to end: failing a mission (lethal hostiles)');
    serverB = startServer(portB, dbB, '40', log);
    check('second server boots', await waitForHealth(portB));
    const doomed = new TestClient('Doomed', portB);
    clients.push(doomed);
    await doomed.open();
    doomed.send({ t: 'hello', username: 'Doomed' });
    await doomed.wait('welcome');
    doomed.send({ t: 'campaign_start', mission: 'm1_safehouse' });
    await doomed.wait('match_start');
    await doomed.wait('snapshot');
    const bot3 = new Bot(doomed, map, nav);
    bot3.sync();
    // walk into the house without shooting until the hostiles find us
    await bot3.walkTo(map.hostage.pos[0], map.hostage.pos[1], map.hostage.pos[2], 3, () => doomed.matchEnd !== null, 120000);
    const fail = await doomed.wait('match_end', undefined, 60000);
    const dme = fail.mission!.players[0]!;
    check('dying fails the mission', fail.result === 'failed' && fail.mission!.reason === 'kia', `reason ${fail.mission?.reason}`);
    check('a failed mission shows no rank and no XP', dme.rank === null && dme.xp === 0 && dme.progress.xp === 0);
    const dprog = await getJson<{ player: { xp: number }; missions: { mission_id: string; unlocked: boolean; completed: boolean; attempts: number }[] }>(portB, '/api/players/Doomed/progress');
    check('failure is persisted as an attempt and nothing is unlocked', dprog.body.player.xp === 0 && dprog.body.missions[0]!.attempts === 1 && !dprog.body.missions[0]!.completed && !dprog.body.missions[1]!.unlocked);
    doomed.send({ t: 'lobby_return' });
    await doomed.wait('lobby_state', (m) => m.status === 'lobby');
    doomed.clearLog();
    doomed.send({ t: 'campaign_start', mission: 'm1_safehouse' });
    await doomed.wait('match_start');
    check('retry starts the mission again', true);

    // direct SQLite read after the servers are gone
    console.log('\n8. SQLite rows');
    serverA.kill('SIGTERM');
    serverB.kill('SIGTERM');
    await sleep(800);
    const db = new DatabaseSync(dbA, { readOnly: true });
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
    const awards = count('SELECT COUNT(*) AS n FROM mission_awards');
    const mp = db.prepare('SELECT completed, attempts, completions, best_rank FROM mission_progress WHERE mission_id = ?').get('m1_safehouse') as { completed: number; attempts: number; completions: number; best_rank: string };
    const pp = db.prepare('SELECT xp, level FROM player_progress').get() as { xp: number; level: number };
    db.close();
    check('exactly one award row for the one completed match', awards === 1, `awards=${awards}`);
    check('mission_progress row: completed once, best rank kept', mp.completed === 1 && mp.attempts === 1 && mp.completions === 1 && mp.best_rank === me.rank, JSON.stringify(mp));
    check('player_progress row holds XP and level', pp.xp === me.xp && pp.level === levelForXp(me.xp), JSON.stringify(pp));
    const db2 = new DatabaseSync(dbB, { readOnly: true });
    const dAwards = (db2.prepare('SELECT COUNT(*) AS n FROM mission_awards').get() as { n: number }).n;
    const dMp = db2.prepare('SELECT completed, attempts FROM mission_progress WHERE mission_id = ?').get('m1_safehouse') as { completed: number; attempts: number };
    db2.close();
    check('the failed mission left a single failed award row', dAwards === 1 && dMp.completed === 0 && dMp.attempts === 1, `awards=${dAwards} ${JSON.stringify(dMp)}`);
  } catch (err) {
    failures++;
    console.error('\n  ✗ test aborted:', err instanceof Error ? err.stack : err);
    if (log.text) console.error('--- server log ---\n' + log.text.slice(-4000));
  } finally {
    for (const c of clients) c.close();
    serverA?.kill('SIGTERM');
    serverB?.kill('SIGTERM');
    await sleep(300);
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nMISSIONS TEST PASSED\n' : `\nMISSIONS TEST FAILED (${failures} problem${failures === 1 ? '' : 's'})\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
