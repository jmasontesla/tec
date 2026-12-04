import type { SqlDriver } from './driver';

/**
 * Database migrations. Each entry upgrades the schema by one version and is
 * applied exactly once, in order, inside a transaction. NEVER edit an entry
 * that has shipped - add a new one instead.
 */
export const MIGRATIONS: readonly string[] = [
  // ---- version 1 ----------------------------------------------------------
  `
  CREATE TABLE teams (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    sport_key TEXT NOT NULL,
    unit_singular TEXT NOT NULL,
    unit_plural TEXT NOT NULL,
    min_plays INTEGER NOT NULL,
    field_size INTEGER,
    period_name TEXT NOT NULL,
    period_count INTEGER NOT NULL,
    color TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE players (
    id TEXT PRIMARY KEY NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    number TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    archived_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_players_team ON players(team_id);

  CREATE TABLE lineups (
    id TEXT PRIMARY KEY NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_lineups_team ON lineups(team_id);

  CREATE TABLE lineup_players (
    lineup_id TEXT NOT NULL REFERENCES lineups(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    PRIMARY KEY (lineup_id, player_id)
  );

  CREATE TABLE games (
    id TEXT PRIMARY KEY NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    opponent TEXT NOT NULL DEFAULT '',
    game_date TEXT NOT NULL,
    min_plays INTEGER NOT NULL,
    unit_singular TEXT NOT NULL,
    unit_plural TEXT NOT NULL,
    field_size INTEGER,
    period_name TEXT NOT NULL,
    period_count INTEGER NOT NULL,
    current_period INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'final')),
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX idx_games_team ON games(team_id, game_date);

  CREATE TABLE game_players (
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    number TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'absent', 'exempt')),
    status_note TEXT NOT NULL DEFAULT '',
    on_field INTEGER NOT NULL DEFAULT 0,
    adjustment INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, player_id)
  );
  CREATE INDEX idx_game_players_player ON game_players(player_id);

  CREATE TABLE plays (
    id TEXT PRIMARY KEY NOT NULL,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    period INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (game_id, seq)
  );

  CREATE TABLE play_players (
    play_id TEXT NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    PRIMARY KEY (play_id, player_id)
  );
  CREATE INDEX idx_play_players_player ON play_players(player_id);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/** The data on this device was written by a newer version of the app than the one running. */
export class NewerDataError extends Error {
  constructor(dataVersion: number) {
    super(
      `This data was saved by a newer version of the app (data version ${dataVersion}, app supports ${SCHEMA_VERSION}). Please update the app.`
    );
    this.name = 'NewerDataError';
  }
}

/**
 * Bring a database up to the current schema. Safe to call on every launch.
 * Throws if the database was written by a newer version of the app.
 */
export async function migrate(driver: SqlDriver): Promise<void> {
  // Foreign keys are off by default in SQLite and the setting is per-connection.
  await driver.execAsync('PRAGMA foreign_keys = ON');

  const row = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
  let version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) throw new NewerDataError(version);
  while (version < SCHEMA_VERSION) {
    await driver.execAsync('BEGIN');
    try {
      await driver.execAsync(MIGRATIONS[version]);
      version++;
      await driver.execAsync(`PRAGMA user_version = ${version}`);
      await driver.execAsync('COMMIT');
    } catch (e) {
      await driver.execAsync('ROLLBACK').catch(() => {});
      throw e;
    }
  }
}
