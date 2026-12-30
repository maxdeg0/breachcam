import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_PLAYERS, SNAP_RATE, TICK_RATE, TDM } from '../shared/constants.js';

/** Project root = nearest ancestor of this module that holds our package.json (works from src and from dist/). */
function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkg = path.join(dir, 'package.json');
    if (fs.existsSync(pkg)) {
      try {
        if (JSON.parse(fs.readFileSync(pkg, 'utf8')).name === 'breachcam') return dir;
      } catch {
        /* keep walking */
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return process.cwd();
}

const num = (v: string | undefined, def: number): number => {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) && n > 0 ? n : def;
};

export const ROOT = findRoot();

export const CONFIG = {
  port: num(process.env.PORT, 3001),
  host: process.env.HOST ?? '0.0.0.0',
  dbPath: process.env.BREACHCAM_DB ?? path.join(ROOT, 'data', 'breachcam.db'),
  clientDir: path.join(ROOT, 'dist', 'client'),
  tickRate: num(process.env.TICK_RATE, TICK_RATE),
  snapRate: num(process.env.SNAP_RATE, SNAP_RATE),
  maxPlayers: num(process.env.MAX_PLAYERS, MAX_PLAYERS),
  /** Difficulty knob: scales hostile damage (the slice smoke test lowers it for determinism). */
  enemyDamageScale: process.env.ENEMY_DAMAGE_SCALE === undefined || Number.isNaN(Number(process.env.ENEMY_DAMAGE_SCALE)) ? 1 : Math.max(0, Number(process.env.ENEMY_DAMAGE_SCALE)),
  /** Team deathmatch ends when a team reaches this many kills (the slice smoke test lowers it for speed). */
  tdmKillLimit: num(process.env.TDM_KILL_LIMIT, TDM.killLimit),
  version: '0.1.0',
} as const;
