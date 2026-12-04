/**
 * Working out what is inside a file the coach chose or a piece of text they
 * pasted: a team file made by MinPlay, a team code, or a plain list of players
 * (.csv / .txt). Pure - no React here.
 */
import { BACKUP_FORMAT, BackupError, parseBackup } from '@/domain/backup';
import { parseRosterText, type ParsedPlayer, type RosterParseResult } from '@/domain/rosterParser';
import { decodeRosterShare, ROSTER_SHARE_PREFIX } from '@/domain/rosterShare';
import { byNumber } from '@/domain/stats';
import type { PlayerDraft } from '@/domain/types';

/** One team found in a MinPlay file, with the players still on its roster. */
export interface FileTeam {
  id: string;
  name: string;
  players: ParsedPlayer[];
}

export type FileContents =
  /** A MinPlay team file or backup. */
  | { kind: 'teams'; teams: FileTeam[] }
  /** Any other text, read as a list of players. */
  | { kind: 'list'; result: RosterParseResult }
  /** Not something MinPlay can use. `message` says why, in words for the coach. */
  | { kind: 'unreadable'; message: string };

const NOT_TEXT = 'MinPlay cannot read that kind of file. Choose a team file from MinPlay, or a .csv or .txt list.';
const NOT_A_ROSTER = 'That file is not a MinPlay team file or a list of players.';

/** True when the text is clearly the bytes of a picture, PDF, spreadsheet ... rather than words. */
function looksBinary(text: string): boolean {
  const sample = text.slice(0, 4000);
  if (sample.includes('\u0000')) return true;
  let broken = 0;
  for (const ch of sample) if (ch === '�') broken += 1;
  return broken > 8 && broken > sample.length / 50;
}

export function readRosterText(raw: string): FileContents {
  const text = raw.replace(/^﻿/, '');
  if (looksBinary(text)) return { kind: 'unreadable', message: NOT_TEXT };

  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let data: unknown;
    let isJson = true;
    try {
      data = JSON.parse(trimmed);
    } catch {
      isJson = false;
    }
    if (isJson) {
      const format =
        typeof data === 'object' && data !== null ? (data as Record<string, unknown>).format : undefined;
      if (format !== BACKUP_FORMAT) return { kind: 'unreadable', message: NOT_A_ROSTER };
      try {
        const file = parseBackup(trimmed);
        const teams = file.teams.map((team): FileTeam => {
          const players = trusted(
            file.players
              .filter((p) => p.team_id === team.id && p.archived_at === null)
              .map((p) => ({ number: String(p.number ?? ''), name: String(p.name ?? '') }))
          ).sort(byNumber);
          return { id: String(team.id), name: String(team.name), players };
        });
        return { kind: 'teams', teams };
      } catch (e) {
        // A MinPlay file that is damaged or from a newer version: say so rather than guessing at its text.
        return { kind: 'unreadable', message: e instanceof BackupError ? e.message : NOT_A_ROSTER };
      }
    }
  }

  return { kind: 'list', result: parseRosterText(text) };
}

/** The players of one team from a MinPlay file, in the shape the review step takes. */
export function fileTeamResult(team: FileTeam): RosterParseResult {
  return { players: team.players, skipped: [], numbersLookSequential: false };
}
