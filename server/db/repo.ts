import type { DatabaseSync } from 'node:sqlite';
import type { PlayerStats } from '../../shared/protocol.js';

// The only module that touches SQL.
export interface PlayerRow {
  id: number;
  username: string;
  kills: number;
  deaths: number;
  shots_fired: number;
  shots_hit: number;
  matches_played: number;
  wins: number;
  hostages_rescued: number;
  updated_at: string;
}

export interface MatchRow {
  id: number;
  room_code: string;
  map_name: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  winner_name: string | null;
  /** 'legacy' (rows from before the multiplayer modes), 'campaign', 'classic', 'tdm' or 'coop'. */
  mode: string;
  score_blue: number | null;
  score_red: number | null;
}

export interface MatchPlayerRow {
  username: string;
  kills: number;
  deaths: number;
  accuracy: number;
  rescued_hostage: number;
  team: number;
}

export interface FinalRow {
  playerId: number;
  kills: number;
  deaths: number;
  shotsFired: number;
  shotsHit: number;
  rescued: boolean;
  won: boolean;
  team?: number;
}

export type LeaderboardSort = 'kills' | 'wins' | 'accuracy' | 'rescues' | 'kd';
const SORT_COL: Record<LeaderboardSort, string> = {
  kills: 'kills',
  wins: 'wins',
  accuracy: 'accuracy',
  rescues: 'hostages_rescued',
  kd: 'kd',
};

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

export class Repo {
  constructor(private readonly db: DatabaseSync) {}

  health(): boolean {
    try {
      return (this.db.prepare('SELECT 1 AS ok').get() as { ok: number }).ok === 1;
    } catch {
      return false;
    }
  }

  getPlayer(username: string): PlayerRow | undefined {
    return this.db.prepare('SELECT * FROM players WHERE username = ?').get(username) as PlayerRow | undefined;
  }

  getOrCreatePlayer(username: string): PlayerRow {
    const existing = this.getPlayer(username);
    if (existing) return existing;
    this.db.prepare('INSERT INTO players (username) VALUES (?)').run(username);
    return this.getPlayer(username)!;
  }

  startMatch(roomCode: string, mapName: string, playerIds: number[], mode = 'legacy'): number {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db.prepare(`INSERT INTO matches (room_code, map_name, status, mode) VALUES (?, ?, 'live', ?)`).run(roomCode, mapName, mode);
      const matchId = Number(res.lastInsertRowid);
      const ins = this.db.prepare('INSERT INTO match_players (match_id, player_id) VALUES (?, ?)');
      for (const id of playerIds) ins.run(matchId, id);
      this.db.exec('COMMIT');
      return matchId;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** A human who joins a match in progress gets a row too, so the result can be stored for them. */
  addMatchPlayer(matchId: number, playerId: number, team = 0): void {
    this.db.prepare('INSERT INTO match_players (match_id, player_id, team) VALUES (?, ?, ?) ON CONFLICT (match_id, player_id) DO UPDATE SET team = excluded.team').run(matchId, playerId, team);
  }

  addKill(matchId: number, playerId: number): void {
    this.db.prepare('UPDATE match_players SET kills = kills + 1 WHERE match_id = ? AND player_id = ?').run(matchId, playerId);
  }

  addDeath(matchId: number, playerId: number): void {
    this.db.prepare('UPDATE match_players SET deaths = deaths + 1 WHERE match_id = ? AND player_id = ?').run(matchId, playerId);
  }

  /** Match end: per-match accuracy + career totals in one transaction (rows are real humans only). */
  finalizeMatch(matchId: number, winnerName: string, rows: FinalRow[], scores?: [number, number]): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const mp = this.db.prepare('UPDATE match_players SET kills = ?, deaths = ?, accuracy = ?, rescued_hostage = ?, team = ? WHERE match_id = ? AND player_id = ?');
      const pl = this.db.prepare(
        `UPDATE players SET kills = kills + ?, deaths = deaths + ?, shots_fired = shots_fired + ?, shots_hit = shots_hit + ?,
         matches_played = matches_played + 1, wins = wins + ?, hostages_rescued = hostages_rescued + ?, updated_at = ${NOW} WHERE id = ?`,
      );
      for (const r of rows) {
        const acc = r.shotsFired > 0 ? r.shotsHit / r.shotsFired : 0;
        mp.run(r.kills, r.deaths, acc, r.rescued ? 1 : 0, r.team ?? 0, matchId, r.playerId);
        pl.run(r.kills, r.deaths, r.shotsFired, r.shotsHit, r.won ? 1 : 0, r.rescued ? 1 : 0, r.playerId);
      }
      this.db.prepare(`UPDATE matches SET status = 'ended', ended_at = ${NOW}, winner_name = ?, score_blue = ?, score_red = ? WHERE id = ?`).run(winnerName, scores ? scores[0] : null, scores ? scores[1] : null, matchId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  abortMatch(matchId: number): void {
    this.db.prepare(`UPDATE matches SET status = 'aborted', ended_at = ${NOW} WHERE id = ? AND status = 'live'`).run(matchId);
  }

  leaderboard(sort: LeaderboardSort, limit: number, minMatches: number): (PlayerRow & { accuracy: number; kd: number })[] {
    const col = SORT_COL[sort];
    return this.db
      .prepare(
        `SELECT *, CASE WHEN shots_fired > 0 THEN CAST(shots_hit AS REAL) / shots_fired ELSE 0 END AS accuracy,
                CAST(kills AS REAL) / CASE WHEN deaths > 0 THEN deaths ELSE 1 END AS kd
         FROM players WHERE matches_played >= ?
         ORDER BY ${col} DESC, kills DESC, username ASC LIMIT ?`,
      )
      .all(minMatches, limit) as unknown as (PlayerRow & { accuracy: number; kd: number })[];
  }

  recentMatches(limit: number, status?: string): MatchRow[] {
    return status
      ? (this.db.prepare('SELECT * FROM matches WHERE status = ? ORDER BY id DESC LIMIT ?').all(status, limit) as unknown as MatchRow[])
      : (this.db.prepare('SELECT * FROM matches ORDER BY id DESC LIMIT ?').all(limit) as unknown as MatchRow[]);
  }

  matchPlayers(matchId: number): MatchPlayerRow[] {
    return this.db
      .prepare(
        `SELECT p.username, mp.kills, mp.deaths, mp.accuracy, mp.rescued_hostage, mp.team
         FROM match_players mp JOIN players p ON p.id = mp.player_id WHERE mp.match_id = ? ORDER BY mp.kills DESC, p.username ASC`,
      )
      .all(matchId) as unknown as MatchPlayerRow[];
  }

  playerMatches(playerId: number, limit: number): (MatchRow & MatchPlayerRow)[] {
    return this.db
      .prepare(
        `SELECT m.*, mp.kills, mp.deaths, mp.accuracy, mp.rescued_hostage
         FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE mp.player_id = ? ORDER BY m.id DESC LIMIT ?`,
      )
      .all(playerId, limit) as unknown as (MatchRow & MatchPlayerRow)[];
  }
}

export function toStats(p: PlayerRow): PlayerStats {
  return {
    kills: p.kills,
    deaths: p.deaths,
    shots_fired: p.shots_fired,
    shots_hit: p.shots_hit,
    matches_played: p.matches_played,
    wins: p.wins,
    hostages_rescued: p.hostages_rescued,
    accuracy: p.shots_fired > 0 ? p.shots_hit / p.shots_fired : 0,
  };
}
