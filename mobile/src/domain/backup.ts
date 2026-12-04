/**
 * The backup / team-transfer file format, and strict validation of files that
 * come from outside the app. Nothing from a file reaches the database unless
 * it passes `parseBackup`.
 */
import { isGameDate } from '@/lib/dates';

import { MAX_EXTRA_PERIODS } from './stats';

export const BACKUP_FORMAT = 'minimum-play-tracker';
export const BACKUP_VERSION = 1;

type ColumnType = 'text' | 'int' | 'text?' | 'int?';

/** A further test for a value that already has the right type. */
type Rule = (value: string | number) => boolean;

export interface TableSpec {
  /** Database table name. */
  name: string;
  /** Property name of this table's rows in the backup file. */
  prop: BackupTableProp;
  /** Primary key column(s). */
  key: readonly string[];
  columns: Readonly<Record<string, ColumnType>>;
  /**
   * What a column may hold beyond its type. Every rule is at least as wide as what the app itself
   * can save, so a file the app wrote always passes; anything outside could only come from a
   * damaged or hand-made file. Columns without a rule (names, notes, times, corrections) take any
   * value of their type.
   */
  rules: Readonly<Record<string, Rule>>;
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

/** Letters, digits, "-" and "_" only: an id is used in links and as a key, so it must be nothing else. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** "new" is the address of the "New team" / "New game" screens; the others are names every object has. */
const RESERVED_IDS: readonly string[] = ['new', '__proto__', 'constructor', 'prototype'];

/** The app's own ids are random UUIDs, which pass. */
const isId: Rule = (value) => typeof value === 'string' && ID_PATTERN.test(value) && !RESERVED_IDS.includes(value);

const between =
  (min: number, max: number): Rule =>
  (value) =>
    typeof value === 'number' && value >= min && value <= max;

const oneOf =
  (...allowed: string[]): Rule =>
  (value) =>
    typeof value === 'string' && allowed.includes(value);

// The same limits as the team and game editors (normalizeRules in src/db/repos/teams.ts, and
// createGame / updateGame / setPeriod in src/db/repos/games.ts).
const MIN_PLAYS = between(0, 999);
const FIELD_SIZE = between(1, 99);
const MAX_PERIODS = 20;
const PERIOD_COUNT = between(1, MAX_PERIODS);
/** A game can run on past regulation, but only so far. */
const PERIOD = between(1, MAX_PERIODS + MAX_EXTRA_PERIODS);
/** Team colours are picked from a palette, or arrive in a team code: always "#RRGGBB". */
const isColor: Rule = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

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
    rules: { id: isId, min_plays: MIN_PLAYS, field_size: FIELD_SIZE, period_count: PERIOD_COUNT, color: isColor },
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
    rules: { id: isId, team_id: isId },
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
    rules: { id: isId, team_id: isId },
  },
  {
    name: 'lineup_players',
    prop: 'lineupPlayers',
    key: ['lineup_id', 'player_id'],
    columns: { lineup_id: 'text', player_id: 'text' },
    rules: { lineup_id: isId, player_id: isId },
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
    rules: {
      id: isId,
      team_id: isId,
      game_date: (value) => typeof value === 'string' && isGameDate(value),
      min_plays: MIN_PLAYS,
      field_size: FIELD_SIZE,
      period_count: PERIOD_COUNT,
      current_period: PERIOD,
      status: oneOf('live', 'final'),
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
    rules: { game_id: isId, player_id: isId, status: oneOf('active', 'absent', 'exempt'), on_field: between(0, 1) },
  },
  {
    name: 'plays',
    prop: 'plays',
    key: ['id'],
    columns: { id: 'text', game_id: 'text', seq: 'int', period: 'int', created_at: 'int' },
    rules: { id: isId, game_id: isId, seq: between(1, Number.MAX_SAFE_INTEGER), period: PERIOD },
  },
  {
    name: 'play_players',
    prop: 'playPlayers',
    key: ['play_id', 'player_id'],
    columns: { play_id: 'text', player_id: 'text' },
    rules: { play_id: isId, player_id: isId },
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

const NOT_A_BACKUP = 'That file is not a backup from this app.';
const DAMAGED = 'That backup file is damaged.';
const TOO_BIG = 'That backup holds more than this app can load.';

const MAX_TEXT = 2000;

/**
 * The most a file may hold. Each limit is many times what a real coach collects over years (a
 * handful of teams a season, 15 to 60 players and 10 to 60 games each, at most a few hundred plays
 * a game), and far below what was measured to make the app crawl ever after: 20,000 teams took
 * half a minute to list on every launch, and 30,000 players in one team two minutes to show.
 */
export const BACKUP_LIMITS = {
  /** Rows of each kind in the whole file. */
  rows: {
    teams: 500,
    players: 50_000,
    lineups: 20_000,
    lineupPlayers: 500_000,
    games: 20_000,
    gamePlayers: 500_000,
    plays: 500_000,
    playPlayers: 500_000,
  },
  /** What one screen ever has to show at once. Former players count too. */
  playersPerTeam: 1_000,
  lineupsPerTeam: 500,
  gamesPerTeam: 2_000,
  playsPerGame: 5_000,
} as const satisfies { rows: Record<BackupTableProp, number> } & Record<string, unknown>;

/** The invisible "byte order mark" some programs put at the start of a text file they save. */
const BYTE_ORDER_MARK = 0xfeff;

function checkValue(table: TableSpec, column: string, type: ColumnType, value: unknown): string | number | null {
  const optional = type.endsWith('?');
  if (value === null || value === undefined) {
    if (optional) return null;
    throw new BackupError(`The file is missing "${column}" in ${table.name}.`);
  }
  const unreadable = () => new BackupError(`The file has an unreadable "${column}" in ${table.name}.`);
  if (type.startsWith('text')) {
    if (typeof value !== 'string' || value.length > MAX_TEXT) throw unreadable();
  } else if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw unreadable();
  }
  // Only a rule the table itself lists counts - not something every object happens to have.
  const rule = Object.hasOwn(table.rules, column) ? table.rules[column] : undefined;
  if (rule && !rule(value)) throw unreadable();
  return value;
}

/**
 * Which row each row hangs off: a map from the rows' ids to their parents' ids. Refuses a file in
 * which an id is used twice, a parent is not in the file, or one parent has more than `most` rows.
 */
function parentsOf(
  rows: readonly BackupRow[],
  parentColumn: string,
  parents: { has(id: string): boolean },
  most: number
): Map<string, string> {
  const parentOf = new Map<string, string>();
  const perParent = new Map<string, number>();
  for (const row of rows) {
    const id = row.id as string;
    const parent = row[parentColumn] as string;
    if (parentOf.has(id) || !parents.has(parent)) throw new BackupError(DAMAGED);
    parentOf.set(id, parent);
    const count = (perParent.get(parent) ?? 0) + 1;
    if (count > most) throw new BackupError(TOO_BIG);
    perParent.set(parent, count);
  }
  return parentOf;
}

/**
 * A file must stand on its own: every row hangs off rows of the same file, no id is used twice,
 * and a player only ever appears in a lineup, game or play of their own team. A file the app wrote
 * always does. Without this, a hand-made file could reach into teams it does not contain.
 */
function checkFitsTogether(file: BackupFile): void {
  const teams = new Set<string>();
  for (const team of file.teams) {
    if (teams.has(team.id as string)) throw new BackupError(DAMAGED);
    teams.add(team.id as string);
  }
  const teamOfPlayer = parentsOf(file.players, 'team_id', teams, BACKUP_LIMITS.playersPerTeam);
  const teamOfLineup = parentsOf(file.lineups, 'team_id', teams, BACKUP_LIMITS.lineupsPerTeam);
  const teamOfGame = parentsOf(file.games, 'team_id', teams, BACKUP_LIMITS.gamesPerTeam);
  const gameOfPlay = parentsOf(file.plays, 'game_id', teamOfGame, BACKUP_LIMITS.playsPerGame);

  const sameTeam = (team: string | undefined, playerId: string | number | null) => {
    if (team === undefined || teamOfPlayer.get(playerId as string) !== team) throw new BackupError(DAMAGED);
  };
  for (const row of file.lineupPlayers) sameTeam(teamOfLineup.get(row.lineup_id as string), row.player_id);
  for (const row of file.gamePlayers) sameTeam(teamOfGame.get(row.game_id as string), row.player_id);
  for (const row of file.playPlayers) {
    const game = gameOfPlay.get(row.play_id as string);
    sameTeam(game === undefined ? undefined : teamOfGame.get(game), row.player_id);
  }
}

/**
 * Validate the contents of a backup file. Returns a clean copy containing only
 * known tables and columns, or throws a BackupError with a message that can be
 * shown to the user.
 */
export function parseBackup(json: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(json.charCodeAt(0) === BYTE_ORDER_MARK ? json.slice(1) : json);
  } catch {
    throw new BackupError(NOT_A_BACKUP);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new BackupError(NOT_A_BACKUP);
  }
  const obj = data as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT) {
    throw new BackupError(NOT_A_BACKUP);
  }
  if (typeof obj.version !== 'number' || obj.version < 1) {
    throw new BackupError(DAMAGED);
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
    if (!Array.isArray(rows)) throw new BackupError(DAMAGED);
    if (rows.length > BACKUP_LIMITS.rows[table.prop]) throw new BackupError(TOO_BIG);
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new BackupError(DAMAGED);
      }
      const source = raw as Record<string, unknown>;
      const row: BackupRow = {};
      for (const [column, type] of Object.entries(table.columns)) {
        row[column] = checkValue(table, column, type, source[column]);
      }
      out[table.prop].push(row);
    }
  }
  if (out.teams.length === 0) {
    throw new BackupError('That backup does not contain any teams.');
  }
  checkFitsTogether(out);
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
