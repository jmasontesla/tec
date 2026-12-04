/**
 * The backup / team-transfer file format, and strict validation of files that
 * come from outside the app. Nothing from a file reaches the database unless
 * it passes `parseBackup`.
 */

export const BACKUP_FORMAT = 'minimum-play-tracker';
export const BACKUP_VERSION = 1;

type ColumnType = 'text' | 'int' | 'text?' | 'int?';

export interface TableSpec {
  /** Database table name. */
  name: string;
  /** Property name of this table's rows in the backup file. */
  prop: BackupTableProp;
  /** Primary key column(s). */
  key: readonly string[];
  columns: Readonly<Record<string, ColumnType>>;
}

export type BackupTableProp =
  | 'teams'
  | 'players'
  | 'lineups'
  | 'lineupPlayers'
  | 'games'
  | 'gamePlayers'
  | 'plays'
  | 'playPlayers';

export type BackupRow = Record<string, string | number | null>;

/** Tables in the order they must be restored (parents before children). */
export const BACKUP_TABLES: readonly TableSpec[] = [
  {
    name: 'teams',
    prop: 'teams',
    key: ['id'],
    columns: {
      id: 'text',
      name: 'text',
      sport_key: 'text',
      unit_singular: 'text',
      unit_plural: 'text',
      min_plays: 'int',
      field_size: 'int?',
      period_name: 'text',
      period_count: 'int',
      color: 'text',
      created_at: 'int',
      updated_at: 'int',
    },
  },
  {
    name: 'players',
    prop: 'players',
    key: ['id'],
    columns: {
      id: 'text',
      team_id: 'text',
      name: 'text',
      number: 'text',
      note: 'text',
      archived_at: 'int?',
      created_at: 'int',
      updated_at: 'int',
    },
  },
  {
    name: 'lineups',
    prop: 'lineups',
    key: ['id'],
    columns: {
      id: 'text',
      team_id: 'text',
      name: 'text',
      sort_order: 'int',
      created_at: 'int',
      updated_at: 'int',
    },
  },
  {
    name: 'lineup_players',
    prop: 'lineupPlayers',
    key: ['lineup_id', 'player_id'],
    columns: { lineup_id: 'text', player_id: 'text' },
  },
  {
    name: 'games',
    prop: 'games',
    key: ['id'],
    columns: {
      id: 'text',
      team_id: 'text',
      opponent: 'text',
      game_date: 'text',
      min_plays: 'int',
      unit_singular: 'text',
      unit_plural: 'text',
      field_size: 'int?',
      period_name: 'text',
      period_count: 'int',
      current_period: 'int',
      status: 'text',
      notes: 'text',
      created_at: 'int',
      updated_at: 'int',
      finished_at: 'int?',
    },
  },
  {
    name: 'game_players',
    prop: 'gamePlayers',
    key: ['game_id', 'player_id'],
    columns: {
      game_id: 'text',
      player_id: 'text',
      name: 'text',
      number: 'text',
      status: 'text',
      status_note: 'text',
      on_field: 'int',
      adjustment: 'int',
    },
  },
  {
    name: 'plays',
    prop: 'plays',
    key: ['id'],
    columns: { id: 'text', game_id: 'text', seq: 'int', period: 'int', created_at: 'int' },
  },
  {
    name: 'play_players',
    prop: 'playPlayers',
    key: ['play_id', 'player_id'],
    columns: { play_id: 'text', player_id: 'text' },
  },
];

export interface BackupFile extends Record<BackupTableProp, BackupRow[]> {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** "full" = every team on the device, "team" = a single team. */
  kind: 'full' | 'team';
  exportedAt: number;
}

export class BackupError extends Error {}

const MAX_TEXT = 2000;
const MAX_ROWS_PER_TABLE = 500_000;

function checkValue(table: string, column: string, type: ColumnType, value: unknown): string | number | null {
  const optional = type.endsWith('?');
  if (value === null || value === undefined) {
    if (optional) return null;
    throw new BackupError(`The file is missing "${column}" in ${table}.`);
  }
  if (type.startsWith('text')) {
    if (typeof value !== 'string' || value.length > MAX_TEXT) {
      throw new BackupError(`The file has an unreadable "${column}" in ${table}.`);
    }
    return value;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new BackupError(`The file has an unreadable "${column}" in ${table}.`);
  }
  return value;
}

/**
 * Validate the contents of a backup file. Returns a clean copy containing only
 * known tables and columns, or throws a BackupError with a message that can be
 * shown to the user.
 */
export function parseBackup(json: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new BackupError('That file is not a backup from this app.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new BackupError('That file is not a backup from this app.');
  }
  const obj = data as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT) {
    throw new BackupError('That file is not a backup from this app.');
  }
  if (typeof obj.version !== 'number' || obj.version < 1) {
    throw new BackupError('That backup file is damaged.');
  }
  if (obj.version > BACKUP_VERSION) {
    throw new BackupError('That backup was made by a newer version of the app. Update the app, then try again.');
  }
  const out: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kind: obj.kind === 'team' ? 'team' : 'full',
    exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : 0,
    teams: [],
    players: [],
    lineups: [],
    lineupPlayers: [],
    games: [],
    gamePlayers: [],
    plays: [],
    playPlayers: [],
  };
  for (const table of BACKUP_TABLES) {
    const rows = obj[table.prop];
    if (rows === undefined) continue;
    if (!Array.isArray(rows) || rows.length > MAX_ROWS_PER_TABLE) {
      throw new BackupError('That backup file is damaged.');
    }
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new BackupError('That backup file is damaged.');
      }
      const source = raw as Record<string, unknown>;
      const row: BackupRow = {};
      for (const [column, type] of Object.entries(table.columns)) {
        row[column] = checkValue(table.name, column, type, source[column]);
      }
      out[table.prop].push(row);
    }
  }
  if (out.teams.length === 0) {
    throw new BackupError('That backup does not contain any teams.');
  }
  return out;
}

/** A short human summary of a backup, for the "import this?" confirmation. */
export function describeBackup(file: BackupFile): string {
  const teams = file.teams.length;
  const players = file.players.filter((p) => p.archived_at === null).length;
  const games = file.games.length;
  const parts = [
    `${teams} ${teams === 1 ? 'team' : 'teams'}`,
    `${players} ${players === 1 ? 'player' : 'players'}`,
    `${games} ${games === 1 ? 'game' : 'games'}`,
  ];
  return parts.join(', ');
}
