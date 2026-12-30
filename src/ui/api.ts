// Thin REST helpers for the lobby / results screens.
export interface LeaderboardRow {
  rank: number;
  username: string;
  kills: number;
  deaths: number;
  kd: number;
  accuracy: number;
  matches_played: number;
  wins: number;
  hostages_rescued: number;
}
export interface MatchInfo {
  id: number;
  room_code: string;
  map_name: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  winner_name: string | null;
  mode: string;
  score_blue: number | null;
  score_red: number | null;
  players: { username: string; kills: number; deaths: number; accuracy: number; rescued_hostage: boolean; team: number }[];
}
export interface PlayerInfo {
  player: {
    username: string;
    kills: number;
    deaths: number;
    shots_fired: number;
    shots_hit: number;
    accuracy: number;
    matches_played: number;
    wins: number;
    hostages_rescued: number;
  };
  recent_matches: unknown[];
}

// ---------------------------------------------------------------- campaign
export interface CampaignObjective {
  type: string;
  label: string;
  detail: string;
}
export interface CampaignMission {
  id: string;
  level: number;
  op_name: string;
  title: string;
  map_id: string;
  difficulty: string;
  difficulty_level: number;
  enemy_count: number;
  time_limit_s: number;
  par_s: number;
  briefing: string[];
  objectives: CampaignObjective[];
  rewards: { xp: number; first_clear_bonus: number };
  health_pickups: number;
}
export interface MissionProgressInfo {
  mission_id: string;
  level: number;
  op_name: string;
  unlocked: boolean;
  completed: boolean;
  attempts: number;
  completions: number;
  best_rank: string | null;
  best_time_ms: number | null;
}
export interface ProgressInfo {
  player: { username: string; xp: number; level: number; xp_for_level: number; xp_for_next_level: number };
  missions: MissionProgressInfo[];
  recent: { mission_id: string; result: string; reason: string; rank: string | null; xp: number; time_ms: number | null; kills: number; accuracy: number; awarded_at: string }[];
}

async function get<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const fetchLeaderboard = async (limit = 10): Promise<LeaderboardRow[]> =>
  (await get<{ leaderboard: LeaderboardRow[] }>(`/api/leaderboard?limit=${limit}&min_matches=1`))?.leaderboard ?? [];
export const fetchMatches = async (limit = 6): Promise<MatchInfo[]> =>
  (await get<{ matches: MatchInfo[] }>(`/api/matches?limit=${limit}&status=ended`))?.matches ?? [];
export const fetchPlayer = async (username: string): Promise<PlayerInfo | null> => get<PlayerInfo>(`/api/players/${encodeURIComponent(username)}`);
export const fetchCampaign = async (): Promise<CampaignMission[]> => (await get<{ missions: CampaignMission[] }>('/api/campaign'))?.missions ?? [];
/** Null when the operator is unknown to the server yet (never connected, or a different callsign). */
export const fetchProgress = async (username: string): Promise<ProgressInfo | null> => (username ? get<ProgressInfo>(`/api/players/${encodeURIComponent(username)}/progress`) : null);
