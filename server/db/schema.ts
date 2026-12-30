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
];
