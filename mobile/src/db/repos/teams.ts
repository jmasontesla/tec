import type { AppDatabase, Tx } from '../database';
import type { CountingRules, ID, Team, TeamSummary } from '../../domain/types';

export interface TeamRow {
  id: string;
  name: string;
  sport_key: string;
  unit_singular: string;
  unit_plural: string;
  min_plays: number;
  field_size: number | null;
  period_name: string;
  period_count: number;
  color: string;
  created_at: number;
  updated_at: number;
}

export function teamFromRow(r: TeamRow): Team {
  return {
    id: r.id,
    name: r.name,
    sportKey: r.sport_key,
    unitSingular: r.unit_singular,
    unitPlural: r.unit_plural,
    minPlays: r.min_plays,
    fieldSize: r.field_size,
    periodName: r.period_name,
    periodCount: r.period_count,
    color: r.color,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface TeamInput extends CountingRules {
  name: string;
  sportKey: string;
  color: string;
}

export const MAX_TEAM_NAME_LENGTH = 60;
/** Longest unit or period name ("at-bats", "Quarter" ...). */
export const MAX_LABEL_LENGTH = 20;
/** Longest sport key or colour code. */
const MAX_CODE_LENGTH = 40;

/** Trim text and clamp numbers so that bad input can never reach the database. */
export function normalizeRules<T extends CountingRules>(input: T): T {
  const unitSingular = clampText(input.unitSingular.trim().toLowerCase(), MAX_LABEL_LENGTH) || 'play';
  const unitPlural = clampText(input.unitPlural.trim().toLowerCase() || `${unitSingular}s`, MAX_LABEL_LENGTH);
  const minPlays = clampInt(input.minPlays, 0, 999);
  const fieldSize = input.fieldSize == null ? null : clampInt(input.fieldSize, 1, 99);
  const periodName = clampText(input.periodName.trim(), MAX_LABEL_LENGTH) || 'Period';
  const periodCount = clampInt(input.periodCount, 1, 20);
  return { ...input, unitSingular, unitPlural, minPlays, fieldSize, periodName, periodCount };
}

/** The rules plus the team's own text, tidied and kept to a length that always fits in a backup file. */
function cleanTeam(input: TeamInput): TeamInput {
  const clean = normalizeRules(input);
  return {
    ...clean,
    name: clampText(clean.name.trim(), MAX_TEAM_NAME_LENGTH),
    sportKey: clampText(clean.sportKey.trim(), MAX_CODE_LENGTH),
    color: clampText(clean.color.trim(), MAX_CODE_LENGTH),
  };
}

export function clampInt(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Cut text down to at most `max` characters without leaving half an emoji
 * (an unpaired surrogate) or a dangling space where it was cut.
 */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trimEnd();
}

export async function getTeamTx(tx: Tx, id: ID): Promise<Team | null> {
  const row = await tx.first<TeamRow>('SELECT * FROM teams WHERE id = ?', [id]);
  return row ? teamFromRow(row) : null;
}

export function getTeam(db: AppDatabase, id: ID): Promise<Team | null> {
  return db.read((tx) => getTeamTx(tx, id));
}

export function listTeams(db: AppDatabase): Promise<TeamSummary[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<TeamRow & { player_count: number; game_count: number; live_game_id: string | null }>(
      `SELECT t.*,
              (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id AND p.archived_at IS NULL) AS player_count,
              (SELECT COUNT(*) FROM games g WHERE g.team_id = t.id) AS game_count,
              (SELECT g.id FROM games g WHERE g.team_id = t.id AND g.status = 'live'
                 ORDER BY g.created_at DESC LIMIT 1) AS live_game_id
         FROM teams t
        ORDER BY t.name COLLATE NOCASE, t.created_at`
    );
    return rows.map((r) => ({
      ...teamFromRow(r),
      playerCount: r.player_count,
      gameCount: r.game_count,
      liveGameId: r.live_game_id,
    }));
  });
}

export async function insertTeamTx(tx: Tx, input: TeamInput, id: ID = tx.env.newId()): Promise<Team> {
  const clean = cleanTeam(input);
  const name = clean.name;
  if (!name) throw new Error('A team needs a name.');
  const now = tx.env.now();
  await tx.run(
    `INSERT INTO teams (id, name, sport_key, unit_singular, unit_plural, min_plays, field_size,
                        period_name, period_count, color, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      name,
      clean.sportKey,
      clean.unitSingular,
      clean.unitPlural,
      clean.minPlays,
      clean.fieldSize,
      clean.periodName,
      clean.periodCount,
      clean.color,
      now,
      now,
    ]
  );
  return {
    id,
    name,
    sportKey: clean.sportKey,
    unitSingular: clean.unitSingular,
    unitPlural: clean.unitPlural,
    minPlays: clean.minPlays,
    fieldSize: clean.fieldSize,
    periodName: clean.periodName,
    periodCount: clean.periodCount,
    color: clean.color,
    createdAt: now,
    updatedAt: now,
  };
}

export function createTeam(db: AppDatabase, input: TeamInput): Promise<Team> {
  return db.write(['teams'], (tx) => insertTeamTx(tx, input));
}

/** Update a team. Games that already exist keep the rules they were created with. */
export function updateTeam(db: AppDatabase, id: ID, input: TeamInput): Promise<Team> {
  return db.write(['teams'], async (tx) => {
    const existing = await getTeamTx(tx, id);
    if (!existing) throw new Error('That team no longer exists.');
    const clean = cleanTeam(input);
    const name = clean.name;
    if (!name) throw new Error('A team needs a name.');
    const now = tx.env.now();
    await tx.run(
      `UPDATE teams
          SET name = ?, sport_key = ?, unit_singular = ?, unit_plural = ?, min_plays = ?, field_size = ?,
              period_name = ?, period_count = ?, color = ?, updated_at = ?
        WHERE id = ?`,
      [
        name,
        clean.sportKey,
        clean.unitSingular,
        clean.unitPlural,
        clean.minPlays,
        clean.fieldSize,
        clean.periodName,
        clean.periodCount,
        clean.color,
        now,
        id,
      ]
    );
    return {
      ...existing,
      name,
      sportKey: clean.sportKey,
      unitSingular: clean.unitSingular,
      unitPlural: clean.unitPlural,
      minPlays: clean.minPlays,
      fieldSize: clean.fieldSize,
      periodName: clean.periodName,
      periodCount: clean.periodCount,
      color: clean.color,
      updatedAt: now,
    };
  });
}

/** Delete a team together with its roster, lineups, games and play history. */
export function deleteTeam(db: AppDatabase, id: ID): Promise<void> {
  return db.write(['teams', 'players', 'lineups', 'games'], async (tx) => {
    await tx.run('DELETE FROM teams WHERE id = ?', [id]);
  });
}
