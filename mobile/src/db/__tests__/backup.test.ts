import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import {
  BACKUP_FORMAT,
  BACKUP_TABLES,
  BACKUP_VERSION,
  BackupError,
  describeBackup,
  parseBackup,
  type BackupFile,
  type BackupRow,
  type BackupTableProp,
} from '../../domain/backup';
import type { Game, Lineup, Player, Team } from '../../domain/types';
import type { Topic } from '../database';
import { exportBackup, importBackup } from '../repos/backup';
import {
  adjustPlayer,
  createGame,
  finishGame,
  getGame,
  getGameDetail,
  listGames,
  listPlays,
  recordPlay,
  setOnField,
  setPeriod,
  setPlayerStatus,
  undoLastPlay,
} from '../repos/games';
import { getLineup, listLineups, saveLineup } from '../repos/lineups';
import { addPlayer, addPlayers, getPlayer, listPlayers, removePlayer, updatePlayer } from '../repos/players';
import { loadSettings, saveSettings } from '../repos/settings';
import { createTeam, getTeam, listTeams, updateTeam, type TeamInput } from '../repos/teams';

const FOOTBALL: TeamInput = {
  name: 'Bulldogs',
  sportKey: 'football',
  color: '#2563EB',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 11,
  periodName: 'Quarter',
  periodCount: 4,
};

const PROPS: BackupTableProp[] = BACKUP_TABLES.map((table) => table.prop);
const DB_TABLES = [...BACKUP_TABLES.map((table) => table.name), 'settings'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const open: TestDb[] = [];

/** A separate "phone" whose ids can never collide with another phone's. */
async function device(prefix: string): Promise<TestDb> {
  const d = await createTestDb();
  let n = 0;
  d.env.newId = () => `${prefix}-${++n}`;
  open.push(d);
  return d;
}

afterEach(() => {
  for (const d of open.splice(0)) d.driver.close();
});

interface Seeded {
  team: Team;
  players: Player[];
  lineup: Lineup;
  done: Game;
  live: Game;
}

/**
 * A team with a row in every table: five players (one archived), two lineups,
 * a finished game with two plays, a correction, an exempt and an absent player,
 * and a live game with one play, a correction and players on the field.
 */
async function seedTeam(d: TestDb, name: string): Promise<Seeded> {
  const team = await createTeam(d.db, { ...FOOTBALL, name });
  const players = await addPlayers(d.db, team.id, [
    { number: '10', name: `${name} Ava`, note: 'captain' },
    { number: '2', name: `${name} Ben` },
    { number: '00', name: `${name} Cal` },
    { number: '', name: `${name} Dee` },
    { number: '7A', name: `${name} Eli` },
  ]);
  const [a, b, c, dee, e] = players.map((p) => p.id);
  const done = await createGame(d.db, {
    teamId: team.id,
    opponent: 'Tigers',
    gameDate: '2026-09-05',
    notes: 'rain',
    absentPlayerIds: [e],
  });
  await recordPlay(d.db, done.id, [a, b]);
  await setPeriod(d.db, done.id, 2);
  await recordPlay(d.db, done.id, [a, c]);
  await adjustPlayer(d.db, done.id, dee, 2);
  await setPlayerStatus(d.db, done.id, c, 'exempt', 'Sick');
  await finishGame(d.db, done.id);
  await removePlayer(d.db, dee); // archived: the finished game still needs them
  const lineup = await saveLineup(d.db, { teamId: team.id, name: 'Starters', playerIds: [a, b] });
  await saveLineup(d.db, { teamId: team.id, name: 'Bench', playerIds: [c] });
  const live = await createGame(d.db, { teamId: team.id, opponent: 'Lions', gameDate: '2026-09-12', minPlays: 5 });
  await setOnField(d.db, live.id, [a, c], true);
  await recordPlay(d.db, live.id, [a, c]);
  await adjustPlayer(d.db, live.id, b, 1);
  return { team, players, lineup, done, live };
}

/** How many rows seedTeam puts in each table. */
const SEED_ROWS: Record<BackupTableProp, number> = {
  teams: 1,
  players: 5,
  lineups: 2,
  lineupPlayers: 3,
  games: 2,
  gamePlayers: 9,
  plays: 3,
  playPlayers: 6,
};

/** The rows of every table as sorted strings, so two files can be compared whatever order the rows are in. */
function tables(file: BackupFile): Record<BackupTableProp, string[]> {
  const out = {} as Record<BackupTableProp, string[]>;
  for (const prop of PROPS) {
    out[prop] = file[prop]
      .map((row) =>
        JSON.stringify(
          Object.keys(row)
            .sort()
            .map((key) => [key, row[key]])
        )
      )
      .sort();
  }
  return out;
}

/** Everything in the file except the moment it was exported. */
const frozen = (file: BackupFile) => ({ ...file, exportedAt: 0 });

/** What a real import does: the file is text on disk in between. */
const viaJson = (file: unknown): BackupFile => parseBackup(JSON.stringify(file));

/** The full state of a device: every backed-up table, row for row and in order, plus the settings. */
async function snapshot(d: TestDb) {
  return {
    file: frozen(await exportBackup(d.db)),
    settings: await d.driver.getAllAsync('SELECT key, value FROM settings ORDER BY key', []),
  };
}

async function rowCounts(d: TestDb): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of DB_TABLES) {
    out[table] = (await d.driver.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;
  }
  return out;
}

/** Sort member lists, whose order carries no meaning. */
function canon<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, v: unknown) => (key === 'playerIds' && Array.isArray(v) ? [...v].sort() : v))
  ) as T;
}

/** Everything the screens would show, read through the normal repository functions. */
async function appView(d: TestDb) {
  const teams = await listTeams(d.db);
  const games = await listGames(d.db);
  const perTeam: Record<string, unknown> = {};
  for (const team of teams) {
    perTeam[team.id] = {
      players: await listPlayers(d.db, team.id, { includeArchived: true }),
      lineups: await listLineups(d.db, team.id),
    };
  }
  const perGame: Record<string, unknown> = {};
  for (const game of games) {
    perGame[game.id] = { detail: await getGameDetail(d.db, game.id), plays: await listPlays(d.db, game.id) };
  }
  return canon({ teams, games, perTeam, perGame });
}

/** A small hand-written file that is valid in every respect. */
function minimal(): Record<string, unknown> & Record<BackupTableProp, Record<string, unknown>[]> {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    kind: 'full',
    exportedAt: 123,
    teams: [
      {
        id: 't1',
        name: 'Hand Written',
        sport_key: 'football',
        unit_singular: 'play',
        unit_plural: 'plays',
        min_plays: 3,
        field_size: null,
        period_name: 'Quarter',
        period_count: 4,
        color: '#ffffff',
        created_at: 1,
        updated_at: 2,
      },
    ],
    players: [
      { id: 'p1', team_id: 't1', name: 'Pat', number: '1', note: '', archived_at: null, created_at: 1, updated_at: 1 },
    ],
    lineups: [{ id: 'l1', team_id: 't1', name: 'Line', sort_order: 0, created_at: 1, updated_at: 1 }],
    lineupPlayers: [{ lineup_id: 'l1', player_id: 'p1' }],
    games: [
      {
        id: 'g1',
        team_id: 't1',
        opponent: 'Them',
        game_date: '2026-09-12',
        min_plays: 3,
        unit_singular: 'play',
        unit_plural: 'plays',
        field_size: 11,
        period_name: 'Quarter',
        period_count: 4,
        current_period: 1,
        status: 'live',
        notes: '',
        created_at: 1,
        updated_at: 1,
        finished_at: null,
      },
    ],
    gamePlayers: [
      {
        game_id: 'g1',
        player_id: 'p1',
        name: 'Pat',
        number: '1',
        status: 'active',
        status_note: '',
        on_field: 0,
        adjustment: 0,
      },
    ],
    plays: [{ id: 'y1', game_id: 'g1', seq: 1, period: 1, created_at: 5 }],
    playPlayers: [{ play_id: 'y1', player_id: 'p1' }],
  };
}

const parseObject = (value: unknown) => parseBackup(JSON.stringify(value));

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

describe('exportBackup', () => {
  it('describes an empty device as a file with no rows', async () => {
    const d = await device('dev');
    const file = await exportBackup(d.db);
    expect(file).toMatchObject({ format: BACKUP_FORMAT, version: BACKUP_VERSION, kind: 'full' });
    expect(typeof file.exportedAt).toBe('number');
    for (const prop of PROPS) expect(file[prop]).toEqual([]);
    // ... which is not something that can be restored
    expect(() => viaJson(file)).toThrow(BackupError);
  });

  it('a full export holds every row of every table, with exactly the documented columns', async () => {
    const d = await device('dev');
    await seedTeam(d, 'Hawks');
    await seedTeam(d, 'Owls');
    await saveSettings(d.db, { theme: 'dark' });
    const file = await exportBackup(d.db);
    const counts = await rowCounts(d);

    expect(file.kind).toBe('full');
    for (const table of BACKUP_TABLES) {
      expect([table.name, file[table.prop].length]).toEqual([table.name, counts[table.name]]);
      expect([table.name, file[table.prop].length]).toEqual([table.name, 2 * SEED_ROWS[table.prop]]);
      for (const row of file[table.prop]) {
        expect(Object.keys(row).sort()).toEqual(Object.keys(table.columns).sort());
        for (const [column, type] of Object.entries(table.columns)) {
          const value = row[column];
          if (value === null) expect([table.name, column, type.endsWith('?')]).toEqual([table.name, column, true]);
          else expect([table.name, column, typeof value]).toEqual([table.name, column, type.startsWith('text') ? 'string' : 'number']);
        }
      }
    }
    // settings are per device and never travel
    expect(Object.keys(file).sort()).toEqual(['exportedAt', 'format', 'kind', 'version', ...PROPS].sort());
    expect(JSON.stringify(file)).not.toContain('dark');
  });

  it('survives being written to disk as JSON and validated, unchanged', async () => {
    const d = await device('dev');
    await seedTeam(d, 'Hawks');
    const file = await exportBackup(d.db);
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);
    expect(viaJson(file)).toEqual(file);
    const team = await exportBackup(d.db, { teamId: (await listTeams(d.db))[0].id, rosterOnly: true });
    expect(viaJson(team)).toEqual(team);
  });

  it('a single-team export holds that team and nothing of any other', async () => {
    const d = await device('dev');
    const hawks = await seedTeam(d, 'Hawks');
    const owls = await seedTeam(d, 'Owls');
    const full = await exportBackup(d.db);
    const one = await exportBackup(d.db, { teamId: hawks.team.id });
    const two = await exportBackup(d.db, { teamId: owls.team.id });

    expect(one.kind).toBe('team');
    expect(one.teams.map((r) => r.name)).toEqual(['Hawks']);
    for (const prop of PROPS) expect([prop, one[prop].length]).toEqual([prop, SEED_ROWS[prop]]);

    // archived players and the full history are included
    expect(one.players.filter((p) => p.archived_at !== null)).toHaveLength(1);
    expect(one.games.map((g) => g.status).sort()).toEqual(['final', 'live']);

    // every row hangs off something inside the same file
    const idsOf = (rows: BackupRow[]) => new Set(rows.map((r) => r.id));
    const teams = idsOf(one.teams);
    const playerIds = idsOf(one.players);
    const lineupIds = idsOf(one.lineups);
    const gameIds = idsOf(one.games);
    const playIds = idsOf(one.plays);
    expect(one.players.every((r) => teams.has(r.team_id))).toBe(true);
    expect(one.lineups.every((r) => teams.has(r.team_id))).toBe(true);
    expect(one.games.every((r) => teams.has(r.team_id))).toBe(true);
    expect(one.lineupPlayers.every((r) => lineupIds.has(r.lineup_id) && playerIds.has(r.player_id))).toBe(true);
    expect(one.gamePlayers.every((r) => gameIds.has(r.game_id) && playerIds.has(r.player_id))).toBe(true);
    expect(one.plays.every((r) => gameIds.has(r.game_id))).toBe(true);
    expect(one.playPlayers.every((r) => playIds.has(r.play_id) && playerIds.has(r.player_id))).toBe(true);

    // the two single-team files together are exactly the full file: nothing leaked, nothing lost
    const a = tables(one);
    const b = tables(two);
    const all = tables(full);
    for (const prop of PROPS) {
      expect([...a[prop], ...b[prop]].sort()).toEqual(all[prop]);
      expect(a[prop].some((row) => b[prop].includes(row))).toBe(false);
    }
  });

  it('a roster-only export leaves out games, history and former players', async () => {
    const d = await device('dev');
    const hawks = await seedTeam(d, 'Hawks');
    await seedTeam(d, 'Owls');

    const roster = await exportBackup(d.db, { teamId: hawks.team.id, rosterOnly: true });
    expect(roster.kind).toBe('team');
    expect(roster.teams).toHaveLength(1);
    expect(roster.players).toHaveLength(4);
    expect(roster.players.every((p) => p.archived_at === null && p.team_id === hawks.team.id)).toBe(true);
    expect(roster.lineups.map((l) => l.name).sort()).toEqual(['Bench', 'Starters']);
    expect(roster.lineupPlayers).toHaveLength(3);
    for (const prop of ['games', 'gamePlayers', 'plays', 'playPlayers'] as const) expect(roster[prop]).toEqual([]);
    // the roster part is identical to the same part of a normal export
    const normal = tables(await exportBackup(d.db, { teamId: hawks.team.id }));
    expect(tables(roster).teams).toEqual(normal.teams);
    expect(tables(roster).lineups).toEqual(normal.lineups);
    expect(tables(roster).lineupPlayers).toEqual(normal.lineupPlayers);

    const everyRoster = await exportBackup(d.db, { rosterOnly: true });
    expect(everyRoster.kind).toBe('full');
    expect(everyRoster.teams).toHaveLength(2);
    expect(everyRoster.players).toHaveLength(8);
    expect(everyRoster.games).toEqual([]);
    expect(everyRoster.playPlayers).toEqual([]);
  });

  it('a roster-only export never lists a lineup member who is not in the file', async () => {
    const d = await device('dev');
    const hawks = await seedTeam(d, 'Hawks');
    // a stale membership row for a player who has since been archived
    await d.driver.runAsync('UPDATE players SET archived_at = 99 WHERE id = ?', [hawks.players[0].id]);
    const roster = await exportBackup(d.db, { teamId: hawks.team.id, rosterOnly: true });
    const playerIds = new Set(roster.players.map((p) => p.id));
    expect(roster.lineupPlayers.every((r) => playerIds.has(r.player_id))).toBe(true);
    expect(roster.lineupPlayers).toHaveLength(2);
  });

  it('exports nothing for a team that does not exist - and never falls back to everything', async () => {
    const d = await device('dev');
    await seedTeam(d, 'Hawks');
    for (const teamId of ['missing', '', "' OR '1'='1", '%']) {
      const file = await exportBackup(d.db, { teamId });
      expect([teamId, file.kind]).toEqual([teamId, 'team']);
      for (const prop of PROPS) expect([teamId, prop, file[prop]]).toEqual([teamId, prop, []]);
    }
  });

  it('only reads: nothing changes and nobody is notified', async () => {
    const d = await device('dev');
    await seedTeam(d, 'Hawks');
    const listener = jest.fn();
    d.db.subscribe(listener);
    const before = await rowCounts(d);
    const first = await exportBackup(d.db);
    const second = await exportBackup(d.db);
    expect(frozen(second)).toEqual(frozen(first));
    expect(second.exportedAt).toBeGreaterThan(first.exportedAt);
    expect(await rowCounts(d)).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

describe('parseBackup', () => {
  const expectRejected = (json: string, message?: RegExp) => {
    let error: unknown;
    try {
      parseBackup(json);
    } catch (e) {
      error = e;
    }
    expect([json.slice(0, 80), error instanceof BackupError]).toEqual([json.slice(0, 80), true]);
    if (message) expect((error as Error).message).toMatch(message);
  };

  it('accepts a well-formed file and returns a clean copy', () => {
    const file = parseObject(minimal());
    expect(file).toEqual({ ...minimal(), version: BACKUP_VERSION });
    expect(Object.keys(file).sort()).toEqual(['exportedAt', 'format', 'kind', 'version', ...PROPS].sort());
  });

  it('rejects things that are not a backup at all', () => {
    const garbage = [
      '',
      ' ',
      'not json',
      '{',
      '{"format":',
      'null',
      'true',
      '42',
      '"minimum-play-tracker"',
      '[]',
      '[{}]',
      '{}',
      '{"teams":[]}',
      '<html><body>404</body></html>',
      'PK\u0003\u0004 zip bytes',
      'undefined',
      JSON.stringify([minimal()]),
    ];
    for (const json of garbage) expectRejected(json, /not a backup from this app/);
  });

  it('rejects files in another format', () => {
    for (const format of ['', 'Minimum-Play-Tracker', 'minimum-play-tracker ', 'some-other-app', null, 1, true, ['x']]) {
      expectRejected(JSON.stringify({ ...minimal(), format }), /not a backup from this app/);
    }
    const noFormat: Record<string, unknown> = minimal();
    delete noFormat.format;
    expectRejected(JSON.stringify(noFormat), /not a backup from this app/);
  });

  it('rejects files from a newer version of the app with advice to update', () => {
    for (const version of [BACKUP_VERSION + 1, BACKUP_VERSION + 0.5, 2, 99, 1e9]) {
      expectRejected(JSON.stringify({ ...minimal(), version }), /newer version.*update the app/i);
    }
  });

  it('rejects a missing or nonsensical version', () => {
    for (const version of [undefined, null, '1', 0, -1, 0.5, true, [1], {}]) {
      expectRejected(JSON.stringify({ ...minimal(), version }), /damaged/);
    }
  });

  it('rejects a file without any teams', () => {
    expectRejected(JSON.stringify({ ...minimal(), teams: [] }), /does not contain any teams/);
    const noTeams: Record<string, unknown> = minimal();
    delete noTeams.teams;
    expectRejected(JSON.stringify(noTeams), /does not contain any teams/);
    expectRejected(JSON.stringify({ format: BACKUP_FORMAT, version: 1 }), /does not contain any teams/);
  });

  it('treats tables that are simply absent as empty', () => {
    const file = parseObject({ format: BACKUP_FORMAT, version: 1, teams: minimal().teams });
    expect(file.teams).toHaveLength(1);
    for (const prop of PROPS.filter((p) => p !== 'teams')) expect(file[prop]).toEqual([]);
    expect(file.kind).toBe('full');
    expect(file.exportedAt).toBe(0);
  });

  it('rejects a table that is not a list', () => {
    for (const prop of PROPS) {
      for (const value of [null, {}, { 0: minimal()[prop][0] }, 'rows', 7, true]) {
        expectRejected(JSON.stringify({ ...minimal(), [prop]: value }), /damaged/);
      }
    }
  });

  it('rejects rows that are not objects', () => {
    for (const prop of PROPS) {
      for (const row of [null, [], [minimal()[prop][0]], 'row', 7, false]) {
        expectRejected(JSON.stringify({ ...minimal(), [prop]: [row] }), /damaged/);
        expectRejected(JSON.stringify({ ...minimal(), [prop]: [...minimal()[prop], row] }), /damaged/);
      }
    }
  });

  it('rejects a row with any required column missing or null', () => {
    let checked = 0;
    for (const table of BACKUP_TABLES) {
      for (const [column, type] of Object.entries(table.columns)) {
        if (type.endsWith('?')) continue;
        for (const mode of ['deleted', 'null'] as const) {
          const file = minimal();
          if (mode === 'deleted') delete file[table.prop][0][column];
          else file[table.prop][0][column] = null;
          expectRejected(JSON.stringify(file), new RegExp(`missing "${column}" in ${table.name}`));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('reads optional columns that are missing or null as null', () => {
    for (const table of BACKUP_TABLES) {
      for (const [column, type] of Object.entries(table.columns)) {
        if (!type.endsWith('?')) continue;
        const removed = minimal();
        delete removed[table.prop][0][column];
        expect(parseObject(removed)[table.prop][0][column]).toBeNull();
        const nulled = minimal();
        nulled[table.prop][0][column] = null;
        expect(parseObject(nulled)[table.prop][0][column]).toBeNull();
      }
    }
    const withValues = minimal();
    withValues.teams[0].field_size = 9;
    withValues.players[0].archived_at = 77;
    withValues.games[0].finished_at = 88;
    const parsed = parseObject(withValues);
    expect([parsed.teams[0].field_size, parsed.players[0].archived_at, parsed.games[0].finished_at]).toEqual([9, 77, 88]);
  });

  it('rejects a value of the wrong type in any column', () => {
    const wrongForText: unknown[] = [0, 1, 12.5, true, false, {}, [], ['a'], { toString: 'x' }];
    const wrongForInt: unknown[] = ['1', '', 'one', 1.5, -0.1, true, false, {}, [], [1], 9007199254740993, 1e300];
    let checked = 0;
    for (const table of BACKUP_TABLES) {
      for (const [column, type] of Object.entries(table.columns)) {
        for (const value of type.startsWith('text') ? wrongForText : wrongForInt) {
          const file = minimal();
          file[table.prop][0][column] = value;
          expectRejected(JSON.stringify(file), new RegExp(`unreadable "${column}" in ${table.name}`));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('rejects numbers that JSON can write but the database cannot hold', () => {
    for (const literal of ['1e400', '-1e400', '9007199254740992', '-9007199254740992', '1e21', '0.5', '1E-7']) {
      const json = JSON.stringify({ ...minimal(), exportedAt: 1 }).replace('"min_plays":3', `"min_plays":${literal}`);
      expect(json).toContain(`"min_plays":${literal}`);
      expectRejected(json, /unreadable "min_plays" in teams/);
    }
    // the largest safe integers are fine, as are negative ones and exponent notation for whole numbers
    for (const literal of ['9007199254740991', '-9007199254740991', '0', '-3', '3e0', '3.0']) {
      const json = JSON.stringify(minimal()).replace('"min_plays":3', `"min_plays":${literal}`);
      expect(parseBackup(json).teams[0].min_plays).toBe(Number(literal));
    }
  });

  it('limits the length of text', () => {
    const ok = minimal();
    ok.teams[0].name = 'x'.repeat(2000);
    ok.games[0].notes = '😀'.repeat(1000);
    expect(parseObject(ok).teams[0].name).toHaveLength(2000);
    for (const table of BACKUP_TABLES) {
      for (const [column, type] of Object.entries(table.columns)) {
        if (!type.startsWith('text')) continue;
        const file = minimal();
        file[table.prop][0][column] = 'x'.repeat(2001);
        expectRejected(JSON.stringify(file), new RegExp(`unreadable "${column}" in ${table.name}`));
      }
    }
  });

  it('rejects an absurd number of rows without reading them', () => {
    const huge = `{"format":"${BACKUP_FORMAT}","version":1,"teams":${JSON.stringify(minimal().teams)},"playPlayers":[${'0,'.repeat(500_000)}0]}`;
    expectRejected(huge, /damaged/);
  });

  it('drops columns, tables and top-level fields it does not know', () => {
    const file = minimal() as Record<string, unknown> & ReturnType<typeof minimal>;
    file.settings = [{ key: 'theme', value: '"dark"' }];
    file.sqlite_master = [{ sql: 'DROP TABLE teams' }];
    file.owner = 'someone';
    file.teams[0].is_admin = 1;
    file.teams[0]['name; DROP TABLE teams'] = 'x';
    file.players[0].password = 'hunter2';
    file.playPlayers[0].extra = { nested: [1, 2, 3] };
    // a "__proto__" key can only be written in the text itself
    const text = JSON.stringify(file).replace('{', '{"__proto__":{"polluted":true,"teams":[]},');
    expect(text.startsWith('{"__proto__":{"polluted":true')).toBe(true);
    const parsed = parseBackup(text);
    expect(parsed).toEqual({ ...minimal(), version: BACKUP_VERSION });
    expect(JSON.stringify(parsed)).not.toMatch(/hunter2|is_admin|DROP TABLE|polluted|someone|sqlite_master/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not let a row borrow missing values from the object prototype', () => {
    // "constructor", "toString" ... exist on every object; they must not count as column values.
    const file = minimal();
    file.playPlayers = [{ play_id: 'y1' }];
    expectRejected(JSON.stringify(file), /missing "player_id" in play_players/);
    const text = JSON.stringify(minimal()).replace('"id":"t1"', '"__proto__":{"id":"t1"}');
    expectRejected(text, /missing "id" in teams/);
  });

  it('normalises the header fields', () => {
    expect(parseObject({ ...minimal(), kind: 'team' }).kind).toBe('team');
    for (const kind of ['full', 'TEAM', 'everything', '', null, 5, undefined]) {
      expect(parseObject({ ...minimal(), kind }).kind).toBe('full');
    }
    expect(parseObject({ ...minimal(), exportedAt: 1_700_000_000_000 }).exportedAt).toBe(1_700_000_000_000);
    for (const exportedAt of ['yesterday', null, undefined, true, {}]) {
      expect(parseObject({ ...minimal(), exportedAt }).exportedAt).toBe(0);
    }
    expect(parseObject({ ...minimal(), version: 1 }).version).toBe(BACKUP_VERSION);
  });

  it('keeps awkward but legitimate text exactly as it is', () => {
    const file = minimal();
    const texts = ["Robert'); DROP TABLE teams;--", '', ' padded ', '007', 'null', '1e3', '😀👨‍👩‍👧', 'line\nbreak\ttab', '\\"'];
    for (const text of texts) {
      file.players[0].name = text;
      file.players[0].number = text;
      const parsed = parseObject(file);
      expect([parsed.players[0].name, parsed.players[0].number]).toEqual([text, text]);
    }
  });

  it('only ever throws BackupError, with a message fit for a user', () => {
    const inputs = ['', '{', 'null', '[]', '{}', JSON.stringify({ ...minimal(), version: 3 }), JSON.stringify({ ...minimal(), teams: 5 })];
    for (const json of inputs) {
      try {
        parseBackup(json);
        throw new Error('should have been rejected');
      } catch (e) {
        expect(e).toBeInstanceOf(BackupError);
        expect(e).toBeInstanceOf(Error);
        expect((e as Error).message).not.toMatch(/JSON|token|undefined|SyntaxError|TypeError/);
        expect((e as Error).message.length).toBeGreaterThan(10);
      }
    }
  });
});

describe('describeBackup', () => {
  it('counts teams, current players and games, with the right plurals', async () => {
    const d = await device('dev');
    await seedTeam(d, 'Hawks');
    expect(describeBackup(await exportBackup(d.db))).toBe('1 team, 4 players, 2 games');
    await seedTeam(d, 'Owls');
    expect(describeBackup(await exportBackup(d.db))).toBe('2 teams, 8 players, 4 games');
    expect(describeBackup(await exportBackup(d.db, { rosterOnly: true }))).toBe('2 teams, 8 players, 0 games');
    expect(describeBackup(parseObject(minimal()))).toBe('1 team, 1 player, 1 game');
    expect(describeBackup(parseObject({ ...minimal(), players: [], lineupPlayers: [], gamePlayers: [], playPlayers: [] }))).toBe(
      '1 team, 0 players, 1 game'
    );
  });
});

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

describe('importBackup: restoring', () => {
  it('replace on a new phone reproduces the old phone exactly', async () => {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    await seedTeam(src, 'Owls');
    const file = viaJson(await exportBackup(src.db));

    const dev = await device('dev');
    const result = await importBackup(dev.db, file, 'replace');
    expect(result).toEqual({ teams: 2, players: 8, games: 4 });

    expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
    expect(await rowCounts(dev)).toEqual(await rowCounts(src));
    // and every screen would show the same thing
    expect(await appView(dev)).toEqual(await appView(src));
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
  });

  it('merge on a new phone gives the same result as replace', async () => {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    const file = viaJson(await exportBackup(src.db));
    const dev = await device('dev');
    expect(await importBackup(dev.db, file, 'merge')).toEqual({ teams: 1, players: 4, games: 2 });
    expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
    expect(await appView(dev)).toEqual(await appView(src));
  });

  it('a restored game can be carried on with', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const dev = await device('dev');
    await importBackup(dev.db, viaJson(await exportBackup(src.db)), 'replace');
    const [a, b] = hawks.players.map((p) => p.id);

    const next = await recordPlay(dev.db, hawks.live.id, [a, b]);
    expect(next.seq).toBe(2);
    expect(next.id.startsWith('dev-')).toBe(true);
    expect((await undoLastPlay(dev.db, hawks.live.id))!.id).toBe(next.id);
    expect((await undoLastPlay(dev.db, hawks.live.id))!.seq).toBe(1);
    expect(await adjustPlayer(dev.db, hawks.live.id, b, 1)).toBe(2);
    const late = await addPlayer(dev.db, hawks.team.id, { name: 'Late', number: '99' });
    expect((await getGameDetail(dev.db, hawks.live.id))!.players.map((p) => p.playerId)).toContain(late.id);
    expect((await getGameDetail(dev.db, hawks.done.id))!.players.map((p) => p.playerId)).not.toContain(late.id);
    await expect(recordPlay(dev.db, hawks.done.id, [a])).rejects.toThrow(/ended/);
  });

  it('replace erases what was on the device but keeps its settings', async () => {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    await saveSettings(src.db, { theme: 'light' });
    const file = viaJson(await exportBackup(src.db));

    const dev = await device('dev');
    const old = await seedTeam(dev, 'Old Team');
    await seedTeam(dev, 'Older Team');
    await saveSettings(dev.db, { theme: 'dark', onboarded: true });

    await importBackup(dev.db, file, 'replace');

    expect((await listTeams(dev.db)).map((x) => x.name)).toEqual(['Hawks']);
    expect(await getTeam(dev.db, old.team.id)).toBeNull();
    expect(await getGame(dev.db, old.live.id)).toBeNull();
    expect(await getPlayer(dev.db, old.players[0].id)).toBeNull();
    expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
    expect(await loadSettings(dev.db)).toMatchObject({ theme: 'dark', onboarded: true });
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
  });

  it('merge adds to a device that already has other teams and leaves those alone', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const owls = await seedTeam(src, 'Owls');
    const file = viaJson(await exportBackup(src.db));

    const dev = await device('dev');
    const local = await seedTeam(dev, 'Locals');
    await saveSettings(dev.db, { gameSort: 'needs' });
    const localBefore = tables(await exportBackup(dev.db, { teamId: local.team.id }));
    const localViewBefore = canon(await getGameDetail(dev.db, local.live.id));

    expect(await importBackup(dev.db, file, 'merge')).toEqual({ teams: 2, players: 8, games: 4 });

    expect((await listTeams(dev.db)).map((x) => x.name)).toEqual(['Hawks', 'Locals', 'Owls']);
    expect(tables(await exportBackup(dev.db, { teamId: local.team.id }))).toEqual(localBefore);
    expect(canon(await getGameDetail(dev.db, local.live.id))).toEqual(localViewBefore);
    for (const seeded of [hawks, owls]) {
      expect(tables(await exportBackup(dev.db, { teamId: seeded.team.id }))).toEqual(
        tables(await exportBackup(src.db, { teamId: seeded.team.id }))
      );
      expect(canon(await getGameDetail(dev.db, seeded.live.id))).toEqual(canon(await getGameDetail(src.db, seeded.live.id)));
    }
    const counts = await rowCounts(dev);
    for (const table of BACKUP_TABLES) expect([table.name, counts[table.name]]).toEqual([table.name, 3 * SEED_ROWS[table.prop]]);
    expect((await loadSettings(dev.db)).gameSort).toBe('needs');
  });

  it('a single-team file brings exactly that team', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    await seedTeam(src, 'Owls');
    const file = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    expect(file.kind).toBe('team');

    const dev = await device('dev');
    await seedTeam(dev, 'Locals');
    await importBackup(dev.db, file, 'merge');
    expect((await listTeams(dev.db)).map((x) => x.name)).toEqual(['Hawks', 'Locals']);
    expect(tables(await exportBackup(dev.db, { teamId: hawks.team.id }))).toEqual(tables(file));
    expect((await listPlayers(dev.db, hawks.team.id)).map((p) => p.number)).toEqual(['00', '2', '10', '7A']);
    expect((await listGames(dev.db, { teamId: hawks.team.id })).map((g) => [g.opponent, g.status, g.totalPlays])).toEqual([
      ['Lions', 'live', 1],
      ['Tigers', 'final', 2],
    ]);
  });

  it('importing the same file twice changes nothing the second time', async () => {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    await seedTeam(src, 'Owls');
    const file = viaJson(await exportBackup(src.db));

    for (const mode of ['merge', 'replace'] as const) {
      const dev = await device(`dev-${mode}`);
      await seedTeam(dev, 'Locals');
      const first = await importBackup(dev.db, file, mode);
      const after = await snapshot(dev);
      const view = await appView(dev);
      const second = await importBackup(dev.db, file, mode);
      const third = await importBackup(dev.db, viaJson(file), mode);
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(await snapshot(dev)).toEqual(after);
      expect(await appView(dev)).toEqual(view);
    }
  });

  it('re-importing the backup a device made of itself is harmless', async () => {
    const dev = await device('dev');
    await seedTeam(dev, 'Hawks');
    const before = await snapshot(dev);
    const file = viaJson(await exportBackup(dev.db));
    await importBackup(dev.db, file, 'merge');
    expect(await snapshot(dev)).toEqual(before);
    await importBackup(dev.db, file, 'replace');
    expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
  });

  it('a roster-only file updates the roster without touching the games already on the device', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const dev = await device('dev');
    await importBackup(dev.db, viaJson(await exportBackup(src.db)), 'replace');

    await updatePlayer(src.db, hawks.players[1].id, { name: 'Benjamin', number: '22' });
    const extra = await addPlayer(src.db, hawks.team.id, { name: 'Newcomer', number: '5' });
    await saveLineup(src.db, { id: hawks.lineup.id, teamId: hawks.team.id, name: 'Starters', playerIds: [extra.id] });
    const roster = viaJson(await exportBackup(src.db, { teamId: hawks.team.id, rosterOnly: true }));
    const gamesBefore = tables(await exportBackup(dev.db));

    expect(await importBackup(dev.db, roster, 'merge')).toEqual({ teams: 1, players: 5, games: 0 });

    expect((await getPlayer(dev.db, hawks.players[1].id))!).toMatchObject({ name: 'Benjamin', number: '22' });
    expect((await getLineup(dev.db, hawks.lineup.id))!.playerIds).toEqual([extra.id]);
    expect((await listPlayers(dev.db, hawks.team.id)).map((p) => p.name)).toContain('Newcomer');
    // archived player and all history are still there
    expect((await listPlayers(dev.db, hawks.team.id, { includeArchived: true })).some((p) => p.archivedAt !== null)).toBe(true);
    const after = tables(await exportBackup(dev.db));
    for (const prop of ['games', 'gamePlayers', 'plays', 'playPlayers'] as const) expect(after[prop]).toEqual(gamesBefore[prop]);
  });

  it('tells subscribers once, after the data is there', async () => {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    const file = viaJson(await exportBackup(src.db));
    const dev = await device('dev');
    const calls: { topics: Topic[]; teamsVisible: Promise<unknown[]> }[] = [];
    dev.db.subscribe((topics) =>
      calls.push({ topics: [...topics].sort(), teamsVisible: dev.driver.getAllAsync('SELECT id FROM teams', []) })
    );
    await importBackup(dev.db, file, 'merge');
    expect(calls).toHaveLength(1);
    expect(calls[0].topics).toEqual(['games', 'lineups', 'players', 'teams']);
    expect(await calls[0].teamsVisible).toHaveLength(1);
  });

  it('imports a hand-written file and makes it usable', async () => {
    const dev = await device('dev');
    expect(await importBackup(dev.db, parseObject(minimal()), 'merge')).toEqual({ teams: 1, players: 1, games: 1 });
    const d = (await getGameDetail(dev.db, 'g1'))!;
    expect(d.team.name).toBe('Hand Written');
    expect(d.team.fieldSize).toBeNull();
    expect(d.players).toEqual([
      {
        gameId: 'g1',
        playerId: 'p1',
        name: 'Pat',
        number: '1',
        status: 'active',
        statusNote: '',
        onField: false,
        adjustment: 0,
        counted: 1,
      },
    ]);
    expect(d.lineups.map((l) => l.playerIds)).toEqual([['p1']]);
    expect(d.lastPlay).toMatchObject({ id: 'y1', seq: 1, playerIds: ['p1'] });
    expect((await recordPlay(dev.db, 'g1', ['p1'])).seq).toBe(2);
  });
});

describe('importBackup: merging a newer export over an older copy', () => {
  async function scenario() {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const [a, b, c, , e] = hawks.players.map((p) => p.id);
    const dev = await device('dev');
    const local = await seedTeam(dev, 'Locals');
    const older = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    await importBackup(dev.db, older, 'merge');
    return { src, dev, hawks, local, older, a, b, c, e };
  }

  it('updates changed rows and replaces lineup and play membership', async () => {
    const { src, dev, hawks, local, a, b, c, e } = await scenario();
    const localBefore = tables(await exportBackup(dev.db, { teamId: local.team.id }));

    // Meanwhile, on the phone the file came from ...
    await updateTeam(src.db, hawks.team.id, { ...FOOTBALL, name: 'Hawks United', minPlays: 4, color: '#111111' });
    await updatePlayer(src.db, a, { name: 'Ava Renamed', number: '11', note: 'co-captain' });
    await saveLineup(src.db, { id: hawks.lineup.id, teamId: hawks.team.id, name: 'New starters', playerIds: [c, e] });
    await setPeriod(src.db, hawks.live.id, 3);
    await recordPlay(src.db, hawks.live.id, [b, e]);
    await adjustPlayer(src.db, hawks.live.id, c, 2);
    await setPlayerStatus(src.db, hawks.live.id, e, 'exempt', 'Hurt');
    await finishGame(src.db, hawks.live.id);
    const third = await createGame(src.db, { teamId: hawks.team.id, opponent: 'Bears', gameDate: '2026-09-19' });
    const late = await addPlayer(src.db, hawks.team.id, { name: 'Late', number: '99' });
    await recordPlay(src.db, third.id, [a, late.id]);

    const newer = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    expect(await importBackup(dev.db, newer, 'merge')).toEqual({ teams: 1, players: 5, games: 3 });

    // The device's copy of the team is now the newer one, row for row ...
    expect(tables(await exportBackup(dev.db, { teamId: hawks.team.id }))).toEqual(tables(newer));
    // ... the device's own team was not touched ...
    expect(tables(await exportBackup(dev.db, { teamId: local.team.id }))).toEqual(localBefore);
    // ... and the screens agree.
    expect(await getTeam(dev.db, hawks.team.id)).toMatchObject({ name: 'Hawks United', minPlays: 4, color: '#111111' });
    expect(await getPlayer(dev.db, a)).toMatchObject({ name: 'Ava Renamed', number: '11', note: 'co-captain' });
    const lineup = (await getLineup(dev.db, hawks.lineup.id))!;
    expect(lineup.name).toBe('New starters');
    expect([...lineup.playerIds].sort()).toEqual([c, e].sort());
    const live = (await getGameDetail(dev.db, hawks.live.id))!;
    expect(live.game).toMatchObject({ status: 'final', currentPeriod: 3 });
    expect(live.totalPlays).toBe(2);
    expect(live.players.find((p) => p.playerId === e)).toMatchObject({ status: 'exempt', statusNote: 'Hurt', counted: 1 });
    expect(live.players.find((p) => p.playerId === c)).toMatchObject({ adjustment: 2, onField: false });
    expect((await getGameDetail(dev.db, third.id))!.players.find((p) => p.playerId === late.id)).toMatchObject({ counted: 1 });
    expect(canon(await getGameDetail(dev.db, hawks.live.id))).toEqual(canon(await getGameDetail(src.db, hawks.live.id)));
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);

    // Importing it again is a no-op.
    const settled = await snapshot(dev);
    await importBackup(dev.db, newer, 'merge');
    expect(await snapshot(dev)).toEqual(settled);
  });

  it('copes with a play that was undone and counted again in the meantime', async () => {
    const { src, dev, hawks, a, b, c, e } = await scenario();
    // The older copy has play #1 of the live game crediting a + c.
    expect((await listPlays(dev.db, hawks.live.id)).map((p) => [p.seq, [...p.playerIds].sort()])).toEqual([[1, [a, c].sort()]]);

    // On the source the coach undoes it and counts it again for different players: same number, new play.
    const undone = await undoLastPlay(src.db, hawks.live.id);
    const redone = await recordPlay(src.db, hawks.live.id, [b, e]);
    expect(redone.seq).toBe(undone!.seq);
    expect(redone.id).not.toBe(undone!.id);
    await recordPlay(src.db, hawks.live.id, [b]);

    const newer = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    await importBackup(dev.db, newer, 'merge');

    const plays = await listPlays(dev.db, hawks.live.id);
    expect(canon(plays)).toEqual(canon(await listPlays(src.db, hawks.live.id)));
    expect(plays.map((p) => p.seq)).toEqual([1, 2]);
    const d = (await getGameDetail(dev.db, hawks.live.id))!;
    const counted = (playerId: string) => d.players.find((p) => p.playerId === playerId)!.counted;
    expect([counted(a), counted(b), counted(c), counted(e)]).toEqual([0, 2, 0, 1]);
    expect(tables(await exportBackup(dev.db, { teamId: hawks.team.id }))).toEqual(tables(newer));
    // counting carries on from the right number
    expect((await recordPlay(dev.db, hawks.live.id, [a])).seq).toBe(3);
  });

  it('removes a play that was undone on the source, so both phones show the same count', async () => {
    const { src, dev, hawks } = await scenario();
    await undoLastPlay(src.db, hawks.live.id);
    const newer = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    await importBackup(dev.db, newer, 'merge');
    expect(await listPlays(dev.db, hawks.live.id)).toEqual([]);
    expect((await getGameDetail(dev.db, hawks.live.id))!.totalPlays).toBe(0);
    expect(tables(await exportBackup(dev.db, { teamId: hawks.team.id }))).toEqual(tables(newer));
    expect((await dev.driver.getAllAsync('SELECT * FROM play_players WHERE play_id NOT IN (SELECT id FROM plays)', []))).toEqual([]);
  });

  it('merging an older file back never deletes games or players the file does not mention', async () => {
    const { src, dev, hawks, older, a } = await scenario();
    await recordPlay(src.db, hawks.live.id, [a]);
    const third = await createGame(src.db, { teamId: hawks.team.id, opponent: 'Bears', gameDate: '2026-09-19' });
    await recordPlay(src.db, third.id, [a]);
    const late = await addPlayer(src.db, hawks.team.id, { name: 'Late', number: '99' });
    const newer = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    await importBackup(dev.db, newer, 'merge');

    await importBackup(dev.db, older, 'merge');

    // rows the older file knows about are back to the file's version ...
    expect((await listPlays(dev.db, hawks.live.id)).map((p) => p.seq)).toEqual([1]);
    // ... and the rest is still there
    expect(await getGame(dev.db, third.id)).not.toBeNull();
    expect((await getGameDetail(dev.db, third.id))!.totalPlays).toBe(1);
    expect(await getPlayer(dev.db, late.id)).not.toBeNull();
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
  });
});

describe('importBackup: awkward content', () => {
  const EVIL = {
    team: "Robert'); DROP TABLE teams;--",
    player: `"; DELETE FROM players WHERE '1'='1`,
    number: "';--",
    note: "x' OR '1'='1' /* c */ -- \\ % _ ?1 :a @b $c",
    lineup: "'); DROP TABLE lineups;--",
    opponent: "' UNION SELECT * FROM teams --",
    // includes U+2028, a line separator that is legal in JSON but has tripped up many a parser
    notes: `line1\nline2\t"quoted" \\n 'tick' \${x} ${String.fromCharCode(0x2028)} </script>`,
    statusNote: "'; UPDATE games SET status='final';--",
    unit: "play'; --",
    period: 'Quarter"); --',
  };

  async function evilDevice() {
    const src = await device('src');
    const team = await createTeam(src.db, {
      ...FOOTBALL,
      name: EVIL.team,
      unitSingular: EVIL.unit,
      unitPlural: `${EVIL.unit}s`,
      periodName: EVIL.period,
    });
    const [p, q] = await addPlayers(src.db, team.id, [
      { name: EVIL.player, number: EVIL.number, note: EVIL.note },
      { name: '李小龙 🐉 Ünïcödé', number: '007' },
    ]);
    const lineup = await saveLineup(src.db, { teamId: team.id, name: EVIL.lineup, playerIds: [p.id, q.id] });
    const game = await createGame(src.db, { teamId: team.id, opponent: EVIL.opponent, gameDate: '2026-09-12', notes: EVIL.notes });
    await recordPlay(src.db, game.id, [p.id, q.id]);
    await setPlayerStatus(src.db, game.id, q.id, 'exempt', EVIL.statusNote);
    return { src, team, p, q, lineup, game };
  }

  it('stores injection-looking text verbatim in the first place', async () => {
    const { src, team, p, q, lineup, game } = await evilDevice();
    expect(await getTeam(src.db, team.id)).toMatchObject({
      name: EVIL.team,
      unitSingular: EVIL.unit,
      unitPlural: `${EVIL.unit}s`,
      periodName: EVIL.period,
    });
    expect(await getPlayer(src.db, p.id)).toMatchObject({ name: EVIL.player, number: EVIL.number, note: EVIL.note });
    expect((await getLineup(src.db, lineup.id))!.name).toBe(EVIL.lineup);
    const d = (await getGameDetail(src.db, game.id))!;
    expect(d.game).toMatchObject({ opponent: EVIL.opponent, notes: EVIL.notes, unitSingular: EVIL.unit });
    expect(d.players.find((x) => x.playerId === q.id)!.statusNote).toBe(EVIL.statusNote);
    expect(d.players.find((x) => x.playerId === p.id)).toMatchObject({ name: EVIL.player, number: EVIL.number });
  });

  it('carries it through export, JSON and import without altering a character or running any of it', async () => {
    const { src, team, p, q, lineup, game } = await evilDevice();
    const text = JSON.stringify(await exportBackup(src.db));
    const file = parseBackup(text);

    for (const mode of ['replace', 'merge'] as const) {
      const dev = await device(`dev-${mode}`);
      const local = await seedTeam(dev, 'Locals');
      await importBackup(dev.db, file, mode);

      // every table is still there, with the right number of rows
      const counts = await rowCounts(dev);
      const localRows = mode === 'merge' ? 1 : 0;
      expect(counts.teams).toBe(1 + localRows);
      expect(counts.players).toBe(2 + localRows * SEED_ROWS.players);
      expect(counts.games).toBe(1 + localRows * SEED_ROWS.games);
      expect((await getTeam(dev.db, local.team.id)) !== null).toBe(mode === 'merge');

      expect(await getTeam(dev.db, team.id)).toEqual(await getTeam(src.db, team.id));
      expect(await getPlayer(dev.db, p.id)).toEqual(await getPlayer(src.db, p.id));
      expect(await getPlayer(dev.db, q.id)).toMatchObject({ name: '李小龙 🐉 Ünïcödé', number: '007' });
      expect((await getLineup(dev.db, lineup.id))!.name).toBe(EVIL.lineup);
      const d = (await getGameDetail(dev.db, game.id))!;
      expect(d.game).toMatchObject({ opponent: EVIL.opponent, notes: EVIL.notes, status: 'live' });
      expect(d.players.find((x) => x.playerId === q.id)!.statusNote).toBe(EVIL.statusNote);
      expect(canon(d)).toEqual(canon(await getGameDetail(src.db, game.id)));

      // a second generation of the file is identical to the first
      const again = await exportBackup(dev.db, { teamId: team.id });
      expect(tables(again)).toEqual(tables(file));
      expect(tables(parseBackup(JSON.stringify(again)))).toEqual(tables(file));
    }
  });

  it('keeps numbers that look like other things as text', async () => {
    const src = await device('src');
    const team = await createTeam(src.db, { ...FOOTBALL, name: '1234' });
    const drafts = [
      { name: '007', number: '007' },
      { name: '00', number: '00' },
      { name: '0', number: '0' },
      { name: '1e3', number: '1e3' },
      { name: 'null', number: 'null' },
      { name: 'true', number: '0x1F' },
      { name: '12', number: '12' },
      { name: '-0', number: '-0' },
      { name: '1.50', number: '1.50' },
    ];
    await addPlayers(src.db, team.id, drafts);
    const game = await createGame(src.db, { teamId: team.id, opponent: '42', gameDate: '2026-09-12', notes: '0' });

    const dev = await device('dev');
    await importBackup(dev.db, viaJson(await exportBackup(src.db)), 'replace');

    const got = await listPlayers(dev.db, team.id);
    expect(got.map((p) => ({ name: p.name, number: p.number })).sort((x, y) => x.name.localeCompare(y.name))).toEqual(
      [...drafts].sort((x, y) => x.name.localeCompare(y.name))
    );
    expect((await getTeam(dev.db, team.id))!.name).toBe('1234');
    expect(await getGame(dev.db, game.id)).toMatchObject({ opponent: '42', notes: '0' });
    const kinds = await dev.driver.getAllAsync(
      `SELECT DISTINCT typeof(p.name) AS a, typeof(p.number) AS b, typeof(gp.name) AS c, typeof(gp.number) AS d
         FROM players p JOIN game_players gp ON gp.player_id = p.id`,
      []
    );
    expect(kinds).toEqual([{ a: 'text', b: 'text', c: 'text', d: 'text' }]);
    // and they still sort the way a coach expects
    expect((await getGameDetail(dev.db, game.id))!.players.map((p) => p.number).slice(0, 4)).toEqual(['0', '00', '007', '12']);
  });

  it('a team made from absurdly long text still produces a backup that can be restored', async () => {
    const src = await device('src');
    const long = 'Long text '.repeat(3000);
    const team = await createTeam(src.db, {
      ...FOOTBALL,
      name: long,
      sportKey: long,
      color: long,
      unitSingular: long,
      unitPlural: long,
      periodName: long,
    });
    const [p] = await addPlayers(src.db, team.id, [{ name: long, number: long, note: long }]);
    await saveLineup(src.db, { teamId: team.id, name: long, playerIds: [p.id] });
    const game = await createGame(src.db, { teamId: team.id, opponent: long, gameDate: '2026-09-12', notes: long });
    await setPlayerStatus(src.db, game.id, p.id, 'exempt', long);

    const exported = await exportBackup(src.db);
    for (const table of BACKUP_TABLES) {
      for (const row of exported[table.prop]) {
        for (const value of Object.values(row)) {
          if (typeof value === 'string') expect(value.length).toBeLessThanOrEqual(2000);
        }
      }
    }
    const file = viaJson(exported);
    const dev = await device('dev');
    await importBackup(dev.db, file, 'replace');
    expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
    expect(await getTeam(dev.db, team.id)).toEqual(await getTeam(src.db, team.id));
  });

  it('a count that someone tried to break with infinity still exports and restores', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const a = hawks.players[0].id;
    for (const delta of [Infinity, -Infinity, NaN]) await adjustPlayer(src.db, hawks.live.id, a, delta).catch(() => undefined);
    await adjustPlayer(src.db, hawks.live.id, a, 2);
    const exported = await exportBackup(src.db);
    expect(exported.gamePlayers.every((r) => Number.isSafeInteger(r.adjustment))).toBe(true);
    const dev = await device('dev');
    await importBackup(dev.db, viaJson(exported), 'replace');
    expect(canon(await getGameDetail(dev.db, hawks.live.id))).toEqual(canon(await getGameDetail(src.db, hawks.live.id)));
  });
});

describe('importBackup: damaged files change nothing', () => {
  type Damage = [label: string, apply: (file: BackupFile) => void];

  const sameGame = (file: BackupFile) => {
    const first = file.plays[0];
    const second = file.plays.find((p) => p !== first && p.game_id === first.game_id)!;
    return [first, second];
  };

  const DANGLING: Damage[] = [
    ['a player whose team is not there', (f) => (f.players[0].team_id = 'ghost')],
    ['a lineup whose team is not there', (f) => (f.lineups[0].team_id = 'ghost')],
    ['a lineup member whose lineup is not there', (f) => (f.lineupPlayers[0].lineup_id = 'ghost')],
    ['a lineup member whose player is not there', (f) => (f.lineupPlayers[0].player_id = 'ghost')],
    ['a game whose team is not there', (f) => (f.games[0].team_id = 'ghost')],
    ['a game line whose game is not there', (f) => (f.gamePlayers[0].game_id = 'ghost')],
    ['a game line whose player is not there', (f) => (f.gamePlayers[0].player_id = 'ghost')],
    ['a play whose game is not there', (f) => (f.plays[0].game_id = 'ghost')],
    ['a play credit whose play is not there', (f) => (f.playPlayers[0].play_id = 'ghost')],
    ['a play credit whose player is not there (the very last row)', (f) => (f.playPlayers[f.playPlayers.length - 1].player_id = 'ghost')],
    ['an empty reference', (f) => (f.gamePlayers[2].player_id = '')],
    ['every player missing', (f) => (f.players = [])],
    ['every game missing', (f) => (f.games = [])],
    ['every play missing', (f) => (f.plays = [])],
    ['every lineup missing', (f) => (f.lineups = [])],
    ['the team swapped for a different one', (f) => (f.teams = [{ ...f.teams[0], id: 'someone-else' }])],
  ];

  const INVALID: Damage[] = [
    ['a game with an unknown status', (f) => (f.games[0].status = 'paused')],
    ['a game with a status in capitals', (f) => (f.games[1].status = 'LIVE')],
    ['a game with an empty status', (f) => (f.games[1].status = '')],
    ['a game with a padded status', (f) => (f.games[0].status = ' final')],
    ['a game line with an unknown status', (f) => (f.gamePlayers[3].status = 'benched')],
    ['a game line with a status in capitals', (f) => (f.gamePlayers[0].status = 'Active')],
    ['a game line with an empty status (the last row)', (f) => (f.gamePlayers[f.gamePlayers.length - 1].status = '')],
    ['two plays with the same number in one game', (f) => { const [first, second] = sameGame(f); second.seq = first.seq; }],
  ];

  async function setup() {
    const src = await device('src');
    await seedTeam(src, 'Hawks');
    const good = viaJson(await exportBackup(src.db));

    const dev = await device('dev');
    await seedTeam(dev, 'Locals');
    await seedTeam(dev, 'Visitors');
    await saveSettings(dev.db, { theme: 'dark', onboarded: true });
    const listener = jest.fn();
    dev.db.subscribe(listener);
    return { good, dev, listener };
  }

  for (const mode of ['merge', 'replace'] as const) {
    it.each([...DANGLING, ...INVALID])(`${mode}: %s`, async (_label, apply) => {
      const { good, dev, listener } = await setup();
      const damaged = JSON.parse(JSON.stringify(good)) as BackupFile;
      apply(damaged);
      // The damage is not something the file-format check can see ...
      const file = viaJson(damaged);
      const before = await snapshot(dev);
      const countsBefore = await rowCounts(dev);

      // ... so the import itself has to refuse it,
      const attempt = importBackup(dev.db, file, mode);
      await expect(attempt).rejects.toBeInstanceOf(BackupError);
      await expect(attempt).rejects.toThrow(/damaged/);

      // leave every row of every table exactly as it was,
      expect(await snapshot(dev)).toEqual(before);
      expect(await rowCounts(dev)).toEqual(countsBefore);
      expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
      // tell nobody,
      expect(listener).not.toHaveBeenCalled();
      // and leave the device able to import the undamaged file straight afterwards.
      await expect(importBackup(dev.db, good, mode)).resolves.toEqual({ teams: 1, players: 4, games: 2 });
      expect(listener).toHaveBeenCalledTimes(1);
      expect((await listTeams(dev.db)).map((x) => x.name)).toEqual(
        mode === 'merge' ? ['Hawks', 'Locals', 'Visitors'] : ['Hawks']
      );
    });
  }

  it('a damaged newer copy of a team already on the device leaves the older copy intact', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const dev = await device('dev');
    await seedTeam(dev, 'Locals');
    await importBackup(dev.db, viaJson(await exportBackup(src.db)), 'merge');

    await updateTeam(src.db, hawks.team.id, { ...FOOTBALL, name: 'Hawks v2' });
    await saveLineup(src.db, { id: hawks.lineup.id, teamId: hawks.team.id, name: 'Changed', playerIds: [] });
    await undoLastPlay(src.db, hawks.live.id);
    await recordPlay(src.db, hawks.live.id, [hawks.players[1].id]);
    const newer = JSON.parse(JSON.stringify(await exportBackup(src.db))) as BackupFile;
    // the last row of the last table is bad: everything before it will already have been written
    newer.playPlayers[newer.playPlayers.length - 1].player_id = 'ghost';

    const before = await snapshot(dev);
    const view = await appView(dev);
    for (const mode of ['merge', 'replace'] as const) {
      await expect(importBackup(dev.db, viaJson(newer), mode)).rejects.toBeInstanceOf(BackupError);
      expect(await snapshot(dev)).toEqual(before);
      expect(await appView(dev)).toEqual(view);
    }
    expect((await getTeam(dev.db, hawks.team.id))!.name).toBe('Hawks');
    expect((await getLineup(dev.db, hawks.lineup.id))!.name).toBe('Starters');
  });

  it('several bad imports in a row, mixed with normal use, never leave a trace', async () => {
    const { good, dev } = await setup();
    const bad = JSON.parse(JSON.stringify(good)) as BackupFile;
    bad.games[0].status = 'bogus';
    const before = await snapshot(dev);
    const results = await Promise.allSettled([
      importBackup(dev.db, viaJson(bad), 'replace'),
      listTeams(dev.db),
      importBackup(dev.db, viaJson(bad), 'merge'),
      exportBackup(dev.db),
      importBackup(dev.db, viaJson(bad), 'replace'),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'rejected', 'fulfilled', 'rejected']);
    expect((results[1] as PromiseFulfilledResult<unknown[]>).value).toHaveLength(2);
    expect(await snapshot(dev)).toEqual(before);
  });
});
