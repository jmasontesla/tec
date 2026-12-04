import type { AppDatabase, Tx } from '../database';
import type {
  Game,
  GameDetail,
  GamePlayer,
  GamePlayerStatus,
  GameStatus,
  GameSummary,
  ID,
  Play,
} from '../../domain/types';
import { MAX_EXTRA_PERIODS, byNumber } from '../../domain/stats';
import { listLineupsTx } from './lineups';
import { clampInt, clampText, getTeamTx } from './teams';

interface GameRow {
  id: string;
  team_id: string;
  opponent: string;
  game_date: string;
  min_plays: number;
  unit_singular: string;
  unit_plural: string;
  field_size: number | null;
  period_name: string;
  period_count: number;
  current_period: number;
  status: GameStatus;
  notes: string;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

function gameFromRow(r: GameRow): Game {
  return {
    id: r.id,
    teamId: r.team_id,
    opponent: r.opponent,
    gameDate: r.game_date,
    minPlays: r.min_plays,
    unitSingular: r.unit_singular,
    unitPlural: r.unit_plural,
    fieldSize: r.field_size,
    periodName: r.period_name,
    periodCount: r.period_count,
    currentPeriod: r.current_period,
    status: r.status,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
  };
}

interface GamePlayerRow {
  game_id: string;
  player_id: string;
  name: string;
  number: string;
  status: GamePlayerStatus;
  status_note: string;
  on_field: number;
  adjustment: number;
  counted: number;
}

function gamePlayerFromRow(r: GamePlayerRow): GamePlayer {
  return {
    gameId: r.game_id,
    playerId: r.player_id,
    name: r.name,
    number: r.number,
    status: r.status,
    statusNote: r.status_note,
    onField: r.on_field === 1,
    adjustment: r.adjustment,
    counted: r.counted,
  };
}

const GAME_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written as "YYYY-MM-DD" (so not "2026-02-30" or "2026-13-01"). */
function isGameDate(value: string): boolean {
  const match = GAME_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth[month - 1];
}

async function requireGame(tx: Tx, id: ID): Promise<Game> {
  const row = await tx.first<GameRow>('SELECT * FROM games WHERE id = ?', [id]);
  if (!row) throw new Error('That game no longer exists.');
  return gameFromRow(row);
}

async function requireLiveGame(tx: Tx, id: ID): Promise<Game> {
  const game = await requireGame(tx, id);
  if (game.status !== 'live') throw new Error('This game has ended. Reopen it to make changes.');
  return game;
}

async function touch(tx: Tx, gameId: ID): Promise<void> {
  await tx.run('UPDATE games SET updated_at = ? WHERE id = ?', [tx.env.now(), gameId]);
}

// ---------------------------------------------------------------------------
// Creating and reading games
// ---------------------------------------------------------------------------

export interface NewGameInput {
  teamId: ID;
  opponent: string;
  /** "YYYY-MM-DD" */
  gameDate: string;
  /** Overrides the team's default minimum for this game only. */
  minPlays?: number;
  /** Players who are not at the game. */
  absentPlayerIds?: readonly ID[];
  notes?: string;
}

/**
 * Start a game. The team's counting rules and its current roster are copied
 * into the game so that later edits to the team never rewrite its record.
 */
export function createGame(db: AppDatabase, input: NewGameInput): Promise<Game> {
  return db.write(['games', 'teams'], async (tx) => {
    const team = await getTeamTx(tx, input.teamId);
    if (!team) throw new Error('That team no longer exists.');
    if (!isGameDate(input.gameDate)) throw new Error('The game date is not valid.');
    const id = tx.env.newId();
    const now = tx.env.now();
    const minPlays = input.minPlays == null ? team.minPlays : clampInt(input.minPlays, 0, 999);
    const opponent = clampText(input.opponent.replace(/\s+/g, ' ').trim(), 60);
    const notes = clampText((input.notes ?? '').trim(), 500);
    await tx.run(
      `INSERT INTO games (id, team_id, opponent, game_date, min_plays, unit_singular, unit_plural, field_size,
                          period_name, period_count, current_period, status, notes, created_at, updated_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'live', ?, ?, ?, NULL)`,
      [
        id,
        team.id,
        opponent,
        input.gameDate,
        minPlays,
        team.unitSingular,
        team.unitPlural,
        team.fieldSize,
        team.periodName,
        team.periodCount,
        notes,
        now,
        now,
      ]
    );
    await tx.run(
      `INSERT INTO game_players (game_id, player_id, name, number)
       SELECT ?, p.id, p.name, p.number FROM players p WHERE p.team_id = ? AND p.archived_at IS NULL`,
      [id, team.id]
    );
    for (const playerId of new Set(input.absentPlayerIds ?? [])) {
      await tx.run(`UPDATE game_players SET status = 'absent' WHERE game_id = ? AND player_id = ?`, [id, playerId]);
    }
    return {
      id,
      teamId: team.id,
      opponent,
      gameDate: input.gameDate,
      minPlays,
      unitSingular: team.unitSingular,
      unitPlural: team.unitPlural,
      fieldSize: team.fieldSize,
      periodName: team.periodName,
      periodCount: team.periodCount,
      currentPeriod: 1,
      status: 'live',
      notes,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };
  });
}

export function getGame(db: AppDatabase, id: ID): Promise<Game | null> {
  return db.read(async (tx) => {
    const row = await tx.first<GameRow>('SELECT * FROM games WHERE id = ?', [id]);
    return row ? gameFromRow(row) : null;
  });
}

async function playWithPlayers(tx: Tx, row: PlayRow): Promise<Play> {
  const members = await tx.all<{ player_id: string }>('SELECT player_id FROM play_players WHERE play_id = ?', [row.id]);
  return {
    id: row.id,
    gameId: row.game_id,
    seq: row.seq,
    period: row.period,
    createdAt: row.created_at,
    playerIds: members.map((m) => m.player_id),
  };
}

interface PlayRow {
  id: string;
  game_id: string;
  seq: number;
  period: number;
  created_at: number;
}

async function gamePlayersTx(tx: Tx, gameId: ID): Promise<GamePlayer[]> {
  const rows = await tx.all<GamePlayerRow>(
    `SELECT gp.*, COALESCE(c.n, 0) AS counted
       FROM game_players gp
       LEFT JOIN (SELECT pp.player_id, COUNT(*) AS n
                    FROM play_players pp JOIN plays p ON p.id = pp.play_id
                   WHERE p.game_id = ?
                   GROUP BY pp.player_id) c ON c.player_id = gp.player_id
      WHERE gp.game_id = ?`,
    [gameId, gameId]
  );
  return rows.map(gamePlayerFromRow).sort(byNumber);
}

/** Everything the game-day and report screens need for one game. */
export function getGameDetail(db: AppDatabase, id: ID): Promise<GameDetail | null> {
  return db.read(async (tx) => {
    const row = await tx.first<GameRow>('SELECT * FROM games WHERE id = ?', [id]);
    if (!row) return null;
    const game = gameFromRow(row);
    const team = await getTeamTx(tx, game.teamId);
    if (!team) return null;
    const players = await gamePlayersTx(tx, id);
    const total = await tx.first<{ n: number }>('SELECT COUNT(*) AS n FROM plays WHERE game_id = ?', [id]);
    const last = await tx.first<PlayRow>('SELECT * FROM plays WHERE game_id = ? ORDER BY seq DESC LIMIT 1', [id]);
    const periodRows = await tx.all<{ player_id: string; period: number; n: number }>(
      `SELECT pp.player_id, p.period, COUNT(*) AS n
         FROM play_players pp JOIN plays p ON p.id = pp.play_id
        WHERE p.game_id = ?
        GROUP BY pp.player_id, p.period`,
      [id]
    );
    const byPeriod: Record<ID, Record<number, number>> = {};
    for (const r of periodRows) {
      (byPeriod[r.player_id] ??= {})[r.period] = r.n;
    }
    return {
      game,
      team,
      players,
      totalPlays: total?.n ?? 0,
      lastPlay: last ? await playWithPlayers(tx, last) : null,
      lineups: await listLineupsTx(tx, game.teamId),
      byPeriod,
    };
  });
}

export interface GameFilter {
  teamId?: ID;
  status?: GameStatus;
}

/** Games, newest first, with the headline numbers for each. */
export function listGames(db: AppDatabase, filter: GameFilter = {}): Promise<GameSummary[]> {
  return db.read(async (tx) => {
    const where: string[] = [];
    const params: string[] = [];
    // An empty id means "no such team", not "every team".
    if (filter.teamId != null) {
      where.push('g.team_id = ?');
      params.push(filter.teamId);
    }
    if (filter.status) {
      where.push('g.status = ?');
      params.push(filter.status);
    }
    const rows = await tx.all<
      GameRow & { team_name: string; team_color: string; total_plays: number; eligible_count: number; met_count: number }
    >(
      `SELECT g.*, t.name AS team_name, t.color AS team_color,
              (SELECT COUNT(*) FROM plays p WHERE p.game_id = g.id) AS total_plays,
              (SELECT COUNT(*) FROM game_players gp WHERE gp.game_id = g.id AND gp.status = 'active') AS eligible_count,
              (SELECT COUNT(*) FROM game_players gp
                WHERE gp.game_id = g.id AND gp.status = 'active'
                  AND MAX(0, gp.adjustment + (SELECT COUNT(*) FROM play_players pp JOIN plays p ON p.id = pp.play_id
                                               WHERE p.game_id = g.id AND pp.player_id = gp.player_id)) >= g.min_plays
              ) AS met_count
         FROM games g JOIN teams t ON t.id = g.team_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY g.game_date DESC, g.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      ...gameFromRow(r),
      teamName: r.team_name,
      teamColor: r.team_color,
      totalPlays: r.total_plays,
      eligibleCount: r.eligible_count,
      metCount: r.met_count,
    }));
  });
}

/** The full play-by-play log, oldest first. */
export function listPlays(db: AppDatabase, gameId: ID): Promise<Play[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<PlayRow>('SELECT * FROM plays WHERE game_id = ? ORDER BY seq', [gameId]);
    const members = await tx.all<{ play_id: string; player_id: string }>(
      `SELECT pp.play_id, pp.player_id FROM play_players pp JOIN plays p ON p.id = pp.play_id WHERE p.game_id = ?`,
      [gameId]
    );
    const byPlay = new Map<string, string[]>();
    for (const m of members) {
      const list = byPlay.get(m.play_id);
      if (list) list.push(m.player_id);
      else byPlay.set(m.play_id, [m.player_id]);
    }
    return rows.map((r) => ({
      id: r.id,
      gameId: r.game_id,
      seq: r.seq,
      period: r.period,
      createdAt: r.created_at,
      playerIds: byPlay.get(r.id) ?? [],
    }));
  });
}

// ---------------------------------------------------------------------------
// Game-day actions
// ---------------------------------------------------------------------------

/** Check or uncheck players as being on the field. Absent players are ignored. */
export function setOnField(db: AppDatabase, gameId: ID, playerIds: readonly ID[], onField: boolean): Promise<void> {
  return db.write([], async (tx) => {
    await requireLiveGame(tx, gameId);
    for (const playerId of playerIds) {
      await tx.run(
        `UPDATE game_players SET on_field = ? WHERE game_id = ? AND player_id = ? ${onField ? "AND status <> 'absent'" : ''}`,
        [onField ? 1 : 0, gameId, playerId]
      );
    }
  });
}

/** Put exactly these players on the field and take everyone else off. */
export function replaceOnField(db: AppDatabase, gameId: ID, playerIds: readonly ID[]): Promise<void> {
  return db.write([], async (tx) => {
    await requireLiveGame(tx, gameId);
    await tx.run('UPDATE game_players SET on_field = 0 WHERE game_id = ?', [gameId]);
    for (const playerId of playerIds) {
      await tx.run(
        `UPDATE game_players SET on_field = 1 WHERE game_id = ? AND player_id = ? AND status <> 'absent'`,
        [gameId, playerId]
      );
    }
  });
}

/**
 * Record one play (or inning, quarter ...) for the given players.
 * Players who are absent or not part of the game are ignored.
 */
export function recordPlay(db: AppDatabase, gameId: ID, playerIds: readonly ID[]): Promise<Play> {
  return db.write(['games'], async (tx) => {
    const game = await requireLiveGame(tx, gameId);
    const last = await tx.first<{ m: number | null }>('SELECT MAX(seq) AS m FROM plays WHERE game_id = ?', [gameId]);
    const seq = (last?.m ?? 0) + 1;
    const id = tx.env.newId();
    const now = tx.env.now();
    await tx.run('INSERT INTO plays (id, game_id, seq, period, created_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      gameId,
      seq,
      game.currentPeriod,
      now,
    ]);
    const credited: ID[] = [];
    for (const playerId of new Set(playerIds)) {
      const result = await tx.run(
        `INSERT INTO play_players (play_id, player_id)
         SELECT ?, gp.player_id FROM game_players gp
          WHERE gp.game_id = ? AND gp.player_id = ? AND gp.status <> 'absent'`,
        [id, gameId, playerId]
      );
      if (result.changes > 0) credited.push(playerId);
    }
    if (credited.length === 0) throw new Error('Check at least one player before counting.');
    await touch(tx, gameId);
    return { id, gameId, seq, period: game.currentPeriod, createdAt: now, playerIds: credited };
  });
}

/** Remove the most recent play. Returns it (so the UI can say what was undone) or null. */
export function undoLastPlay(db: AppDatabase, gameId: ID): Promise<Play | null> {
  return db.write(['games'], async (tx) => {
    await requireLiveGame(tx, gameId);
    const row = await tx.first<PlayRow>('SELECT * FROM plays WHERE game_id = ? ORDER BY seq DESC LIMIT 1', [gameId]);
    if (!row) return null;
    const play = await playWithPlayers(tx, row);
    await tx.run('DELETE FROM plays WHERE id = ?', [row.id]);
    // A negative correction can never be larger than the plays that are left: without this a
    // player could be left "in debt", and the next play counted for them would not show.
    await tx.run(
      `UPDATE game_players
          SET adjustment = MAX(adjustment, -(SELECT COUNT(*) FROM play_players pp JOIN plays p ON p.id = pp.play_id
                                              WHERE p.game_id = game_players.game_id
                                                AND pp.player_id = game_players.player_id))
        WHERE game_id = ? AND adjustment < 0`,
      [gameId]
    );
    await touch(tx, gameId);
    return play;
  });
}

/** Move the game to another quarter / inning / half. */
export function setPeriod(db: AppDatabase, gameId: ID, period: number): Promise<number> {
  return db.write(['games'], async (tx) => {
    const game = await requireLiveGame(tx, gameId);
    const next = clampInt(period, 1, game.periodCount + MAX_EXTRA_PERIODS);
    await tx.run('UPDATE games SET current_period = ?, updated_at = ? WHERE id = ?', [next, tx.env.now(), gameId]);
    return next;
  });
}

/** Mark a player present, absent or excused for this game. */
export function setPlayerStatus(
  db: AppDatabase,
  gameId: ID,
  playerId: ID,
  status: GamePlayerStatus,
  note = ''
): Promise<void> {
  return db.write(['games'], async (tx) => {
    await requireLiveGame(tx, gameId);
    const result = await tx.run(
      `UPDATE game_players
          SET status = ?, status_note = ?, on_field = CASE WHEN ? = 'active' THEN on_field ELSE 0 END
        WHERE game_id = ? AND player_id = ?`,
      [status, status === 'active' ? '' : clampText(note.trim(), 80), status, gameId, playerId]
    );
    if (result.changes === 0) throw new Error('That player is not part of this game.');
    await touch(tx, gameId);
  });
}

/**
 * Nudge a player's total up or down to fix a mistake.
 * The total can never go below zero. Returns the player's new total.
 */
export function adjustPlayer(db: AppDatabase, gameId: ID, playerId: ID, delta: number): Promise<number> {
  return db.write(['games'], async (tx) => {
    await requireLiveGame(tx, gameId);
    const row = await tx.first<{ adjustment: number; counted: number }>(
      `SELECT gp.adjustment,
              (SELECT COUNT(*) FROM play_players pp JOIN plays p ON p.id = pp.play_id
                WHERE p.game_id = gp.game_id AND pp.player_id = gp.player_id) AS counted
         FROM game_players gp WHERE gp.game_id = ? AND gp.player_id = ?`,
      [gameId, playerId]
    );
    if (!row) throw new Error('That player is not part of this game.');
    // NaN and infinity are not corrections; ignore them rather than store them.
    const step = Number.isFinite(delta) ? Math.round(delta) : 0;
    // Start from the total the coach can see (which is never below zero).
    const current = Math.max(-row.counted, row.adjustment);
    const adjustment = Math.max(-row.counted, current + step);
    await tx.run('UPDATE game_players SET adjustment = ? WHERE game_id = ? AND player_id = ?', [
      adjustment,
      gameId,
      playerId,
    ]);
    await touch(tx, gameId);
    return row.counted + adjustment;
  });
}

export interface GamePatch {
  opponent?: string;
  gameDate?: string;
  minPlays?: number;
  fieldSize?: number | null;
  notes?: string;
}

/** Edit a game's details. Works on finished games too (e.g. to fix the opponent's name). */
export function updateGame(db: AppDatabase, id: ID, patch: GamePatch): Promise<Game> {
  return db.write(['games'], async (tx) => {
    const game = await requireGame(tx, id);
    const next: Game = { ...game };
    if (patch.opponent !== undefined) next.opponent = clampText(patch.opponent.replace(/\s+/g, ' ').trim(), 60);
    if (patch.gameDate !== undefined) {
      if (!isGameDate(patch.gameDate)) throw new Error('The game date is not valid.');
      next.gameDate = patch.gameDate;
    }
    if (patch.minPlays !== undefined) next.minPlays = clampInt(patch.minPlays, 0, 999);
    if (patch.fieldSize !== undefined) next.fieldSize = patch.fieldSize == null ? null : clampInt(patch.fieldSize, 1, 99);
    if (patch.notes !== undefined) next.notes = clampText(patch.notes.trim(), 500);
    next.updatedAt = tx.env.now();
    await tx.run(
      'UPDATE games SET opponent = ?, game_date = ?, min_plays = ?, field_size = ?, notes = ?, updated_at = ? WHERE id = ?',
      [next.opponent, next.gameDate, next.minPlays, next.fieldSize, next.notes, next.updatedAt, id]
    );
    return next;
  });
}

/** End the game: everyone comes off the field and the record is locked. */
export function finishGame(db: AppDatabase, id: ID): Promise<void> {
  return db.write(['games', 'teams'], async (tx) => {
    const game = await requireGame(tx, id);
    // Ending a game twice must not move the time it really ended.
    if (game.status === 'final') return;
    const now = tx.env.now();
    await tx.run(`UPDATE games SET status = 'final', finished_at = ?, updated_at = ? WHERE id = ?`, [now, now, id]);
    await tx.run('UPDATE game_players SET on_field = 0 WHERE game_id = ?', [id]);
  });
}

/** Unlock a finished game so that counting can continue or mistakes can be fixed. */
export function reopenGame(db: AppDatabase, id: ID): Promise<void> {
  return db.write(['games', 'teams'], async (tx) => {
    await requireGame(tx, id);
    await tx.run(`UPDATE games SET status = 'live', finished_at = NULL, updated_at = ? WHERE id = ?`, [
      tx.env.now(),
      id,
    ]);
  });
}

export function deleteGame(db: AppDatabase, id: ID): Promise<void> {
  return db.write(['games', 'teams', 'players'], async (tx) => {
    await tx.run('DELETE FROM games WHERE id = ?', [id]);
  });
}
