import { liveGameMessage, teamSpokenLabel, teamSubtitle } from '../homeText';

const tigers = {
  name: 'Tigers',
  sportKey: 'football',
  playerCount: 16,
  minPlays: 8,
  unitSingular: 'play',
  unitPlural: 'plays',
};

describe('teamSubtitle', () => {
  test('shows the sport, the roster size and the minimum in the team’s own words', () => {
    expect(teamSubtitle(tigers)).toBe('🏈 Tackle football · 16 players · min 8 plays');
    expect(
      teamSubtitle({ ...tigers, sportKey: 'baseball', playerCount: 1, minPlays: 1, unitSingular: 'inning', unitPlural: 'innings' })
    ).toBe('⚾ Baseball · 1 player · min 1 inning');
  });

  test('says so when there are no players or no minimum yet', () => {
    expect(teamSubtitle({ ...tigers, playerCount: 0, minPlays: 0 })).toBe('🏈 Tackle football · no players yet · no minimum');
  });

  test('falls back to "Other sport" for a sport this version does not know', () => {
    expect(teamSubtitle({ ...tigers, sportKey: 'quidditch' })).toBe('🏅 Other sport · 16 players · min 8 plays');
  });
});

describe('teamSpokenLabel', () => {
  test('reads naturally without emoji or abbreviations', () => {
    expect(teamSpokenLabel(tigers)).toBe('Tigers, Tackle football, 16 players, minimum 8 plays');
    expect(teamSpokenLabel({ ...tigers, playerCount: 0, minPlays: 0 })).toBe(
      'Tigers, Tackle football, no players yet, no minimum set'
    );
  });
});

describe('liveGameMessage', () => {
  const game = {
    teamName: 'Tigers',
    opponent: 'Bears',
    totalPlays: 23,
    unitSingular: 'play',
    unitPlural: 'plays',
    metCount: 9,
    eligibleCount: 14,
  };

  test('names both sides and gives the running numbers', () => {
    expect(liveGameMessage(game)).toBe('Tigers vs Bears · 23 plays · 9/14 met');
    expect(liveGameMessage({ ...game, totalPlays: 1, unitSingular: 'inning', unitPlural: 'innings' })).toBe(
      'Tigers vs Bears · 1 inning · 9/14 met'
    );
  });

  test('copes with a game that has no opponent or no counted players', () => {
    expect(liveGameMessage({ ...game, opponent: '  ' })).toBe('Tigers · 23 plays · 9/14 met');
    expect(liveGameMessage({ ...game, metCount: 0, eligibleCount: 0 })).toBe('Tigers vs Bears · 23 plays');
  });
});
