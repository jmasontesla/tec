import { BACKUP_FORMAT, BACKUP_VERSION, type BackupFile, type BackupRow } from '@/domain/backup';

import { backupContents, backupFileName, dataSummary, restoredMessage } from '../dataText';

function backupFile(patch: Partial<BackupFile>): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kind: 'full',
    exportedAt: 0,
    teams: [],
    players: [],
    lineups: [],
    lineupPlayers: [],
    games: [],
    gamePlayers: [],
    plays: [],
    playPlayers: [],
    ...patch,
  };
}

const rows = (count: number, row: BackupRow = {}): BackupRow[] => Array.from({ length: count }, () => ({ ...row }));

describe('dataSummary', () => {
  test('counts what is stored, with the right singular and plural words', () => {
    expect(dataSummary({ teams: 3, players: 48, games: 12 }, 'phone')).toBe('3 teams · 48 players · 12 games on this phone');
    expect(dataSummary({ teams: 1, players: 1, games: 1 }, 'tablet')).toBe('1 team · 1 player · 1 game on this tablet');
    expect(dataSummary({ teams: 1, players: 0, games: 0 }, 'phone')).toBe('1 team · 0 players · 0 games on this phone');
  });

  test('says so plainly when there is nothing yet', () => {
    expect(dataSummary({ teams: 0, players: 0, games: 0 }, 'phone')).toBe('Nothing is saved on this phone yet.');
  });
});

describe('backupFileName', () => {
  test('carries the local date, zero-padded', () => {
    expect(backupFileName(new Date(2026, 8, 5, 23, 59))).toBe('minplay-backup-2026-09-05.json');
    expect(backupFileName(new Date(2026, 11, 31, 0, 0))).toBe('minplay-backup-2026-12-31.json');
  });
});

describe('restoredMessage', () => {
  test('lists what came back', () => {
    expect(restoredMessage({ teams: 2, players: 31, games: 5 })).toBe('Restored 2 teams, 31 players, 5 games');
    expect(restoredMessage({ teams: 1, players: 1, games: 0 })).toBe('Restored 1 team, 1 player, 0 games');
  });
});

describe('backupContents', () => {
  const file = backupFile({
    teams: rows(2),
    // Players who have been taken off the roster are not counted.
    players: [...rows(31, { archived_at: null }), ...rows(2, { archived_at: 5 })],
    games: rows(5),
  });

  test('says when the backup was saved and what it holds', () => {
    const savedAt = new Date(2026, 8, 12, 15, 30).getTime();
    expect(backupContents({ ...file, exportedAt: savedAt })).toBe('Saved Sat, Sep 12, 2026 · 2 teams, 31 players, 5 games');
  });

  test('leaves the date out when the file does not have a usable one', () => {
    expect(backupContents(file)).toBe('2 teams, 31 players, 5 games');
    expect(backupContents({ ...file, exportedAt: -1 })).toBe('2 teams, 31 players, 5 games');
    expect(backupContents({ ...file, exportedAt: Number.MAX_VALUE })).toBe('2 teams, 31 players, 5 games');
    expect(backupContents({ ...file, exportedAt: Infinity })).toBe('2 teams, 31 players, 5 games');
    // A real timestamp, but in the year 275760.
    expect(backupContents({ ...file, exportedAt: 8.64e15 })).toBe('2 teams, 31 players, 5 games');
  });
});
