import type { AppDatabase, Tx } from '../database';
import type { ID, Lineup } from '../../domain/types';
import { clampText } from './teams';

/** Longest name a lineup can have ("Offense", "Kickoff return"). */
export const MAX_LINEUP_NAME_LENGTH = 30;

interface LineupRow {
  id: string;
  team_id: string;
  name: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export async function listLineupsTx(tx: Tx, teamId: ID): Promise<Lineup[]> {
  const rows = await tx.all<LineupRow>(
    'SELECT * FROM lineups WHERE team_id = ? ORDER BY sort_order, created_at, name COLLATE NOCASE',
    [teamId]
  );
  if (rows.length === 0) return [];
  const members = await tx.all<{ lineup_id: string; player_id: string }>(
    `SELECT lp.lineup_id, lp.player_id
       FROM lineup_players lp
       JOIN lineups l ON l.id = lp.lineup_id
       JOIN players p ON p.id = lp.player_id
      WHERE l.team_id = ? AND p.archived_at IS NULL`,
    [teamId]
  );
  const byLineup = new Map<string, string[]>();
  for (const m of members) {
    const list = byLineup.get(m.lineup_id);
    if (list) list.push(m.player_id);
    else byLineup.set(m.lineup_id, [m.player_id]);
  }
  return rows.map((r) => ({
    id: r.id,
    teamId: r.team_id,
    name: r.name,
    sortOrder: r.sort_order,
    playerIds: byLineup.get(r.id) ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** A team's saved lineups, each with the ids of its (current-roster) players. */
export function listLineups(db: AppDatabase, teamId: ID): Promise<Lineup[]> {
  return db.read((tx) => listLineupsTx(tx, teamId));
}

export function getLineup(db: AppDatabase, id: ID): Promise<Lineup | null> {
  return db.read(async (tx) => {
    const row = await tx.first<LineupRow>('SELECT * FROM lineups WHERE id = ?', [id]);
    if (!row) return null;
    const all = await listLineupsTx(tx, row.team_id);
    return all.find((l) => l.id === id) ?? null;
  });
}

export interface LineupInput {
  /** Omit to create a new lineup. */
  id?: ID;
  teamId: ID;
  name: string;
  playerIds: readonly ID[];
}

/** Create a lineup, or replace the name and members of an existing one. */
export function saveLineup(db: AppDatabase, input: LineupInput): Promise<Lineup> {
  return db.write(['lineups'], async (tx) => {
    const name = clampText(input.name.replace(/\s+/g, ' ').trim(), MAX_LINEUP_NAME_LENGTH);
    if (!name) throw new Error('Give the lineup a name.');
    const now = tx.env.now();
    let id = input.id;
    let teamId = input.teamId;
    let createdAt = now;
    let sortOrder = 0;
    if (id) {
      const existing = await tx.first<LineupRow>('SELECT * FROM lineups WHERE id = ?', [id]);
      if (!existing) throw new Error('That lineup no longer exists.');
      // A lineup never changes team, whatever the caller passes.
      teamId = existing.team_id;
      createdAt = existing.created_at;
      sortOrder = existing.sort_order;
      await tx.run('UPDATE lineups SET name = ?, updated_at = ? WHERE id = ?', [name, now, id]);
      await tx.run('DELETE FROM lineup_players WHERE lineup_id = ?', [id]);
    } else {
      id = tx.env.newId();
      const max = await tx.first<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM lineups WHERE team_id = ?', [
        teamId,
      ]);
      sortOrder = (max?.m ?? -1) + 1;
      await tx.run(
        'INSERT INTO lineups (id, team_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, teamId, name, sortOrder, now, now]
      );
    }
    const unique = [...new Set(input.playerIds)];
    const saved: ID[] = [];
    for (const playerId of unique) {
      // Only players on this team's current roster can be in a lineup.
      const result = await tx.run(
        `INSERT INTO lineup_players (lineup_id, player_id)
         SELECT ?, p.id FROM players p WHERE p.id = ? AND p.team_id = ? AND p.archived_at IS NULL`,
        [id, playerId, teamId]
      );
      if (result.changes > 0) saved.push(playerId);
    }
    return { id, teamId, name, sortOrder, playerIds: saved, createdAt, updatedAt: now };
  });
}

export function deleteLineup(db: AppDatabase, id: ID): Promise<void> {
  return db.write(['lineups'], async (tx) => {
    await tx.run('DELETE FROM lineups WHERE id = ?', [id]);
  });
}
