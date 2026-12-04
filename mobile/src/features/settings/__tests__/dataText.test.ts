import { BACKUP_FORMAT, BACKUP_VERSION, type BackupFile, type BackupRow } from '@/domain/backup';

import {
  addedMessage,
  backupContents,
  backupFileName,
  dataSummary,
  isTeamFile,
  restoredMessage,
  teamFileContents,
} from '../dataText';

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

describe('isTeamFile', () => {
  test('is true for a file that holds one shared team, with or without games', () => {
    expect(isTeamFile(backupFile({ kind: 'team', teams: rows(1) }))).toBe(true);
    expect(isTeamFile(backupFile({ kind: 'team', teams: rows(1), games: rows(3) }))).toBe(true);
  });

  test('is false for a backup, even one that has no games yet', () => {
    expect(isTeamFile(backupFile({ kind: 'full', teams: rows(1) }))).toBe(false);
    expect(isTeamFile(backupFile({ kind: 'full', teams: rows(2), games: rows(5) }))).toBe(false);
  });
});

describe('teamFileContents', () => {
  const players = [...rows(16, { archived_at: null }), ...rows(2, { archived_at: 5 })];

  test('names the team and counts the players still on its roster', () => {
    const file = backupFile({ kind: 'team', teams: [{ name: 'Sample Tigers' }], players });
    expect(teamFileContents(file)).toBe('Sample Tigers · 16 players');
    expect(teamFileContents({ ...file, players: rows(1, { archived_at: null }) })).toBe('Sample Tigers · 1 player');
    expect(teamFileContents({ ...file, players: [] })).toBe('Sample Tigers · 0 players');
  });

  test('mentions games only when the file has some', () => {
    const file = backupFile({ kind: 'team', teams: [{ name: 'Sample Tigers' }], players, games: rows(1) });
    expect(teamFileContents(file)).toBe('Sample Tigers · 16 players · 1 game');
    expect(teamFileContents({ ...file, games: rows(4) })).toBe('Sample Tigers · 16 players · 4 games');
  });

  test('just counts when a hand-made file holds more than one team', () => {
    const file = backupFile({ kind: 'team', teams: [{ name: 'A' }, { name: 'B' }], players });
    expect(teamFileContents(file)).toBe('2 teams · 16 players');
  });
});

describe('addedMessage', () => {
  test('says what was added, leaving games out when there are none', () => {
    expect(addedMessage({ teams: 1, players: 16, games: 0 })).toBe('Added 1 team, 16 players');
    expect(addedMessage({ teams: 1, players: 1, games: 2 })).toBe('Added 1 team, 1 player, 2 games');
    expect(addedMessage({ teams: 2, players: 31, games: 1 })).toBe('Added 2 teams, 31 players, 1 game');
  });
});
