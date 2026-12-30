// Multiplayer gate (no browser needed): boots the real server on a temporary database and drives several
// WebSocket clients through the bot-filled modes — quick match, invite links, bots filling a solo room,
// humans taking a bot's slot (lobby and match), bot backfill, host transfer, team deathmatch, co-op
// hostage rescue — then checks the REST API and the SQLite rows.
// Run with: npm run test:multiplayer
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { moveCharacter, segmentBlocked } from '../shared/collision.js';
import { ENEMY_STATE, F_DEAD, PLAYER, TEAM_BLUE, TEAM_RED } from '../shared/constants.js';
import { MAPS } from '../shared/map.js';
import { dirFromYawPitch, yawPitchTo, type Vec3 } from '../shared/math.js';
import { coopMission } from '../shared/missions.js';
import { ES, PS, type ClientMsg, type LobbyBot, type RosterEntry, type ServerMsg } from '../shared/protocol.js';
import { openDatabase } from '../server/db/index.js';
import { ProgressRepo } from '../server/db/progressRepo.js';
import { Repo } from '../server/db/repo.js';
import { teamSpawns } from '../server/sim/botAI.js';
import { MatchSession, type PlayerState } from '../server/sim/matchSession.js';
import { Nav } from '../server/sim/nav.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 3500 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(os.tmpdir(), `breachcam-mp-${process.pid}.db`);
const KILL_LIMIT = 6;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
type Snap = Msg<'snapshot'>;
type LobbyState = Msg<'lobby_state'>;

class TestClient {
  readonly ws: WebSocket;
  readonly log: ServerMsg[] = [];
  pid = 0;
  snap: Snap | null = null;
  lobby: LobbyState | null = null;
  roster: RosterEntry[] = [];
  matchStart: Msg<'match_start'> | null = null;
  matchEnd: Msg<'match_end'> | null = null;
  readonly shots: Msg<'shot'>[] = [];
  readonly kills: Msg<'kill'>[] = [];
  readonly events: Msg<'player_event'>[] = [];
  readonly lists: Msg<'lobby_list'>[] = [];
  readonly errors: Msg<'error'>[] = [];
  corrected: Vec3 | null = null;
  private readonly waiters: { t: string; pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }[] = [];

  constructor(readonly name: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as ServerMsg;
      this.log.push(m);
      if (m.t === 'welcome') this.pid = m.pid;
      else if (m.t === 'snapshot') this.snap = m;
      else if (m.t === 'lobby_state') this.lobby = m;
      else if (m.t === 'roster') this.roster = m.players;
      else if (m.t === 'match_start') this.matchStart = m;
      else if (m.t === 'match_end') this.matchEnd = m;
      else if (m.t === 'shot') this.shots.push(m);
      else if (m.t === 'kill') this.kills.push(m);
      else if (m.t === 'player_event') this.events.push(m);
      else if (m.t === 'lobby_list') this.lists.push(m);
      else if (m.t === 'error') this.errors.push(m);
      else if (m.t === 'correct') this.corrected = m.p;
      for (const w of [...this.waiters]) {
        if (w.t === m.t && w.pred(m)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(m);
        }
      }
    });
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
    this.send({ t: 'hello', username: this.name });
    await this.wait('welcome');
  }

  send(m: ClientMsg): void {
    this.ws.send(JSON.stringify(m));
  }

  wait<T extends ServerMsg['t']>(t: T, pred: (m: Msg<T>) => boolean = () => true, timeout = 15000): Promise<Msg<T>> {
    const hit = this.log.find((m) => m.t === t && pred(m as Msg<T>)) as Msg<T> | undefined;
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: timed out waiting for "${t}"`)), timeout);
      this.waiters.push({
        t,
        pred: (m) => pred(m as Msg<T>),
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as Msg<T>);
        },
      });
    });
  }

  /** Forget the messages received so far, so the next wait() blocks for a fresh one. */
  clearLog(): void {
    this.log.length = 0;
    this.matchStart = null;
    this.matchEnd = null;
  }

  row(id: number): number[] | undefined {
    return this.snap?.ps.find((r) => r[PS.ID] === id);
  }

  close(): void {
    this.ws.close();
  }
}

async function getJson<T>(url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(BASE + url);
  return { status: res.status, body: (await res.json()) as T };
}

const botsOf = (m: LobbyState, team?: number): LobbyBot[] => m.bots.filter((b) => team === undefined || b.team === team);
const isBotName = (n: string): boolean => /^\[BOT\] [A-Z]+$/.test(n);

function startServer(log: { text: string }): ChildProcess {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', BREACHCAM_DB: DB, ENEMY_DAMAGE_SCALE: '0.2', TDM_KILL_LIMIT: String(KILL_LIMIT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (d) => (log.text += String(d)));
  server.stderr?.on('data', (d) => (log.text += String(d)));
  return server;
}

/**
 * Walk a client along the nav graph to (tx, ty, tz) with the real character controller, exactly like the
 * browser does (state messages at 20 Hz). Stops early when `stop()` is true.
 */
async function walkTo(c: TestClient, map: (typeof MAPS)[string], tx: number, ty: number, tz: number, stopDist: number, stop: () => boolean, timeoutMs: number): Promise<void> {
  const nav = new Nav(map);
  const body = { x: 0, y: 0, z: 0, vy: 0, grounded: true };
  const sync = (): void => {
    const r = c.row(c.pid);
    if (r) Object.assign(body, { x: r[PS.X]!, y: r[PS.Y]!, z: r[PS.Z]!, vy: 0, grounded: true });
  };
  sync();
  const t0 = Date.now();
  let path = nav.pathFrom(body.x, body.y, body.z, tx, ty, tz);
  let i = 0;
  let n = 0;
  while (Date.now() - t0 < timeoutMs) {
    if (stop()) return;
    const wp = i < path.length ? nav.node(path[i]!) : null;
    const gx = wp ? wp.x : tx;
    const gz = wp ? wp.z : tz;
    const gy = wp ? wp.y : ty;
    const d = Math.hypot(gx - body.x, gz - body.z);
    const last = i >= path.length;
    if (last ? d <= stopDist && Math.abs(body.y - ty) < 1.2 : d < 0.4 && Math.abs(body.y - gy) < 0.8) {
      if (last) return;
      i++;
      continue;
    }
    const step = Math.min(d, PLAYER.sprint * 0.05);
    if (d > 1e-4) moveCharacter(body, ((gx - body.x) / d) * step, ((gz - body.z) / d) * step, 0.05, PLAYER.radius, PLAYER.height, map.colliders, map.bounds);
    c.send({ t: 'state', n: ++n, p: [body.x, body.y, body.z], yaw: Math.atan2(-(gx - body.x), -(gz - body.z)), pitch: 0, f: 2 });
    if (c.corrected) {
      Object.assign(body, { x: c.corrected[0], y: c.corrected[1], z: c.corrected[2], vy: 0, grounded: true });
      c.corrected = null;
    }
    await sleep(50);
  }
}

async function waitForHealth(): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    try {
      const h = await getJson<{ status: string }>('/api/health');
      if (h.body.status === 'ok') return true;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  return false;
}

/** Wait until `pred` holds (polling), up to `timeout` ms. */
async function until(pred: () => boolean, timeout: number): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (pred()) return true;
    await sleep(100);
  }
  return pred();
}

function makeHuman(id: number, username: string): PlayerState {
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

// ------------------------------------------------------------------ unit checks (fake clock, direct session)
function unitChecks(tmp: string): void {
  console.log('\n5. Session unit checks (fake clock, temporary database)');
  const db = openDatabase(path.join(tmp, `mp-unit-${process.pid}.db`));
  const repo = new Repo(db);
  const progress = new ProgressRepo(db);
  const sent: { id: number; msg: ServerMsg }[] = [];
  const send = (id: number, msg: ServerMsg): void => {
    sent.push({ id, msg });
  };
  const to = <T extends ServerMsg['t']>(id: number, t: T): Msg<T>[] => sent.filter((s) => s.id === id && s.msg.t === t).map((s) => s.msg as Msg<T>);

  // ---- team deathmatch
  const map = MAPS.safehouse!;
  const alpha = repo.getOrCreatePlayer('Alpha');
  const bravo = repo.getOrCreatePlayer('Bravo');
  const roster = [makeHuman(alpha.id, 'Alpha'), makeHuman(bravo.id, 'Bravo')];
  roster[1]!.team = TEAM_RED;
  const matchId = repo.startMatch('UNIT1', map.name, roster.map((p) => p.id), 'tdm');
  const bots = [
    { username: '[BOT] RAVEN', team: TEAM_BLUE },
    { username: '[BOT] GHOST', team: TEAM_BLUE },
    { username: '[BOT] COBRA', team: TEAM_BLUE },
    { username: '[BOT] JACKAL', team: TEAM_RED },
    { username: '[BOT] NOMAD', team: TEAM_RED },
    { username: '[BOT] TITAN', team: TEAM_RED },
  ];
  let nextBot = -1;
  const s = new MatchSession(matchId, map, repo, send, 0, roster, null, progress, { mode: 'tdm', bots, nextBotId: () => nextBot--, killLimit: KILL_LIMIT });
  const human = roster[0]!;
  const foe = roster[1]!;
  const players = (): PlayerState[] => [...s.players.values()];
  const botsOn = (team: number): PlayerState[] => players().filter((p) => p.bot && p.team === team);

  check('tdm: two teams of 4 (2 humans + 6 bots), every bot is labelled [BOT]', players().length === 8 && botsOn(TEAM_BLUE).length === 3 && botsOn(TEAM_RED).length === 3 && players().filter((p) => p.bot).every((p) => isBotName(p.username) && p.id < 0), players().map((p) => `${p.username}:${p.team}`).join(' '));
  const red = teamSpawns(map, TEAM_RED);
  check('tdm: red spawns are away from the blue spawns and face them', red.length >= 2 && red.every((r) => Math.hypot(r.pos[0] - map.spawns[0]!.pos[0], r.pos[2] - map.spawns[0]!.pos[2]) > 8), red.map((r) => r.pos.map((v) => v.toFixed(1)).join(',')).join(' | '));
  const ms = s.matchStartMsg(0);
  check('tdm: match_start carries teams and bots, no hostage, no hostiles', ms.players.length === 8 && ms.players.every((p) => typeof p.team === 'number' && typeof p.bot === 'boolean') && ms.hostage === undefined && ms.enemies.length === 0);

  // friendly fire: shoot straight at a team-mate bot, then at an enemy bot, both in the open
  const mate = botsOn(TEAM_BLUE)[0]!;
  const enemy = botsOn(TEAM_RED)[0]!;
  const sp = map.spawns;
  Object.assign(human, { x: sp[0]!.pos[0], y: sp[0]!.pos[1], z: sp[0]!.pos[2] });
  Object.assign(mate, { x: sp[1]!.pos[0], y: sp[1]!.pos[1], z: sp[1]!.pos[2] });
  Object.assign(enemy, { x: sp[3]!.pos[0], y: sp[3]!.pos[1], z: sp[3]!.pos[2] });
  Object.assign(foe, { x: sp[2]!.pos[0], y: sp[2]!.pos[1], z: sp[2]!.pos[2] });
  const eye: Vec3 = [human.x, human.y + PLAYER.eye, human.z];
  const aimAt = (t: PlayerState): Vec3 => {
    const { yaw, pitch } = yawPitchTo(eye, [t.x, t.y + 1.2, t.z]);
    return dirFromYawPitch(yaw, pitch);
  };
  const clearLine = !segmentBlocked(eye, [mate.x, mate.y + 1.2, mate.z], map.colliders) && !segmentBlocked(eye, [enemy.x, enemy.y + 1.2, enemy.z], map.colliders);
  s.fireShot(human, 1, eye, aimAt(mate), 0);
  const mateHp = mate.hp;
  s.fireShot(human, 2, eye, aimAt(enemy), 0);
  const enemyShot = to(human.id, 'shot').find((m) => m.id === 2)!;
  check('tdm: no friendly fire, the other team takes damage', clearLine && mateHp === PLAYER.maxHp && enemy.hp < PLAYER.maxHp && enemyShot.hit.k === 'enemy' && enemyShot.hit.eid === enemy.id, `mate ${mateHp} hp, enemy ${enemy.hp} hp`);
  // the same holds between humans: a team-mate is safe, an opponent is not
  foe.team = TEAM_BLUE;
  const foeHp = foe.hp;
  s.fireShot(human, 3, eye, aimAt(foe), 0);
  check('tdm: a team-mate human is not hurt either', foe.hp === foeHp);
  foe.team = TEAM_RED;
  s.fireShot(human, 4, eye, aimAt(foe), 0);
  check('tdm: an opposing human is hurt (player vs player)', foe.hp < foeHp, `${foeHp} → ${foe.hp}`);

  // humans come back with a countdown
  sent.length = 0;
  const died = s.damagePlayer(human, 999, enemy.id, [enemy.x, enemy.y, enemy.z], false, true);
  const down = to(human.id, 'player_event').find((m) => m.ev === 'down');
  check('tdm: going down sends a respawn countdown', died && human.dead && !!down && down.ms === PLAYER.respawnMs, `ms ${down?.ms}`);
  const dt = 1000 / 30;
  let now = 0;
  const run = (seconds: number, each?: () => void): void => {
    for (let t = 0; t < seconds * 1000; t += dt) {
      now += dt;
      each?.();
      s.tick(now);
    }
  };
  // keep the humans out of the fight so the bots carry it: park them far below the floor
  run(4);
  const early = to(human.id, 'player_event').some((m) => m.ev === 'respawn');
  run(1.5);
  const respawn = to(human.id, 'player_event').find((m) => m.ev === 'respawn');
  check('tdm: the operator is back after the countdown, on a blue spawn', !early && !!respawn && !human.dead && human.hp === PLAYER.maxHp && map.spawns.some((p) => p.pos[0] === human.x && p.pos[2] === human.z), `at ${human.x.toFixed(1)}, ${human.z.toFixed(1)}`);

  // bots: move, shoot the other team, kill, die and respawn
  sent.length = 0;
  const start = new Map(players().map((p) => [p.id, { x: p.x, z: p.z }]));
  human.hp = 1e9; // the unit only watches the bots here
  foe.hp = 1e9;
  let moved = 0;
  let diedBots = new Set<number>();
  let backBots = new Set<number>();
  let tdmDone = false;
  for (let sec = 0; sec < 420 && s.phase === 'live'; sec++) {
    run(1, () => {
      for (const p of players()) {
        const a = start.get(p.id)!;
        if (Math.hypot(p.x - a.x, p.z - a.z) > 2) moved++;
        if (p.bot && p.dead) diedBots.add(p.id);
        if (p.bot && diedBots.has(p.id) && !p.dead) backBots.add(p.id);
      }
    });
    if (s.phase === 'live') tdmDone = true;
  }
  const teamOf = new Map<number, number>(players().map((p) => [p.id, p.team]));
  const botShots = sent.filter((x) => x.msg.t === 'shot' && (x.msg as Msg<'shot'>).by < 0).map((x) => x.msg as Msg<'shot'>);
  const botKills = sent.filter((x) => x.msg.t === 'kill' && (x.msg as Msg<'kill'>).killer < 0).map((x) => x.msg as Msg<'kill'>);
  const friendly = sent.filter((x) => x.msg.t === 'damage' && x.msg.from !== null && teamOf.get(x.msg.from) === teamOf.get(x.msg.target)).length;
  const shotTeams = new Set(botShots.map((m) => teamOf.get(m.by)));
  check('tdm: bots navigate (they leave their spawns)', moved >= 6, `${moved} bots moved more than 2 m`);
  check('tdm: bots on both teams aim and shoot', botShots.length >= 10 && shotTeams.has(TEAM_BLUE) && shotTeams.has(TEAM_RED), `${botShots.length} bot shots`);
  check('tdm: bots kill the other team, nobody hurts a team-mate', botKills.length >= 1 && friendly === 0, `${botKills.length} bot kills, ${friendly} friendly hits`);
  check('tdm: bots die and respawn', diedBots.size >= 1 && backBots.size >= 1, `${diedBots.size} died, ${backBots.size} came back`);
  check('tdm: the round ends on the kill limit', s.phase !== 'live' && Math.max(...s.scores) >= KILL_LIMIT && tdmDone, `score ${s.scores.join(' : ')} after ${Math.round(now / 1000)} s`);
  run(10);
  const end = to(human.id, 'match_end')[0];
  check('tdm: match_end names the winning team and the score', !!end && end.mode === 'tdm' && end.winnerTeam === (s.scores[0] > s.scores[1] ? 0 : 1) && !!end.scores && end.scores[0] === s.scores[0] && end.standings.length === 8 && end.standings.filter((x) => x.bot).length === 6, end ? `${end.winnerName} ${end.scores?.join(':')}` : 'no match_end');

  // ---- humans take a bot's slot / a bot takes over
  const charlie = repo.getOrCreatePlayer('Charlie');
  const c = makeHuman(charlie.id, 'Charlie');
  const before = botsOn(TEAM_RED).length;
  const victim = botsOn(TEAM_RED)[0]!;
  s.addHuman(c, TEAM_RED);
  check('a joining human takes a bot\'s slot on the team (in a match)', s.players.size === 8 && botsOn(TEAM_RED).length === before - 1 && !s.players.has(victim.id) && s.players.get(c.id) === c && c.team === TEAM_RED && c.x === victim.x && c.z === victim.z && !c.dead, `${before} → ${botsOn(TEAM_RED).length} red bots`);
  check('the roster is pushed to everybody', to(human.id, 'roster').length >= 1 && to(human.id, 'roster').at(-1)!.players.some((p) => p.id === c.id && !p.bot));
  s.removeHuman(c);
  check('a leaving human is replaced by a bot on the same team', !s.players.has(c.id) && botsOn(TEAM_RED).length === before && players().length === 8);

  // ---- co-op objective chain
  sent.length = 0;
  const delta = repo.getOrCreatePlayer('Delta');
  const d = makeHuman(delta.id, 'Delta');
  const coopId = repo.startMatch('UNIT2', map.name, [delta.id], 'coop');
  const coop = new MatchSession(coopId, map, repo, send, 0, [d], null, progress, { mode: 'coop', bots: [{ username: '[BOT] RAVEN', team: 0 }, { username: '[BOT] GHOST', team: 0 }, { username: '[BOT] COBRA', team: 0 }] });
  const def = coopMission(map.name)!;
  const cs = coop.matchStartMsg(0);
  check('coop: human + 3 allied bots against the mission hostiles, with objectives', cs.players.length === 4 && cs.players.every((p) => p.team === TEAM_BLUE) && cs.enemies.length === def.enemyCount && !!cs.hostage && cs.mission?.objectives.length === 3 && coop.campaign === null, `${cs.enemies.length} hostiles`);
  now = 0;
  let coopNow = 0;
  const runCoop = (seconds: number): void => {
    for (let t = 0; t < seconds * 1000; t += dt) {
      coopNow += dt;
      d.hp = PLAYER.maxHp;
      coop.tick(coopNow);
    }
  };
  runCoop(1);
  for (const e of coop.enemies) {
    e.hp = 0;
    e.state = ENEMY_STATE.DEAD;
  }
  runCoop(0.5);
  check('coop: clearing the hostiles opens the rescue objective', coop.mission?.stage === 1 && to(delta.id, 'mission').at(-1)?.state.stage === 1);
  Object.assign(d, { x: coop.hostage.x, y: coop.hostage.y, z: coop.hostage.z });
  coop.handleInteract(d);
  runCoop(2);
  check('coop: a human rescues the hostage', coop.hostage.state === 'rescued' && d.rescued && coop.mission?.stage === 2);
  const ex = coop.extraction[0]!;
  Object.assign(d, { x: ex[0], y: ex[1], z: ex[2] });
  runCoop(40);
  check('coop: the hostage follows its rescuer to the extraction point', Math.hypot(coop.hostage.x - ex[0], coop.hostage.z - ex[2]) < 3, `${Math.hypot(coop.hostage.x - ex[0], coop.hostage.z - ex[2]).toFixed(1)} m from exfil`);
  runCoop(6);
  const coopEnd = to(delta.id, 'match_end')[0];
  check('coop: extraction wins the match for the whole team', coop.result === 'success' && !!coopEnd && coopEnd.mode === 'coop' && coopEnd.winnerName === 'Delta' && coopEnd.standings.length === 4 && coopEnd.mission === undefined, coopEnd ? `${coopEnd.winnerName} in ${coopEnd.duration}s` : 'no match_end');
  check('coop: no campaign progress is awarded', progress.progress(delta.id).xp === 0 && progress.progress(delta.id).missions.every((m) => !m.completed && m.attempts === 0));
  void now;
  db.close();
}

// ------------------------------------------------------------------ end to end (real server, real sockets)
async function main(): Promise<void> {
  const log = { text: '' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'breachcam-mp-'));
  let server: ChildProcess | null = null;
  const clients: TestClient[] = [];
  const open = async (name: string): Promise<TestClient> => {
    const c = new TestClient(name);
    clients.push(c);
    await c.open();
    return c;
  };

  try {
    console.log(`\nBREACHCAM multiplayer test — server :${PORT}, db ${DB}\n`);
    unitChecks(tmp);

    console.log('\n1. Boot, live room list');
    server = startServer(log);
    const health = await waitForHealth();
    check('server boots and /api/health is ok', health);

    const a = await open('Viper');
    const list1 = await a.wait('lobby_list', (m) => m.online === 1);
    check('a connected player is pushed the room list with the players-online count', list1.online === 1 && list1.lobbies.length === 0);
    const b = await open('Ghost');
    const list2 = await a.wait('lobby_list', (m) => m.online === 2);
    check('the count updates in real time when somebody else connects', list2.online === 2);

    console.log('\n2. Quick match');
    a.send({ t: 'lobby_quickjoin', mode: 'tdm', map: 'safehouse' });
    const ra = await a.wait('lobby_state');
    b.send({ t: 'lobby_quickjoin', mode: 'tdm', map: 'safehouse' });
    const rb = await b.wait('lobby_state');
    check('quick match puts two players into the same room', ra.code === rb.code && rb.players.length === 2, `room ${ra.code}`);
    const humanTeams = rb.players.map((p) => p.team).sort().join();
    check('quick match: one human per team, bots fill both teams to 4', rb.mode === 'tdm' && humanTeams === '0,1' && botsOf(rb, 0).length === 3 && botsOf(rb, 1).length === 3 && rb.bots.every((x) => isBotName(x.username)), `${rb.bots.length} bots: ${rb.bots.map((x) => x.username).join(', ')}`);
    const pushed = await a.wait('lobby_list', (m) => m.lobbies.some((l) => l.room_code === ra.code && l.humans === 2 && l.bots === 6 && l.mode === 'tdm' && l.joinable));
    check('the room list shows map, mode, humans, bots and status', !!pushed && pushed.lobbies[0]!.map_name === 'safehouse' && pushed.lobbies[0]!.status === 'lobby');
    const c = await open('Raven'); // a human callsign that is also a bot name: no clash, and no room is created for him
    c.send({ t: 'lobby_quickjoin', mode: 'coop', map: 'warehouse' });
    const rc = await c.wait('lobby_state');
    check('quick match only joins compatible rooms (another mode opens a new one)', rc.code !== ra.code && rc.mode === 'coop' && rc.players.length === 1);

    console.log('\n3. Invite link (join by code), missing and full rooms');
    const d = await open('Nomad');
    d.send({ t: 'lobby_join', code: 'ZZZZZ' });
    const missing = await d.wait('error');
    check('a missing room is refused with a clear error', missing.code === 'ROOM_NOT_FOUND' && missing.message.length > 10, missing.message);
    d.send({ t: 'lobby_join', code: ra.code });
    const rd = await d.wait('lobby_state');
    check('an invite code joins that room', rd.code === ra.code && rd.players.length === 3 && botsOf(rd, 0).length + botsOf(rd, 1).length === 5, `humans ${rd.players.length}, bots ${rd.bots.length}`);
    const e = await open('Echo');
    e.send({ t: 'lobby_join', code: ra.code });
    await e.wait('lobby_state', (m) => m.players.length === 4);
    const f = await open('Falcon');
    f.send({ t: 'lobby_join', code: ra.code });
    const full = await f.wait('error');
    check('a full room is refused with a clear error', full.code === 'ROOM_FULL', full.message);
    const rest = await getJson<{ lobbies: { room_code: string; humans: number; bots: number; joinable: boolean }[] }>('/api/lobbies');
    check('GET /api/lobbies lists the room as full', rest.body.lobbies.some((l) => l.room_code === ra.code && l.humans === 4 && l.bots === 4 && !l.joinable));
    // host transfer: the host leaves, the next human hosts; the room closes when the last human leaves
    e.send({ t: 'lobby_leave' });
    a.clearLog();
    await a.wait('lobby_state', (m) => m.players.length === 3);
    d.send({ t: 'lobby_leave' });
    b.clearLog();
    await b.wait('lobby_state', (m) => m.players.length === 2);
    check('bots take the slots of humans who leave the lobby', botsOf(b.lobby!, 0).length === 3 && botsOf(b.lobby!, 1).length === 3);

    console.log('\n4. Bots fill a solo room; a second human replaces a bot');
    check('solo co-op room: 1 human + 3 clearly labelled bots', rc.players.length === 1 && botsOf(rc).length === 3 && botsOf(rc).every((x) => x.team === TEAM_BLUE && isBotName(x.username)), rc.bots.map((x) => x.username).join(', '));
    d.send({ t: 'lobby_join', code: rc.code });
    const rd2 = await d.wait('lobby_state', (m) => m.players.length === 2);
    const lost = rc.bots.filter((x) => !rd2.bots.some((y) => y.username === x.username));
    check('in the lobby a joining human takes a bot\'s slot', rd2.bots.length === 2 && lost.length === 1 && lost[0]!.team === rd2.players.find((p) => p.id === d.pid)!.team, `bot removed: ${lost.map((x) => x.username).join(', ')}`);
    // host transfer: the host leaves the lobby, the other human hosts, and the empty slot goes to a bot
    c.clearLog();
    d.clearLog();
    c.send({ t: 'lobby_leave' });
    const dHost = await d.wait('lobby_state', (m) => m.players.length === 1 && m.hostId === d.pid);
    check('host departure transfers hosting to another human (lobby)', !!dHost && dHost.bots.length === 3 && botsOf(dHost).length === 3);
    c.clearLog();
    c.send({ t: 'lobby_join', code: rc.code });
    await c.wait('lobby_state', (m) => m.players.length === 2 && m.bots.length === 2 && m.hostId === d.pid);
    c.clearLog();
    d.send({ t: 'lobby_leave' });
    await c.wait('lobby_state', (m) => m.players.length === 1 && m.bots.length === 3 && m.hostId === c.pid);
    check('and the slot is handed back to a bot when the human leaves the lobby', c.lobby!.bots.length === 3);
    c.clearLog();
    c.send({ t: 'lobby_setmode', mode: 'tdm' });
    const rm = await c.wait('lobby_state', (m) => m.mode === 'tdm');
    check('the host can switch the mode (bots are refilled for it)', rm.bots.length === 7 && botsOf(rm, 0).length === 3 && botsOf(rm, 1).length === 4);
    c.send({ t: 'lobby_setmode', mode: 'coop' });
    await c.wait('lobby_state', (m) => m.mode === 'coop' && m.bots.length === 3);

    console.log('\n5. Team deathmatch (real time)');
    a.send({ t: 'lobby_start' });
    const [msA, msB] = await Promise.all([a.wait('match_start'), b.wait('match_start')]);
    check('both humans and six bots start the match', msA.matchId === msB.matchId && msA.players.length === 8 && msA.players.filter((p) => p.bot).length === 6 && msA.hostage === undefined, `match ${msA.matchId}`);
    await a.wait('snapshot');
    const first = new Map((a.snap?.ps ?? []).map((r) => [r[PS.ID]!, { x: r[PS.X]!, z: r[PS.Z]! }]));
    const t0 = Date.now();
    const sawDead = new Set<number>();
    const sawBack = new Set<number>();
    const movedIds = new Set<number>();
    const live = await until(() => {
      for (const r of a.snap?.ps ?? []) {
        const p = first.get(r[PS.ID]!);
        if (p && Math.hypot(r[PS.X]! - p.x, r[PS.Z]! - p.z) > 2) movedIds.add(r[PS.ID]!);
        if ((r[PS.FLAGS]! & F_DEAD) !== 0) sawDead.add(r[PS.ID]!);
        else if (sawDead.has(r[PS.ID]!)) sawBack.add(r[PS.ID]!);
      }
      return a.matchEnd !== null;
    }, 240000);
    const end1 = a.matchEnd!;
    check('bots move, shoot and score for their team', live && a.shots.some((s) => s.by < 0) && a.kills.some((k) => k.killer < 0 && k.victimKind === 'player') && movedIds.size >= 4, `${a.shots.filter((s) => s.by < 0).length} bot shots, ${a.kills.length} kills, ${movedIds.size} operators moved, ${Math.round((Date.now() - t0) / 1000)} s`);
    check('kills and respawns are visible to the clients', sawDead.size >= 1 && sawBack.size >= 1 && a.events.some((ev) => ev.ev === 'down' && ev.ms === PLAYER.respawnMs), `${sawDead.size} went down, ${sawBack.size} came back`);
    check('the round ends on the kill limit with a scoreboard', end1.mode === 'tdm' && end1.winnerTeam !== undefined && end1.winnerTeam !== null && Math.max(...end1.scores!) === KILL_LIMIT && end1.standings.length === 8 && end1.standings.filter((s) => s.bot).length === 6, `${end1.winnerName} wins ${end1.scores?.join(':')}`);
    const sum = end1.standings.reduce((n, s) => n + s.kills, 0);
    check('the scoreboard adds up to the team score', sum === end1.scores![0] + end1.scores![1], `${sum} kills`);
    await b.wait('match_end');

    // rematch, then a human leaves and comes back while the match runs
    a.clearLog();
    b.clearLog();
    a.send({ t: 'lobby_rematch' });
    const [ms2a, ms2b] = await Promise.all([a.wait('match_start'), b.wait('match_start')]);
    check('rematch starts a new round for everybody', ms2a.matchId !== msA.matchId && ms2b.matchId === ms2a.matchId && ms2a.players.length === 8);
    await a.wait('snapshot');
    a.clearLog();
    b.clearLog();
    b.send({ t: 'lobby_leave' });
    const left = await a.wait('roster', (m) => !m.players.some((p) => p.id === b.pid));
    const botB = left.players.find((p) => p.bot && p.team === TEAM_RED)!;
    check('a human who leaves a running match is replaced by a bot on the same team', left.players.length === 8 && left.players.filter((p) => p.bot).length === 7 && !!botB && a.events.some((ev) => ev.id === b.pid && ev.ev === 'left'), `backfill ${botB?.username}; roster ${left.players.length} (${left.players.filter((p) => p.bot).length} bots); left events ${a.events.filter((ev) => ev.ev === 'left').length}`);
    b.send({ t: 'lobby_join', code: ra.code });
    const [joined, ms2b2] = await Promise.all([a.wait('roster', (m) => m.players.some((p) => p.id === b.pid && !p.bot)), b.wait('match_start', (m) => m.matchId === ms2a.matchId)]);
    const me = joined.players.find((p) => p.id === b.pid)!;
    check('a human who joins a running match takes over a bot\'s slot', joined.players.length === 8 && joined.players.filter((p) => p.bot).length === 6 && me.team === TEAM_RED && !left.players.some((p) => p.id === me.id) && ms2b2.players.length === 8 && ms2b2.players.some((p) => p.id === b.pid && p.team === TEAM_RED), `team ${me.team}`);
    check('the lobby list marks the running match as joinable', (await a.wait('lobby_list', (m) => m.lobbies.some((l) => l.room_code === ra.code && l.status === 'live' && l.joinable))) !== null);
    await b.wait('snapshot');
    check('the joining client is in the snapshot of the running match', !!b.row(b.pid) && (b.snap?.ps.length ?? 0) === 8);
    b.clearLog();
    a.clearLog();
    const live2 = await until(() => b.matchEnd !== null && a.matchEnd !== null, 240000);
    const end2 = b.matchEnd!;
    check('the second round also ends with a scoreboard', live2 && end2.matchId === ms2a.matchId && end2.standings.length === 8, `${end2.winnerName} ${end2.scores?.join(':')}`);

    console.log('\n6. Co-op hostage rescue (real time)');
    c.send({ t: 'lobby_start' });
    const msC = await c.wait('match_start');
    check('co-op match: human + 3 allied bots, hostiles and a hostage', msC.players.length === 4 && msC.players.filter((p) => p.bot).length === 3 && msC.enemies.length === coopMission('warehouse')!.enemyCount && !!msC.hostage && !!msC.mission, `${msC.enemies.length} hostiles`);
    await c.wait('snapshot');
    const squad = new Set(msC.players.map((p) => p.id));
    // the human walks in with the squad (the allied bots stay close to their human)
    const firstHostile = c.snap?.es[0] ?? [0, 0, 0, 0];
    await walkTo(c, MAPS.warehouse!, firstHostile[ES.X]!, firstHostile[ES.Y]!, firstHostile[ES.Z]!, 9, () => c.kills.some((k) => k.victimKind === 'enemy' && k.killer < 0), 30000);
    const botKill = await until(() => c.kills.some((k) => k.victimKind === 'enemy' && squad.has(k.killer) && k.killer < 0), 120000);
    check('allied bots fight the hostiles on their own', botKill, `${c.kills.filter((k) => k.victimKind === 'enemy').length} hostiles down`);
    const damageFromHostiles = c.log.some((m) => m.t === 'damage' && m.from !== null && !squad.has(m.from));
    check('hostiles fight back at the squad', damageFromHostiles);
    d.send({ t: 'lobby_join', code: rc.code });
    const [rosterD, msD] = await Promise.all([c.wait('roster', (m) => m.players.some((p) => p.id === d.pid && !p.bot)), d.wait('match_start')]);
    check('a human joining the running co-op match takes an allied bot\'s slot', rosterD.players.length === 4 && rosterD.players.filter((p) => p.bot).length === 2 && msD.players.length === 4 && msD.enemies.length === msC.enemies.length);
    d.send({ t: 'lobby_leave' });
    const rosterBack = await c.wait('roster', (m) => !m.players.some((p) => p.id === d.pid));
    check('and a bot takes the slot back when that human leaves', rosterBack.players.length === 4 && rosterBack.players.filter((p) => p.bot).length === 3);

    console.log('\n7. REST + SQLite persistence');
    const matches = await getJson<{ matches: { id: number; mode: string; score_blue: number | null; score_red: number | null; winner_name: string; players: { username: string; team: number }[] }[] }>('/api/matches?status=ended&limit=20');
    const m1 = matches.body.matches.find((m) => m.id === msA.matchId);
    const m2 = matches.body.matches.find((m) => m.id === ms2a.matchId);
    check('GET /api/matches: both tdm rounds with their mode, score and human players', !!m1 && !!m2 && m1.mode === 'tdm' && m1.score_blue === end1.scores![0] && m1.score_red === end1.scores![1] && m1.winner_name === end1.winnerName && m1.players.length === 2 && m2.players.length === 2 && m2.players.some((p) => p.username === 'Ghost' && p.team === TEAM_RED), `${m1?.winner_name} ${m1?.score_blue}:${m1?.score_red}`);
    const board = await getJson<{ leaderboard: { username: string; matches_played: number; wins: number }[] }>('/api/leaderboard');
    const names = board.body.leaderboard.map((r) => r.username);
    check('the leaderboard lists real humans only', names.length > 0 && names.every((n) => !n.startsWith('[BOT]')));
    const ghost = await getJson<{ player: { matches_played: number; kills: number }; recent_matches: { id: number; mode: string }[] }>('/api/players/Ghost');
    check('a human who joined a round in progress has it on record', ghost.body.player.matches_played === 2 && ghost.body.recent_matches.some((m) => m.id === ms2a.matchId && m.mode === 'tdm'), JSON.stringify(ghost.body.player));
    const coopDb = await getJson<{ player: { matches_played: number } }>('/api/players/Raven');
    check('the abandoned co-op match left no finished record', coopDb.body.player.matches_played === 0);

    for (const cl of clients) cl.close();
    await sleep(300);
    server.kill('SIGTERM');
    await sleep(700);
    server = null;
    const db = new DatabaseSync(DB, { readOnly: true });
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
    const playersN = count('SELECT COUNT(*) AS n FROM players');
    const botRows = count("SELECT COUNT(*) AS n FROM players WHERE username LIKE '[BOT]%'");
    const tdmN = count("SELECT COUNT(*) AS n FROM matches WHERE status = 'ended' AND mode = 'tdm'");
    const mp = count('SELECT COUNT(*) AS n FROM match_players');
    const coopRow = db.prepare("SELECT status, mode FROM matches WHERE mode = 'coop'").all() as { status: string; mode: string }[];
    const ghostRow = db.prepare('SELECT matches_played, wins FROM players WHERE username = ?').get('Ghost') as { matches_played: number; wins: number };
    db.close();
    const expectedWins = [end1, end2].filter((x) => (x.winnerTeam === 0 ? 'Viper' : 'Ghost') === 'Ghost').length;
    check('SQLite: 6 human players, no bot rows, 2 ended tdm matches, human match rows only (2 per round + 2 in the aborted co-op match)', playersN === 6 && botRows === 0 && tdmN === 2 && mp === 6, `players=${playersN} bots=${botRows} tdm=${tdmN} match_players=${mp}`);
    check('SQLite: Ghost played both rounds and won the ones his team won', ghostRow.matches_played === 2 && ghostRow.wins === expectedWins, JSON.stringify(ghostRow));
    check('SQLite: the unfinished co-op match is closed as aborted, not as a result', coopRow.length === 1 && coopRow[0]!.status === 'aborted', JSON.stringify(coopRow));
  } catch (err) {
    failures++;
    console.error('\n  ✗ test aborted:', err instanceof Error ? err.message : err);
    if (log.text) console.error('--- server log ---\n' + log.text.slice(-4000));
  } finally {
    for (const cl of clients) cl.close();
    server?.kill('SIGTERM');
    await sleep(300);
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB + suffix, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nMULTIPLAYER TEST PASSED\n' : `\nMULTIPLAYER TEST FAILED (${failures} problem${failures === 1 ? '' : 's'})\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
