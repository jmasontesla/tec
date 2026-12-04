import { randomUUID } from 'node:crypto';

import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { TEAM_COLORS } from '../../constants/theme';
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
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
  deleteGame,
  finishGame,
  getGame,
  getGameDetail,
  listGames,
  listPlays,
  recordPlay,
  reopenGame,
  setOnField,
  setPeriod,
  setPlayerStatus,
  undoLastPlay,
} from '../repos/games';
import { getLineup, listLineups, saveLineup } from '../repos/lineups';
import { addPlayer, addPlayers, getPlayer, listPlayers, removePlayer, updatePlayer } from '../repos/players';
import { loadSettings, saveSettings } from '../repos/settings';
import { createTeam, getTeam, listTeams, updateTeam, type TeamInput } from '../repos/teams';
import { MAX_EXTRA_PERIODS } from '../../domain/stats';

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
    // In a column without limits of its own the largest safe integers are fine, as are negative
    // ones and exponent notation for whole numbers.
    for (const literal of ['9007199254740991', '-9007199254740991', '0', '-3', '3e0', '3.0']) {
      const json = JSON.stringify(minimal()).replace('"sort_order":0', `"sort_order":${literal}`);
      expect(json).toContain(`"sort_order":${literal}`);
      expect(parseBackup(json).lineups[0].sort_order).toBe(Number(literal));
    }
    for (const literal of ['3e0', '3.0', '0', '999', '9.99e2']) {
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
    expectRejected(huge, /more than this app can load/);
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

  it('reads a file that starts with a byte-order mark', () => {
    // Some Windows programs put this invisible character in front of a text file they save.
    const mark = String.fromCharCode(0xfeff);
    const text = JSON.stringify(minimal());
    expect(parseBackup(mark + text)).toEqual(parseBackup(text));
    expectRejected(`${mark}not json`, /not a backup from this app/);
    expectRejected(mark, /not a backup from this app/);
    // only one, and only at the very start
    expectRejected(mark + mark + text, /not a backup from this app/);
  });

  describe('ids', () => {
    const ID_COLUMNS = BACKUP_TABLES.flatMap((table) =>
      Object.keys(table.columns)
        .filter((column) => column === 'id' || column.endsWith('_id'))
        .map((column) => ({ table, column }))
    );

    /** A valid file in which one id is replaced everywhere it is used, so only the id itself can be at fault. */
    const renamed = (from: string, to: string) =>
      JSON.parse(JSON.stringify(minimal()).split(`"${from}"`).join(JSON.stringify(to))) as ReturnType<typeof minimal>;

    it('knows every column that holds an id', () => {
      expect(ID_COLUMNS.map(({ table, column }) => `${table.name}.${column}`)).toEqual([
        'teams.id',
        'players.id',
        'players.team_id',
        'lineups.id',
        'lineups.team_id',
        'lineup_players.lineup_id',
        'lineup_players.player_id',
        'games.id',
        'games.team_id',
        'game_players.game_id',
        'game_players.player_id',
        'plays.id',
        'plays.game_id',
        'play_players.play_id',
        'play_players.player_id',
      ]);
    });

    it('accepts every id the app makes, and the ids used in tests', () => {
      const good = [
        randomUUID(),
        '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
        '3F2504E0-4F89-41D3-9A0C-0305E82C3301',
        'id-1',
        'src-12',
        'dev-merge-7',
        't1',
        'A_b-9',
        'x',
        '0',
        'x'.repeat(64),
        // only the exact reserved words are refused
        'New',
        'news',
        'renew',
        'proto',
        '__proto',
        'Constructor',
      ];
      for (const id of good) {
        for (const from of ['t1', 'p1', 'l1', 'g1', 'y1']) {
          const file = renamed(from, id === from ? `${id}x` : id);
          expect([id, from, parseObject(file).teams.length]).toEqual([id, from, 1]);
        }
      }
    });

    const BAD_IDS = [
      '',
      'x'.repeat(65),
      'new',
      '__proto__',
      'constructor',
      'prototype',
      'a/b',
      'a b',
      ' a',
      'a.b',
      '../x',
      'a?b',
      'a#b',
      'a%20b',
      'é',
      '😀',
      'a\nb',
      "' OR '1'='1",
    ];

    it.each(BAD_IDS)('refuses %j in every id column', (bad) => {
      for (const { table, column } of ID_COLUMNS) {
        const file = minimal();
        file[table.prop][0][column] = bad;
        expectRejected(JSON.stringify(file), new RegExp(`unreadable "${column}" in ${table.name}`));
      }
      // ... and also when the id is used consistently, so that nothing else about the file is wrong
      for (const from of ['t1', 'p1', 'l1', 'g1', 'y1']) {
        expectRejected(JSON.stringify(renamed(from, bad)), /unreadable "(\w+_)?id" in \w+/);
      }
    });

    it('a "__proto__" id written straight into the text is refused too, and pollutes nothing', () => {
      const text = JSON.stringify(minimal()).split('"p1"').join('"__proto__"');
      expectRejected(text, /unreadable "id" in players/);
      expect(Object.keys(Object.prototype)).toEqual([]);
    });
  });

  describe('values the app could never have written', () => {
    type Edit = [table: BackupTableProp, column: string, value: unknown];
    const LAST_PERIOD = 20 + MAX_EXTRA_PERIODS;

    const REFUSED: Edit[] = [
      ['teams', 'min_plays', -1],
      ['teams', 'min_plays', -5],
      ['teams', 'min_plays', 1000],
      ['teams', 'min_plays', 9007199254740991],
      ['teams', 'field_size', 0],
      ['teams', 'field_size', -1],
      ['teams', 'field_size', 100],
      ['teams', 'period_count', 0],
      ['teams', 'period_count', -3],
      ['teams', 'period_count', 21],
      ['teams', 'period_count', 4294967296],
      ['teams', 'color', ''],
      ['teams', 'color', 'nonsense'],
      ['teams', 'color', 'red'],
      ['teams', 'color', '#fff'],
      ['teams', 'color', '#12345'],
      ['teams', 'color', '#1234567'],
      ['teams', 'color', '#12345G'],
      ['teams', 'color', '1B4FD8'],
      ['teams', 'color', ' #1B4FD8'],
      ['teams', 'color', '#1B4FD8\n'],
      ['teams', 'color', 'url(javascript:alert(1))'],
      ['games', 'min_plays', -1],
      ['games', 'min_plays', 1000],
      ['games', 'field_size', 0],
      ['games', 'field_size', 100],
      ['games', 'period_count', 0],
      ['games', 'period_count', 21],
      ['games', 'period_count', 9007199254740991],
      ['games', 'current_period', 0],
      ['games', 'current_period', -3],
      ['games', 'current_period', LAST_PERIOD + 1],
      ['games', 'current_period', 5000000000],
      ['games', 'current_period', 9007199254740991],
      ['games', 'status', 'paused'],
      ['games', 'status', 'LIVE'],
      ['games', 'status', ' final'],
      ['games', 'status', ''],
      ['games', 'status', 'active'],
      ['games', 'game_date', ''],
      ['games', 'game_date', 'garbage'],
      ['games', 'game_date', '12/09/2026'],
      ['games', 'game_date', '2026-9-12'],
      ['games', 'game_date', '2026-02-30'],
      ['games', 'game_date', '2025-02-29'],
      ['games', 'game_date', '2026-13-01'],
      ['games', 'game_date', '2026-00-10'],
      ['games', 'game_date', '2026-09-31'],
      ['games', 'game_date', '2026-09-12T10:00:00Z'],
      ['games', 'game_date', ' 2026-09-12'],
      ['games', 'game_date', '2026-09-12\n'],
      ['gamePlayers', 'status', 'benched'],
      ['gamePlayers', 'status', 'Active'],
      ['gamePlayers', 'status', ''],
      ['gamePlayers', 'status', 'live'],
      ['gamePlayers', 'on_field', 2],
      ['gamePlayers', 'on_field', 7],
      ['gamePlayers', 'on_field', -1],
      ['plays', 'seq', 0],
      ['plays', 'seq', -1],
      ['plays', 'period', 0],
      ['plays', 'period', -1],
      ['plays', 'period', LAST_PERIOD + 1],
      ['plays', 'period', 3000000],
      ['plays', 'period', 4000000000],
      ['plays', 'period', 4294967296],
    ];

    it.each(REFUSED)('refuses %s.%s = %j', (prop, column, value) => {
      const file = minimal();
      file[prop][0][column] = value;
      const table = BACKUP_TABLES.find((t) => t.prop === prop)!;
      expectRejected(JSON.stringify(file), new RegExp(`unreadable "${column}" in ${table.name}`));
    });

    const ACCEPTED: Edit[] = [
      ['teams', 'min_plays', 0],
      ['teams', 'min_plays', 999],
      ['teams', 'field_size', null],
      ['teams', 'field_size', 1],
      ['teams', 'field_size', 99],
      ['teams', 'period_count', 1],
      ['teams', 'period_count', 20],
      ['teams', 'color', '#000000'],
      ['teams', 'color', '#abcdef'],
      ['teams', 'color', '#ABCDEF'],
      ...TEAM_COLORS.map((color): Edit => ['teams', 'color', color]),
      ['games', 'min_plays', 0],
      ['games', 'min_plays', 999],
      ['games', 'field_size', null],
      ['games', 'field_size', 1],
      ['games', 'field_size', 99],
      ['games', 'period_count', 1],
      ['games', 'period_count', 20],
      ['games', 'current_period', 1],
      ['games', 'current_period', LAST_PERIOD],
      ['games', 'status', 'live'],
      ['games', 'status', 'final'],
      ['games', 'game_date', '2024-02-29'],
      ['games', 'game_date', '2000-02-29'],
      ['games', 'game_date', '0001-01-01'],
      ['games', 'game_date', '9999-12-31'],
      ['gamePlayers', 'status', 'active'],
      ['gamePlayers', 'status', 'absent'],
      ['gamePlayers', 'status', 'exempt'],
      ['gamePlayers', 'on_field', 0],
      ['gamePlayers', 'on_field', 1],
      ['gamePlayers', 'adjustment', -9007199254740991],
      ['gamePlayers', 'adjustment', 9007199254740991],
      ['plays', 'seq', 1],
      ['plays', 'seq', 9007199254740991],
      ['plays', 'period', 1],
      ['plays', 'period', LAST_PERIOD],
    ];

    it.each(ACCEPTED)('accepts %s.%s = %j', (prop, column, value) => {
      const file = minimal();
      file[prop][0][column] = value;
      expect(parseObject(file)[prop][0][column]).toBe(value);
    });
  });

  describe('rows that do not fit together', () => {
    type Damage = [label: string, apply: (file: ReturnType<typeof minimal>) => void];

    /** A second team with a player, lineup, game and play of its own, added to the hand-written file. */
    function twoTeams() {
      const file = minimal();
      file.teams.push({ ...file.teams[0], id: 't2', name: 'Second' });
      file.players.push({ ...file.players[0], id: 'p2', team_id: 't2' });
      file.lineups.push({ ...file.lineups[0], id: 'l2', team_id: 't2' });
      file.lineupPlayers.push({ lineup_id: 'l2', player_id: 'p2' });
      file.games.push({ ...file.games[0], id: 'g2', team_id: 't2' });
      file.gamePlayers.push({ ...file.gamePlayers[0], game_id: 'g2', player_id: 'p2' });
      file.plays.push({ ...file.plays[0], id: 'y2', game_id: 'g2' });
      file.playPlayers.push({ play_id: 'y2', player_id: 'p2' });
      return file;
    }

    it('accepts a file with two complete teams', () => {
      expect(parseObject(twoTeams()).teams).toHaveLength(2);
    });

    const DANGLING: Damage[] = [
      ['a player whose team is not in the file', (f) => (f.players[0].team_id = 'ghost')],
      ['a lineup whose team is not in the file', (f) => (f.lineups[0].team_id = 'ghost')],
      ['a game whose team is not in the file', (f) => (f.games[0].team_id = 'ghost')],
      ['a lineup member whose lineup is not in the file', (f) => (f.lineupPlayers[0].lineup_id = 'ghost')],
      ['a lineup member whose player is not in the file', (f) => (f.lineupPlayers[0].player_id = 'ghost')],
      ['a game line whose game is not in the file', (f) => (f.gamePlayers[0].game_id = 'ghost')],
      ['a game line whose player is not in the file', (f) => (f.gamePlayers[0].player_id = 'ghost')],
      ['a play whose game is not in the file', (f) => (f.plays[0].game_id = 'ghost')],
      ['a play credit whose play is not in the file', (f) => (f.playPlayers[0].play_id = 'ghost')],
      ['a play credit whose player is not in the file', (f) => (f.playPlayers[0].player_id = 'ghost')],
      ['children without any players', (f) => (f.players = [])],
      ['game lines and plays without any games', (f) => (f.games = [])],
      ['play credits without any plays', (f) => (f.plays = [])],
      ['lineup members without any lineups', (f) => (f.lineups = [])],
      ['rows that belong to a team that was swapped for another', (f) => (f.teams[0].id = 'someone-else')],
    ];

    const WRONG_TEAM: Damage[] = [
      ['a lineup that lists another team’s player', (f) => (f.lineupPlayers[0].player_id = 'p2')],
      ['a game that lists another team’s player', (f) => (f.gamePlayers[0].player_id = 'p2')],
      ['a play credited to another team’s player', (f) => (f.playPlayers[0].player_id = 'p2')],
      ['a play credit that reaches into another team’s game', (f) => (f.playPlayers[0].play_id = 'y2')],
    ];

    const TWICE: Damage[] = [
      ['the same team twice', (f) => f.teams.push({ ...f.teams[0] })],
      ['one player id under two teams', (f) => f.players.push({ ...f.players[0], team_id: 't2' })],
      ['the same lineup twice', (f) => f.lineups.push({ ...f.lineups[0], name: 'Again' })],
      ['one game id under two teams', (f) => f.games.push({ ...f.games[0], team_id: 't2' })],
      ['one play id under two games', (f) => f.plays.push({ ...f.plays[0], game_id: 'g2', seq: 9 })],
    ];

    it.each([...DANGLING, ...WRONG_TEAM, ...TWICE])('refuses %s', (_label, apply) => {
      const file = twoTeams();
      apply(file);
      expectRejected(JSON.stringify(file), /That backup file is damaged\./);
    });
  });

  describe('more rows than any season could fill', () => {
    const many = <T,>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i));
    const TOO_BIG = /more than this app can load/;

    it('has limits far above real use, and far below what makes the app crawl', () => {
      expect(BACKUP_LIMITS).toEqual({
        rows: {
          teams: 500,
          players: 50_000,
          lineups: 20_000,
          lineupPlayers: 500_000,
          games: 20_000,
          gamePlayers: 500_000,
          plays: 500_000,
          playPlayers: 500_000,
        },
        playersPerTeam: 1_000,
        lineupsPerTeam: 500,
        gamesPerTeam: 2_000,
        playsPerGame: 5_000,
      });
    });

    it('limits the number of teams', () => {
      const file = minimal();
      const team = file.teams[0];
      file.teams = many(BACKUP_LIMITS.rows.teams, (i) => ({ ...team, id: i === 0 ? 't1' : `t-${i}` }));
      expect(parseObject(file).teams).toHaveLength(500);
      file.teams.push({ ...team, id: 'one-too-many' });
      expectRejected(JSON.stringify(file), TOO_BIG);
    });

    it('limits the players of one team', () => {
      const file = minimal();
      const player = file.players[0];
      file.players = many(BACKUP_LIMITS.playersPerTeam, (i) => ({ ...player, id: i === 0 ? 'p1' : `p-${i}` }));
      expect(parseObject(file).players).toHaveLength(1_000);
      file.players.push({ ...player, id: 'one-too-many' });
      expectRejected(JSON.stringify(file), TOO_BIG);
      // the same players spread over two teams are fine
      file.teams.push({ ...file.teams[0], id: 't2' });
      file.players[file.players.length - 1].team_id = 't2';
      expect(parseObject(file).players).toHaveLength(1_001);
    });

    it('limits the lineups of one team', () => {
      const file = minimal();
      const lineup = file.lineups[0];
      file.lineups = many(BACKUP_LIMITS.lineupsPerTeam, (i) => ({ ...lineup, id: i === 0 ? 'l1' : `l-${i}` }));
      expect(parseObject(file).lineups).toHaveLength(500);
      file.lineups.push({ ...lineup, id: 'one-too-many' });
      expectRejected(JSON.stringify(file), TOO_BIG);
    });

    it('limits the games of one team', () => {
      const file = minimal();
      const game = file.games[0];
      file.games = many(BACKUP_LIMITS.gamesPerTeam, (i) => ({ ...game, id: i === 0 ? 'g1' : `g-${i}` }));
      expect(parseObject(file).games).toHaveLength(2_000);
      file.games.push({ ...game, id: 'one-too-many' });
      expectRejected(JSON.stringify(file), TOO_BIG);
    });

    it('limits the plays of one game', () => {
      const file = minimal();
      const play = file.plays[0];
      file.plays = many(BACKUP_LIMITS.playsPerGame, (i) => ({ ...play, id: i === 0 ? 'y1' : `y-${i}`, seq: i + 1 }));
      expect(parseObject(file).plays).toHaveLength(5_000);
      file.plays.push({ ...play, id: 'one-too-many', seq: 5_001 });
      expectRejected(JSON.stringify(file), TOO_BIG);
    });

    it.each(['players', 'lineups', 'games'] as const)('limits the %s in the whole file', (prop) => {
      // Spread over as many teams as it takes to stay under the limit for one team.
      const file = minimal();
      const limit = BACKUP_LIMITS.rows[prop];
      const teams = 100;
      file.teams = many(teams, (i) => ({ ...file.teams[0], id: `t-${i}` }));
      for (const other of PROPS.filter((p) => p !== 'teams')) file[other] = [];
      const row = minimal()[prop][0];
      file[prop] = many(limit, (i) => ({ ...row, id: `r-${i}`, team_id: `t-${i % teams}` }));
      expect(parseObject(file)[prop]).toHaveLength(limit);
      file[prop].push({ ...row, id: 'one-too-many', team_id: 't-0' });
      expectRejected(JSON.stringify(file), TOO_BIG);
    });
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

  it('merging an older file back changes nothing: the newer copy on the device wins', async () => {
    const { src, dev, hawks, older, a } = await scenario();
    await recordPlay(src.db, hawks.live.id, [a]);
    const third = await createGame(src.db, { teamId: hawks.team.id, opponent: 'Bears', gameDate: '2026-09-19' });
    await recordPlay(src.db, third.id, [a]);
    const late = await addPlayer(src.db, hawks.team.id, { name: 'Late', number: '99' });
    const newer = viaJson(await exportBackup(src.db, { teamId: hawks.team.id }));
    await importBackup(dev.db, newer, 'merge');
    const settled = await snapshot(dev);

    await importBackup(dev.db, older, 'merge');

    // the play counted since the older file was made is still there ...
    expect((await listPlays(dev.db, hawks.live.id)).map((p) => p.seq)).toEqual([1, 2]);
    // ... and so is everything the older file does not mention
    expect(await getGame(dev.db, third.id)).not.toBeNull();
    expect((await getGameDetail(dev.db, third.id))!.totalPlays).toBe(1);
    expect(await getPlayer(dev.db, late.id)).not.toBeNull();
    expect(await snapshot(dev)).toEqual(settled);
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
  });
});

describe('importBackup: merging an older backup into newer data', () => {
  /** The rows of `file` that belong to one game, as `tables` writes them. */
  function gameRows(file: BackupFile, gameId: string): Record<BackupTableProp, string[]> {
    const playIds = new Set(file.plays.filter((p) => p.game_id === gameId).map((p) => p.id));
    return tables({
      ...file,
      teams: [],
      players: [],
      lineups: [],
      lineupPlayers: [],
      games: file.games.filter((g) => g.id === gameId),
      gamePlayers: file.gamePlayers.filter((r) => r.game_id === gameId),
      plays: file.plays.filter((p) => p.game_id === gameId),
      playPlayers: file.playPlayers.filter((r) => playIds.has(r.play_id)),
    });
  }

  it('keeps everything that changed on the phone since the backup, and brings back what was deleted', async () => {
    const dev = await device('dev');
    const hawks = await seedTeam(dev, 'Hawks');
    const [a, b, c, , e] = hawks.players.map((p) => p.id);
    const gone = await createGame(dev.db, { teamId: hawks.team.id, opponent: 'Bears', gameDate: '2026-09-01' });
    await recordPlay(dev.db, gone.id, [a, e]);
    await finishGame(dev.db, gone.id);
    const backup = viaJson(await exportBackup(dev.db));

    // Since the backup: the finished game was reopened and counted on, corrected and ended again ...
    await reopenGame(dev.db, hawks.done.id);
    await recordPlay(dev.db, hawks.done.id, [a, b]);
    await recordPlay(dev.db, hawks.done.id, [b]);
    await recordPlay(dev.db, hawks.done.id, [a]);
    await adjustPlayer(dev.db, hawks.done.id, a, 1);
    await setPlayerStatus(dev.db, hawks.done.id, b, 'exempt', 'Left early');
    await finishGame(dev.db, hawks.done.id);
    // ... the game in progress moved on ...
    await recordPlay(dev.db, hawks.live.id, [b, c]);
    // ... and the roster, the team's rule and a lineup were edited. One game was deleted.
    await updatePlayer(dev.db, a, { name: 'Ava Renamed', number: '11' });
    expect(await removePlayer(dev.db, c)).toBe('archived');
    await updateTeam(dev.db, hawks.team.id, { ...FOOTBALL, name: 'Hawks', minPlays: 6 });
    await saveLineup(dev.db, { id: hawks.lineup.id, teamId: hawks.team.id, name: 'Starters v2', playerIds: [a] });
    await deleteGame(dev.db, gone.id);
    const before = await snapshot(dev);
    const viewBefore = await appView(dev);

    expect(await importBackup(dev.db, backup, 'merge')).toEqual({ teams: 1, players: 4, games: 3 });

    // What the coach sees for everything that was on the phone is exactly as it was ...
    const viewAfter = await appView(dev);
    expect(viewAfter.teams).toEqual(viewBefore.teams.map((team) => ({ ...team, gameCount: 3 })));
    expect(viewAfter.perTeam).toEqual(viewBefore.perTeam);
    for (const gameId of [hawks.done.id, hawks.live.id]) expect(viewAfter.perGame[gameId]).toEqual(viewBefore.perGame[gameId]);
    const done = (await getGameDetail(dev.db, hawks.done.id))!;
    expect(done.game.status).toBe('final');
    expect(done.totalPlays).toBe(5);
    expect(done.players.find((p) => p.playerId === a)).toMatchObject({ name: 'Hawks Ava', counted: 4, adjustment: 1 });
    expect(done.players.find((p) => p.playerId === b)).toMatchObject({ status: 'exempt', statusNote: 'Left early' });
    expect((await listPlays(dev.db, hawks.live.id)).map((p) => p.seq)).toEqual([1, 2]);
    expect(await getPlayer(dev.db, a)).toMatchObject({ name: 'Ava Renamed', number: '11' });
    expect((await getPlayer(dev.db, c))!.archivedAt).not.toBeNull();
    expect((await getTeam(dev.db, hawks.team.id))!.minPlays).toBe(6);
    expect(await getLineup(dev.db, hawks.lineup.id)).toMatchObject({ name: 'Starters v2', playerIds: [a] });

    // ... row for row, and the only thing added is the game that had been deleted, with its plays.
    const after = tables((await snapshot(dev)).file);
    const expected = tables(before.file);
    const restored = gameRows(backup, gone.id);
    for (const prop of PROPS) expect([prop, after[prop]]).toEqual([prop, [...expected[prop], ...restored[prop]].sort()]);
    expect((await getGameDetail(dev.db, gone.id))!.totalPlays).toBe(1);
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);

    // "Replace everything" is still the way to go back to the backup exactly.
    await importBackup(dev.db, backup, 'replace');
    expect(tables(await exportBackup(dev.db))).toEqual(tables(backup));
  });

  it('decides row by row: a newer game in the file still wins when the team row on the phone is newer', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const [a, b] = hawks.players.map((p) => p.id);
    const dev = await device('dev');
    await importBackup(dev.db, viaJson(await exportBackup(src.db)), 'merge');
    // The two test phones' clocks start at the same moment: move them on by hand, so that it is
    // clear which copy of each row is the newer one.
    dev.env.advance(1000);
    await updateTeam(dev.db, hawks.team.id, { ...FOOTBALL, name: 'Hawks on dev', minPlays: 9 });
    await saveLineup(dev.db, { id: hawks.lineup.id, teamId: hawks.team.id, name: 'Dev starters', playerIds: [b] });
    src.env.advance(5000);
    await recordPlay(src.db, hawks.live.id, [a, b]);
    await updatePlayer(src.db, b, { name: 'Ben from src', number: '2' });

    const newer = viaJson(await exportBackup(src.db));
    await importBackup(dev.db, newer, 'merge');

    // newer on the phone: kept
    expect(await getTeam(dev.db, hawks.team.id)).toMatchObject({ name: 'Hawks on dev', minPlays: 9 });
    expect(await getLineup(dev.db, hawks.lineup.id)).toMatchObject({ name: 'Dev starters', playerIds: [b] });
    // newer in the file: taken
    expect((await listPlays(dev.db, hawks.live.id)).map((p) => p.seq)).toEqual([1, 2]);
    expect(canon(await listPlays(dev.db, hawks.live.id))).toEqual(canon(await listPlays(src.db, hawks.live.id)));
    expect((await getPlayer(dev.db, b))!.name).toBe('Ben from src');
    expect(await dev.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
  });

  it('does not bring back a play that was undone on the phone after the backup', async () => {
    const dev = await device('dev');
    const hawks = await seedTeam(dev, 'Hawks');
    const backup = viaJson(await exportBackup(dev.db));
    const undone = await undoLastPlay(dev.db, hawks.live.id);
    expect(backup.plays.map((p) => p.id)).toContain(undone!.id);

    await importBackup(dev.db, backup, 'merge');

    expect(await listPlays(dev.db, hawks.live.id)).toEqual([]);
    expect(await dev.driver.getAllAsync('SELECT * FROM play_players WHERE play_id = ?', [undone!.id])).toEqual([]);
    // counting carries on from the right number
    expect((await recordPlay(dev.db, hawks.live.id, [hawks.players[0].id])).seq).toBe(1);
  });
});

describe('importBackup: a correction can never take a player below zero', () => {
  const lineOf = async (d: TestDb, gameId: string, playerId: string) =>
    (await getGameDetail(d.db, gameId))!.players.find((p) => p.playerId === playerId)!;

  it('drops a correction that is larger than the plays left after another phone’s newer copy came in', async () => {
    const one = await device('one');
    const team = await createTeam(one.db, FOOTBALL);
    const ava = await addPlayer(one.db, team.id, { name: 'Ava', number: '1' });
    const game = await createGame(one.db, { teamId: team.id, opponent: 'Lions', gameDate: '2026-09-12' });
    await recordPlay(one.db, game.id, [ava.id]);

    // A second phone takes the team over, and there a late player is counted and then corrected down.
    const two = await device('two');
    await importBackup(two.db, viaJson(await exportBackup(one.db)), 'merge');
    const late = await addPlayer(two.db, team.id, { name: 'Late', number: '99' });
    for (let i = 0; i < 3; i++) await recordPlay(two.db, game.id, [ava.id, late.id]);
    expect(await adjustPlayer(two.db, game.id, late.id, -2)).toBe(1);

    // Meanwhile the first phone carried on; its copy of the game is the newer one and replaces the play log.
    one.env.advance(60_000);
    await recordPlay(one.db, game.id, [ava.id]);
    await importBackup(two.db, viaJson(await exportBackup(one.db)), 'merge');

    expect((await listPlays(two.db, game.id)).map((p) => p.seq)).toEqual([1, 2]);
    expect(await lineOf(two, game.id, late.id)).toMatchObject({ counted: 0, adjustment: 0 });
    // The next plays counted for the late player show straight away, everywhere.
    await recordPlay(two.db, game.id, [late.id]);
    await recordPlay(two.db, game.id, [late.id]);
    const line = await lineOf(two, game.id, late.id);
    expect([line.counted, line.adjustment, line.counted + line.adjustment]).toEqual([2, 0, 2]);
    // One more makes the minimum of three - on the game list too (Ava, with two plays, is still short).
    expect((await listGames(two.db))[0]).toMatchObject({ eligibleCount: 2, metCount: 0 });
    await recordPlay(two.db, game.id, [late.id]);
    expect((await listGames(two.db))[0]).toMatchObject({ eligibleCount: 2, metCount: 1 });
  });

  it('leaves a correction alone when the plays it was made against are still there', async () => {
    const dev = await device('dev');
    const team = await createTeam(dev.db, FOOTBALL);
    const ava = await addPlayer(dev.db, team.id, { name: 'Ava', number: '1' });
    const game = await createGame(dev.db, { teamId: team.id, opponent: 'Lions', gameDate: '2026-09-12' });
    await recordPlay(dev.db, game.id, [ava.id]);
    const backup = viaJson(await exportBackup(dev.db));
    const late = await addPlayer(dev.db, team.id, { name: 'Late', number: '99' });
    for (let i = 0; i < 3; i++) await recordPlay(dev.db, game.id, [ava.id, late.id]);
    await adjustPlayer(dev.db, game.id, late.id, -2);

    await importBackup(dev.db, backup, 'merge');

    expect(await lineOf(dev, game.id, late.id)).toMatchObject({ counted: 3, adjustment: -2 });
    expect(await lineOf(dev, game.id, ava.id)).toMatchObject({ counted: 4, adjustment: 0 });
  });

  it.each(['merge', 'replace'] as const)('%s: repairs a file that itself has a player owing plays', async (mode) => {
    const file = minimal();
    file.gamePlayers[0].adjustment = -50;
    const dev = await device('dev');
    await importBackup(dev.db, parseObject(file), mode);
    expect(await lineOf(dev, 'g1', 'p1')).toMatchObject({ counted: 1, adjustment: -1 });
    await recordPlay(dev.db, 'g1', ['p1']);
    const line = await lineOf(dev, 'g1', 'p1');
    expect(line.counted + line.adjustment).toBe(1);
  });

  it('does not touch honest corrections, positive or negative', async () => {
    const src = await device('src');
    const hawks = await seedTeam(src, 'Hawks');
    const [a] = hawks.players.map((p) => p.id);
    await adjustPlayer(src.db, hawks.live.id, a, -1);
    const file = viaJson(await exportBackup(src.db));
    expect(file.gamePlayers.map((r) => r.adjustment).sort()).toEqual([-1, 0, 0, 0, 0, 0, 0, 1, 2]);
    for (const mode of ['merge', 'replace'] as const) {
      const dev = await device(`dev-${mode}`);
      await importBackup(dev.db, file, mode);
      expect(tables(await exportBackup(dev.db))).toEqual(tables(file));
    }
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
    // (Not the colour: the app only ever saves a colour from its palette or a team code, "#RRGGBB",
    // and a file with anything else in that column is refused.)
    const team = await createTeam(src.db, {
      ...FOOTBALL,
      name: long,
      sportKey: long,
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
  ];

  /** Damage that only the database can see. */
  const UNSEEN: Damage[] = [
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
    it.each([...DANGLING, ...INVALID, ...UNSEEN])(`${mode}: %s`, async (label, apply) => {
      const { good, dev, listener } = await setup();
      const damaged = JSON.parse(JSON.stringify(good)) as BackupFile;
      apply(damaged);
      // The check of the file refuses all of these but one before the database is ever involved ...
      let refusedAsFile = false;
      try {
        viaJson(damaged);
      } catch (e) {
        refusedAsFile = e instanceof BackupError;
      }
      expect(refusedAsFile).toBe(!UNSEEN.some(([unseen]) => unseen === label));
      const before = await snapshot(dev);
      const countsBefore = await rowCounts(dev);

      // ... and should such a file ever get past that check, the import itself has to refuse it,
      const attempt = importBackup(dev.db, damaged, mode);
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
    expect(() => viaJson(newer)).toThrow(BackupError);
    // Given straight to the import (past the check of the file), it is refused there and undone.
    for (const mode of ['merge', 'replace'] as const) {
      await expect(importBackup(dev.db, newer, mode)).rejects.toBeInstanceOf(BackupError);
      expect(await snapshot(dev)).toEqual(before);
      expect(await appView(dev)).toEqual(view);
    }
    expect((await getTeam(dev.db, hawks.team.id))!.name).toBe('Hawks');
    expect((await getLineup(dev.db, hawks.lineup.id))!.name).toBe('Starters');
  });

  it('several bad imports in a row, mixed with normal use, never leave a trace', async () => {
    const { good, dev } = await setup();
    // Something only the database can object to (see UNSEEN above), so every attempt gets as far as writing.
    const bad = viaJson(good);
    UNSEEN[0][1](bad);
    expect(viaJson(bad)).toEqual(bad);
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
