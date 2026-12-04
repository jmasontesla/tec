import { listPlayers } from '@/db/repos/players';
import { listTeams } from '@/db/repos/teams';
import { decodeRosterShare, encodeRosterShare, type SharedRoster } from '@/domain/rosterShare';

import { createTestDb } from '../../../../test-utils/nodeSqlite';
import {
  createTeamFromShare,
  describeRule,
  extractTeamCode,
  playerKey,
  playerLine,
  rosterAsText,
  splitNewPlayers,
  teamToSharedRoster,
} from '../rosterTools';

const SHARED: SharedRoster = {
  teamName: 'Westside Wildcats',
  sportKey: 'football',
  color: '#1B4FD8',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 8,
  fieldSize: 11,
  periodName: 'Quarter',
  periodCount: 4,
  players: [
    { number: '12', name: 'Sam Carter' },
    { number: '7', name: 'Riley Nguyen' },
    { number: '', name: 'Jordan Lee' },
  ],
};

describe('playerKey', () => {
  test('ignores case and extra spaces, but not the number', () => {
    expect(playerKey({ number: '7', name: 'Riley Nguyen' })).toBe(playerKey({ number: ' 7 ', name: 'riley   NGUYEN ' }));
    expect(playerKey({ number: '7a', name: 'Riley Nguyen' })).toBe(playerKey({ number: '7A', name: 'Riley Nguyen' }));
    expect(playerKey({ number: '7', name: 'Riley Nguyen' })).not.toBe(playerKey({ number: '8', name: 'Riley Nguyen' }));
    expect(playerKey({ number: '7', name: 'Riley Nguyen' })).not.toBe(playerKey({ number: '', name: 'Riley Nguyen' }));
  });
});

describe('splitNewPlayers', () => {
  test('separates new players from players the team already has', () => {
    const existing = [
      { number: '12', name: 'Sam Carter' },
      { number: '7', name: 'Riley Nguyen' },
    ];
    const incoming = [
      { number: '12', name: 'sam carter' },
      { number: '61', name: ' New  Kid ' },
      { number: '', name: '' },
      { number: '8', name: 'Riley Nguyen' },
    ];
    expect(splitNewPlayers(incoming, existing)).toEqual({
      fresh: [
        { number: '61', name: 'New Kid' },
        { number: '8', name: 'Riley Nguyen' },
      ],
      already: 1,
    });
  });

  test('an empty roster adds everybody', () => {
    expect(splitNewPlayers(SHARED.players, [])).toEqual({ fresh: SHARED.players, already: 0 });
  });
});

describe('text for sharing', () => {
  test('one player per line, with the number when there is one', () => {
    expect(playerLine({ number: '12', name: 'Sam Carter' })).toBe('#12 Sam Carter');
    expect(playerLine({ number: ' ', name: 'Jordan Lee' })).toBe('Jordan Lee');
    expect(rosterAsText('Westside Wildcats', SHARED.players)).toBe(
      'Westside Wildcats\n#12 Sam Carter\n#7 Riley Nguyen\nJordan Lee'
    );
  });

  test('describes the counting rule in a few words', () => {
    expect(describeRule(SHARED)).toBe('min 8 plays');
    expect(describeRule({ minPlays: 1, unitSingular: 'inning', unitPlural: 'innings' })).toBe('min 1 inning');
    expect(describeRule({ ...SHARED, minPlays: 0 })).toBe('no minimum');
  });
});

describe('extractTeamCode', () => {
  const code = encodeRosterShare(SHARED);

  test('finds the code inside a pasted message', () => {
    expect(extractTeamCode(code)).toBe(code);
    expect(extractTeamCode(`  ${code}\n`)).toBe(code);
    expect(extractTeamCode(`Here is our roster, coach!\n${code}\nSee you Saturday`)).toBe(code);
    expect(decodeRosterShare(extractTeamCode(`Roster: ${code} - thanks`))).toEqual(SHARED);
  });

  test('is not thrown by braces or the prefix elsewhere in the message', () => {
    expect(extractTeamCode(`Roster:\n${code}\nSee you Saturday :}`)).toBe(code);
    expect(extractTeamCode(`{draft} ${code} {end}`)).toBe(code);
    expect(extractTeamCode(`The code starts with MPT1: and here it is: ${code}`)).toBe(code);
    expect(extractTeamCode(`${code}${code}`)).toBe(code);
  });

  test('braces, quotes and backslashes inside a name do not end the code early', () => {
    const tricky: SharedRoster = {
      ...SHARED,
      teamName: 'The {A} "Team" \\ }',
      players: [{ number: '1', name: 'Curly } Brace' }],
    };
    const trickyCode = encodeRosterShare(tricky);
    expect(extractTeamCode(`Hi! ${trickyCode} bye }`)).toBe(trickyCode);
    expect(decodeRosterShare(extractTeamCode(`Hi! ${trickyCode} bye }`))).toEqual(tricky);
  });

  test('leaves other text alone, so it is reported as not a team code', () => {
    expect(extractTeamCode('  hello there ')).toBe('hello there');
    expect(decodeRosterShare(extractTeamCode('hello there'))).toBeNull();
    expect(decodeRosterShare(extractTeamCode(code.slice(0, 40)))).toBeNull();
    expect(decodeRosterShare(extractTeamCode(`${code.slice(0, 40)} and then {something} else`))).toBeNull();
    expect(decodeRosterShare(extractTeamCode('MPT1: "not" {a code}'))).toBeNull();
  });
});

describe('createTeamFromShare', () => {
  test('makes the team and its players in one go', async () => {
    const { db } = await createTestDb();
    const { team, added } = await createTeamFromShare(db, {
      ...SHARED,
      players: [...SHARED.players, { number: '', name: '   ' }],
    });
    expect(added).toBe(3);
    expect(team).toMatchObject({ name: 'Westside Wildcats', sportKey: 'football', minPlays: 8, fieldSize: 11 });

    const players = await listPlayers(db, team.id);
    expect(players.map((p) => `${p.number} ${p.name}`.trim()).sort()).toEqual(['12 Sam Carter', '7 Riley Nguyen', 'Jordan Lee']);
    expect(await listTeams(db)).toHaveLength(1);

    // What was made can be shared again and comes out the same.
    const again = teamToSharedRoster(team, players);
    expect({ ...again, players: [] }).toEqual({ ...SHARED, players: [] });
  });

  test('a team code without players still makes the team', async () => {
    const { db } = await createTestDb();
    const { team, added } = await createTeamFromShare(db, { ...SHARED, players: [] });
    expect(added).toBe(0);
    expect(await listPlayers(db, team.id)).toEqual([]);
  });
});
