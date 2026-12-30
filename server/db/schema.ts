// Schema + forward-only migrations, applied at boot. `PRAGMA user_version` tracks the version.
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS players (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      username         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
      kills            INTEGER NOT NULL DEFAULT 0,
      deaths           INTEGER NOT NULL DEFAULT 0,
      shots_fired      INTEGER NOT NULL DEFAULT 0,
      shots_hit        INTEGER NOT NULL DEFAULT 0,
      matches_played   INTEGER NOT NULL DEFAULT 0,
      wins             INTEGER NOT NULL DEFAULT 0,
      hostages_rescued INTEGER NOT NULL DEFAULT 0,
      updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    )`,
    `CREATE TABLE IF NOT EXISTS matches (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      room_code   TEXT    NOT NULL,
      map_name    TEXT    NOT NULL,
      status      TEXT    NOT NULL CHECK (status IN ('live','ended','aborted')),
      started_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      ended_at    TEXT,
      winner_name TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS match_players (
      match_id        INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      player_id       INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      kills           INTEGER NOT NULL DEFAULT 0,
      deaths          INTEGER NOT NULL DEFAULT 0,
      accuracy        REAL    NOT NULL DEFAULT 0,
      rescued_hostage INTEGER NOT NULL DEFAULT 0 CHECK (rescued_hostage IN (0,1)),
      PRIMARY KEY (match_id, player_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_matches_status_started ON matches(status, started_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_matches_room ON matches(room_code)`,
    `CREATE INDEX IF NOT EXISTS idx_mp_player ON match_players(player_id)`,
    `CREATE INDEX IF NOT EXISTS idx_players_kills ON players(kills DESC)`,
  ],
  // Campaign progression. Separate tables on purpose: the original tables and their rows are never altered.
  [
    `CREATE TABLE IF NOT EXISTS player_progress (
      player_id  INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      xp         INTEGER NOT NULL DEFAULT 0,
      level      INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    )`,
    `CREATE TABLE IF NOT EXISTS mission_progress (
      player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      mission_id  TEXT    NOT NULL,
      completed   INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0,1)),
      attempts    INTEGER NOT NULL DEFAULT 0,
      completions INTEGER NOT NULL DEFAULT 0,
      best_rank   TEXT    CHECK (best_rank IN ('S','A','B','C')),
      best_time_ms INTEGER,
      best_xp     INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      PRIMARY KEY (player_id, mission_id)
    )`,
    // One row per (match, operator): the ledger that makes a mission award happen exactly once.
    `CREATE TABLE IF NOT EXISTS mission_awards (
      match_id   INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      mission_id TEXT    NOT NULL,
      result     TEXT    NOT NULL CHECK (result IN ('success','failed')),
      reason     TEXT    NOT NULL,
      rank       TEXT    CHECK (rank IN ('S','A','B','C')),
      xp         INTEGER NOT NULL DEFAULT 0,
      time_ms    INTEGER,
      kills      INTEGER NOT NULL DEFAULT 0,
      accuracy   REAL    NOT NULL DEFAULT 0,
      awarded_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      PRIMARY KEY (match_id, player_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_mission_progress_mission ON mission_progress(mission_id, completed)`,
    `CREATE INDEX IF NOT EXISTS idx_mission_awards_player ON mission_awards(player_id, awarded_at DESC)`,
  ],
  // Multiplayer modes: how a match was played and which side an operator was on. Columns are only added
  // (existing rows keep their defaults), the tables and their data are never rebuilt.
  [
    `ALTER TABLE matches ADD COLUMN mode TEXT NOT NULL DEFAULT 'legacy'`,
    `ALTER TABLE matches ADD COLUMN score_blue INTEGER`,
    `ALTER TABLE matches ADD COLUMN score_red INTEGER`,
    `ALTER TABLE match_players ADD COLUMN team INTEGER NOT NULL DEFAULT 0`,
    `CREATE INDEX IF NOT EXISTS idx_matches_mode ON matches(mode, id DESC)`,
  ],
];
