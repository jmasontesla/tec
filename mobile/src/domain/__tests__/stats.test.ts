import {
  MAX_EXTRA_PERIODS,
  byName,
  byNumber,
  capitalize,
  compareJersey,
  compareName,
  formatCount,
  gameTotals,
  isEligible,
  periodLabel,
  progressFor,
  shortPeriodLabel,
  sortGamePlayers,
  totalFor,
} from '../stats';
import type { GamePlayer } from '../types';

function gp(partial: Partial<GamePlayer> = {}): GamePlayer {
  return {
    gameId: 'g',
    playerId: partial.name ?? 'p',
    name: 'Player',
    number: '',
    status: 'active',
    statusNote: '',
    onField: false,
    adjustment: 0,
    counted: 0,
    ...partial,
  };
}

describe('totalFor', () => {
  it('adds the manual adjustment to the counted plays', () => {
    expect(totalFor({ counted: 0, adjustment: 0 })).toBe(0);
    expect(totalFor({ counted: 4, adjustment: 0 })).toBe(4);
    expect(totalFor({ counted: 4, adjustment: 3 })).toBe(7);
    expect(totalFor({ counted: 4, adjustment: -3 })).toBe(1);
    expect(totalFor({ counted: 0, adjustment: 5 })).toBe(5);
  });

  it('never goes below zero, even with an oversized negative adjustment', () => {
    expect(totalFor({ counted: 2, adjustment: -2 })).toBe(0);
    expect(totalFor({ counted: 1, adjustment: -2 })).toBe(0);
    expect(totalFor({ counted: 0, adjustment: -100 })).toBe(0);
    // and the zero is a plain zero, not "-0"
    expect(Object.is(totalFor({ counted: 0, adjustment: -0 }), 0)).toBe(true);
  });
});

describe('isEligible', () => {
  it('only counts active players against the minimum', () => {
    expect(isEligible('active')).toBe(true);
    expect(isEligible('absent')).toBe(false);
    expect(isEligible('exempt')).toBe(false);
  });
});

describe('progressFor', () => {
  it('walks from short through close to met', () => {
    expect(progressFor(gp({ counted: 0 }), 3)).toEqual({ total: 0, remaining: 3, fraction: 0, standing: 'short' });
    expect(progressFor(gp({ counted: 1 }), 3)).toMatchObject({ total: 1, remaining: 2, standing: 'short' });
    expect(progressFor(gp({ counted: 2 }), 3)).toMatchObject({ total: 2, remaining: 1, standing: 'close' });
    expect(progressFor(gp({ counted: 3 }), 3)).toEqual({ total: 3, remaining: 0, fraction: 1, standing: 'met' });
  });

  it('treats exactly two thirds as close for every multiple', () => {
    for (let k = 1; k <= 300; k++) {
      expect(progressFor(gp({ counted: 2 * k }), 3 * k).standing).toBe('close');
      expect(progressFor(gp({ counted: 2 * k - 1 }), 3 * k).standing).toBe('short');
    }
  });

  it('caps progress at 100% when a player is over the minimum', () => {
    expect(progressFor(gp({ counted: 9 }), 3)).toEqual({ total: 9, remaining: 0, fraction: 1, standing: 'met' });
    expect(progressFor(gp({ counted: 3, adjustment: 40 }), 3).fraction).toBe(1);
  });

  it('uses the adjusted total', () => {
    expect(progressFor(gp({ counted: 1, adjustment: 2 }), 3).standing).toBe('met');
    expect(progressFor(gp({ counted: 3, adjustment: -1 }), 3)).toMatchObject({
      total: 2,
      remaining: 1,
      standing: 'close',
    });
    // an adjustment bigger than the count cannot produce a negative total or owe more than the minimum
    expect(progressFor(gp({ counted: 1, adjustment: -5 }), 3)).toEqual({
      total: 0,
      remaining: 3,
      fraction: 0,
      standing: 'short',
    });
  });

  it('counts everyone as met when the minimum is zero (or nonsense)', () => {
    expect(progressFor(gp({ counted: 0 }), 0)).toEqual({ total: 0, remaining: 0, fraction: 1, standing: 'met' });
    expect(progressFor(gp({ counted: 0, adjustment: -3 }), 0)).toEqual({
      total: 0,
      remaining: 0,
      fraction: 1,
      standing: 'met',
    });
    expect(progressFor(gp({ counted: 5 }), 0).standing).toBe('met');
    expect(progressFor(gp({ counted: 0 }), -4)).toEqual({ total: 0, remaining: 0, fraction: 1, standing: 'met' });
  });

  it('never asks anything of absent or exempt players', () => {
    for (const status of ['absent', 'exempt'] as const) {
      expect(progressFor(gp({ status, counted: 0 }), 3)).toEqual({
        total: 0,
        remaining: 0,
        fraction: 0,
        standing: 'excused',
      });
      expect(progressFor(gp({ status, counted: 1 }), 4)).toEqual({
        total: 1,
        remaining: 0,
        fraction: 0.25,
        standing: 'excused',
      });
      // over the minimum is still "excused", with the bar full but never overflowing
      expect(progressFor(gp({ status, counted: 10 }), 4)).toEqual({
        total: 10,
        remaining: 0,
        fraction: 1,
        standing: 'excused',
      });
      // no division by zero when there is no minimum
      expect(progressFor(gp({ status, counted: 0 }), 0)).toEqual({
        total: 0,
        remaining: 0,
        fraction: 1,
        standing: 'excused',
      });
    }
  });

  it('always reports a finite fraction between 0 and 1 and a non-negative remainder', () => {
    for (const status of ['active', 'absent', 'exempt'] as const) {
      for (const minPlays of [-1, 0, 1, 2, 3, 7, 999]) {
        for (const counted of [0, 1, 2, 3, 50]) {
          for (const adjustment of [-60, -1, 0, 1, 60]) {
            const p = progressFor(gp({ status, counted, adjustment }), minPlays);
            expect(Number.isFinite(p.fraction)).toBe(true);
            expect(p.fraction).toBeGreaterThanOrEqual(0);
            expect(p.fraction).toBeLessThanOrEqual(1);
            expect(p.remaining).toBeGreaterThanOrEqual(0);
            expect(p.total).toBeGreaterThanOrEqual(0);
            if (p.standing === 'met' || p.standing === 'excused') expect(p.remaining).toBe(0);
            else expect(p.remaining).toBe(minPlays - p.total);
          }
        }
      }
    }
  });
});

describe('gameTotals', () => {
  it('is all zeros for an empty game and never claims "all met"', () => {
    expect(gameTotals([], 3)).toEqual({
      eligible: 0,
      met: 0,
      short: 0,
      absent: 0,
      exempt: 0,
      onField: 0,
      playsOwed: 0,
      allMet: false,
    });
    expect(gameTotals([], 0).allMet).toBe(false);
  });

  it('splits players into eligible, absent and exempt and adds up what is owed', () => {
    const players = [
      gp({ name: 'met', counted: 3, onField: true }),
      gp({ name: 'over', counted: 2, adjustment: 4 }),
      gp({ name: 'close', counted: 2, onField: true }),
      gp({ name: 'short', counted: 0 }),
      gp({ name: 'debt', counted: 1, adjustment: -5 }),
      gp({ name: 'exempt', status: 'exempt', counted: 1, onField: true }),
      gp({ name: 'absent', status: 'absent' }),
    ];
    expect(gameTotals(players, 3)).toEqual({
      eligible: 5,
      met: 2,
      short: 3,
      absent: 1,
      exempt: 1,
      onField: 3,
      playsOwed: 1 + 3 + 3,
      allMet: false,
    });
  });

  it('reports all met only when every eligible player is there', () => {
    const players = [gp({ counted: 3 }), gp({ counted: 2, adjustment: 1 }), gp({ status: 'exempt' })];
    expect(gameTotals(players, 3)).toMatchObject({ eligible: 2, met: 2, short: 0, playsOwed: 0, allMet: true });
    expect(gameTotals(players, 4)).toMatchObject({ eligible: 2, met: 0, short: 2, playsOwed: 2, allMet: false });
  });

  it('is not "all met" when nobody is eligible', () => {
    const players = [gp({ status: 'absent', counted: 9 }), gp({ status: 'exempt', counted: 9 })];
    expect(gameTotals(players, 3)).toMatchObject({ eligible: 0, met: 0, short: 0, allMet: false, absent: 1, exempt: 1 });
  });

  it('with a minimum of zero everybody eligible has met it and nothing is owed', () => {
    const players = [gp({ counted: 0 }), gp({ counted: 0, adjustment: -2 }), gp({ status: 'absent' })];
    expect(gameTotals(players, 0)).toMatchObject({ eligible: 2, met: 2, short: 0, playsOwed: 0, allMet: true });
  });

  it('does not count an absent player as on the field even if the flag is stuck on', () => {
    const players = [gp({ status: 'absent', onField: true }), gp({ status: 'exempt', onField: true }), gp({ onField: true })];
    expect(gameTotals(players, 1).onField).toBe(2);
  });

  it('agrees with progressFor for every player', () => {
    const players: GamePlayer[] = [];
    for (const status of ['active', 'absent', 'exempt'] as const) {
      for (const counted of [0, 1, 2, 3, 4]) {
        for (const adjustment of [-2, 0, 2]) players.push(gp({ status, counted, adjustment }));
      }
    }
    for (const min of [0, 1, 3, 5]) {
      const totals = gameTotals(players, min);
      const active = players.filter((p) => p.status === 'active');
      expect(totals.eligible).toBe(active.length);
      expect(totals.met).toBe(active.filter((p) => progressFor(p, min).standing === 'met').length);
      expect(totals.playsOwed).toBe(active.reduce((sum, p) => sum + progressFor(p, min).remaining, 0));
      expect(totals.short + totals.met).toBe(totals.eligible);
    }
  });
});

describe('compareJersey', () => {
  const sorted = (list: string[]) => [...list].sort(compareJersey);

  it('orders numbers numerically, then letters, then blanks', () => {
    expect(sorted(['', '7A', '10', '2', '00', '0'])).toEqual(['0', '00', '2', '10', '7A', '']);
    expect(sorted(['33', '4', '100', '21', '3'])).toEqual(['3', '4', '21', '33', '100']);
  });

  it('puts "0" before "00" and "7" before "07" before "007"', () => {
    expect(compareJersey('0', '00')).toBeLessThan(0);
    expect(compareJersey('00', '0')).toBeGreaterThan(0);
    expect(compareJersey('7', '07')).toBeLessThan(0);
    expect(compareJersey('07', '7')).toBeGreaterThan(0);
    expect(sorted(['007', '7', '07'])).toEqual(['7', '07', '007']);
    // leading zeros never beat a genuinely smaller number
    expect(sorted(['07', '6', '8', '007', '10'])).toEqual(['6', '07', '007', '8', '10']);
    expect(sorted(['1', '00', '0', '01'])).toEqual(['0', '00', '1', '01']);
  });

  it('treats identical numbers as equal, ignoring surrounding spaces', () => {
    expect(compareJersey('12', '12')).toBe(0);
    expect(compareJersey(' 12', '12 ')).toBe(0);
    expect(compareJersey('', '')).toBe(0);
    expect(compareJersey('  ', '')).toBe(0);
    expect(compareJersey('7A', '7A')).toBe(0);
  });

  it('puts blanks last whatever they are compared with', () => {
    expect(compareJersey('', '0')).toBeGreaterThan(0);
    expect(compareJersey('0', '')).toBeLessThan(0);
    expect(compareJersey('', 'ZZ')).toBeGreaterThan(0);
    expect(compareJersey('ZZ', '   ')).toBeLessThan(0);
    expect(sorted(['', '5', ' ', 'A'])).toEqual(['5', 'A', '', ' ']);
  });

  it('puts every non-numeric number after the numeric ones and orders them naturally', () => {
    expect(compareJersey('7A', '99')).toBeGreaterThan(0);
    expect(compareJersey('99', '7A')).toBeLessThan(0);
    expect(compareJersey('A1', '0')).toBeGreaterThan(0);
    expect(sorted(['B2', '10A', 'A1', '7A', '7B'])).toEqual(['7A', '7B', '10A', 'A1', 'B2']);
    expect(sorted(['GK', '1', 'C', '#4'])[0]).toBe('1');
    // case does not matter
    expect(compareJersey('7a', '7A')).toBe(0);
    expect(compareJersey('gk', 'GK')).toBe(0);
  });

  it('does not mistake signs, decimals or other scripts for numbers', () => {
    for (const odd of ['-1', '+1', '1.5', '1e3', '٣', '½', '1 2']) {
      expect(compareJersey(odd, '999')).toBeGreaterThan(0);
      expect(compareJersey('999', odd)).toBeLessThan(0);
    }
  });

  it('is a consistent ordering (antisymmetric and transitive)', () => {
    const pool = ['', ' ', '0', '00', '000', '1', '01', '2', '7', '07', '007', '10', '99', '100', '7A', '7a', '10A', 'A', 'B1', 'GK', '#4', '-1'];
    const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);
    for (const a of pool) {
      expect(compareJersey(a, a)).toBe(0);
      for (const b of pool) {
        expect(sign(compareJersey(a, b)) + sign(compareJersey(b, a))).toBe(0);
        for (const c of pool) {
          if (compareJersey(a, b) <= 0 && compareJersey(b, c) <= 0) {
            expect(compareJersey(a, c)).toBeLessThanOrEqual(0);
          }
        }
      }
    }
  });

  it('gives the same order however the input was shuffled', () => {
    const expected = ['0', '00', '2', '7', '07', '10', '33', '7A', 'GK', ''];
    const shuffles = [
      ['', 'GK', '7A', '33', '10', '07', '7', '2', '00', '0'],
      ['07', '', '0', '33', 'GK', '2', '7A', '00', '10', '7'],
      ['10', '7', '00', '7A', '', '0', '2', 'GK', '07', '33'],
    ];
    for (const s of shuffles) expect(sorted(s)).toEqual(expected);
  });
});

describe('compareName / byNumber / byName', () => {
  it('compares names without regard to case or accents', () => {
    expect(compareName('ava', 'Ben')).toBeLessThan(0);
    expect(compareName('Zed', 'ava')).toBeGreaterThan(0);
    expect(compareName('ava', 'AVA')).toBe(0);
    expect(compareName('Zoë', 'Zoe')).toBe(0);
    expect(['émile', 'Zack', 'eve', 'Émilie'].sort(compareName)).toEqual(['émile', 'Émilie', 'eve', 'Zack']);
  });

  it('byNumber sorts by jersey first and falls back to the name', () => {
    const list = [
      { number: '10', name: 'Zed' },
      { number: '', name: 'Aaron' },
      { number: '2', name: 'Mia' },
      { number: '10', name: 'ava' },
      { number: '00', name: 'Kit' },
      { number: '', name: 'aaron b' },
      { number: '7A', name: 'Lee' },
      { number: '0', name: 'Jo' },
    ];
    expect(list.sort(byNumber).map((p) => `${p.number}:${p.name}`)).toEqual([
      '0:Jo',
      '00:Kit',
      '2:Mia',
      '10:ava',
      '10:Zed',
      '7A:Lee',
      ':Aaron',
      ':aaron b',
    ]);
  });

  it('byName sorts by name first and falls back to the jersey', () => {
    const list = [
      { number: '10', name: 'Sam' },
      { number: '2', name: 'sam' },
      { number: '', name: 'Sam' },
      { number: '5', name: 'Ava' },
      { number: '00', name: 'SAM' },
    ];
    expect(list.sort(byName).map((p) => `${p.name}:${p.number}`)).toEqual(['Ava:5', 'SAM:00', 'sam:2', 'Sam:10', 'Sam:']);
  });

  it('returns 0 only for players that are indistinguishable', () => {
    expect(byNumber({ number: '4', name: 'Al' }, { number: '4', name: 'al' })).toBe(0);
    expect(byName({ number: '4', name: 'Al' }, { number: ' 4 ', name: 'AL' })).toBe(0);
    expect(byNumber({ number: '4', name: 'Al' }, { number: '04', name: 'Al' })).not.toBe(0);
  });
});

describe('sortGamePlayers', () => {
  const players = [
    gp({ name: 'Dee', number: '7', counted: 3 }),
    gp({ name: 'ava', number: '10', counted: 0 }),
    gp({ name: 'Ben', number: '2', counted: 2 }),
    gp({ name: 'Cal', number: '', counted: 5 }),
    gp({ name: 'Eli', number: '00', counted: 1, status: 'exempt' }),
    gp({ name: 'Fay', number: '1', counted: 0, status: 'absent' }),
    gp({ name: 'Gus', number: '33', counted: 0, adjustment: 1 }),
  ];
  const names = (list: GamePlayer[]) => list.map((p) => p.name);

  it('sorts by jersey number', () => {
    expect(names(sortGamePlayers(players, 'number', 3))).toEqual(['Eli', 'Fay', 'Ben', 'Dee', 'ava', 'Gus', 'Cal']);
  });

  it('sorts by name, ignoring case', () => {
    expect(names(sortGamePlayers(players, 'name', 3))).toEqual(['ava', 'Ben', 'Cal', 'Dee', 'Eli', 'Fay', 'Gus']);
  });

  it('"needs" puts the players furthest from the minimum first, then excused, then absent', () => {
    expect(names(sortGamePlayers(players, 'needs', 3))).toEqual([
      'ava', // needs 3
      'Gus', // needs 2
      'Ben', // needs 1
      'Dee', // met with 3
      'Cal', // met with 5
      'Eli', // exempt
      'Fay', // absent
    ]);
  });

  it('"needs" breaks ties by jersey number and uses adjusted totals', () => {
    const tied = [
      gp({ name: 'c', number: '30', counted: 1 }),
      gp({ name: 'a', number: '4', counted: 0, adjustment: 1 }),
      gp({ name: 'b', number: '12', counted: 2, adjustment: -1 }),
      gp({ name: 'x', number: '1', status: 'exempt', counted: 2 }),
      gp({ name: 'y', number: '9', status: 'exempt', counted: 0 }),
      gp({ name: 'z', number: '3', status: 'absent', counted: 4 }),
      gp({ name: 'w', number: '8', status: 'absent', counted: 0 }),
    ];
    expect(names(sortGamePlayers(tied, 'needs', 3))).toEqual(['a', 'b', 'c', 'y', 'x', 'w', 'z']);
  });

  it('"needs" with no minimum falls back to fewest plays first', () => {
    const list = [gp({ name: 'two', number: '1', counted: 2 }), gp({ name: 'none', number: '9', counted: 0 })];
    expect(names(sortGamePlayers(list, 'needs', 0))).toEqual(['none', 'two']);
  });

  it('returns a new array and leaves the input alone', () => {
    const input = [...players];
    const frozen = Object.freeze([...players]);
    for (const mode of ['number', 'name', 'needs'] as const) {
      const out = sortGamePlayers(frozen, mode, 3);
      expect(out).not.toBe(frozen);
      expect(out).toHaveLength(players.length);
      expect(new Set(out)).toEqual(new Set(players));
    }
    expect(frozen).toEqual(input);
    expect(sortGamePlayers([], 'needs', 3)).toEqual([]);
  });
});

describe('formatCount', () => {
  it('uses the singular only for exactly one', () => {
    expect(formatCount(0, 'play', 'plays')).toBe('0 plays');
    expect(formatCount(1, 'play', 'plays')).toBe('1 play');
    expect(formatCount(2, 'play', 'plays')).toBe('2 plays');
    expect(formatCount(11, 'inning', 'innings')).toBe('11 innings');
    expect(formatCount(-1, 'play', 'plays')).toBe('-1 plays');
    expect(formatCount(1, 'at-bat', 'at-bats')).toBe('1 at-bat');
  });
});

describe('capitalize', () => {
  it('upper-cases the first letter only', () => {
    expect(capitalize('plays')).toBe('Plays');
    expect(capitalize('Plays')).toBe('Plays');
    expect(capitalize('at-bats')).toBe('At-bats');
    expect(capitalize('a')).toBe('A');
    expect(capitalize('élan vital')).toBe('Élan vital');
  });

  it('leaves empty strings, digits and emoji alone', () => {
    expect(capitalize('')).toBe('');
    expect(capitalize('1st down')).toBe('1st down');
    expect(capitalize(' plays')).toBe(' plays');
    expect(capitalize('🏈 snaps')).toBe('🏈 snaps');
  });
});

describe('shortPeriodLabel', () => {
  it('abbreviates the common segment names', () => {
    expect(shortPeriodLabel('Quarter', 3)).toBe('Q3');
    expect(shortPeriodLabel('Half', 2)).toBe('H2');
    expect(shortPeriodLabel('Inning', 3)).toBe('Inn 3');
    expect(shortPeriodLabel('Set', 2)).toBe('Set 2');
    expect(shortPeriodLabel('Period', 1)).toBe('P1');
  });

  it('is forgiving about case, spacing and plurals', () => {
    expect(shortPeriodLabel('  quarter ', 1)).toBe('Q1');
    expect(shortPeriodLabel('QUARTERS', 4)).toBe('Q4');
    expect(shortPeriodLabel('innings', 6)).toBe('Inn 6');
    expect(shortPeriodLabel('halves', 2, 2)).toBe('H2');
  });

  it('falls back to the first letter, or "P" when there is no name', () => {
    expect(shortPeriodLabel('Chukker', 4)).toBe('C4');
    expect(shortPeriodLabel('  end', 2)).toBe('E2');
    expect(shortPeriodLabel('', 2)).toBe('P2');
    expect(shortPeriodLabel('   ', 2)).toBe('P2');
    expect(shortPeriodLabel('Game', 2, 3)).toBe('G2');
  });

  it('never cuts an emoji in half', () => {
    expect(shortPeriodLabel('🏈 Drive', 2)).toBe('🏈2');
  });

  it('labels segments past regulation as overtime', () => {
    expect(shortPeriodLabel('Quarter', 4, 4)).toBe('Q4');
    expect(shortPeriodLabel('Quarter', 5, 4)).toBe('OT');
    expect(shortPeriodLabel('Quarter', 6, 4)).toBe('OT2');
    expect(shortPeriodLabel('Half', 3, 2)).toBe('OT');
    expect(shortPeriodLabel('Period', 3 + MAX_EXTRA_PERIODS, 3)).toBe(`OT${MAX_EXTRA_PERIODS}`);
    expect(shortPeriodLabel('Chukker', 7, 6)).toBe('OT');
    expect(shortPeriodLabel('', 2, 1)).toBe('OT');
  });

  it('keeps numbering innings, sets and games past regulation', () => {
    expect(shortPeriodLabel('Inning', 7, 6)).toBe('Inn 7');
    expect(shortPeriodLabel('inning', 12, 6)).toBe('Inn 12');
    expect(shortPeriodLabel('Set', 4, 3)).toBe('Set 4');
    expect(shortPeriodLabel(' Sets ', 5, 3)).toBe('Set 5');
    expect(shortPeriodLabel('Game', 4, 3)).toBe('G4');
  });

  it('never says overtime when the regulation length is unknown', () => {
    expect(shortPeriodLabel('Quarter', 9)).toBe('Q9');
    expect(shortPeriodLabel('Quarter', 9, undefined)).toBe('Q9');
  });
});

describe('periodLabel', () => {
  it('spells the segment out', () => {
    expect(periodLabel('Quarter', 3)).toBe('Quarter 3');
    expect(periodLabel('Quarter', 3, 4)).toBe('Quarter 3');
    expect(periodLabel('Quarter', 4, 4)).toBe('Quarter 4');
    expect(periodLabel('  Inning ', 5, 6)).toBe('Inning 5');
    expect(periodLabel('', 2)).toBe('Period 2');
    expect(periodLabel('   ', 2, 4)).toBe('Period 2');
  });

  it('says Overtime past regulation, numbering from the second one', () => {
    expect(periodLabel('Quarter', 5, 4)).toBe('Overtime');
    expect(periodLabel('Quarter', 6, 4)).toBe('Overtime 2');
    expect(periodLabel('Half', 3, 2)).toBe('Overtime');
    expect(periodLabel('Half', 5, 2)).toBe('Overtime 3');
    expect(periodLabel('', 3, 2)).toBe('Overtime');
  });

  it('keeps counting innings, sets and games', () => {
    expect(periodLabel('Inning', 8, 7)).toBe('Inning 8');
    expect(periodLabel('Set', 4, 3)).toBe('Set 4');
    expect(periodLabel('Game', 4, 3)).toBe('Game 4');
    expect(periodLabel('Quarter', 12)).toBe('Quarter 12');
  });

  it('agrees with the short label about when overtime starts', () => {
    for (const name of ['Quarter', 'Half', 'Period', 'Inning', 'Set', 'Game', 'Chukker', '']) {
      for (const count of [1, 2, 4, 9]) {
        for (let period = 1; period <= count + MAX_EXTRA_PERIODS; period++) {
          const long = periodLabel(name, period, count);
          const short = shortPeriodLabel(name, period, count);
          expect(long.startsWith('Overtime')).toBe(short.startsWith('OT'));
          if (period <= count) expect(long.startsWith('Overtime')).toBe(false);
        }
      }
    }
  });
});
