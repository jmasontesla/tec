import { addPlayers, removePlayer } from '@/db/repos/players';
import { exportBackup } from '@/db/repos/backup';
import { createTeam } from '@/db/repos/teams';
import { encodeRosterShare } from '@/domain/rosterShare';
import { getSportPreset } from '@/domain/sports';

import { createTestDb } from '../../../../test-utils/nodeSqlite';
import { fileTeamResult, readRosterText, type FileContents } from '../importSources';

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

function list(contents: FileContents) {
  if (contents.kind !== 'list') throw new Error(`expected a list, got ${contents.kind}`);
  return contents.result;
}

function message(contents: FileContents) {
  if (contents.kind !== 'unreadable') throw new Error(`expected an unreadable file, got ${contents.kind}`);
  return contents.message;
}

function teamInput(name: string) {
  const preset = getSportPreset('football');
  return {
    name,
    sportKey: preset.key,
    color: '#1B4FD8',
    unitSingular: preset.unitSingular,
    unitPlural: preset.unitPlural,
    minPlays: preset.minPlays,
    fieldSize: preset.fieldSize,
    periodName: preset.periodName,
    periodCount: preset.periodCount,
  };
}

describe('readRosterText: plain lists', () => {
  test('reads a .txt list, with or without a byte order mark and Windows line ends', () => {
    const result = list(readRosterText(`${BYTE_ORDER_MARK}3 Ana Lopez\r\n8 Ben Ortiz\r\n`));
    expect(result.players.map((p) => `${p.number} ${p.name}`)).toEqual(['3 Ana Lopez', '8 Ben Ortiz']);
  });

  test('reads a .csv list with a header row and quoted "Last, First" names', () => {
    const result = list(readRosterText('Number,Name\n12,Sam Carter\n7,"Nguyen, Riley"\n,Jordan Lee\n'));
    expect(result.players.map((p) => `${p.number} ${p.name}`.trim())).toEqual(['12 Sam Carter', '7 Riley Nguyen', 'Jordan Lee']);
  });

  test('text with nothing in it is an empty list, not an error', () => {
    expect(list(readRosterText('  \n\n')).players).toEqual([]);
  });
});

describe('readRosterText: things that are not a roster', () => {
  test('a picture or other binary file', () => {
    const png = `${String.fromCharCode(0x89)}PNG\r\n${String.fromCharCode(0x1a)}\n${String.fromCharCode(0)}${String.fromCharCode(0)}IHDR`;
    expect(message(readRosterText(png))).toMatch(/cannot read that kind of file/);
    const mangled = String.fromCharCode(0xfffd).repeat(40) + 'abc';
    expect(message(readRosterText(mangled))).toMatch(/cannot read that kind of file/);
  });

  test('some other JSON file', () => {
    expect(message(readRosterText('{"hello":"world"}'))).toBe('That file is not a MinPlay team file or a list of players.');
    expect(message(readRosterText('[1,2,3]'))).toBe('That file is not a MinPlay team file or a list of players.');
  });

  test('a damaged MinPlay file says what is wrong instead of guessing', () => {
    const contents = readRosterText('{"format":"minimum-play-tracker","version":999999}');
    expect(contents.kind).toBe('unreadable');
    expect(message(contents).length).toBeGreaterThan(10);
  });

  test('half a team code', () => {
    expect(message(readRosterText('MPT1:{"t":"Tigers","s":"foot'))).toBe(
      'That team code is incomplete. Copy the whole code and try again.'
    );
  });
});

describe('readRosterText: MinPlay files and codes', () => {
  test('a team code pasted as text gives its players, with nothing flagged', () => {
    const code = encodeRosterShare({
      teamName: 'Tigers',
      sportKey: 'football',
      color: '#B45309',
      unitSingular: 'play',
      unitPlural: 'plays',
      minPlays: 8,
      fieldSize: 11,
      periodName: 'Quarter',
      periodCount: 4,
      players: [
        { number: '12', name: 'Sam Carter' },
        { number: '', name: 'Jordan Lee' },
      ],
    });
    const result = list(readRosterText(`\n${code}`));
    expect(result.players).toEqual([
      { number: '12', name: 'Sam Carter', confidence: 'high', source: '' },
      { number: '', name: 'Jordan Lee', confidence: 'high', source: '' },
    ]);
    expect(result.numbersLookSequential).toBe(false);

    // The same code with the rest of the message around it, as it is usually copied.
    const inMessage = list(readRosterText(`Hi coach, here is the roster:\n${code}\nSee you Saturday :}`));
    expect(inMessage.players).toEqual(result.players);
    expect(inMessage.skipped).toEqual([]);
  });

  test('a list that only mentions the code prefix is still read as a list', () => {
    const result = list(readRosterText('Our code is MPT1: something\n12 Sam Carter\n7 Riley Nguyen'));
    expect(result.players.map((p) => `${p.number} ${p.name}`)).toEqual(expect.arrayContaining(['12 Sam Carter', '7 Riley Nguyen']));
  });

  test('a team file gives each team with the players still on its roster', async () => {
    const { db } = await createTestDb();
    const tigers = await createTeam(db, teamInput('Tigers'));
    const bears = await createTeam(db, teamInput('Bears'));
    const added = await addPlayers(db, tigers.id, [
      { number: '12', name: 'Sam Carter' },
      { number: '7', name: 'Riley Nguyen' },
      { number: '', name: 'Jordan Lee' },
    ]);
    await removePlayer(db, added[1].id);
    await addPlayers(db, bears.id, [{ number: '1', name: 'Bo Bear' }]);

    const oneTeam = readRosterText(JSON.stringify(await exportBackup(db, { teamId: tigers.id, rosterOnly: true })));
    if (oneTeam.kind !== 'teams') throw new Error(`expected teams, got ${oneTeam.kind}`);
    expect(oneTeam.teams).toHaveLength(1);
    expect(oneTeam.teams[0].name).toBe('Tigers');
    expect(oneTeam.teams[0].players.map((p) => `${p.number} ${p.name}`.trim()).sort()).toEqual(['12 Sam Carter', 'Jordan Lee']);
    expect(oneTeam.teams[0].players.every((p) => p.confidence === 'high')).toBe(true);
    expect(fileTeamResult(oneTeam.teams[0])).toEqual({
      players: oneTeam.teams[0].players,
      skipped: [],
      numbersLookSequential: false,
    });

    // A whole backup holds every team; the coach is asked which one.
    const everything = readRosterText(JSON.stringify(await exportBackup(db)));
    if (everything.kind !== 'teams') throw new Error(`expected teams, got ${everything.kind}`);
    expect(everything.teams.map((team) => team.name).sort()).toEqual(['Bears', 'Tigers']);
  });
});
