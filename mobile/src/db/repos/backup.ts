import type { AppDatabase, Tx } from '../database';
import {
  BACKUP_FORMAT,
  BACKUP_TABLES,
  BACKUP_VERSION,
  BackupError,
  type BackupFile,
  type BackupRow,
} from '../../domain/backup';
import type { ID } from '../../domain/types';
import { clampNegativeAdjustmentsTx } from './games';

export interface ExportOptions {
  /** Export a single team instead of everything. */
  teamId?: ID;
  /** Leave out games and play history (roster + lineups only). */
  rosterOnly?: boolean;
}

/** WHERE clause that limits each table to the rows that belong to one team. */
const TEAM_FILTER: Record<string, string> = {
  teams: 'id = ?',
  players: 'team_id = ?',
  lineups: 'team_id = ?',
  lineup_players: 'lineup_id IN (SELECT id FROM lineups WHERE team_id = ?)',
  games: 'team_id = ?',
  game_players: 'game_id IN (SELECT id FROM games WHERE team_id = ?)',
  plays: 'game_id IN (SELECT id FROM games WHERE team_id = ?)',
  play_players: 'play_id IN (SELECT p.id FROM plays p JOIN games g ON g.id = p.game_id WHERE g.team_id = ?)',
};

const GAME_TABLES = new Set(['games', 'game_players', 'plays', 'play_players']);

/** Read the device's data (or one team) into a backup file object. */
export function exportBackup(db: AppDatabase, opts: ExportOptions = {}): Promise<BackupFile> {
  return db.read(async (tx) => {
    // An empty id still means "one team" (which then matches nothing) - never "everything".
    const teamId = opts.teamId ?? null;
    const file: BackupFile = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      kind: teamId === null ? 'full' : 'team',
      exportedAt: tx.env.now(),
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
      if (opts.rosterOnly && GAME_TABLES.has(table.name)) continue;
      const columns = Object.keys(table.columns).join(', ');
      // A roster-only export leaves out players who are no longer on the roster.
      const conditions: string[] = [];
      const params: string[] = [];
      if (teamId !== null) {
        conditions.push(TEAM_FILTER[table.name]);
        params.push(teamId);
      }
      if (opts.rosterOnly && table.name === 'players') conditions.push('archived_at IS NULL');
      if (opts.rosterOnly && table.name === 'lineup_players') {
        conditions.push('player_id IN (SELECT id FROM players WHERE archived_at IS NULL)');
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      file[table.prop] = await tx.all<BackupRow>(`SELECT ${columns} FROM ${table.name} ${where}`, params);
    }
    return file;
  });
}

export interface ImportResult {
  teams: number;
  players: number;
  games: number;
}

/** How many ids go into one "WHERE id IN (...)": well under SQLite's limit on parameters, on every platform. */
const LOOKUP_CHUNK = 500;

/** The rows on the device that have one of these ids, by id - one query per few hundred ids, not one per row. */
async function rowsById<T extends { id: string }>(
  tx: Tx,
  table: string,
  columns: string,
  ids: readonly ID[]
): Promise<Map<ID, T>> {
  const unique = [...new Set(ids)];
  const found = new Map<ID, T>();
  for (let start = 0; start < unique.length; start += LOOKUP_CHUNK) {
    const part = unique.slice(start, start + LOOKUP_CHUNK);
    const rows = await tx.all<T>(
      `SELECT id, ${columns} FROM ${table} WHERE id IN (${part.map(() => '?').join(', ')})`,
      part
    );
    for (const row of rows) found.set(row.id, row);
  }
  return found;
}

const idsOf = (rows: readonly BackupRow[]): ID[] => rows.map((row) => row.id as ID);

/** What a merge leaves alone because the copy on the device is newer than the one in the file. */
interface Kept {
  lineups: ReadonlySet<ID>;
  games: ReadonlySet<ID>;
  /** The file's plays of the kept games. */
  plays: ReadonlySet<ID>;
}

const NOTHING_KEPT: Kept = { lineups: new Set(), games: new Set(), plays: new Set() };

/** The file's rows of one table whose copy on the device was changed after the file's. */
async function newerOnDevice(tx: Tx, table: string, rows: readonly BackupRow[]): Promise<Set<ID>> {
  const onDevice = await rowsById<{ id: ID; updated_at: number }>(tx, table, 'updated_at', idsOf(rows));
  const newer = new Set<ID>();
  for (const row of rows) {
    const mine = onDevice.get(row.id as ID);
    if (mine && mine.updated_at > (row.updated_at as number)) newer.add(mine.id);
  }
  return newer;
}

/** Work out which lineups and games of the file a merge must not touch. */
async function findKept(tx: Tx, file: BackupFile): Promise<Kept> {
  const lineups = await newerOnDevice(tx, 'lineups', file.lineups);
  const games = await newerOnDevice(tx, 'games', file.games);
  const plays = new Set(file.plays.filter((play) => games.has(play.game_id as ID)).map((play) => play.id as ID));
  return { lineups, games, plays };
}

/** True for a row of the file that belongs to a lineup or game the device has a newer copy of. */
function isKept(table: string, row: BackupRow, kept: Kept): boolean {
  switch (table) {
    case 'lineups':
      return kept.lineups.has(row.id as ID);
    case 'lineup_players':
      return kept.lineups.has(row.lineup_id as ID);
    case 'games':
      return kept.games.has(row.id as ID);
    case 'game_players':
    case 'plays':
      return kept.games.has(row.game_id as ID);
    case 'play_players':
      return kept.plays.has(row.play_id as ID);
    default:
      return false;
  }
}

/**
 * Make room for the file's version of a lineup or game: its member list / play log replaces the one
 * on the device rather than being mixed into it.
 */
async function clearReplaced(tx: Tx, file: BackupFile, kept: Kept): Promise<void> {
  for (const lineup of file.lineups) {
    if (kept.lineups.has(lineup.id as ID)) continue;
    await tx.run('DELETE FROM lineup_players WHERE lineup_id = ?', [lineup.id]);
  }
  // A play that was undone since the device's copy was made must go, and one that was undone and
  // counted again has a new id but the same number, which would otherwise collide with the old one.
  for (const game of file.games) {
    if (kept.games.has(game.id as ID)) continue;
    await tx.run('DELETE FROM plays WHERE game_id = ?', [game.id]);
  }
  for (const play of file.plays) {
    if (kept.plays.has(play.id as ID)) continue;
    await tx.run('DELETE FROM play_players WHERE play_id = ?', [play.id]);
  }
}

/** Tables whose rows carry their own "last changed" time, compared row by row when merging. */
const DATED_ROWS = new Set(['teams', 'players']);

/** Write the file's rows, parents before children. Rows that exist already are updated. */
async function writeRows(tx: Tx, file: BackupFile, mode: 'merge' | 'replace', kept: Kept): Promise<void> {
  for (const table of BACKUP_TABLES) {
    const columns = Object.keys(table.columns);
    const nonKey = columns.filter((c) => !table.key.includes(c));
    // When merging, a team or player that was changed on the device after the file was made stays as it is.
    const unlessNewer =
      mode === 'merge' && DATED_ROWS.has(table.name) ? ` WHERE excluded.updated_at >= ${table.name}.updated_at` : '';
    const conflict =
      nonKey.length === 0
        ? 'DO NOTHING'
        : `DO UPDATE SET ${nonKey.map((c) => `${c} = excluded.${c}`).join(', ')}${unlessNewer}`;
    const sql = `INSERT INTO ${table.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
                 ON CONFLICT(${table.key.join(', ')}) ${conflict}`;
    for (const row of file[table.prop]) {
      if (isKept(table.name, row, kept)) continue;
      await tx.run(
        sql,
        columns.map((c) => row[c])
      );
    }
  }
}

/**
 * Put back the rules the app itself always keeps, which rows saved at two different moments (some
 * from the file, some from the device) can break between them.
 */
async function tidyUp(tx: Tx): Promise<void> {
  // A player who has been taken off the roster is in no lineup.
  await tx.run(
    'DELETE FROM lineup_players WHERE player_id IN (SELECT id FROM players WHERE archived_at IS NOT NULL)'
  );
  // A correction is never larger than the plays it is taken from - whichever copy each of them came from.
  await clampNegativeAdjustmentsTx(tx);
}

/**
 * Load a validated backup into the database.
 *
 * - "merge" adds the file's data to what is already on the device. Anything
 *   with the same identity (e.g. the same team exported earlier) is updated,
 *   unless the copy on the device was changed more recently than the file's:
 *   the newer copy wins, row by row (a game together with its play log, a
 *   lineup together with its members).
 * - "replace" erases everything on the device first.
 *
 * The whole import happens in one transaction: if anything in the file does
 * not fit together, nothing is changed.
 */
export function importBackup(db: AppDatabase, file: BackupFile, mode: 'merge' | 'replace'): Promise<ImportResult> {
  return db
    .write(['teams', 'players', 'lineups', 'games'], async (tx) => {
      let kept = NOTHING_KEPT;
      if (mode === 'replace') {
        await tx.run('DELETE FROM teams');
      } else {
        kept = await findKept(tx, file);
        await clearReplaced(tx, file, kept);
      }
      await writeRows(tx, file, mode, kept);
      await tidyUp(tx);
      // Belt and braces: every row must point at something that exists.
      const violations = await tx.all<{ table: string }>('PRAGMA foreign_key_check');
      if (violations.length > 0) throw new BackupError('That backup file is damaged.');
      return {
        teams: file.teams.length,
        players: file.players.filter((p) => p.archived_at === null).length,
        games: file.games.length,
      };
    })
    .catch((e: unknown) => {
      if (e instanceof BackupError) throw e;
      // Constraint failures (bad references, bad status values ...) mean the file is not trustworthy.
      throw new BackupError('That backup file is damaged and could not be imported. Nothing was changed.');
    });
}
