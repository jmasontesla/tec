/**
 * The words on the Settings screen that are built from data. Kept apart from
 * the components so they can be tested without rendering anything.
 */
import type { ImportResult } from '@/db/repos/backup';
import type { DataCounts } from '@/db/repos/maintenance';
import { describeBackup, type BackupFile } from '@/domain/backup';
import { formatCount } from '@/domain/stats';
import { formatGameDate, isValidISODate, todayISO } from '@/lib/dates';

/** "3 teams · 48 players · 12 games on this phone" */
export function dataSummary(counts: DataCounts, device: string): string {
  if (counts.teams === 0 && counts.players === 0 && counts.games === 0) {
    return `Nothing is saved on this ${device} yet.`;
  }
  const parts = [
    formatCount(counts.teams, 'team', 'teams'),
    formatCount(counts.players, 'player', 'players'),
    formatCount(counts.games, 'game', 'games'),
  ];
  return `${parts.join(' · ')} on this ${device}`;
}

/** "minplay-backup-2026-09-12.json" - dated, so that a newer backup is easy to tell from an older one. */
export function backupFileName(now: Date = new Date()): string {
  return `minplay-backup-${todayISO(now)}.json`;
}

/** "Restored 2 teams, 31 players, 5 games" */
export function restoredMessage(result: ImportResult): string {
  const parts = [
    formatCount(result.teams, 'team', 'teams'),
    formatCount(result.players, 'player', 'players'),
    formatCount(result.games, 'game', 'games'),
  ];
  return `Restored ${parts.join(', ')}`;
}

/** "Saved Sat, Sep 12, 2026 · 2 teams, 31 players, 5 games" - what a picked file holds, before it is restored. */
export function backupContents(file: BackupFile): string {
  const holds = describeBackup(file);
  // Files without a usable date (none at all, or nonsense in a hand-edited file) just list what they hold.
  if (!Number.isFinite(file.exportedAt) || file.exportedAt <= 0) return holds;
  const saved = new Date(file.exportedAt);
  if (Number.isNaN(saved.getTime())) return holds;
  const day = todayISO(saved);
  return isValidISODate(day) ? `Saved ${formatGameDate(day)} · ${holds}` : holds;
}
