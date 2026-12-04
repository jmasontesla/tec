import type { AppDatabase } from '../database';

/**
 * Erase every team, player, lineup and game on this device.
 * Settings (theme, haptics ...) are kept. There is no undo.
 */
export function deleteAllData(db: AppDatabase): Promise<void> {
  return db.write(['teams', 'players', 'lineups', 'games'], async (tx) => {
    // Deleting teams removes their players, lineups, games and plays with them.
    await tx.run('DELETE FROM teams');
  });
}

/** How much is stored on the device, for the Settings screen. */
export interface DataCounts {
  teams: number;
  players: number;
  games: number;
}

export function countData(db: AppDatabase): Promise<DataCounts> {
  return db.read(async (tx) => {
    const row = await tx.first<DataCounts>(
      `SELECT (SELECT COUNT(*) FROM teams) AS teams,
              (SELECT COUNT(*) FROM players WHERE archived_at IS NULL) AS players,
              (SELECT COUNT(*) FROM games) AS games`
    );
    return row ?? { teams: 0, players: 0, games: 0 };
  });
}
