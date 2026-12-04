import type { GameSummary } from '@/domain/types';

import {
  attempt,
  errorMessage,
  fieldHint,
  joinNames,
  lineupNameIdeas,
  liveFirst,
  playerLabel,
  playersWearing,
  sharedNumbers,
} from '../roster';

describe('roster helpers', () => {
  const roster = [
    { id: 'a', number: '12', name: 'Sam Carter' },
    { id: 'b', number: '7', name: 'Jordan Lee' },
    { id: 'c', number: '12', name: 'Riley Nguyen' },
    { id: 'd', number: '', name: 'No Number' },
    { id: 'e', number: '', name: 'Also None' },
    { id: 'f', number: '7a', name: 'Kai' },
    { id: 'g', number: '7A', name: 'Lee' },
    { id: 'h', number: '0', name: 'Zero' },
    { id: 'i', number: '00', name: 'Double Zero' },
  ];

  test('sharedNumbers lists numbers worn twice, ignoring blanks, in jersey order', () => {
    expect(sharedNumbers(roster)).toEqual(['12', '7A']);
    expect(sharedNumbers(roster.slice(0, 2))).toEqual([]);
  });

  test('playersWearing finds the others with the same number', () => {
    expect(playersWearing(roster, '12').map((p) => p.id)).toEqual(['a', 'c']);
    expect(playersWearing(roster, '12', 'a').map((p) => p.id)).toEqual(['c']);
    expect(playersWearing(roster, '')).toEqual([]);
    // "0" and "00" are different shirts
    expect(playersWearing(roster, '0', 'h')).toEqual([]);
  });

  test('names and labels', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Ann'])).toBe('Ann');
    expect(joinNames(['Ann', 'Bo'])).toBe('Ann and Bo');
    expect(joinNames(['Ann', 'Bo', 'Cy'])).toBe('Ann, Bo and Cy');
    expect(playerLabel({ number: '12', name: 'Sam Carter' })).toBe('#12 Sam Carter');
    expect(playerLabel({ number: '', name: 'Sam Carter' })).toBe('Sam Carter');
  });

  test('liveFirst keeps newest-first order inside each group', () => {
    const game = (id: string, status: 'live' | 'final') => ({ id, status }) as GameSummary;
    const ordered = liveFirst([game('new', 'final'), game('live', 'live'), game('old', 'final')]);
    expect(ordered.map((g) => g.id)).toEqual(['live', 'new', 'old']);
  });

  test('lineup name ideas depend on the sport and skip names already used', () => {
    expect(lineupNameIdeas('football', [])).toEqual(['Offense', 'Defense', 'Special teams']);
    expect(lineupNameIdeas('flag-football', ['offense ', 'Defense'])).toEqual(['Special teams']);
    expect(lineupNameIdeas('soccer', [])).toEqual(['Starters', 'Second group']);
  });

  test('fieldHint compares the lineup with the field size', () => {
    expect(fieldHint(5, null)).toBeNull();
    expect(fieldHint(11, 11)?.tone).toBe('success');
    expect(fieldHint(13, 11)).toEqual({ text: 'Your field holds 11. That is 2 too many.', tone: 'warning' });
    expect(fieldHint(8, 11)).toEqual({ text: 'Your field holds 11. Pick 3 more to fill it.', tone: 'neutral' });
  });

  test('attempt turns a thrown error into a message', async () => {
    await expect(attempt(async () => 5)).resolves.toEqual({ ok: true, value: 5 });
    await expect(
      attempt(async () => {
        throw new Error('A team needs a name.');
      })
    ).resolves.toEqual({ ok: false, message: 'A team needs a name.' });
    expect(errorMessage('boom')).toBe('Something went wrong. Please try again.');
  });
});
