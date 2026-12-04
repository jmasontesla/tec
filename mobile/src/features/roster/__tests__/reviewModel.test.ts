import { parseRosterText, type RosterParseResult } from '@/domain/rosterParser';
import type { PlayerDraft } from '@/domain/types';

import {
  indexTeam,
  initReview,
  numbersSnapshot,
  reviewReducer,
  reviewStatuses,
  rowFromSkippedText,
  rowLabel,
  rowReasons,
  sourceWorthShowing,
  summarizeReview,
  type ReviewAction,
  type ReviewState,
} from '../reviewModel';

const NO_TEAM = indexTeam([]);

function start(text: string): ReviewState {
  return initReview(parseRosterText(text));
}

function apply(state: ReviewState, ...actions: ReviewAction[]): ReviewState {
  return actions.reduce(reviewReducer, state);
}

/** The warnings of every row, in list order. */
function reasons(state: ReviewState, team: readonly PlayerDraft[] = [], numbersInDoubt = false): string[][] {
  const statuses = reviewStatuses(state.rows, indexTeam(team), numbersInDoubt);
  return state.rows.map((row, index) => rowReasons(row, statuses[index]));
}

function summary(state: ReviewState, team: readonly PlayerDraft[] = []) {
  return summarizeReview(state.rows, reviewStatuses(state.rows, indexTeam(team)));
}

describe('initReview', () => {
  test('turns what the reader found into rows and left-out lines', () => {
    const state = start('TIGERS 2026 ROSTER\nCoach: Dana Whitfield\n12 Sam Carter\n7 Riley Nguyen');
    expect(state.rows.map((row) => `${row.number} ${row.name}`)).toEqual(['12 Sam Carter', '7 Riley Nguyen']);
    expect(state.rows.map((row) => row.id)).toEqual(['r0', 'r1']);
    expect(state.skipped.map((line) => line.text)).toEqual(['TIGERS 2026 ROSTER', 'Coach: Dana Whitfield']);
    expect(state.offerRemoveNumbers).toBe(false);
    expect(state.focusRowId).toBeNull();
  });

  test('flags a row without a number when the rest of the list has numbers', () => {
    const state = start('12 Sam Carter\n7 Riley Nguyen\nJordan Lee');
    expect(state.rows.map((row) => row.unsure)).toEqual([false, false, true]);
    expect(reasons(state)).toEqual([[], [], ['Check this row']]);
  });

  test('does not flag every row of a list of names only', () => {
    const state = start('Sam Carter\nNguyen, Riley\nJordan Lee\nPele');
    expect(state.rows.map((row) => row.name)).toEqual(['Sam Carter', 'Riley Nguyen', 'Jordan Lee', 'Pele']);
    expect(state.rows.some((row) => row.unsure)).toBe(false);
    expect(summary(state)).toMatchObject({ flagged: 0, needName: 0 });
    expect(summary(state).drafts).toHaveLength(4);
  });

  test('still flags a numberless row that had something else on its line', () => {
    // "123" is not a jersey number, so the reader dropped it - the coach should see that.
    const state = start('Sam Carter\n123 John Smith');
    expect(state.rows.map((row) => row.unsure)).toEqual([false, true]);
    expect(sourceWorthShowing(state.rows[1])).toBe('123 John Smith');
  });

  test('offers to remove numbers that look like list numbering', () => {
    const state = start('1 Sam Carter\n2 Riley Nguyen\n3 Jordan Lee\n4 Morgan Diaz\n5 Chris Okafor');
    expect(state.offerRemoveNumbers).toBe(true);
  });

  test('tidies names and numbers the way they will be saved', () => {
    const found: RosterParseResult = {
      players: [{ number: ' 7 ', name: '  Riley   Nguyen ', confidence: 'high', source: '' }],
      skipped: ['', '  Coach: Pat  '],
      numbersLookSequential: false,
    };
    const state = initReview(found);
    expect(state.rows[0]).toMatchObject({ number: '7', name: 'Riley Nguyen' });
    expect(state.skipped).toEqual([{ id: 's0', text: 'Coach: Pat' }]);
  });
});

describe('reviewReducer', () => {
  const base = start('12 Sam Carter\n7 Riley Nguyen\nJordan Lee');

  test('an edit replaces only the edited row and clears its "check this row" mark', () => {
    const next = apply(base, { type: 'setNumber', id: 'r2', value: '23' });
    expect(next.rows[2]).toMatchObject({ number: '23', name: 'Jordan Lee', unsure: false });
    // Untouched rows keep their identity, so their components can skip re-rendering.
    expect(next.rows[0]).toBe(base.rows[0]);
    expect(next.rows[1]).toBe(base.rows[1]);
    expect(next.rows[2]).not.toBe(base.rows[2]);
  });

  test('remove and insert (undo) put the row back where it was', () => {
    const removed = apply(base, { type: 'remove', id: 'r1' });
    expect(removed.rows.map((row) => row.id)).toEqual(['r0', 'r2']);
    const restored = apply(removed, { type: 'insert', row: base.rows[1], index: 1 });
    expect(restored.rows.map((row) => row.id)).toEqual(['r0', 'r1', 'r2']);
    // A second undo of the same row changes nothing.
    expect(apply(restored, { type: 'insert', row: base.rows[1], index: 0 })).toBe(restored);
  });

  test('insert copes with a position that no longer exists', () => {
    const emptied = apply(base, { type: 'remove', id: 'r0' }, { type: 'remove', id: 'r1' }, { type: 'remove', id: 'r2' });
    const restored = apply(emptied, { type: 'insert', row: base.rows[2], index: 2 });
    expect(restored.rows.map((row) => row.id)).toEqual(['r2']);
  });

  test('a new row gets an id that was never used and asks for the cursor', () => {
    const removed = apply(base, { type: 'remove', id: 'r2' });
    const added = apply(removed, { type: 'addBlank' });
    expect(added.rows.map((row) => row.id)).toEqual(['r0', 'r1', 'r3']);
    expect(added.focusRowId).toBe('r3');
    // Removing it (and undoing) must not pull the cursor back.
    expect(apply(added, { type: 'remove', id: 'r3' }).focusRowId).toBeNull();
  });

  test('a left-out line becomes a row and leaves the left-out list', () => {
    const state = start('Coach: Dana Whitfield\n12 Sam Carter');
    const next = apply(state, { type: 'addSkipped', id: 's0' });
    expect(next.skipped).toEqual([]);
    expect(next.rows[1]).toMatchObject({ number: '', name: 'Dana Whitfield', unsure: false });
    expect(next.focusRowId).toBe(next.rows[1].id);
    expect(apply(next, { type: 'addSkipped', id: 'nope' })).toBe(next);
  });

  test('remove numbers, then undo, restores every number', () => {
    const state = start('1 Sam Carter\n2 Riley Nguyen\n3 Jordan Lee\n4 Morgan Diaz\n5 Chris Okafor');
    const numbers = numbersSnapshot(state.rows);
    const removed = apply(state, { type: 'removeNumbers' });
    expect(removed.rows.every((row) => row.number === '')).toBe(true);
    expect(removed.offerRemoveNumbers).toBe(false);
    const restored = apply(removed, { type: 'restoreNumbers', numbers });
    expect(restored.rows.map((row) => row.number)).toEqual(['1', '2', '3', '4', '5']);
    expect(restored.offerRemoveNumbers).toBe(true);
    expect(apply(restored, { type: 'keepNumbers' }).offerRemoveNumbers).toBe(false);
  });
});

describe('rowFromSkippedText', () => {
  test.each([
    ['14 - Max Power', { number: '14', name: 'Max Power' }],
    ['#9) lee, jordan', { number: '9', name: 'Jordan Lee' }],
    ['Assistant coach: Pat Lin', { number: '', name: 'Pat Lin' }],
    ['WESTSIDE WILDCATS', { number: '', name: 'Westside Wildcats' }],
  ])('%s', (text, expected) => {
    expect(rowFromSkippedText(text)).toEqual(expected);
  });
});

describe('warnings', () => {
  const team: PlayerDraft[] = [
    { number: '10', name: 'Sam Carter' },
    { number: '7', name: 'Jordan Lee' },
    { number: '', name: 'Walk On' },
  ];

  test('a number without a name is not saved and says why', () => {
    const state = start('12 Sam Carter\n99');
    expect(reasons(state)).toEqual([[], ['Needs a name']]);
    const result = summary(state);
    expect(result.drafts).toEqual([{ number: '12', name: 'Sam Carter' }]);
    expect(result).toMatchObject({ needName: 1, flagged: 1, onTeam: 0 });
  });

  test('a number used twice is flagged on both rows, until one changes', () => {
    const state = start('15 Chris Okafor\n15 Dakota Reyes\n4 Morgan Diaz');
    expect(reasons(state)).toEqual([['Number used twice'], ['Number used twice'], []]);
    const fixed = apply(state, { type: 'setNumber', id: 'r1', value: '21' });
    expect(reasons(fixed)).toEqual([[], [], []]);
  });

  test('a blank row is ignored everywhere', () => {
    const state = apply(start('12 Sam Carter'), { type: 'addBlank' });
    const statuses = reviewStatuses(state.rows, NO_TEAM);
    expect(statuses[1]).toMatchObject({ blank: true, needsName: false, willSave: false });
    expect(summarizeReview(state.rows, statuses)).toMatchObject({ needName: 0, flagged: 0 });
    expect(summarizeReview(state.rows, statuses).drafts).toHaveLength(1);
  });

  test('a player already on the team is left out unless the coach includes them', () => {
    const state = start('10 sam  CARTER\n33 Noah Patel');
    const statuses = reviewStatuses(state.rows, indexTeam(team));
    expect(statuses[0]).toMatchObject({ onTeam: true, willSave: false, clash: null });
    expect(rowReasons(state.rows[0], statuses[0])).toEqual([]);
    expect(summary(state, team)).toMatchObject({ onTeam: 1, flagged: 0 });
    expect(summary(state, team).drafts).toEqual([{ number: '33', name: 'Noah Patel' }]);

    const included = apply(state, { type: 'setInclude', id: 'r0', value: true });
    expect(summary(included, team)).toMatchObject({ onTeam: 0 });
    expect(summary(included, team).drafts).toHaveLength(2);
  });

  test('a near miss with somebody on the team is pointed out', () => {
    const state = start('12 Sam Carter\n7 Riley Nguyen\n44 Walk On\n33 Noah Patel');
    expect(reasons(state, team)).toEqual([
      ['Same name as #10 on the team'],
      ['Same number as Jordan Lee on the team'],
      ['Same name as a player on the team'],
      [],
    ]);
  });

  test('matching numbers mean nothing while the numbers look like list numbering', () => {
    const state = start('7 Riley Nguyen\n33 Noah Patel');
    expect(reasons(state, team, true)).toEqual([[], []]);
  });

  test('a left-out duplicate does not count towards "number used twice"', () => {
    const state = start('10 Sam Carter\n10 Noah Patel');
    // #10 Sam Carter is on the team and left out, so #10 is used once in what will be added.
    expect(reasons(state, team)).toEqual([[], ['Same number as Sam Carter on the team']]);
  });
});

describe('sourceWorthShowing', () => {
  const row = { id: 'r0', number: '12', name: 'John Smith', unsure: true, source: '', includeAnyway: false };

  test('shows the original text only when it adds something', () => {
    expect(sourceWorthShowing({ ...row, source: 'SM1TH, J0HN l2' })).toBe('SM1TH, J0HN l2');
    expect(sourceWorthShowing({ ...row, source: '#12 - John Smith' })).toBeNull();
    expect(sourceWorthShowing({ ...row, source: 'john smith 12' })).toBeNull();
    expect(sourceWorthShowing({ ...row, source: '' })).toBeNull();
    expect(sourceWorthShowing({ ...row, unsure: false, source: 'SM1TH, J0HN l2' })).toBeNull();
  });
});

describe('rowLabel', () => {
  test('names a row for messages and screen readers', () => {
    expect(rowLabel({ number: '12', name: 'Sam Carter' }, 0)).toBe('#12 Sam Carter');
    expect(rowLabel({ number: '', name: 'Sam Carter' }, 0)).toBe('Sam Carter');
    expect(rowLabel({ number: '12', name: '' }, 0)).toBe('#12');
    expect(rowLabel({ number: '', name: '  ' }, 2)).toBe('row 3');
  });
});
