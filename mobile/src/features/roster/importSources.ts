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

import { extractTeamCode } from './rosterTools';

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

// Built from character codes so that no invisible characters live in this source file.
/** What a decoder writes in place of bytes that are not text. */
const UNREADABLE_CHARACTER = String.fromCharCode(0xfffd);
/** The invisible "byte order mark" some programs put at the start of a text file. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const NUL = String.fromCharCode(0);

/** True when the text is clearly the bytes of a picture, PDF, spreadsheet ... rather than words. */
function looksBinary(text: string): boolean {
  const sample = text.slice(0, 4000);
  if (sample.includes(NUL)) return true;
  let broken = 0;
  for (const ch of sample) if (ch === UNREADABLE_CHARACTER) broken += 1;
  return broken > 8 && broken > sample.length / 50;
}

/** Players that came from MinPlay itself need no second look. */
function trusted(players: readonly PlayerDraft[]): ParsedPlayer[] {
  return players.map((p) => ({ number: p.number, name: p.name, confidence: 'high', source: '' }));
}

/** Read the text of a file, or text the coach pasted, and say what it holds. */
export function readRosterText(raw: string): FileContents {
  const text = raw.startsWith(BYTE_ORDER_MARK) ? raw.slice(1) : raw;
  if (looksBinary(text)) return { kind: 'unreadable', message: NOT_TEXT };

  const trimmed = text.trimStart();
  if (text.includes(ROSTER_SHARE_PREFIX)) {
    // A team code that was sent as text and pasted here (or saved in a file) instead of on the
    // team-code screen - often with the rest of the message around it, as on that screen.
    const shared = decodeRosterShare(extractTeamCode(text));
    if (shared) {
      return { kind: 'list', result: { players: trusted(shared.players), skipped: [], numbersLookSequential: false } };
    }
    if (trimmed.startsWith(ROSTER_SHARE_PREFIX)) {
      return { kind: 'unreadable', message: 'That team code is incomplete. Copy the whole code and try again.' };
    }
  }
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
