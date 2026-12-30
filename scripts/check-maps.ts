// Map sanity gate: every map's spawns, hostage, extraction points and enemy posts must be physically
// reachable by walking (the same character controller the client uses), the nav graph must match the
// geometry link by link, and upper floors must really be reachable on foot.
// Run with: npm run test:maps            (all maps)
//           npm run test:maps -- safehouse (one map)
//           npm run test:maps -- --static  (skip the server round-trip)
import { groundAt, moveCharacter, resolveCircle, segmentBlocked, STEP_H, type Body } from '../shared/collision.js';
import { HOSTAGE, PLAYER } from '../shared/constants.js';
import { surfaceAt } from '../shared/audio/scenes.js';
import { MAPS, type MapDef, type PropKind } from '../shared/map.js';
import { VEHICLE_MODELS } from '../shared/mapkit.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Vec3 } from '../shared/math.js';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol.js';
import { Nav } from '../server/sim/nav.js';

const DT = 1 / 60;
/** Per map: an upper-level nav node with solid floor under it, and a direction that faces an upper wall. */
const UPPER: Record<string, { node: number; spot: Vec3; wall: [number, number, number] | null }> = {
  safehouse: { node: 33, spot: [-2.0, 3.2, -1.5], wall: [1, 0, 0] },
  warehouse: { node: 19, spot: [-15.6, 3.2, -15.0], wall: [0, 0, -1] },
  compound: { node: 41, spot: [2.0, 4.8, -15.6], wall: null }, // a corner of the tower platform, clear of the sentry
};
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'));
let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}${detail ? ` — ${detail}` : ''}`);
}

function bodyAt(p: Vec3): Body {
  return { x: p[0], y: p[1], z: p[2], vy: 0, grounded: true };
}

/** Walk in a straight line toward (tx, tz); true when within `tol` and standing at about `ty`. */
function walkTo(b: Body, map: MapDef, tx: number, tz: number, ty: number, tol = 0.3, maxTime = 25): boolean {
  let stuck = 0;
  for (let t = 0; t < maxTime; t += DT) {
    const dx = tx - b.x;
    const dz = tz - b.z;
    const d = Math.hypot(dx, dz);
    if (d <= tol && Math.abs(b.y - ty) <= 0.3) return true;
    if (d < 1e-4) break;
    const step = Math.min(d, PLAYER.sprint * DT);
    const px = b.x;
    const pz = b.z;
    moveCharacter(b, (dx / d) * step, (dz / d) * step, DT, PLAYER.radius, PLAYER.height, map.colliders, map.bounds);
    stuck = Math.hypot(b.x - px, b.z - pz) < 1e-5 ? stuck + DT : 0;
    if (stuck > 1.2) break;
  }
  return false;
}

/** Free-standing spot: on the ground, not inside or touching a collider. */
function freeSpot(map: MapDef, p: Vec3): string | null {
  const q = { x: p[0], z: p[2] };
  resolveCircle(q, PLAYER.radius, p[1] + STEP_H, p[1] + PLAYER.height, map.colliders);
  if (Math.hypot(q.x - p[0], q.z - p[2]) > 1e-3) return 'inside a collider';
  const g = groundAt(p[0], p[2], PLAYER.radius * 0.55, p[1] + STEP_H, map.colliders);
  if (Math.abs(g - p[1]) > 0.02) return `not on the ground (ground ${g.toFixed(2)}, point ${p[1].toFixed(2)})`;
  return null;
}

function checkMap(map: MapDef): void {
  console.log(`\n${map.name} — ${map.title}`);
  const nav = new Nav(map);
  const node = (id: number) => nav.node(id);

  // 1. points are valid standing spots
  map.spawns.forEach((s, i) => check(`spawn ${i} is a free standing spot`, freeSpot(map, s.pos) === null, freeSpot(map, s.pos) ?? `${s.pos}`));
  map.enemies.forEach((e, i) => check(`hostile post ${i} is a free standing spot`, freeSpot(map, e.pos) === null, freeSpot(map, e.pos) ?? `${e.pos}`));
  const hp = map.hostage.pos;
  check('hostage is not inside a collider', !segmentBlocked([hp[0] - 0.3, hp[1] + 1.0, hp[2]], [hp[0] + 0.3, hp[1] + 1.0, hp[2]], map.colliders) && !segmentBlocked([hp[0], hp[1] + 1.0, hp[2] - 0.3], [hp[0], hp[1] + 1.0, hp[2] + 0.3], map.colliders), `${hp}`);
  map.extraction.forEach((e, i) => check(`extraction ${i} is a free standing spot`, freeSpot(map, e) === null, freeSpot(map, e) ?? `${e}`));
  for (const n of map.nav) {
    const err = freeSpot(map, [n.x, n.y, n.z]);
    if (err) check(`nav node ${n.id} is a free standing spot`, false, `${err} at (${n.x}, ${n.y}, ${n.z})`);
  }
  if (map.nav.length) check(`all ${map.nav.length} nav nodes are free standing spots`, true);

  // 2. every nav link can be walked
  const seen = new Set<string>();
  let bad = 0;
  let links = 0;
  for (const a of map.nav) {
    for (const id of a.links) {
      const key = a.id < id ? `${a.id}-${id}` : `${id}-${a.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links++;
      const b = node(id);
      const body = bodyAt([a.x, a.y, a.z]);
      if (!walkTo(body, map, b.x, b.z, b.y)) {
        bad++;
        check(`nav link ${key} is walkable`, false, `stopped at (${body.x.toFixed(2)}, ${body.y.toFixed(2)}, ${body.z.toFixed(2)}) heading for (${b.x}, ${b.y}, ${b.z})`);
      }
    }
  }
  check(`all ${links} nav links are walkable`, bad === 0, bad ? `${bad} blocked` : '');
  for (const a of map.nav) for (const id of a.links) if (!map.nav.some((n) => n.id === id)) check(`nav node ${a.id} links to existing node ${id}`, false);

  // 3. reachability on foot from the first spawn
  const start = map.spawns[0]!;
  const targets: { label: string; pos: Vec3; tol: number; los?: boolean }[] = [
    ...map.spawns.slice(1).map((s, i) => ({ label: `spawn ${i + 1}`, pos: s.pos, tol: 0.3 })),
    ...map.extraction.map((e, i) => ({ label: `extraction ${i}`, pos: e, tol: 0.3 })),
    ...map.enemies.map((e, i) => ({ label: `hostile post ${i}`, pos: e.pos, tol: 0.3 })),
    { label: 'hostage', pos: hp, tol: HOSTAGE.range - 0.3, los: true },
  ];
  let reachedUpper = 0;
  let upperTotal = 0;
  for (const t of targets) {
    const body = bodyAt(start.pos);
    const path = nav.pathFrom(start.pos[0], start.pos[1], start.pos[2], t.pos[0], t.pos[1], t.pos[2]);
    let ok = true;
    for (const id of path) {
      const n = node(id);
      if (n.y > 2) upperTotal++;
      if (!walkTo(body, map, n.x, n.z, n.y)) {
        ok = false;
        check(`${t.label} reachable on foot from spawn 0`, false, `stuck at nav node ${id} (${body.x.toFixed(2)}, ${body.y.toFixed(2)}, ${body.z.toFixed(2)})`);
        break;
      }
      if (n.y > 2 && Math.abs(body.y - n.y) < 0.3) reachedUpper++;
    }
    if (ok && !walkTo(body, map, t.pos[0], t.pos[2], t.pos[1], t.tol)) {
      ok = false;
      check(`${t.label} reachable on foot from spawn 0`, false, `stopped at (${body.x.toFixed(2)}, ${body.y.toFixed(2)}, ${body.z.toFixed(2)}) short of (${t.pos})`);
    }
    if (ok && t.los) {
      // same test as the server's interact handler: sight line to the hostage, stopping short of the chair
      const len = Math.hypot(t.pos[0] - body.x, t.pos[2] - body.z);
      const k = Math.max(0, 1 - 0.5 / Math.max(len, 1e-3));
      if (segmentBlocked([body.x, body.y + 1.2, body.z], [body.x + (t.pos[0] - body.x) * k, t.pos[1] + 0.9, body.z + (t.pos[2] - body.z) * k], map.colliders)) {
        ok = false;
        check(`${t.label} reachable on foot from spawn 0`, false, 'reached the spot but the hostage is behind a wall');
      }
    }
    if (false && t.los && segmentBlocked([body.x, body.y + 1.2, body.z], [t.pos[0], t.pos[1] + 0.9, t.pos[2]], map.colliders)) {
      ok = false;
      check(`${t.label} reachable on foot from spawn 0`, false, 'reached the spot but the hostage is behind a wall');
    }
    if (ok) check(`${t.label} reachable on foot from spawn 0`, true);
  }

  // 4. vertical gameplay
  const upper = map.nav.filter((n) => n.y > 2);
  if (upper.length) {
    check('upper floor is really reached by walking (not just in the graph)', reachedUpper > 0, `${reachedUpper} upper-level waypoints walked`);
    const top = upper[0]!;
    const floorBelow = groundAt(top.x, top.z, 0.1, top.y + 0.01, map.colliders);
    check('an upper-floor waypoint stands on a solid slab', Math.abs(floorBelow - top.y) < 0.02, `ground under node ${top.id} = ${floorBelow.toFixed(2)}`);
  } else {
    console.log('  · single-level map (no upper waypoints)');
  }
}

for (const [id, map] of Object.entries(MAPS)) {
  if (only && only !== id) continue;
  checkMap(map);
}

// ---------------------------------------------------------------------------------------------
// Step 15: the Compound upgrade. The real models, their collision boxes and the dressing must agree
// with the map data (and the files must be there), so a vehicle can never be drawn at the wrong size.
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Bounding box of the first primitive of a GLB, read from its JSON chunk (no glTF loader needed). */
function glbBounds(file: string): { min: number[]; max: number[] } | null {
  if (!existsSync(file)) return null;
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) return null;
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as { meshes: { primitives: { attributes: { POSITION: number } }[] }[]; accessors: { min: number[]; max: number[] }[] };
  const acc = json.accessors[json.meshes[0]!.primitives[0]!.attributes.POSITION]!;
  return { min: acc.min, max: acc.max };
}

function checkCompoundUpgrade(): void {
  console.log('\ncompound upgrade (step 15)');
  const map = MAPS.compound!;
  // vehicles: the table the renderer and the map builder share is measured from the model files
  for (const [kind, spec] of Object.entries(VEHICLE_MODELS)) {
    const b = glbBounds(join(ROOT, 'public/assets/models/tripo', `${spec.file}.glb`));
    const size = b ? b.max.map((v, i) => v - b.min[i]!) : null;
    check(`${kind}: model file is present`, !!size, b ? '' : `public/assets/models/tripo/${spec.file}.glb`);
    if (!size) continue;
    check(
      `${kind}: model is unit length along X with the proportions the collision box is derived from`,
      Math.abs(size[0]! - 1) < 0.01 && Math.abs(size[1]! - spec.height) < 0.02 && Math.abs(size[2]! - spec.width) < 0.02,
      `model ${size.map((v) => v.toFixed(2)).join(' x ')}, table 1 x ${spec.height} x ${spec.width}`,
    );
  }
  const procedural = new Set(['sedan', 'pickup', 'van', 'truck', 'suv']);
  const vehicles = map.props.filter((p) => procedural.has(p.kind) || p.kind in VEHICLE_MODELS);
  check('compound: every vehicle is a real model (no boxy procedural vehicles left)', vehicles.length >= 6 && vehicles.every((p) => p.kind in VEHICLE_MODELS), `${vehicles.length} vehicles: ${[...new Set(vehicles.map((p) => p.kind))].join(', ')}`);
  const fits = vehicles.every((p) => {
    const spec = VEHICLE_MODELS[p.kind as keyof typeof VEHICLE_MODELS];
    const alongX = (p.rot ?? 0) % 2 === 1;
    const long = alongX ? p.w : p.d;
    const short = alongX ? p.d : p.w;
    return Math.abs(long - spec.length) < 0.02 && Math.abs(short - spec.length * spec.width) < 0.02 && Math.abs(p.h - spec.length * spec.height) < 0.02 && (p.y0 ?? 0) === 0;
  });
  check('compound: each vehicle collider matches its model at the drawn length (long side along the vehicle, on the ground)', fits);
  // ground: gravel yard and road, hard floors indoors
  const at = (x: number, z: number): string => surfaceAt(map, x, 0, z, 'gravel');
  check('compound: yard, road and apron are gravel underfoot, building floors are concrete', at(-15, 0) === 'gravel' && at(0, 5) === 'gravel' && at(0, -17) === 'gravel' && at(-16, -17) === 'concrete' && at(16, -16) === 'concrete', `${at(-15, 0)}/${at(0, 5)}/${at(0, -17)}/${at(-16, -17)}/${at(16, -16)}`);
  // dressing
  const decor = (kind: string): number => map.decor.filter((d) => d.kind === kind).length;
  const mats = new Set<string>();
  for (const b of map.boxes) mats.add(b.mat);
  check('compound: real surfaces are used (brick, precast, iron, asphalt, gravel)', ['brickwall', 'precast', 'roadasphalt', 'gravel', 'iron'].every((m) => mats.has(m)));
  check('compound: ground decals, posters, razor wire, skyline and a boom gate are placed', decor('decal') >= 40 && decor('poster') >= 10 && decor('wire') >= 4 && decor('skyline') === 1 && decor('boom') === 1, `${decor('decal')} decals, ${decor('poster')} posters, ${decor('wire')} wire runs`);
  check('compound: curbs line the road', map.boxes.filter((b) => b.tag === 'block' && b.mat === 'precast' && Math.abs(b.max[1] - 0.15) < 1e-6).length >= 4);
  const kinds = new Set<PropKind>(map.props.map((p) => p.kind));
  const clutter: PropKind[] = ['tyre', 'trashbag', 'utilitybox', 'propane', 'shrub', 'steelbarrel'];
  check('compound: water tower landmark and the scanned clutter are placed', kinds.has('watertower') && clutter.every((k) => kinds.has(k)));
  // files
  const files = [
    ...Object.values(VEHICLE_MODELS).map((v) => `public/assets/models/tripo/${v.file}.glb`),
    ...['water_tower', 'industrial_lathe', 'apartment_kitchen', 'bedroom_set'].map((n) => `public/assets/models/tripo/${n}.glb`),
    ...['old_tyre', 'trashbag', 'utility_box_01', 'propane_tank', 'shrub_sorrel_01', 'barrel_03'].map((n) => `public/assets/models/${n}/${n}.gltf`),
    ...['worn_brick_wall', 'precast_concrete_wall', 'worn_asphalt', 'gravel_ground_01', 'rusty_corrugated_iron'].map((n) => `public/assets/textures/${n}/diff.jpg`),
    'workflow/tripo_spend_maps.json',
  ];
  const missing = files.filter((f) => !existsSync(join(ROOT, f)));
  check(`compound: all ${files.length} new asset files are in the project`, missing.length === 0, missing.join(', '));
  // hero props in the other maps
  const has = (id: string, kind: PropKind): boolean => MAPS[id]!.props.some((p) => p.kind === kind);
  check('hero props: lathe in the warehouse, kitchen and bedroom set in the safehouse', has('warehouse', 'lathe') && has('safehouse', 'kitchen') && has('safehouse', 'bedroomset'));
}

if (!only || only === 'compound') checkCompoundUpgrade();

// ---------------------------------------------------------------------------------------------
// Server round-trip: rooms carry the selected map, both clients are told the same map, and the
// authoritative server accepts a walk up the stairs while rejecting a drop through the floor.
async function serverChecks(): Promise<void> {
  const { spawn } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { ES, PS } = await import('../shared/protocol.js');
  const PORT = 3400 + Math.floor(Math.random() * 300);
  const DB = path.join(os.tmpdir(), `breachcam-maps-${process.pid}.db`);
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

  class Client {
    readonly ws: WebSocket;
    readonly log: ServerMsg[] = [];
    pid = 0;
    snap: Msg<'snapshot'> | null = null;
    private readonly waiters: { t: string; pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }[] = [];
    constructor(readonly name: string) {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws.on('message', (data) => {
        const m = JSON.parse(String(data)) as ServerMsg;
        this.log.push(m);
        if (m.t === 'welcome') this.pid = m.pid;
        else if (m.t === 'snapshot') this.snap = m;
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
        this.waiters.push({ t, pred: (m) => pred(m as Msg<T>), resolve: (m) => { clearTimeout(timer); resolve(m as Msg<T>); } });
      });
    }
    close(): void {
      this.ws.close();
    }
  }

  console.log('\nserver round-trip');
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', BREACHCAM_DB: DB, ENEMY_DAMAGE_SCALE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (d) => (serverLog += String(d)));
  server.stderr?.on('data', (d) => (serverLog += String(d)));
  const stop = (): void => {
    server.kill('SIGTERM');
  };
  try {
    let health = false;
    for (let i = 0; i < 80 && !health; i++) {
      try {
        health = (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok;
      } catch {
        await sleep(150);
      }
    }
    check('server boots on a temp database', health);

    const ids = only ? [only] : ['safehouse', 'warehouse', 'compound'];
    for (const id of ids) {
      if (!MAPS[id]) continue;
      const a = new Client('Viper');
      const b = new Client('Ghost');
      await Promise.all([a.open(), b.open()]);
      a.send({ t: 'hello', username: 'Viper' });
      b.send({ t: 'hello', username: 'Ghost' });
      await Promise.all([a.wait('welcome'), b.wait('welcome')]);
      a.send({ t: 'lobby_create', map: id, code: 'MAP01' });
      const created = await a.wait('lobby_state');
      check(`room opens on "${id}"`, created.map === id, created.map);
      b.send({ t: 'lobby_join', code: created.code });
      await b.wait('lobby_state', (m) => m.players.length === 2);
      a.send({ t: 'lobby_setmap', map: 'compound_v1' });
      const switched = await b.wait('lobby_state', (m) => m.map === 'compound_v1');
      check('host can switch the map in the lobby; the other client is told', switched.map === 'compound_v1');
      a.send({ t: 'lobby_setmap', map: id });
      await b.wait('lobby_state', (m) => m.map === id);
      a.send({ t: 'lobby_start' });
      const [msA, msB] = await Promise.all([a.wait('match_start'), b.wait('match_start')]);
      check(`both clients are told to load "${id}"`, msA.map === id && msB.map === id && msA.matchId === msB.matchId);
      const map = MAPS[id]!;
      const upper = map.nav.some((nd) => nd.y > 2);
      check('spawn, hostage and enemy positions carry their floor height', msA.players.every((p) => p.pos.length === 3 && p.pos[1] === map.spawns[0]!.pos[1]) && msA.hostage?.pos[1] === map.hostage.pos[1] && msA.enemies.every((e) => e.pos[1] === map.enemies[e.id - 1]!.pos[1]));
      const top = Math.max(...msA.enemies.map((e) => e.pos[1]), msA.hostage?.pos[1] ?? 0);
      if (upper) check('the match really has a second level', top > 2, `hostile posts up to y=${top}`);
      await a.wait('snapshot');

      // walk an operator the way a client does: 20 Hz state messages along the nav path to a target
      const nav = new Nav(map);
      const walk = async (c: Client, from: Vec3, to: Vec3, near: number): Promise<{ body: Body; reached: boolean; corrections: number; seq: number }> => {
        const body = bodyAt(from);
        const pathNodes = nav.pathFrom(from[0], from[1], from[2], to[0], to[1], to[2]);
        let n = 0;
        let seq = 0;
        const before = c.log.filter((m) => m.t === 'correct').length;
        const t0 = Date.now();
        let reached = false;
        while (Date.now() - t0 < 90000 && !reached) {
          const tx = n < pathNodes.length ? nav.node(pathNodes[n]!).x : to[0];
          const tz = n < pathNodes.length ? nav.node(pathNodes[n]!).z : to[2];
          const ty = n < pathNodes.length ? nav.node(pathNodes[n]!).y : to[1];
          const dx = tx - body.x;
          const dz = tz - body.z;
          const d = Math.hypot(dx, dz);
          if (n >= pathNodes.length && d < near && Math.abs(body.y - ty) < 0.3) reached = true;
          else if (d < 0.3 && Math.abs(body.y - ty) < 0.3) n++;
          else {
            const step = Math.min(d, PLAYER.walk * 0.05);
            moveCharacter(body, (dx / d) * step, (dz / d) * step, 0.05, PLAYER.radius, PLAYER.height, map.colliders, map.bounds);
          }
          c.send({ t: 'state', n: ++seq, p: [body.x, body.y, body.z], yaw: 0, pitch: 0, f: 0 });
          await sleep(50);
        }
        await sleep(200);
        return { body, reached, corrections: c.log.filter((m) => m.t === 'correct').length - before, seq };
      };
      const serverRow = (c: Client): number[] | undefined => c.snap?.ps.find((r) => r[PS.ID] === c.pid);
      const at = (r: number[] | undefined, b: Body): boolean => !!r && Math.hypot(r[PS.X]! - b.x, r[PS.Z]! - b.z) < 0.5 && Math.abs(r[PS.Y]! - b.y) < 0.3;

      const me = msA.players.find((p) => p.id === a.pid)!;
      const hp = map.hostage.pos;
      const w = await walk(a, me.pos, hp, HOSTAGE.range - 0.6);
      const body = w.body;
      let seq = w.seq;
      const row = serverRow(a);
      check('the operator walked to the hostage on the server', w.reached, `ended at (${body.x.toFixed(2)}, ${body.y.toFixed(2)}, ${body.z.toFixed(2)})`);
      check('the server accepted the walk without corrections', w.corrections === 0, `${w.corrections} correction(s)`);
      check('the server tracks the operator at the right height', at(row, body), row ? `server y=${row[PS.Y]}, client y=${body.y.toFixed(2)}` : 'no snapshot');
      const es = a.snap?.es ?? [];
      check('hostiles are replicated with their floor height', es.length > 0 && es.every((r) => r.length === ES.HP + 1 && Number.isFinite(r[ES.Y]!)));
      const drift = es.map((r) => Math.hypot(r[ES.X]! - map.enemies[r[ES.ID]! - 1]!.pos[0], r[ES.Z]! - map.enemies[r[ES.ID]! - 1]!.pos[2]));
      const onFloor = es.every((r) => Math.abs(groundAt(r[ES.X]!, r[ES.Z]!, 0.18, r[ES.Y]! + STEP_H, map.colliders) - r[ES.Y]!) < 0.25);
      check('hostiles patrol and stay on the floor under them', Math.max(...drift) > 0.5 && onFloor, `furthest moved ${Math.max(...drift).toFixed(1)} m`);

      const up = UPPER[id];
      if (upper && up) {
        // the second operator walks up to the upper level the same way, then tries to cheat
        const goal = map.nav.find((nd) => nd.id === up.node)!;
        const startB = msB.players.find((p) => p.id === b.pid)!;
        const wb = await walk(b, startB.pos, up.spot, 0.3);
        const rb = serverRow(b);
        check(`the second operator climbed to the upper level (nav node ${up.node})`, wb.reached && wb.corrections === 0 && at(rb, wb.body), `reached=${wb.reached} corrections=${wb.corrections} client (${wb.body.x.toFixed(2)}, ${wb.body.y.toFixed(2)}, ${wb.body.z.toFixed(2)})` + (rb ? ` server (${rb[PS.X]}, ${rb[PS.Y]}, ${rb[PS.Z]})` : ' no snapshot'));
        let bseq = wb.seq;
        const mark = b.log.length;
        b.send({ t: 'state', n: ++bseq, p: [wb.body.x, 0, wb.body.z], yaw: 0, pitch: 0, f: 0 });
        await b.wait('correct', () => true, 3000).catch(() => undefined);
        await sleep(150);
        const after = serverRow(b);
        check('a teleport down through the floor is rejected', b.log.slice(mark).some((m) => m.t === 'correct') && !!after && Math.abs(after[PS.Y]! - goal.y) < 0.3 && Math.hypot(after[PS.X]! - wb.body.x, after[PS.Z]! - wb.body.z) < 0.3, after ? `server (${after[PS.X]}, ${after[PS.Y]}, ${after[PS.Z]})` : '');
        const o: Vec3 = [wb.body.x, goal.y + PLAYER.eye, wb.body.z];
        const shotMark = b.log.length;
        b.send({ t: 'fire', id: ++bseq, o, d: [0, -1, 0] });
        const shot = await b.wait('shot', (m) => m.by === b.pid && b.log.indexOf(m) >= shotMark);
        check('the upper floor stops a round fired from above', shot.hit.k === 'world' && !!shot.hit.p && Math.abs(shot.hit.p[1] - goal.y) < 0.05, JSON.stringify(shot.hit));
        if (up.wall) {
          await sleep(150); // the rifle's minimum interval between shots
          const shotMark2 = b.log.length;
          b.send({ t: 'fire', id: ++bseq, o, d: up.wall });
          const shot2 = await b.wait('shot', (m) => m.by === b.pid && b.log.indexOf(m) >= shotMark2);
          check('an upper-floor wall stops a round', shot2.hit.k === 'world' && !!shot2.hit.p && Math.abs(shot2.hit.p[1] - o[1]) < 0.1, JSON.stringify(shot2.hit));
        }
      }

      // rescue → success
      a.send({ t: 'state', n: ++seq, p: [body.x, body.y, body.z], yaw: 0, pitch: 0, f: 0 });
      await sleep(150);
      a.send({ t: 'interact' });
      const securing = await a.wait('hostage', (m) => m.state === 'securing', 4000).catch(() => undefined);
      const end = securing ? await a.wait('match_end', undefined, 12000).catch(() => undefined) : undefined;
      check('hostage secured on the new map ends the match in success', end?.result === 'success', end ? `winner ${end.winnerName}` : 'no match_end');
      a.close();
      b.close();
      await sleep(300);
    }
  } catch (err) {
    failures++;
    console.error('\n  ✗ server checks aborted:', err instanceof Error ? err.message : err);
    if (serverLog) console.error('--- server log ---\n' + serverLog);
  } finally {
    stop();
    await sleep(500);
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB + suffix, { force: true });
  }
}

if (!args.includes('--static')) await serverChecks();
console.log(failures === 0 ? '\nMAP CHECK PASSED\n' : `\nMAP CHECK FAILED (${failures} problem${failures === 1 ? '' : 's'})\n`);
process.exit(failures === 0 ? 0 : 1);
