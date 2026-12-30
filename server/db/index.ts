import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './schema.js';

// node:sqlite is still flagged experimental on Node 24; its warning is expected, so filter just that one.
const emitWarning = process.emitWarning;
process.emitWarning = function (warning: unknown, ...args: unknown[]): void {
  if (typeof warning === 'string' && warning.includes('SQLite')) return;
  (emitWarning as (...a: unknown[]) => void).call(process, warning, ...args);
} as typeof process.emitWarning;

const { DatabaseSync: Database } = await import('node:sqlite');

export function openDatabase(dbPath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 3000');
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const stmt of MIGRATIONS[v]!) db.exec(stmt);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  // A crash leaves 'live' rows behind: close them out as aborted.
  db.prepare(`UPDATE matches SET status = 'aborted', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status = 'live'`).run();
  return db;
}
