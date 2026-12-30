// Campaign progression: the only module that writes the campaign tables.
// Reads are open (REST); writes happen in exactly one place, `award`, once per (match, operator).
import type { DatabaseSync } from 'node:sqlite';
import { levelForXp, MISSIONS, missionXp, nextMission, rankBetter, type MissionDef, type MissionProgressRow, type Rank } from '../../shared/missions.js';

export interface ProgressSummary {
  xp: number;
  level: number;
  missions: MissionProgressRow[];
}

export interface MissionAwardInput {
  matchId: number;
  playerId: number;
  mission: MissionDef;
  result: 'success' | 'failed';
  reason: string;
  rank: Rank | null;
  timeMs: number | null;
  kills: number;
  accuracy: number;
}

export interface MissionAwardResult extends ProgressSummary {
  /** False when this match already paid out (the ledger row existed). */
  awarded: boolean;
  xp: number;
  firstClear: boolean;
  /** Mission this completion unlocked, if any. */
  unlocked: string | null;
}

export interface MissionAwardRow {
  match_id: number;
  mission_id: string;
  result: string;
  reason: string;
  rank: string | null;
  xp: number;
  time_ms: number | null;
  kills: number;
  accuracy: number;
  awarded_at: string;
}

interface RawProgress {
  xp: number;
  level: number;
}

interface RawMission {
  mission_id: string;
  completed: number;
  attempts: number;
  completions: number;
  best_rank: string | null;
  best_time_ms: number | null;
}

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
const asRank = (v: string | null): Rank | null => (v === 'S' || v === 'A' || v === 'B' || v === 'C' ? v : null);

export class ProgressRepo {
  constructor(private readonly db: DatabaseSync) {}

  private rows(playerId: number): RawMission[] {
    return this.db.prepare('SELECT mission_id, completed, attempts, completions, best_rank, best_time_ms FROM mission_progress WHERE player_id = ?').all(playerId) as unknown as RawMission[];
  }

  private xpRow(playerId: number): RawProgress {
    return (this.db.prepare('SELECT xp, level FROM player_progress WHERE player_id = ?').get(playerId) as RawProgress | undefined) ?? { xp: 0, level: 1 };
  }

  private summary(playerId: number): ProgressSummary {
    const byId = new Map(this.rows(playerId).map((r) => [r.mission_id, r]));
    const { xp, level } = this.xpRow(playerId);
    return {
      xp,
      level,
      missions: MISSIONS.map((m) => {
        const r = byId.get(m.id);
        return {
          mission_id: m.id,
          completed: r ? r.completed === 1 : false,
          attempts: r?.attempts ?? 0,
          completions: r?.completions ?? 0,
          best_rank: r ? asRank(r.best_rank) : null,
          best_time_ms: r?.best_time_ms ?? null,
        };
      }),
    };
  }

  /** Everything known about an operator's campaign progress (never null; a new operator is level 1 with nothing done). */
  progress(playerId: number): ProgressSummary {
    return this.summary(playerId);
  }

  /** Ids of the missions an operator has completed. */
  completed(playerId: number): string[] {
    return this.rows(playerId)
      .filter((r) => r.completed === 1)
      .map((r) => r.mission_id);
  }

  /**
   * Record the outcome of a mission for one operator. The `mission_awards` row is the idempotency key:
   * a second call for the same (match, operator) changes nothing and reports `awarded: false`.
   */
  award(a: MissionAwardInput): MissionAwardResult {
    const m = a.mission;
    const success = a.result === 'success';
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ins = this.db
        .prepare(`INSERT INTO mission_awards (match_id, player_id, mission_id, result, reason, rank, xp, time_ms, kills, accuracy) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT (match_id, player_id) DO NOTHING`)
        .run(a.matchId, a.playerId, m.id, a.result, a.reason, a.rank, success ? a.timeMs : null, a.kills, a.accuracy);
      if (ins.changes === 0) {
        this.db.exec('COMMIT');
        return { ...this.summary(a.playerId), awarded: false, xp: 0, firstClear: false, unlocked: null };
      }
      const before = (this.db.prepare('SELECT completed, best_rank, best_time_ms, best_xp FROM mission_progress WHERE player_id = ? AND mission_id = ?').get(a.playerId, m.id) as
        | { completed: number; best_rank: string | null; best_time_ms: number | null; best_xp: number }
        | undefined) ?? { completed: 0, best_rank: null, best_time_ms: null, best_xp: 0 };
      const firstClear = success && before.completed === 0;
      const xp = success && a.rank ? missionXp(m, a.rank, firstClear) : 0;
      const bestRank = success && a.rank && rankBetter(asRank(before.best_rank), a.rank) ? a.rank : before.best_rank;
      const bestTime = success && a.timeMs !== null && (before.best_time_ms === null || a.timeMs < before.best_time_ms) ? a.timeMs : before.best_time_ms;
      const bestXp = Math.max(before.best_xp, xp);
      this.db
        .prepare(
          `INSERT INTO mission_progress (player_id, mission_id, completed, attempts, completions, best_rank, best_time_ms, best_xp, updated_at)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ${NOW})
           ON CONFLICT (player_id, mission_id) DO UPDATE SET
             completed = MAX(mission_progress.completed, excluded.completed),
             attempts = mission_progress.attempts + 1,
             completions = mission_progress.completions + excluded.completions,
             best_rank = excluded.best_rank,
             best_time_ms = excluded.best_time_ms,
             best_xp = excluded.best_xp,
             updated_at = ${NOW}`,
        )
        .run(a.playerId, m.id, success ? 1 : 0, success ? 1 : 0, bestRank, bestTime, bestXp);
      this.db.prepare(`UPDATE mission_awards SET xp = ? WHERE match_id = ? AND player_id = ?`).run(xp, a.matchId, a.playerId);
      this.db
        .prepare(
          `INSERT INTO player_progress (player_id, xp, level, updated_at) VALUES (?, ?, ?, ${NOW})
           ON CONFLICT (player_id) DO UPDATE SET xp = player_progress.xp + excluded.xp, level = excluded.level, updated_at = ${NOW}`,
        )
        .run(a.playerId, xp, levelForXp(this.xpRow(a.playerId).xp + xp));
      this.db.exec('COMMIT');
      const next = nextMission(m.id);
      return { ...this.summary(a.playerId), awarded: true, xp, firstClear, unlocked: firstClear && next ? next.id : null };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Recent mission results for an operator (newest first). */
  recent(playerId: number, limit: number): MissionAwardRow[] {
    return this.db.prepare('SELECT * FROM mission_awards WHERE player_id = ? ORDER BY awarded_at DESC, match_id DESC LIMIT ?').all(playerId, limit) as unknown as MissionAwardRow[];
  }
}
