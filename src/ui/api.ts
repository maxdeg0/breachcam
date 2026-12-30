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
  players: { username: string; kills: number; deaths: number; accuracy: number; rescued_hostage: boolean }[];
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
