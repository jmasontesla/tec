/**
 * The data behind the "Check the list" step of a roster import.
 *
 * A scan or a pasted list is never perfect, so nothing is saved until the
 * coach has seen every row. This file is the pure part: the rows being edited,
 * every change the coach can make to them, and the warnings shown for rows
 * that deserve a second look. No React in here - see useReviewRows.ts.
 */
import { cleanDraft } from '@/db/repos/players';
import { tidyName, type ParsedPlayer, type RosterParseResult } from '@/domain/rosterParser';
import type { PlayerDraft } from '@/domain/types';

import { nameKey, numberKey, playerKey, playerLine } from './rosterTools';

export interface ReviewRow {
  /** Stable for the whole review, never reused - the React key of the row. */
  id: string;
  number: string;
  name: string;
  /** The reader was not sure about this row. Cleared as soon as the coach edits it. */
  unsure: boolean;
  /** The text the row was read from, shown next to an unsure row so the coach can compare. */
  source: string;
  /** Add this row even though the same player is already on the team. */
  includeAnyway: boolean;
}

/** A line of the original text that was judged not to be a player. */
export interface SkippedLine {
  id: string;
  text: string;
}

export interface ReviewState {
  rows: readonly ReviewRow[];
  skipped: readonly SkippedLine[];
  /** True while the "these look like list numbers" warning is still on offer. */
  offerRemoveNumbers: boolean;
  /** The row that was just added and should receive the cursor. */
  focusRowId: string | null;
  /** Source of new row ids. */
  nextId: number;
}

export type ReviewAction =
  | { type: 'setNumber'; id: string; value: string }
  | { type: 'setName'; id: string; value: string }
  | { type: 'setInclude'; id: string; value: boolean }
  | { type: 'remove'; id: string }
  /** Put a removed row back where it was (undo). */
  | { type: 'insert'; row: ReviewRow; index: number }
  | { type: 'addBlank' }
  /** Turn a left-out line into a row. */
  | { type: 'addSkipped'; id: string }
  | { type: 'removeNumbers' }
  /** Undo "remove numbers": `numbers` maps row id -> the number it had. */
  | { type: 'restoreNumbers'; numbers: Readonly<Record<string, string>> }
  | { type: 'keepNumbers' };

/** Text without case, spacing or the punctuation rosters are full of - for "is this the same thing?" checks. */
const plain = (text: string) => text.toLowerCase().replace(/[\s.,;:#()\-_/|'"]+/g, ' ').trim();

/** A name longer than this reads like a sentence, and stays flagged even in a list of names only. */
const MOST_WORDS_IN_A_PLAIN_NAME = 5;

/** The line held a name and nothing else - so the only thing the reader missed is a jersey number. */
function isJustAName(player: ParsedPlayer): boolean {
  if (player.number.trim() !== '' || player.name.trim() === '') return false;
  if (player.name.trim().split(/\s+/).length > MOST_WORDS_IN_A_PLAIN_NAME) return false;
  // The same words in any order: "Lee, Jordan" is read as Jordan Lee.
  const words = (text: string) => plain(text).split(' ').sort().join(' ');
  return words(player.source) === words(player.name);
}

/** Start a review from what the reader found. */
export function initReview(result: RosterParseResult): ReviewState {
  // The reader doubts every row that has no jersey number. That is worth a look when the rest of
  // the list has numbers - and pure noise when the coach typed a list of names only ("numbers
  // are optional"): every single row would be highlighted, so nothing would stand out.
  const namesOnly = !result.players.some((player) => player.number.trim() !== '');
  const rows: ReviewRow[] = result.players.map((player, index) => {
    const clean = cleanDraft({ name: player.name, number: player.number });
    return {
      id: `r${index}`,
      number: clean.number,
      name: clean.name,
      unsure: player.confidence === 'low' && !(namesOnly && isJustAName(player)),
      source: player.source.trim(),
      includeAnyway: false,
    };
  });
  const skipped: SkippedLine[] = result.skipped
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .map((text, index) => ({ id: `s${index}`, text }));
  return {
    rows,
    skipped,
    offerRemoveNumbers: result.numbersLookSequential && rows.some((row) => row.number !== ''),
    focusRowId: null,
    nextId: rows.length,
  };
}

/**
 * Best guess at a number and a name in a line the reader left out, for when the
 * coach says it is a player after all: "14 - Max" -> #14 Max, and a label in
 * front of the name is dropped ("Manager: Pat Lin" -> Pat Lin).
 */
export function rowFromSkippedText(text: string): { number: string; name: string } {
  const lead = /^\s*#?\s*(\d{1,3}[A-Za-z]?)[\s.):\-]+(.+)$/.exec(text);
  const labelled = lead ? null : /^[^:\d]{1,30}:\s*(\S.*)$/.exec(text);
  const { number, name } = cleanDraft({
    number: lead ? lead[1] : '',
    name: tidyName(lead ? lead[2] : labelled ? labelled[1] : text),
  });
  return { number, name };
}

function editRow(state: ReviewState, id: string, change: (row: ReviewRow) => ReviewRow): ReviewState {
  // Only the edited row gets a new object, so every other row on screen can skip re-rendering.
  return { ...state, rows: state.rows.map((row) => (row.id === id ? change(row) : row)) };
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case 'setNumber':
      return editRow(state, action.id, (row) => ({ ...row, number: action.value, unsure: false }));
    case 'setName':
      return editRow(state, action.id, (row) => ({ ...row, name: action.value, unsure: false }));
    case 'setInclude':
      return editRow(state, action.id, (row) => ({ ...row, includeAnyway: action.value }));
    case 'remove':
      return {
        ...state,
        rows: state.rows.filter((row) => row.id !== action.id),
        // If the row comes back through "Undo" it should not grab the cursor again.
        focusRowId: state.focusRowId === action.id ? null : state.focusRowId,
      };
    case 'insert': {
      if (state.rows.some((row) => row.id === action.row.id)) return state;
      const rows = [...state.rows];
      rows.splice(Math.min(Math.max(action.index, 0), rows.length), 0, action.row);
      return { ...state, rows };
    }
    case 'addBlank': {
      const id = `r${state.nextId}`;
      const row: ReviewRow = { id, number: '', name: '', unsure: false, source: '', includeAnyway: false };
      return { ...state, rows: [...state.rows, row], focusRowId: id, nextId: state.nextId + 1 };
    }
    case 'addSkipped': {
      const line = state.skipped.find((s) => s.id === action.id);
      if (!line) return state;
      const id = `r${state.nextId}`;
      const guess = rowFromSkippedText(line.text);
      const row: ReviewRow = { id, ...guess, unsure: false, source: line.text, includeAnyway: false };
      return {
        ...state,
        rows: [...state.rows, row],
        skipped: state.skipped.filter((s) => s.id !== action.id),
        focusRowId: id,
        nextId: state.nextId + 1,
      };
    }
    case 'removeNumbers':
      return {
        ...state,
        offerRemoveNumbers: false,
        rows: state.rows.map((row) => (row.number === '' ? row : { ...row, number: '' })),
      };
    case 'restoreNumbers':
      return {
        ...state,
        offerRemoveNumbers: true,
        rows: state.rows.map((row) => {
          const number = action.numbers[row.id];
          return number === undefined || number === row.number ? row : { ...row, number };
        }),
      };
    case 'keepNumbers':
      return { ...state, offerRemoveNumbers: false };
    default:
      return state;
  }
}

/** The numbers currently in the list, by row id - what "undo remove numbers" puts back. */
export function numbersSnapshot(rows: readonly ReviewRow[]): Record<string, string> {
  const numbers: Record<string, string> = {};
  for (const row of rows) numbers[row.id] = row.number;
  return numbers;
}

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

/** The players already on the team, indexed for the three look-ups a row needs. */
export interface TeamIndex {
  /** name + number of every player. */
  exact: ReadonlySet<string>;
  /** number -> a player wearing it. */
  byNumber: ReadonlyMap<string, PlayerDraft>;
  /** name -> a player with that name. */
  byName: ReadonlyMap<string, PlayerDraft>;
}

export function indexTeam(players: readonly PlayerDraft[]): TeamIndex {
  const exact = new Set<string>();
  const byNumber = new Map<string, PlayerDraft>();
  const byName = new Map<string, PlayerDraft>();
  for (const player of players) {
    exact.add(playerKey(player));
    const number = numberKey(player.number);
    const name = nameKey(player.name);
    if (number && !byNumber.has(number)) byNumber.set(number, player);
    if (name && !byName.has(name)) byName.set(name, player);
  }
  return { exact, byNumber, byName };
}

export interface RowStatus {
  /** Nothing typed at all (a row that was just added). Ignored when saving. */
  blank: boolean;
  /** Has a number but no name. Not saved until it gets one. */
  needsName: boolean;
  /** The same name and number are already on the team. */
  onTeam: boolean;
  /** Another row that will be saved has the same jersey number. */
  numberTwice: boolean;
  /** A near miss with a player already on the team ("Same number as Sam Carter on the team"). */
  clash: string | null;
  /** This row will be added when the coach saves. */
  willSave: boolean;
}

/**
 * Work out the state of every row. `statuses[i]` belongs to `rows[i]`.
 *
 * @param numbersInDoubt the numbers are probably list numbering (1, 2, 3 ...), so a
 *        number that matches somebody on the team means nothing and is not flagged
 */
export function reviewStatuses(rows: readonly ReviewRow[], team: TeamIndex, numbersInDoubt = false): RowStatus[] {
  const basics = rows.map((row) => {
    const clean = cleanDraft({ name: row.name, number: row.number });
    const blank = clean.name === '' && clean.number === '';
    const onTeam = !blank && team.exact.has(playerKey(clean));
    return {
      clean,
      blank,
      onTeam,
      // Left out of the import: a blank row, or a player the team already has.
      out: blank || (onTeam && !row.includeAnyway),
      number: numberKey(clean.number),
    };
  });

  const numberUses = new Map<string, number>();
  for (const basic of basics) {
    if (basic.out || basic.number === '') continue;
    numberUses.set(basic.number, (numberUses.get(basic.number) ?? 0) + 1);
  }

  return basics.map((basic) => {
    const needsName = !basic.blank && basic.clean.name === '';
    let clash: string | null = null;
    if (!basic.out && !basic.onTeam) {
      const sameNumber = basic.number ? team.byNumber.get(basic.number) : undefined;
      const sameName = basic.clean.name ? team.byName.get(nameKey(basic.clean.name)) : undefined;
      if (sameName) {
        const worn = sameName.number.trim();
        clash = worn ? `Same name as #${worn} on the team` : 'Same name as a player on the team';
      } else if (sameNumber && !numbersInDoubt) {
        clash = `Same number as ${sameNumber.name} on the team`;
      }
    }
    return {
      blank: basic.blank,
      needsName,
      onTeam: basic.onTeam,
      numberTwice: !basic.out && basic.number !== '' && (numberUses.get(basic.number) ?? 0) > 1,
      clash,
      willSave: !basic.out && !needsName,
    };
  });
}

/** The short reasons shown on a row, most important first. Empty for a row that needs no attention. */
export function rowReasons(row: ReviewRow, status: RowStatus): string[] {
  if (status.blank || (status.onTeam && !row.includeAnyway)) return [];
  const reasons: string[] = [];
  if (status.needsName) reasons.push('Needs a name');
  else if (row.unsure) reasons.push('Check this row');
  if (status.numberTwice) reasons.push('Number used twice');
  if (status.clash) reasons.push(status.clash);
  return reasons;
}

export interface ReviewSummary {
  /** The players that will be added, in list order. */
  drafts: PlayerDraft[];
  /** Rows that cannot be saved until they get a name. */
  needName: number;
  /** Rows carrying a warning (including the ones that need a name). */
  flagged: number;
  /** Rows left out because the player is already on the team. */
  onTeam: number;
}

export function summarizeReview(rows: readonly ReviewRow[], statuses: readonly RowStatus[]): ReviewSummary {
  const drafts: PlayerDraft[] = [];
  let needName = 0;
  let flagged = 0;
  let onTeam = 0;
  rows.forEach((row, index) => {
    const status = statuses[index];
    if (status.willSave) {
      const clean = cleanDraft({ name: row.name, number: row.number });
      drafts.push({ name: clean.name, number: clean.number });
    }
    if (status.needsName) needName += 1;
    if (status.onTeam && !row.includeAnyway) onTeam += 1;
    if (rowReasons(row, status).length > 0) flagged += 1;
  });
  return { drafts, needName, flagged, onTeam };
}

/**
 * The original text of a row the reader was unsure about, when showing it would
 * tell the coach something the two fields do not already say. ("SM1TH, J0HN 12"
 * next to "John Smith / 12" helps; "Avery Brooks" next to "Avery Brooks" is noise.)
 */
export function sourceWorthShowing(row: ReviewRow): string | null {
  if (!row.unsure || row.source === '') return null;
  const source = plain(row.source);
  const name = plain(row.name);
  const number = plain(row.number);
  const same = [name, number, `${number} ${name}`, `${name} ${number}`].map((text) => text.trim());
  return source === '' || same.includes(source) ? null : row.source;
}

/** What a row is called in messages and for screen readers: "#12 Sam Carter", "#12", or "row 3". */
export function rowLabel(row: Pick<ReviewRow, 'name' | 'number'>, index: number): string {
  const clean = cleanDraft({ name: row.name, number: row.number });
  if (clean.name) return playerLine(clean);
  if (clean.number) return `#${clean.number}`;
  return `row ${index + 1}`;
}
