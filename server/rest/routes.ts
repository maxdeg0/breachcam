// REST API. Responses use snake_case field names that mirror the database.
import { Router } from 'express';
import { USERNAME_RE } from '../../shared/constants.js';
import { CONFIG } from '../config.js';
import { isUnlocked, MISSIONS, xpForLevel } from '../../shared/missions.js';
import type { LeaderboardSort, Repo } from '../db/repo.js';
import type { ProgressRepo } from '../db/progressRepo.js';
import type { LobbyManager } from '../net/lobbyManager.js';

const SORTS: LeaderboardSort[] = ['kills', 'wins', 'accuracy', 'rescues', 'kd'];
const STATUSES = ['live', 'ended', 'aborted'];

const fail = (code: string, message: string): { error: { code: string; message: string } } => ({ error: { code, message } });

function limitOf(raw: unknown, def: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(100, Math.max(1, Math.floor(n))) : def;
}

export function createApi(repo: Repo, lobbies: LobbyManager, online: () => number, progress: ProgressRepo): Router {
  const api = Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', (_req, res) => {
    const ok = repo.health();
    const rooms = [...lobbies.rooms.values()];
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      db: ok ? 'ok' : 'error',
      uptime: Math.round(process.uptime() * 10) / 10,
      version: CONFIG.version,
      players_online: online(),
      lobbies: rooms.length,
      matches_live: rooms.filter((r) => r.status === 'live' || r.status === 'countdown').length,
      time: new Date().toISOString(),
    });
  });

  api.get('/lobbies', (_req, res) => {
    res.json({ lobbies: lobbies.lobbyInfo() });
  });

  api.get('/leaderboard', (req, res) => {
    const sort = (typeof req.query.sort === 'string' ? req.query.sort : 'kills') as LeaderboardSort;
    if (!SORTS.includes(sort)) {
      res.status(400).json(fail('BAD_SORT', `sort must be one of: ${SORTS.join(', ')}`));
      return;
    }
    const minMatches = Math.max(0, Math.floor(Number(req.query.min_matches) || 0));
    const rows = repo.leaderboard(sort, limitOf(req.query.limit, 20), minMatches);
    res.json({
      sort,
      leaderboard: rows.map((r, i) => ({
        rank: i + 1,
        username: r.username,
        kills: r.kills,
        deaths: r.deaths,
        kd: Math.round(r.kd * 100) / 100,
        shots_fired: r.shots_fired,
        shots_hit: r.shots_hit,
        accuracy: Math.round(r.accuracy * 1000) / 1000,
        matches_played: r.matches_played,
        wins: r.wins,
        hostages_rescued: r.hostages_rescued,
      })),
    });
  });

  api.get('/matches', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    if (status && !STATUSES.includes(status)) {
      res.status(400).json(fail('BAD_STATUS', `status must be one of: ${STATUSES.join(', ')}`));
      return;
    }
    const matches = repo.recentMatches(limitOf(req.query.limit, 20), status).map((m) => ({
      id: m.id,
      room_code: m.room_code,
      map_name: m.map_name,
      status: m.status,
      started_at: m.started_at,
      ended_at: m.ended_at,
      winner_name: m.winner_name,
      mode: m.mode,
      score_blue: m.score_blue,
      score_red: m.score_red,
      players: repo.matchPlayers(m.id).map((p) => ({
        username: p.username,
        kills: p.kills,
        deaths: p.deaths,
        accuracy: Math.round(p.accuracy * 1000) / 1000,
        rescued_hostage: p.rescued_hostage === 1,
        team: p.team,
      })),
    }));
    res.json({ matches });
  });

  /** Campaign briefing data (no operator needed): the missions as the server defines them. */
  api.get('/campaign', (_req, res) => {
    res.json({
      missions: MISSIONS.map((m) => ({
        id: m.id,
        level: m.level,
        op_name: m.opName,
        title: m.title,
        map_id: m.mapId,
        difficulty: m.difficulty,
        difficulty_level: m.difficultyLevel,
        enemy_count: m.enemyCount,
        time_limit_s: Math.round(m.timeLimitMs / 1000),
        par_s: Math.round(m.parMs / 1000),
        briefing: m.briefing,
        objectives: m.objectives.map((o) => ({ type: o.type, label: o.label, detail: o.detail })),
        rewards: { xp: m.rewards.xp, first_clear_bonus: m.rewards.firstClearBonus },
        health_pickups: m.pickups.length,
      })),
    });
  });

  /** Campaign progress of one operator: XP, level, and per-mission unlock / completion / best rank / best time. */
  api.get('/players/:username/progress', (req, res) => {
    const username = String(req.params.username);
    if (!USERNAME_RE.test(username)) {
      res.status(404).json(fail('NOT_FOUND', 'No such operator.'));
      return;
    }
    const p = repo.getPlayer(username);
    if (!p) {
      res.status(404).json(fail('NOT_FOUND', 'No such operator.'));
      return;
    }
    const pr = progress.progress(p.id);
    const done = pr.missions.filter((m) => m.completed).map((m) => m.mission_id);
    res.json({
      player: {
        username: p.username,
        xp: pr.xp,
        level: pr.level,
        xp_for_level: xpForLevel(pr.level),
        xp_for_next_level: xpForLevel(pr.level + 1),
      },
      missions: MISSIONS.map((m) => {
        const row = pr.missions.find((r) => r.mission_id === m.id)!;
        return {
          mission_id: m.id,
          level: m.level,
          op_name: m.opName,
          unlocked: isUnlocked(m.id, done),
          completed: row.completed,
          attempts: row.attempts,
          completions: row.completions,
          best_rank: row.best_rank,
          best_time_ms: row.best_time_ms,
        };
      }),
      recent: progress.recent(p.id, 10).map((a) => ({
        match_id: a.match_id,
        mission_id: a.mission_id,
        result: a.result,
        reason: a.reason,
        rank: a.rank,
        xp: a.xp,
        time_ms: a.time_ms,
        kills: a.kills,
        accuracy: Math.round(a.accuracy * 1000) / 1000,
        awarded_at: a.awarded_at,
      })),
    });
  });

  api.get('/players/:username', (req, res) => {
    const username = String(req.params.username);
    if (!USERNAME_RE.test(username)) {
      res.status(404).json(fail('NOT_FOUND', 'No such operator.'));
      return;
    }
    const p = repo.getPlayer(username);
    if (!p) {
      res.status(404).json(fail('NOT_FOUND', 'No such operator.'));
      return;
    }
    const pr = progress.progress(p.id);
    const done = pr.missions.filter((m) => m.completed).map((m) => m.mission_id);
    res.json({
      progress: {
        xp: pr.xp,
        level: pr.level,
        missions: MISSIONS.map((m) => {
          const row = pr.missions.find((r) => r.mission_id === m.id)!;
          return { mission_id: m.id, level: m.level, unlocked: isUnlocked(m.id, done), completed: row.completed, attempts: row.attempts, best_rank: row.best_rank, best_time_ms: row.best_time_ms };
        }),
      },
      player: {
        id: p.id,
        username: p.username,
        kills: p.kills,
        deaths: p.deaths,
        shots_fired: p.shots_fired,
        shots_hit: p.shots_hit,
        accuracy: p.shots_fired > 0 ? Math.round((p.shots_hit / p.shots_fired) * 1000) / 1000 : 0,
        matches_played: p.matches_played,
        wins: p.wins,
        hostages_rescued: p.hostages_rescued,
        updated_at: p.updated_at,
      },
      recent_matches: repo.playerMatches(p.id, 10).map((m) => ({
        id: m.id,
        room_code: m.room_code,
        map_name: m.map_name,
        status: m.status,
        started_at: m.started_at,
        ended_at: m.ended_at,
        winner_name: m.winner_name,
        mode: m.mode,
        score_blue: m.score_blue,
        score_red: m.score_red,
        team: m.team,
        kills: m.kills,
        deaths: m.deaths,
        accuracy: Math.round(m.accuracy * 1000) / 1000,
        rescued_hostage: m.rescued_hostage === 1,
      })),
    });
  });

  api.use((_req, res) => {
    res.status(404).json(fail('NOT_FOUND', 'Unknown API route.'));
  });
  return api;
}
