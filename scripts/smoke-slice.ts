// Headless end-to-end gate for the vertical slice (no browser needed).
// Boots the real server on a temp DB, drives two WebSocket clients through a full match
// (lobby → sync → combat → rescue → results), then checks the REST API and the SQLite rows.
// Run with: npm run test:slice
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodePath from 'node:path'; // unshadowed alias: `path` is a local variable inside main()
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { raycastBoxes, segmentBlocked } from '../shared/collision.js';
import { ENEMY_STATE, F_FLASHLIGHT, F_SPRINT, PLAYER } from '../shared/constants.js';
import { LOOP_KEYS, SFX_FILES, STEP_SURFACES, radioFile, stepFile } from '../shared/audio/assets.js';
import { RADIO_QUEUE_MAX, RadioQueue } from '../shared/audio/radioQueue.js';
import { profileFor, surfaceAt, surfaceFromMat } from '../shared/audio/scenes.js';
import { COMPOUND_V1, MAP_LIST, MAPS, type MapDef } from '../shared/map.js';
import { MENU_SHOTS } from '../shared/menuShots.js';
import { dirFromYawPitch, yawPitchTo, type Vec3 } from '../shared/math.js';
import { ES, PS, type ClientMsg, type ServerMsg } from '../shared/protocol.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 3200 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(os.tmpdir(), `breachcam-slice-${process.pid}.db`);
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
  lobby: Msg<'lobby_state'> | null = null;
  matchStart: Msg<'match_start'> | null = null;
  matchEnd: Msg<'match_end'> | null = null;
  readonly shots: Msg<'shot'>[] = [];
  readonly kills: Msg<'kill'>[] = [];
  readonly corrections: Msg<'correct'>[] = [];
  private readonly waiters: { t: string; pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }[] = [];

  constructor(readonly name: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as ServerMsg;
      this.log.push(m);
      if (m.t === 'welcome') this.pid = m.pid;
      else if (m.t === 'snapshot') this.snap = m;
      else if (m.t === 'lobby_state') this.lobby = m;
      else if (m.t === 'match_start') this.matchStart = m;
      else if (m.t === 'match_end') this.matchEnd = m;
      else if (m.t === 'shot') this.shots.push(m);
      else if (m.t === 'kill') this.kills.push(m);
      else if (m.t === 'correct') this.corrections.push(m);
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

  /** Wait for a message (already-received ones count). */
  wait<T extends ServerMsg['t']>(t: T, pred: (m: Msg<T>) => boolean = () => true, timeout = 10000): Promise<Msg<T>> {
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

  /** Row for a player (or enemy) in the latest snapshot. */
  row(id: number, enemy = false): number[] | undefined {
    const rows = this.snap ? (enemy ? this.snap.es : this.snap.ps) : [];
    return rows.find((r) => r[enemy ? ES.ID : PS.ID] === id);
  }

  close(): void {
    this.ws.close();
  }
}

class Walker {
  yaw = 0;
  n = 0;
  constructor(
    readonly c: TestClient,
    public x: number,
    public z: number,
  ) {}

  send(sprint = false): void {
    this.c.send({ t: 'state', n: ++this.n, p: [this.x, 0, this.z], yaw: this.yaw, pitch: 0, f: F_FLASHLIGHT | (sprint ? F_SPRINT : 0) });
  }

  /** One 50 ms step toward (tx, tz); true when arrived. */
  step(tx: number, tz: number, sprint = true): boolean {
    const d = Math.hypot(tx - this.x, tz - this.z);
    if (d < 0.05) return true;
    const s = Math.min(d, PLAYER.sprint * 0.05);
    this.yaw = Math.atan2(-(tx - this.x), -(tz - this.z));
    this.x += ((tx - this.x) / d) * s;
    this.z += ((tz - this.z) / d) * s;
    this.send(sprint);
    return d - s < 0.05;
  }
}

async function getJson<T>(url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(BASE + url);
  return { status: res.status, body: (await res.json()) as T };
}

async function main(): Promise<void> {
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', BREACHCAM_DB: DB, ENEMY_DAMAGE_SCALE: '0.2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (d) => (serverLog += String(d)));
  server.stderr?.on('data', (d) => (serverLog += String(d)));
  const stopServer = (): void => {
    server.kill('SIGTERM');
  };

  try {
    console.log(`\nBREACHCAM slice test — server :${PORT}, db ${DB}\n`);

    // ---------------------------------------------------------------- boot + REST
    console.log('1. Boot & REST');
    let health: { status: string; db: string } | null = null;
    for (let i = 0; i < 60 && !health; i++) {
      try {
        health = (await getJson<{ status: string; db: string }>('/api/health')).body;
      } catch {
        await sleep(150);
      }
    }
    check('server boots and /api/health is ok', health?.status === 'ok' && health?.db === 'ok', JSON.stringify(health));
    const empty = await getJson<{ leaderboard: unknown[] }>('/api/leaderboard');
    check('leaderboard starts empty', empty.status === 200 && empty.body.leaderboard.length === 0);

    // ---------------------------------------------------------------- lobby
    console.log('\n2. Lobby');
    const a = new TestClient('Viper');
    const b = new TestClient('Ghost');
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'hello', username: 'Viper' });
    b.send({ t: 'hello', username: 'Ghost' });
    const [wa, wb] = await Promise.all([a.wait('welcome'), b.wait('welcome')]);
    check('two clients identify (players rows created)', wa.pid > 0 && wb.pid > 0 && wa.pid !== wb.pid, `pids ${wa.pid}, ${wb.pid}`);
    const prof = await getJson<{ player: { username: string } }>('/api/players/Viper');
    check('GET /api/players/Viper returns the DB row', prof.status === 200 && prof.body.player.username === 'Viper');

    a.send({ t: 'lobby_create' });
    const created = await a.wait('lobby_state');
    check('room created with a 5-char code', /^[A-Z0-9]{5}$/.test(created.code), created.code);
    b.send({ t: 'lobby_join', code: created.code });
    await b.wait('lobby_state', (m) => m.players.length === 2);
    check('second client joined; both rosters show 2 operators', a.lobby?.players.length === 2 && b.lobby?.players.length === 2);
    const lobbies = await getJson<{ lobbies: { room_code: string; player_count: number }[] }>('/api/lobbies');
    check('GET /api/lobbies lists the room', lobbies.body.lobbies.some((l) => l.room_code === created.code && l.player_count === 2));

    a.send({ t: 'lobby_start' });
    await a.wait('lobby_state', (m) => m.status === 'countdown');
    const [msA, msB] = await Promise.all([a.wait('match_start'), b.wait('match_start')]);
    check('both clients receive match_start', msA.matchId === msB.matchId && msA.players.length === 2, `match ${msA.matchId}, ${msA.enemies.length} hostiles`);
    check('spawns face the same sightline (yaw 0, side by side)', msA.players.every((p) => p.yaw === 0 && p.pos[2] > 12));
    await a.wait('snapshot');
    await b.wait('snapshot');
    check('snapshots arrive (20 Hz)', a.snap !== null && b.snap !== null);

    // ---------------------------------------------------------------- sync
    console.log('\n3. Real-time sync');
    const meA = msA.players.find((p) => p.id === wa.pid)!;
    const wa1 = new Walker(a, meA.pos[0], meA.pos[2]);
    for (let i = 0; i < 20; i++) {
      wa1.step(meA.pos[0], meA.pos[2] - 5.6);
      await sleep(50);
    }
    await sleep(200);
    const seenByB = b.row(wa.pid);
    check('B sees A move down the corridor', !!seenByB && Math.abs(seenByB[PS.Z]! - wa1.z) < 1.0 && Math.abs(seenByB[PS.X]! - wa1.x) < 0.3, `A z=${wa1.z.toFixed(2)}, B sees z=${seenByB?.[PS.Z]?.toFixed(2)}`);
    check('A sees B at its spawn', !!a.row(wb.pid) && Math.abs(a.row(wb.pid)![PS.Z]! - 12.6) < 0.5);
    check('remote yaw/flashlight flags replicate', !!seenByB && (seenByB[PS.FLAGS]! & 8) !== 0);

    // server-authoritative movement: a teleport is rejected
    const teleportRow = b.row(wa.pid)!;
    const before = teleportRow[PS.Z]!;
    // Send a stationary state immediately before the teleport to avoid timing drift from sleep().
    a.send({ t: 'state', n: 9998, p: [teleportRow[PS.X]!, 0, before], yaw: wa1.yaw, pitch: 0, f: F_SPRINT });
    a.send({ t: 'state', n: 9999, p: [0, 0, -15], yaw: 0, pitch: 0, f: 0 });
    await sleep(300);
    const after = b.row(wa.pid)![PS.Z]!;
    // the teleport follows the preceding sprint state immediately, so movement must remain tightly clamped
    check('teleport is clamped to the speed limit (+ correction sent)', after > 3 && before - after < 2.6 && a.corrections.length > 0, `z ${before.toFixed(2)} → ${after.toFixed(2)} (asked for -15), corrections=${a.corrections.length}`);
    wa1.n = 10000;

    // ---------------------------------------------------------------- combat
    console.log('\n4. Combat (server hitscan)');
    const meB = msB.players.find((p) => p.id === wb.pid)!;
    const wb1 = new Walker(b, meB.pos[0], meB.pos[2]);
    for (let i = 0; i < 2; i++) {
      b.send({ t: 'fire', id: i + 1, o: [wb1.x, 1.62, wb1.z], d: dirFromYawPitch(Math.PI / 2 - 0.2, 0) });
      await sleep(120);
    }
    await b.wait('shot', (m) => m.by === wb.pid && m.id === 2);
    check('B fires 2 shots; both clients see them', a.shots.some((s) => s.by === wb.pid) && b.shots.some((s) => s.by === wb.pid));

    const path: [number, number][] = [
      [0, 7],
      [0, 1],
      [0.25, -4],
      [0.25, -7.2],
      [0.25, -9.2],
      [0.5, -13],
      [1, -15.2],
    ];
    const colliders = COMPOUND_V1.colliders;
    const hits = new Map<number, number>();
    let fireId = 0;
    let node = 0;
    let nonLethal = false;
    const t0 = Date.now();
    while (node < path.length && Date.now() - t0 < 60000) {
      // nearest visible hostile
      let best: { id: number; x: number; z: number; d: number } | null = null;
      for (const r of a.snap?.es ?? []) {
        if (r[ES.STATE] === ENEMY_STATE.DEAD) continue;
        const d = Math.hypot(r[ES.X]! - wa1.x, r[ES.Z]! - wa1.z);
        if (d > 22 || d < 0.7) continue;
        if (segmentBlocked([wa1.x, 1.62, wa1.z], [r[ES.X]!, 1.62, r[ES.Z]!], colliders)) continue;
        if (!best || d < best.d) best = { id: r[ES.ID]!, x: r[ES.X]!, z: r[ES.Z]!, d };
      }
      if (best) {
        const aimY = (hits.get(best.id) ?? 0) >= 1 ? 1.62 : 1.2; // first hit to the torso, then the head
        const { yaw, pitch } = yawPitchTo([wa1.x, 1.62, wa1.z], [best.x, aimY, best.z]);
        wa1.yaw = yaw;
        wa1.send();
        a.send({ t: 'fire', id: ++fireId, o: [wa1.x, 1.62, wa1.z], d: dirFromYawPitch(yaw, pitch) });
        await sleep(100);
        for (const s of a.shots) if (s.by === wa.pid && s.hit.k === 'enemy' && s.hit.eid !== undefined) hits.set(s.hit.eid, (hits.get(s.hit.eid) ?? 0) + 1);
        if (!nonLethal && a.shots.some((s) => s.by === wa.pid && s.hit.k === 'enemy' && !s.kill)) nonLethal = true;
      } else {
        if (wa1.step(path[node]![0], path[node]![1])) node++;
        await sleep(50);
      }
    }
    const myKills = a.kills.filter((k) => k.killer === wa.pid && k.victimKind === 'enemy');
    const deadInB = (b.snap?.es ?? []).filter((r) => r[ES.STATE] === ENEMY_STATE.DEAD).length;
    check('torso hit damages without killing', nonLethal);
    check('A killed a hostile (server-validated hitscan)', myKills.length >= 1, `${myKills.length} kill(s), ${fireId} shots fired`);
    check('B received the same kill events + dead state', b.kills.some((k) => k.killer === wa.pid && k.victimKind === 'enemy') && deadInB >= 1, `${deadInB} dead in B's snapshot`);

    // ---------------------------------------------------------------- rescue
    console.log('\n5. Hostage rescue & match end');
    wa1.yaw = Math.PI;
    wa1.send();
    a.send({ t: 'interact' });
    await a.wait('hostage', (m) => m.state === 'securing');
    check('E near the hostage starts securing', true);
    const [endA, endB] = await Promise.all([a.wait('match_end', undefined, 15000), b.wait('match_end', undefined, 15000)]);
    check('match ends in success for both clients', endA.result === 'success' && endB.result === 'success' && endA.matchId === endB.matchId, `winner ${endA.winnerName}`);
    const sa = endA.standings.find((s) => s.username === 'Viper')!;
    const sb = endA.standings.find((s) => s.username === 'Ghost')!;
    check('standings match on both clients', JSON.stringify(endA.standings) === JSON.stringify(endB.standings));
    check('Viper: kills ≥ 1, rescued hostage, accuracy 0..1', sa.kills >= 1 && sa.rescuedHostage && sa.accuracy > 0 && sa.accuracy <= 1, `K${sa.kills} D${sa.deaths} shots ${sa.shotsHit}/${sa.shotsFired} acc ${sa.accuracy.toFixed(2)}`);
    check('Ghost: 2 shots recorded', sb.shotsFired === 2, `shots ${sb.shotsFired}`);

    // ---------------------------------------------------------------- persistence
    // ---------------------------------------------------------------- audio assets + logic
    console.log('\n6. Audio assets, credits and pure audio logic');
    const audioDir = nodePath.join(ROOT, 'public', 'assets', 'audio');
    const audioFiles = fs.readdirSync(audioDir).filter((f) => f.endsWith('.mp3')).sort();
    const radioLines = JSON.parse(fs.readFileSync(nodePath.join(audioDir, 'radio.json'), 'utf8')) as Record<string, string>;
    const radioKeys = Object.keys(radioLines);
    const expectedFiles = [
      ...LOOP_KEYS,
      ...SFX_FILES,
      ...STEP_SURFACES.flatMap((s) => [stepFile(s, 1), stepFile(s, 2)]),
      ...radioKeys.map(radioFile),
    ]
      .map((n) => `${n}.mp3`)
      .sort();
    check(
      'audio manifest matches the shipped files',
      JSON.stringify(audioFiles) === JSON.stringify(expectedFiles),
      `${audioFiles.length} files, ${radioKeys.length} radio lines`,
    );
    check(
      'src/audio/radio.json matches public/assets/audio/radio.json',
      fs.readFileSync(nodePath.join(ROOT, 'src', 'audio', 'radio.json'), 'utf8') === fs.readFileSync(nodePath.join(audioDir, 'radio.json'), 'utf8'),
    );
    const creditsMd = fs.readFileSync(nodePath.join(ROOT, 'CREDITS.md'), 'utf8');
    const creditsUi = fs.readFileSync(nodePath.join(ROOT, 'src', 'ui', 'credits.ts'), 'utf8');
    check('CREDITS.md credits the audio generator, the TTS voice and the fonts', ['make_audio.py', 'en-US-GuyNeural', 'edge-tts', '## Fonts'].every((k) => creditsMd.includes(k)));
    check('in-game credits credit the audio generator, the TTS voice and the fonts', ['make_audio.py', 'en-US-GuyNeural', 'edge-tts', 'Fonts'].every((k) => creditsUi.includes(k)));
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(nodePath.join(dir, e.name)) : [nodePath.join(dir, e.name)]));
    // Self-hosted OFL fonts: every family the stylesheet declares must be shipped, licensed and credited.
    const fontDir = nodePath.join(ROOT, 'public', 'assets', 'fonts');
    const fontFiles = walk(fontDir).map((f) => nodePath.basename(f)).sort();
    const css = fs.readFileSync(nodePath.join(ROOT, 'src', 'styles.css'), 'utf8');
    const faces = [...css.matchAll(/@font-face\s*{[^}]*font-family:\s*'([^']+)'[^}]*url\('([^']+)'\)[^}]*}/g)].map((m) => ({ family: m[1]!, file: m[2]! }));
    const expectedFonts = ['Barlow-Medium.woff2', 'Barlow-Regular.woff2', 'BarlowCondensed-Bold.woff2', 'BarlowCondensed-SemiBold.woff2', 'BebasNeue-Regular.woff2', 'IBMPlexMono-Regular.woff2'];
    const oflFiles = fontFiles.filter((f) => /^OFL-.*\.txt$/.test(f));
    check(
      'the six self-hosted woff2 files and their four OFL licence texts are shipped',
      expectedFonts.every((f) => fontFiles.includes(f)) && oflFiles.length === 4 && oflFiles.every((f) => fs.readFileSync(nodePath.join(fontDir, f), 'utf8').includes('SIL Open Font License')),
      fontFiles.join(', '),
    );
    check(
      'every @font-face points at a shipped file under /assets/fonts/',
      faces.length === expectedFonts.length && faces.every((f) => f.file.startsWith('/assets/fonts/') && expectedFonts.includes(f.file.slice('/assets/fonts/'.length))),
      faces.map((f) => `${f.family}: ${f.file}`).join(', '),
    );
    check(
      'CREDITS.md and the in-game credits credit the four font families',
      ['Bebas Neue', 'Barlow Condensed', 'Barlow', 'IBM Plex Mono', 'SIL Open Font License'].every((k) => creditsMd.includes(k)) && ['Bebas Neue', 'Barlow Condensed', 'Barlow', 'IBM Plex Mono', 'SIL Open Font License'].every((k) => creditsUi.includes(k)),
    );

    // Map select / loading stills: one real screenshot per playable map, under public/assets/maps.
    const mapShots = MAP_LIST.map((m) => `${m.id}.jpg`);
    const shotDir = nodePath.join(ROOT, 'public', 'assets', 'maps');
    const shippedShots = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).filter((f) => f.endsWith('.jpg')).sort() : [];
    const jpeg = (f: string): boolean => {
      const b = fs.readFileSync(nodePath.join(shotDir, f));
      return b.length > 4096 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
    };
    check('every map has a real screenshot in public/assets/maps', mapShots.every((f) => shippedShots.includes(f) && jpeg(f)), shippedShots.join(', '));

    // Menu backdrop shots: the operator stands in free space, the dolly is clear and always sees them.
    const free = (m: MapDef, p: Vec3, r: number): boolean => !m.colliders.some((b) => p[0] > b.min[0] - r && p[0] < b.max[0] + r && p[1] > b.min[1] - r && p[1] < b.max[1] + r && p[2] > b.min[2] - r && p[2] < b.max[2] + r);
    const clear = (m: MapDef, a: Vec3, b: Vec3): boolean => {
      const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len = Math.hypot(d[0], d[1], d[2]);
      const hit = raycastBoxes(a, [d[0] / len, d[1] / len, d[2] / len], m.colliders, len);
      return !hit || hit.t >= len - 1e-6;
    };
    for (const { id } of MAP_LIST) {
      const m = MAPS[id]!;
      const shot = MENU_SHOTS[id];
      if (!shot) {
        check(`menu backdrop: ${id} has a shot`, false);
        continue;
      }
      const mid: Vec3 = [(shot.from[0] + shot.to[0]) / 2, (shot.from[1] + shot.to[1]) / 2, (shot.from[2] + shot.to[2]) / 2];
      const chest: Vec3 = [shot.op[0], shot.op[1] + 1.3, shot.op[2]];
      const ok =
        [-0.5, 0.5, 1, 1.7].every((h) => free(m, [shot.op[0], shot.op[1] + 1 + h, shot.op[2]], 0.3)) &&
        [shot.from, shot.to, mid].every((p) => free(m, p, 0.3) && clear(m, p, chest) && Math.hypot(p[0] - shot.op[0], p[2] - shot.op[2]) > 2.2 && Math.hypot(p[0] - shot.op[0], p[2] - shot.op[2]) < 4.6) &&
        clear(m, shot.from, shot.to);
      check(`menu backdrop: ${id} operator stands clear and the camera dolly sees them`, ok);
    }

    const q = new RadioQueue();
    const r1 = q.request('start_safehouse');
    const r2 = q.request('clear');
    const r3 = q.request('clear');
    const r4 = q.request('time');
    check('radio: first line plays, later lines queue, duplicates drop', r1 === 'play' && r2 === 'queued' && r3 === 'dropped' && r4 === 'queued' && q.pending.length === 2, `${r1}/${r2}/${r3}/${r4}`);
    check('radio: transmissions are handed out one at a time, in order', q.next()?.key === 'clear' && q.next()?.key === 'time' && q.next() === null);
    q.clear();
    q.request('locate_hostage');
    check('radio: a normal line replaces ambient chatter', q.request('secured') === 'replaced' && q.current?.key === 'secured');
    q.clear();
    q.request('time');
    q.request('clear');
    check('radio: an urgent line replaces the current one and empties the queue', q.request('urgent') === 'replaced' && q.current?.key === 'urgent' && q.pending.length === 0);
    q.clear();
    for (const k of ['time', 'clear', 'contact', 'extract']) q.request(k);
    check('radio: a full queue drops further normal lines', RADIO_QUEUE_MAX === 3 && q.request('secured') === 'dropped' && q.pending.length === 3);

    const floors = (x: number, z: number): string => surfaceAt(COMPOUND_V1, x, 0, z, 'gravel');
    check(
      'footsteps: compound_v1 floors give tile→hard, boards→wood, warehouse→concrete',
      floors(0, 8) === 'concrete' && floors(0, 0) === 'wood' && floors(0, -14) === 'concrete' && floors(-8.5, 5) === 'concrete',
      `${floors(0, 8)}/${floors(0, 0)}/${floors(0, -14)}`,
    );
    const upper = {
      ...COMPOUND_V1,
      boxes: [
        { min: [-5, -0.2, -5], max: [5, 0, 5], mat: 'concrete', collide: true },
        { min: [-5, 2.8, -5], max: [5, 3, 5], mat: 'metal', collide: true },
        { min: [0, 5.8, 0], max: [2, 6, 2], mat: 'wood', collide: true },
      ],
    } as MapDef;
    check(
      'footsteps: upper floors and catwalks use the surface at the feet, open ground uses the hint',
      surfaceAt(upper, 0, 0, 0, 'gravel') === 'concrete' && surfaceAt(upper, 0, 3, 0, 'gravel') === 'metal' && surfaceAt(upper, 1, 6, 1, 'gravel') === 'wood' && surfaceAt(upper, 9, 0, 9, 'gravel') === 'gravel',
    );
    check('footsteps: material names map to surfaces', surfaceFromMat('tile') === 'concrete' && surfaceFromMat('boards') === 'wood' && surfaceFromMat('catwalk') === 'metal' && surfaceFromMat('dirt') === 'gravel');
    // step 15: the upgraded Compound yard is gravel everywhere outdoors (yard, road, apron); only the building floors are hard
    const yard = (x: number, z: number): string => surfaceAt(MAPS.compound!, x, 0, z, 'gravel');
    check(
      'footsteps: compound yard, road and apron are gravel; building floors are concrete',
      yard(-15, 0) === 'gravel' && yard(15, 5) === 'gravel' && yard(0, 5) === 'gravel' && yard(0, 20) === 'gravel' && yard(0, -17) === 'gravel' && yard(-16, -17) === 'concrete' && yard(16, -16) === 'concrete' && yard(-8.5, 17.5) === 'concrete',
      `${yard(-15, 0)}/${yard(0, 5)}/${yard(0, -17)}/${yard(-16, -17)}`,
    );
    check(
      'scenes: menu, safehouse, warehouse and compound profiles',
      profileFor('menu').music === 'music_menu' &&
        profileFor('menu').reverb === 'none' &&
        profileFor('safehouse').reverb === 'apartment' &&
        profileFor('safehouse').ambience === 'amb_safehouse' &&
        profileFor('warehouse').reverb === 'warehouse' &&
        profileFor('compound').reverb === 'outdoor' &&
        profileFor('compound').defaultSurface === 'gravel',
    );
    check('scenes: unknown map ids fall back by name', profileFor('harbor_yard').reverb === 'outdoor' && profileFor('depot_warehouse').reverb === 'warehouse' && profileFor('safehouse_2').ambience === 'amb_safehouse');
    const v1 = profileFor('compound_v1');
    check('scenes: compound_v1 uses the warehouse reverb only in the warehouse wing', v1.zones?.[0]?.test(0, -14) === true && v1.zones?.[0]?.test(0, 8) === false && v1.reverb === 'apartment');

    console.log('\n7. REST + SQLite persistence');
    const matches = await getJson<{ matches: { id: number; status: string; winner_name: string; players: { username: string; kills: number; rescued_hostage: boolean }[] }[] }>('/api/matches?status=ended');
    const m0 = matches.body.matches.find((m) => m.id === msA.matchId);
    check('GET /api/matches shows the ended match with 2 players', !!m0 && m0.status === 'ended' && m0.players.length === 2 && m0.winner_name === endA.winnerName, `winner ${m0?.winner_name}`);
    const board = await getJson<{ leaderboard: { username: string; kills: number; hostages_rescued: number; matches_played: number }[] }>('/api/leaderboard');
    const lb = board.body.leaderboard.find((r) => r.username === 'Viper');
    check('GET /api/leaderboard reflects the match', !!lb && lb.kills === sa.kills && lb.hostages_rescued === 1 && lb.matches_played === 1, JSON.stringify(lb));
    const pv = await getJson<{ player: { kills: number; shots_fired: number; matches_played: number; wins: number; hostages_rescued: number }; recent_matches: unknown[] }>('/api/players/Viper');
    check('GET /api/players/Viper has career totals + match history', pv.body.player.kills === sa.kills && pv.body.player.shots_fired === sa.shotsFired && pv.body.player.matches_played === 1 && pv.body.recent_matches.length === 1, JSON.stringify(pv.body.player));
    const notFound = await getJson('/api/players/Nobody');
    check('unknown player → 404', notFound.status === 404);

    // ---------------------------------------------------------------- lobby again + protocol errors
    console.log('\n7. Return to lobby & protocol checks');
    const mark = a.log.length;
    a.send({ t: 'lobby_return' });
    b.send({ t: 'lobby_return' });
    await a.wait('lobby_state', (m) => m.status === 'lobby' && a.log.indexOf(m) >= mark);
    check('room returns to lobby after results', a.lobby?.status === 'lobby' && a.lobby.players.length === 2);
    const c = new TestClient('Rogue');
    await c.open();
    c.send({ t: 'hello', username: 'x' });
    const bad = await c.wait('error');
    check('invalid callsign is rejected', bad.code === 'BAD_USERNAME');
    c.send({ t: 'hello', username: 'Rogue' });
    await c.wait('welcome');
    c.send({ t: 'lobby_join', code: 'ZZZZZ' });
    check('joining an unknown room → ROOM_NOT_FOUND', (await c.wait('error', (m) => m.code === 'ROOM_NOT_FOUND')) !== null);
    c.ws.send('not json');
    check('malformed frame → BAD_MESSAGE strike', (await c.wait('error', (m) => m.code === 'BAD_MESSAGE')) !== null);
    c.close();
    a.close();
    b.close();
    await sleep(300);

    // direct SQLite read after the server has exited
    stopServer();
    await sleep(600);
    const db = new DatabaseSync(DB, { readOnly: true });
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
    const players = count('SELECT COUNT(*) AS n FROM players');
    const matchesN = count("SELECT COUNT(*) AS n FROM matches WHERE status = 'ended'");
    const mp = count('SELECT COUNT(*) AS n FROM match_players');
    const row = db.prepare('SELECT kills, shots_fired, shots_hit, matches_played, hostages_rescued FROM players WHERE username = ?').get('Viper') as Record<string, number>;
    db.close();
    check('SQLite: 3 players, 1 ended match, 2 match_players rows', players === 3 && matchesN === 1 && mp === 2, `players=${players} matches=${matchesN} match_players=${mp}`);
    check('SQLite: Viper row matches the match result', row.kills === sa.kills && row.shots_fired === sa.shotsFired && row.hostages_rescued === 1, JSON.stringify(row));
  } catch (err) {
    failures++;
    console.error('\n  ✗ test aborted:', err instanceof Error ? err.message : err);
    if (serverLog) console.error('--- server log ---\n' + serverLog);
  } finally {
    stopServer();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB + suffix, { force: true });
  }

  console.log(failures === 0 ? '\nSLICE TEST PASSED\n' : `\nSLICE TEST FAILED (${failures} problem${failures === 1 ? '' : 's'})\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
