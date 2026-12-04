import type { AppDatabase } from '../database';
import {
  BACKUP_FORMAT,
  BACKUP_TABLES,
  BACKUP_VERSION,
  BackupError,
  type BackupFile,
  type BackupRow,
} from '../../domain/backup';
import type { ID } from '../../domain/types';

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

/**
 * Load a validated backup into the database.
 *
 * - "merge" adds the file's data to what is already on the device. Anything
 *   with the same identity (e.g. the same team exported earlier) is updated.
 * - "replace" erases everything on the device first.
 *
 * The whole import happens in one transaction: if anything in the file does
 * not fit together, nothing is changed.
 */
export function importBackup(db: AppDatabase, file: BackupFile, mode: 'merge' | 'replace'): Promise<ImportResult> {
  return db
    .write(['teams', 'players', 'lineups', 'games'], async (tx) => {
      if (mode === 'replace') {
        await tx.run('DELETE FROM teams');
      } else {
        // The file's version of a lineup / play replaces the member list on the device.
        for (const lineup of file.lineups) {
          await tx.run('DELETE FROM lineup_players WHERE lineup_id = ?', [lineup.id as string]);
        }
        // Likewise the file's version of a game replaces the play log on the device. A play that was
        // undone since the device's copy was made must go, and one that was undone and counted again
        // has a new id but the same number, which would otherwise collide with the old one.
        for (const game of file.games) {
          await tx.run('DELETE FROM plays WHERE game_id = ?', [game.id as string]);
        }
        for (const play of file.plays) {
          await tx.run('DELETE FROM play_players WHERE play_id = ?', [play.id as string]);
        }
      }
      for (const table of BACKUP_TABLES) {
        const columns = Object.keys(table.columns);
        const nonKey = columns.filter((c) => !table.key.includes(c));
        const conflict =
          nonKey.length === 0
            ? 'DO NOTHING'
            : `DO UPDATE SET ${nonKey.map((c) => `${c} = excluded.${c}`).join(', ')}`;
        const sql = `INSERT INTO ${table.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
                     ON CONFLICT(${table.key.join(', ')}) ${conflict}`;
        for (const row of file[table.prop]) {
          await tx.run(
            sql,
            columns.map((c) => row[c])
          );
        }
      }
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
