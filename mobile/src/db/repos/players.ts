import type { AppDatabase, Tx } from '../database';
import type { ID, Player, PlayerDraft } from '../../domain/types';
import { byNumber } from '../../domain/stats';
import { clampText } from './teams';

export interface PlayerRow {
  id: string;
  team_id: string;
  name: string;
  number: string;
  note: string;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export function playerFromRow(r: PlayerRow): Player {
  return {
    id: r.id,
    teamId: r.team_id,
    name: r.name,
    number: r.number,
    note: r.note,
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const MAX_NAME_LENGTH = 60;
export const MAX_NUMBER_LENGTH = 4;
export const MAX_NOTE_LENGTH = 200;

/** Tidy a name / number pair typed or scanned by the user. */
export function cleanDraft(draft: PlayerDraft): Required<PlayerDraft> {
  return {
    name: clampText(draft.name.replace(/\s+/g, ' ').trim(), MAX_NAME_LENGTH),
    // Spaces go first, so that " #12 " and "# 12" both lose their "#".
    number: clampText(draft.number.replace(/\s+/g, '').replace(/^#+/, ''), MAX_NUMBER_LENGTH),
    note: clampText((draft.note ?? '').trim(), MAX_NOTE_LENGTH),
  };
}

export async function listPlayersTx(tx: Tx, teamId: ID, includeArchived = false): Promise<Player[]> {
  const rows = await tx.all<PlayerRow>(
    `SELECT * FROM players WHERE team_id = ? ${includeArchived ? '' : 'AND archived_at IS NULL'}`,
    [teamId]
  );
  return rows.map(playerFromRow).sort(byNumber);
}

/** The team's current roster, ordered by jersey number. */
export function listPlayers(db: AppDatabase, teamId: ID, opts: { includeArchived?: boolean } = {}): Promise<Player[]> {
  return db.read((tx) => listPlayersTx(tx, teamId, opts.includeArchived));
}

export function getPlayer(db: AppDatabase, id: ID): Promise<Player | null> {
  return db.read(async (tx) => {
    const row = await tx.first<PlayerRow>('SELECT * FROM players WHERE id = ?', [id]);
    return row ? playerFromRow(row) : null;
  });
}

export async function insertPlayerTx(tx: Tx, teamId: ID, draft: PlayerDraft): Promise<Player> {
  const clean = cleanDraft(draft);
  if (!clean.name && !clean.number) throw new Error('Enter a name or a jersey number.');
  const id = tx.env.newId();
  const now = tx.env.now();
  const name = clean.name || `Player ${clean.number}`;
  await tx.run(
    `INSERT INTO players (id, team_id, name, number, note, archived_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    [id, teamId, name, clean.number, clean.note, now, now]
  );
  // A player added while a game is in progress joins that game straight away.
  await tx.run(
    `INSERT OR IGNORE INTO game_players (game_id, player_id, name, number)
     SELECT g.id, ?, ?, ? FROM games g WHERE g.team_id = ? AND g.status = 'live'`,
    [id, name, clean.number, teamId]
  );
  return {
    id,
    teamId,
    name,
    number: clean.number,
    note: clean.note,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function addPlayer(db: AppDatabase, teamId: ID, draft: PlayerDraft): Promise<Player> {
  return db.write(['players', 'teams', 'games'], (tx) => insertPlayerTx(tx, teamId, draft));
}

/** Add many players at once (roster import). Blank rows are skipped. */
export function addPlayers(db: AppDatabase, teamId: ID, drafts: readonly PlayerDraft[]): Promise<Player[]> {
  return db.write(['players', 'teams', 'games'], async (tx) => {
    const added: Player[] = [];
    for (const draft of drafts) {
      const clean = cleanDraft(draft);
      if (!clean.name && !clean.number) continue;
      added.push(await insertPlayerTx(tx, teamId, clean));
    }
    return added;
  });
}

export function updatePlayer(db: AppDatabase, id: ID, draft: PlayerDraft): Promise<void> {
  return db.write(['players', 'games'], async (tx) => {
    const clean = cleanDraft(draft);
    if (!clean.name && !clean.number) throw new Error('Enter a name or a jersey number.');
    const name = clean.name || `Player ${clean.number}`;
    // An edit that does not mention the note leaves the note as it is.
    const result = await tx.run(
      'UPDATE players SET name = ?, number = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?',
      [name, clean.number, draft.note == null ? null : clean.note, tx.env.now(), id]
    );
    if (result.changes === 0) throw new Error('That player no longer exists.');
    // Keep games that are still in progress in step; finished games keep their record.
    await tx.run(
      `UPDATE game_players SET name = ?, number = ?
        WHERE player_id = ? AND game_id IN (SELECT id FROM games WHERE status = 'live')`,
      [name, clean.number, id]
    );
  });
}

/**
 * Take a player off the roster.
 * A player who appears in a game is archived (hidden from the roster but kept
 * in past reports); a player with no history is deleted outright.
 */
export function removePlayer(db: AppDatabase, id: ID): Promise<'deleted' | 'archived'> {
  return db.write(['players', 'teams', 'lineups', 'games'], async (tx) => {
    const used = await tx.first<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM play_players WHERE player_id = ?) +
              (SELECT COUNT(*) FROM game_players gp JOIN games g ON g.id = gp.game_id
                WHERE gp.player_id = ? AND (g.status = 'final' OR gp.adjustment <> 0)) AS n`,
      [id, id]
    );
    await tx.run('DELETE FROM lineup_players WHERE player_id = ?', [id]);
    if ((used?.n ?? 0) > 0) {
      await tx.run('UPDATE players SET archived_at = ?, updated_at = ? WHERE id = ?', [tx.env.now(), tx.env.now(), id]);
      // No longer selectable in a game that is still running.
      await tx.run(
        `UPDATE game_players SET on_field = 0
          WHERE player_id = ? AND game_id IN (SELECT id FROM games WHERE status = 'live')`,
        [id]
      );
      return 'archived';
    }
    await tx.run('DELETE FROM players WHERE id = ?', [id]);
    return 'deleted';
  });
}

/** Remove every player from a team's roster (used by "replace roster" imports). */
export function clearRoster(db: AppDatabase, teamId: ID): Promise<void> {
  return db.write(['players', 'teams', 'lineups', 'games'], async (tx) => {
    const now = tx.env.now();
    await tx.run(
      `DELETE FROM lineup_players WHERE player_id IN (SELECT id FROM players WHERE team_id = ?)`,
      [teamId]
    );
    // Players with history are archived ...
    await tx.run(
      `UPDATE players SET archived_at = ?, updated_at = ?
        WHERE team_id = ? AND archived_at IS NULL
          AND (id IN (SELECT player_id FROM play_players)
               OR id IN (SELECT gp.player_id FROM game_players gp JOIN games g ON g.id = gp.game_id
                          WHERE g.status = 'final' OR gp.adjustment <> 0))`,
      [now, now, teamId]
    );
    await tx.run(
      `UPDATE game_players SET on_field = 0
        WHERE player_id IN (SELECT id FROM players WHERE team_id = ? AND archived_at IS NOT NULL)
          AND game_id IN (SELECT id FROM games WHERE status = 'live')`,
      [teamId]
    );
    // ... and the rest are deleted.
    await tx.run('DELETE FROM players WHERE team_id = ? AND archived_at IS NULL', [teamId]);
  });
}
