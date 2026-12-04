import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import type { SqlValue } from '../driver';
import {
  adjustPlayer,
  createGame,
  deleteGame,
  finishGame,
  getGameDetail,
  recordPlay,
  reopenGame,
  setOnField,
} from '../repos/games';
import { listLineups, saveLineup } from '../repos/lineups';
import {
  MAX_NAME_LENGTH,
  MAX_NUMBER_LENGTH,
  addPlayer,
  addPlayers,
  cleanDraft,
  clearRoster,
  getPlayer,
  listPlayers,
  removePlayer,
  updatePlayer,
} from '../repos/players';
import { saveSettings } from '../repos/settings';
import {
  MAX_LABEL_LENGTH,
  MAX_TEAM_NAME_LENGTH,
  clampInt,
  clampText,
  createTeam,
  deleteTeam,
  getTeam,
  listTeams,
  normalizeRules,
  updateTeam,
  type TeamInput,
} from '../repos/teams';

const SOCCER: TeamInput = {
  name: 'Comets',
  sportKey: 'soccer',
  color: '#16A34A',
  unitSingular: 'quarter',
  unitPlural: 'quarters',
  minPlays: 2,
  fieldSize: 7,
  periodName: 'Quarter',
  periodCount: 4,
};

const TABLES = [
  'teams',
  'players',
  'lineups',
  'lineup_players',
  'games',
  'game_players',
  'plays',
  'play_players',
  'settings',
] as const;

let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
});

afterEach(() => {
  t.driver.close();
});

async function count(table: string, where = '', params: SqlValue[] = []): Promise<number> {
  const row = await t.driver.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} ${where}`, params);
  return row!.n;
}

async function dump(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const table of TABLES) out[table] = await t.driver.getAllAsync(`SELECT * FROM ${table} ORDER BY 1, 2`, []);
  return out;
}

async function detail(gameId: string) {
  const d = await getGameDetail(t.db, gameId);
  if (!d) throw new Error('game not found');
  return d;
}

/** True when the text has no half-emoji (unpaired surrogate) in it. */
function wellFormed(text: string): boolean {
  return Array.from(text).every((ch) => !/^[\uD800-\uDFFF]$/.test(ch));
}

const newGame = (teamId: string, opponent = 'Tigers') =>
  createGame(t.db, { teamId, opponent, gameDate: '2026-09-12' });

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

describe('clampInt', () => {
  it('rounds to the nearest whole number', () => {
    expect(clampInt(2.4, 0, 10)).toBe(2);
    expect(clampInt(2.5, 0, 10)).toBe(3);
    expect(clampInt(2.6, 0, 10)).toBe(3);
    expect(clampInt(-0.4, 0, 10)).toBe(0);
    expect(clampInt(9.6, 0, 10)).toBe(10);
  });

  it('keeps the value inside the range, edges included', () => {
    expect(clampInt(-1, 0, 999)).toBe(0);
    expect(clampInt(0, 0, 999)).toBe(0);
    expect(clampInt(999, 0, 999)).toBe(999);
    expect(clampInt(1000, 0, 999)).toBe(999);
    expect(clampInt(0, 1, 20)).toBe(1);
    expect(clampInt(0.4, 1, 20)).toBe(1);
    expect(clampInt(20.4, 1, 20)).toBe(20);
    expect(clampInt(-5, -3, 3)).toBe(-3);
    expect(clampInt(1e21, 0, 999)).toBe(999);
    expect(clampInt(Number.MAX_SAFE_INTEGER, 0, 999)).toBe(999);
    expect(clampInt(-Number.MAX_VALUE, 0, 999)).toBe(0);
  });

  it('never lets NaN or infinity through', () => {
    expect(clampInt(NaN, 0, 999)).toBe(0);
    expect(clampInt(NaN, 1, 20)).toBe(1);
    expect(clampInt(-Infinity, 0, 999)).toBe(0);
    // "as many as possible" is the top of the range, not the bottom
    expect(clampInt(Infinity, 0, 999)).toBe(999);
    expect(clampInt(Infinity, 1, 20)).toBe(20);
  });
});

describe('clampText', () => {
  it('leaves text that fits exactly as it is', () => {
    expect(clampText('', 5)).toBe('');
    expect(clampText('abc', 5)).toBe('abc');
    expect(clampText('abcde', 5)).toBe('abcde');
    expect(clampText('ab 😀', 5)).toBe('ab 😀');
    // it is a length limit, not a tidy-up: text that fits keeps its spaces
    expect(clampText(' a ', 5)).toBe(' a ');
  });

  it('cuts longer text at the limit', () => {
    expect(clampText('abcdef', 5)).toBe('abcde');
    expect(clampText('abcdef', 1)).toBe('a');
    expect(clampText('abcdef', 0)).toBe('');
    expect(clampText('x'.repeat(10_000), 60)).toBe('x'.repeat(60));
  });

  it('does not leave a space or half an emoji where it cut', () => {
    expect(clampText('abcd efgh', 5)).toBe('abcd');
    expect(clampText('ab    efgh', 5)).toBe('ab');
    expect(clampText('abcd😀efgh', 5)).toBe('abcd');
    expect(clampText('abc😀efgh', 5)).toBe('abc😀');
    expect(clampText('😀😀😀', 3)).toBe('😀');
    expect(clampText('😀😀😀', 1)).toBe('');
    for (let max = 0; max <= 12; max++) {
      const cut = clampText('a😀 b😀😀  c😀', max);
      expect(cut.length).toBeLessThanOrEqual(max);
      expect(wellFormed(cut)).toBe(true);
      expect(cut).toBe(cut.trimEnd());
      expect('a😀 b😀😀  c😀'.startsWith(cut)).toBe(true);
    }
  });
});

describe('normalizeRules', () => {
  it('trims and lower-cases the unit names', () => {
    const rules = normalizeRules({ ...SOCCER, unitSingular: '  At-Bat ', unitPlural: ' AT-BATS  ' });
    expect(rules).toMatchObject({ unitSingular: 'at-bat', unitPlural: 'at-bats' });
  });

  it('falls back to "play" / "plays" and builds a missing plural from the singular', () => {
    expect(normalizeRules({ ...SOCCER, unitSingular: '', unitPlural: '' })).toMatchObject({
      unitSingular: 'play',
      unitPlural: 'plays',
    });
    expect(normalizeRules({ ...SOCCER, unitSingular: '   ', unitPlural: '\t\n' })).toMatchObject({
      unitSingular: 'play',
      unitPlural: 'plays',
    });
    expect(normalizeRules({ ...SOCCER, unitSingular: ' Shift', unitPlural: ' ' })).toMatchObject({
      unitSingular: 'shift',
      unitPlural: 'shifts',
    });
    expect(normalizeRules({ ...SOCCER, unitSingular: '', unitPlural: 'Innings' })).toMatchObject({
      unitSingular: 'play',
      unitPlural: 'innings',
    });
  });

  it('trims the period name, keeps its capitals and defaults to "Period"', () => {
    expect(normalizeRules({ ...SOCCER, periodName: '  Half ' }).periodName).toBe('Half');
    expect(normalizeRules({ ...SOCCER, periodName: 'INNING' }).periodName).toBe('INNING');
    expect(normalizeRules({ ...SOCCER, periodName: '' }).periodName).toBe('Period');
    expect(normalizeRules({ ...SOCCER, periodName: '   ' }).periodName).toBe('Period');
  });

  it('clamps the minimum to 0..999', () => {
    const min = (minPlays: number) => normalizeRules({ ...SOCCER, minPlays }).minPlays;
    expect(min(0)).toBe(0);
    expect(min(-3)).toBe(0);
    expect(min(7.5)).toBe(8);
    expect(min(999)).toBe(999);
    expect(min(1000)).toBe(999);
    expect(min(NaN)).toBe(0);
    expect(min(Infinity)).toBe(999);
  });

  it('clamps the field size to 1..99 but leaves "do not check" alone', () => {
    const size = (fieldSize: number | null) => normalizeRules({ ...SOCCER, fieldSize }).fieldSize;
    expect(size(null)).toBeNull();
    expect(size(undefined as unknown as null)).toBeNull();
    expect(size(0)).toBe(1);
    expect(size(-4)).toBe(1);
    expect(size(11)).toBe(11);
    expect(size(10.5)).toBe(11);
    expect(size(150)).toBe(99);
    expect(size(NaN)).toBe(1);
  });

  it('clamps the number of periods to 1..20', () => {
    const periods = (periodCount: number) => normalizeRules({ ...SOCCER, periodCount }).periodCount;
    expect(periods(0)).toBe(1);
    expect(periods(-2)).toBe(1);
    expect(periods(2)).toBe(2);
    expect(periods(20)).toBe(20);
    expect(periods(21)).toBe(20);
    expect(periods(NaN)).toBe(1);
  });

  it('keeps unit and period names to a sensible length', () => {
    const long = 'Abcdefghij'.repeat(500);
    const rules = normalizeRules({ ...SOCCER, unitSingular: long, unitPlural: long, periodName: long });
    expect(rules.unitSingular).toBe(long.toLowerCase().slice(0, MAX_LABEL_LENGTH));
    expect(rules.unitPlural).toBe(long.toLowerCase().slice(0, MAX_LABEL_LENGTH));
    expect(rules.periodName).toBe(long.slice(0, MAX_LABEL_LENGTH));
    // a plural built from a long singular is kept short too
    const built = normalizeRules({ ...SOCCER, unitSingular: long, unitPlural: '' });
    expect(built.unitPlural.length).toBeLessThanOrEqual(MAX_LABEL_LENGTH);
    // ordinary names are nowhere near the limit
    expect(normalizeRules({ ...SOCCER, unitSingular: 'plate appearance', unitPlural: 'plate appearances' })).toMatchObject({
      unitSingular: 'plate appearance',
      unitPlural: 'plate appearances',
    });
  });

  it('passes the other fields through and does not modify its input', () => {
    const input = { ...SOCCER, name: '  Untouched  ', extra: 42, unitSingular: ' PLAY ', minPlays: 5000 };
    const frozen = Object.freeze({ ...input });
    const out = normalizeRules(frozen);
    expect(out).not.toBe(frozen);
    expect(frozen).toEqual(input);
    expect(out.name).toBe('  Untouched  ');
    expect(out.extra).toBe(42);
    expect(out.color).toBe(SOCCER.color);
  });

  it('is idempotent', () => {
    const once = normalizeRules({
      ...SOCCER,
      unitSingular: ' Snap ',
      unitPlural: '',
      minPlays: 12.5,
      fieldSize: 300,
      periodName: ' ',
      periodCount: 99,
    });
    expect(normalizeRules(once)).toEqual(once);
  });
});

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

describe('teams', () => {
  it('stores a normalised team and reads back exactly what createTeam returned', async () => {
    const team = await createTeam(t.db, {
      ...SOCCER,
      name: '  Río Rápidos ⚽ ',
      unitSingular: ' Quarter ',
      unitPlural: '',
      minPlays: 2.6,
      fieldSize: 150,
      periodName: ' Half ',
      periodCount: 0,
    });
    expect(team).toMatchObject({
      name: 'Río Rápidos ⚽',
      sportKey: 'soccer',
      color: '#16A34A',
      unitSingular: 'quarter',
      unitPlural: 'quarters',
      minPlays: 3,
      fieldSize: 99,
      periodName: 'Half',
      periodCount: 1,
    });
    expect(team.createdAt).toBe(team.updatedAt);
    expect(await getTeam(t.db, team.id)).toEqual(team);
    expect(await getTeam(t.db, 'nope')).toBeNull();
    expect(await getTeam(t.db, '')).toBeNull();
  });

  it('keeps "do not check the field size" as null', async () => {
    const team = await createTeam(t.db, { ...SOCCER, fieldSize: null });
    expect(team.fieldSize).toBeNull();
    expect((await getTeam(t.db, team.id))!.fieldSize).toBeNull();
  });

  it('refuses a blank name and saves nothing', async () => {
    await expect(createTeam(t.db, { ...SOCCER, name: '' })).rejects.toThrow(/name/);
    await expect(createTeam(t.db, { ...SOCCER, name: ' \t\n ' })).rejects.toThrow(/name/);
    expect(await count('teams')).toBe(0);
  });

  it('gives each team its own id, even with identical names', async () => {
    const a = await createTeam(t.db, SOCCER);
    const b = await createTeam(t.db, SOCCER);
    expect(a.id).not.toBe(b.id);
    expect((await listTeams(t.db)).map((x) => x.id)).toEqual([a.id, b.id]);
  });

  it('stores awkward names verbatim', async () => {
    const names = [
      "Robert'); DROP TABLE teams;--",
      '"quoted" \\ back\\slash % _ ? :x $1',
      '李小龙 FC',
      'Ünïcödé Çrew',
      'محمد الفريق',
      '👨‍👩‍👧‍👦 Family 🏳️‍🌈',
      'null',
      '0',
    ];
    for (const name of names) {
      const team = await createTeam(t.db, { ...SOCCER, name });
      expect(team.name).toBe(name);
      expect((await getTeam(t.db, team.id))!.name).toBe(name);
    }
    expect(await count('teams')).toBe(names.length);
    expect((await listTeams(t.db)).map((x) => x.name).sort()).toEqual([...names].sort());
  });

  it('caps every piece of text so a team can never outgrow a backup file', async () => {
    const long = 'Abcdefghi '.repeat(1000);
    const team = await createTeam(t.db, {
      ...SOCCER,
      name: long,
      sportKey: long,
      color: long,
      unitSingular: long,
      unitPlural: long,
      periodName: long,
    });
    expect(team.name.length).toBeGreaterThan(MAX_TEAM_NAME_LENGTH - 10);
    expect(team.name.length).toBeLessThanOrEqual(MAX_TEAM_NAME_LENGTH);
    expect(long.startsWith(team.name)).toBe(true);
    expect(team.name).toBe(team.name.trim());
    for (const text of [team.sportKey, team.color, team.unitSingular, team.unitPlural, team.periodName]) {
      expect(text.length).toBeLessThanOrEqual(100);
      expect(text).toBe(text.trim());
    }
    expect(await getTeam(t.db, team.id)).toEqual(team);

    const updated = await updateTeam(t.db, team.id, { ...SOCCER, name: long.toUpperCase(), periodName: long });
    expect(updated.name.length).toBeLessThanOrEqual(100);
    expect(updated.periodName.length).toBeLessThanOrEqual(100);
    expect(await getTeam(t.db, team.id)).toEqual(updated);
  });

  it('never cuts an emoji in half when it shortens a name', async () => {
    for (let pad = 0; pad < 130; pad++) {
      const name = `${'a'.repeat(pad)}${'😀'.repeat(80)}`;
      const team = await createTeam(t.db, { ...SOCCER, name });
      expect(wellFormed(team.name)).toBe(true);
      // what was returned is what was stored
      expect((await getTeam(t.db, team.id))!.name).toBe(team.name);
    }
  });

  it('updates every field, keeps the creation time and bumps the update time', async () => {
    const team = await createTeam(t.db, SOCCER);
    const updated = await updateTeam(t.db, team.id, {
      name: '  Rockets ',
      sportKey: 'basketball',
      color: '#DC2626',
      unitSingular: ' Shift',
      unitPlural: '',
      minPlays: 1200,
      fieldSize: null,
      periodName: '',
      periodCount: 50,
    });
    expect(updated).toEqual({
      id: team.id,
      name: 'Rockets',
      sportKey: 'basketball',
      color: '#DC2626',
      unitSingular: 'shift',
      unitPlural: 'shifts',
      minPlays: 999,
      fieldSize: null,
      periodName: 'Period',
      periodCount: 20,
      createdAt: team.createdAt,
      updatedAt: updated.updatedAt,
    });
    expect(updated.updatedAt).toBeGreaterThan(team.updatedAt);
    expect(await getTeam(t.db, team.id)).toEqual(updated);
  });

  it('refuses to update a team that is gone, or to blank its name, and changes nothing', async () => {
    const team = await createTeam(t.db, SOCCER);
    await expect(updateTeam(t.db, 'missing', { ...SOCCER, name: 'New' })).rejects.toThrow(/no longer exists/);
    await expect(updateTeam(t.db, team.id, { ...SOCCER, name: '   ', minPlays: 9 })).rejects.toThrow(/name/);
    expect(await getTeam(t.db, team.id)).toEqual(team);
    expect(await count('teams')).toBe(1);
  });

  it('updating one team leaves the others alone', async () => {
    const a = await createTeam(t.db, { ...SOCCER, name: 'A' });
    const b = await createTeam(t.db, { ...SOCCER, name: 'B' });
    await updateTeam(t.db, a.id, { ...SOCCER, name: 'A2', minPlays: 9 });
    expect(await getTeam(t.db, b.id)).toEqual(b);
  });
});

describe('listTeams', () => {
  it('is empty on a new device', async () => {
    expect(await listTeams(t.db)).toEqual([]);
  });

  it('orders by name ignoring case, oldest first among equals', async () => {
    for (const name of ['bravo', 'Alpha', 'Charlie', 'alpha', 'BRAVO', '10ers', 'alpha']) {
      await createTeam(t.db, { ...SOCCER, name });
    }
    const teams = await listTeams(t.db);
    expect(teams.map((x) => x.name)).toEqual(['10ers', 'Alpha', 'alpha', 'alpha', 'bravo', 'BRAVO', 'Charlie']);
    const alphas = teams.filter((x) => x.name.toLowerCase() === 'alpha');
    expect(alphas.map((x) => x.createdAt)).toEqual([...alphas.map((x) => x.createdAt)].sort((a, b) => a - b));
  });

  it('counts the current roster, not archived or deleted players', async () => {
    const team = await createTeam(t.db, SOCCER);
    const empty = await createTeam(t.db, { ...SOCCER, name: 'Zebras' });
    expect((await listTeams(t.db)).map((x) => [x.name, x.playerCount, x.gameCount, x.liveGameId])).toEqual([
      ['Comets', 0, 0, null],
      ['Zebras', 0, 0, null],
    ]);

    const [a, b, c] = await addPlayers(t.db, team.id, [
      { name: 'A', number: '1' },
      { name: 'B', number: '2' },
      { name: 'C', number: '3' },
    ]);
    const game = await newGame(team.id);
    await recordPlay(t.db, game.id, [a.id]);
    await finishGame(t.db, game.id);
    const d = await addPlayer(t.db, team.id, { name: 'D', number: '4' });
    expect((await listTeams(t.db))[0]).toMatchObject({ playerCount: 4, gameCount: 1, liveGameId: null });

    expect(await removePlayer(t.db, a.id)).toBe('archived');
    expect(await removePlayer(t.db, d.id)).toBe('deleted');
    const [first, second] = await listTeams(t.db);
    expect(first).toMatchObject({ id: team.id, playerCount: 2, gameCount: 1, liveGameId: null });
    expect(second).toMatchObject({ id: empty.id, playerCount: 0, gameCount: 0, liveGameId: null });
    expect([b.id, c.id]).toEqual((await listPlayers(t.db, team.id)).map((p) => p.id));
  });

  it('reports the live game and forgets it once the game ends or is deleted', async () => {
    const team = await createTeam(t.db, SOCCER);
    const other = await createTeam(t.db, { ...SOCCER, name: 'Other' });
    const summary = async (id: string) => (await listTeams(t.db)).find((x) => x.id === id)!;

    const g1 = await newGame(team.id);
    expect(await summary(team.id)).toMatchObject({ gameCount: 1, liveGameId: g1.id });
    expect(await summary(other.id)).toMatchObject({ gameCount: 0, liveGameId: null });

    await finishGame(t.db, g1.id);
    expect(await summary(team.id)).toMatchObject({ gameCount: 1, liveGameId: null });

    const g2 = await newGame(team.id, 'Lions');
    expect(await summary(team.id)).toMatchObject({ gameCount: 2, liveGameId: g2.id });

    // With two unfinished games the most recently started one wins.
    await reopenGame(t.db, g1.id);
    expect(await summary(team.id)).toMatchObject({ gameCount: 2, liveGameId: g2.id });
    await finishGame(t.db, g2.id);
    expect(await summary(team.id)).toMatchObject({ gameCount: 2, liveGameId: g1.id });

    await deleteGame(t.db, g1.id);
    expect(await summary(team.id)).toMatchObject({ gameCount: 1, liveGameId: null });
  });

  it('includes everything getTeam returns', async () => {
    const team = await createTeam(t.db, SOCCER);
    const [summary] = await listTeams(t.db);
    expect(summary).toEqual({ ...team, playerCount: 0, gameCount: 0, liveGameId: null });
  });
});

describe('deleteTeam', () => {
  /** A team that has a row in every table that can belong to a team. */
  async function busyTeam(name: string) {
    const team = await createTeam(t.db, { ...SOCCER, name });
    const [a, b, c, d] = await addPlayers(t.db, team.id, [
      { name: `${name} A`, number: '1' },
      { name: `${name} B`, number: '2' },
      { name: `${name} C`, number: '3' },
      { name: `${name} D`, number: '4' },
    ]);
    const done = await newGame(team.id, 'Finished');
    await recordPlay(t.db, done.id, [a.id, b.id]);
    await adjustPlayer(t.db, done.id, c.id, 2);
    await finishGame(t.db, done.id);
    expect(await removePlayer(t.db, d.id)).toBe('archived');
    await saveLineup(t.db, { teamId: team.id, name: 'Starters', playerIds: [a.id, b.id] });
    await saveLineup(t.db, { teamId: team.id, name: 'Empty', playerIds: [] });
    const live = await newGame(team.id, 'Live');
    await setOnField(t.db, live.id, [a.id, c.id], true);
    await recordPlay(t.db, live.id, [a.id, c.id]);
    await recordPlay(t.db, live.id, [b.id]);
    return { team, players: [a, b, c, d], done, live };
  }

  it('removes the team and everything under it from every table, and nothing else', async () => {
    await saveSettings(t.db, { theme: 'dark', onboarded: true });
    await busyTeam('Keep');
    const before = await dump();
    for (const table of TABLES) expect([table, before[table].length > 0]).toEqual([table, true]);

    const { team, live, players } = await busyTeam('Doomed');
    for (const table of TABLES.filter((x) => x !== 'settings')) {
      expect([table, (await dump())[table].length > before[table].length]).toEqual([table, true]);
    }

    await deleteTeam(t.db, team.id);

    // Every table is back to exactly what it held before the doomed team existed.
    expect(await dump()).toEqual(before);
    expect(await t.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
    expect(await getTeam(t.db, team.id)).toBeNull();
    expect(await getGameDetail(t.db, live.id)).toBeNull();
    expect(await getPlayer(t.db, players[0].id)).toBeNull();
    expect(await getPlayer(t.db, players[3].id)).toBeNull(); // the archived one too
    expect(await listPlayers(t.db, team.id, { includeArchived: true })).toEqual([]);
    expect(await listLineups(t.db, team.id)).toEqual([]);
    expect((await listTeams(t.db)).map((x) => x.name)).toEqual(['Keep']);
  });

  it('leaves no orphan rows behind when the last team goes', async () => {
    await saveSettings(t.db, { theme: 'dark' });
    const { team } = await busyTeam('Only');
    await deleteTeam(t.db, team.id);
    for (const table of TABLES) {
      expect([table, await count(table)]).toEqual([table, table === 'settings' ? 1 : 0]);
    }
  });

  it('is a harmless no-op for a team that does not exist', async () => {
    await busyTeam('Keep');
    const before = await dump();
    await expect(deleteTeam(t.db, 'missing')).resolves.toBeUndefined();
    await expect(deleteTeam(t.db, "' OR '1'='1")).resolves.toBeUndefined();
    await expect(deleteTeam(t.db, '%')).resolves.toBeUndefined();
    expect(await dump()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

describe('cleanDraft', () => {
  it('collapses and trims whitespace in the name', () => {
    expect(cleanDraft({ name: '  Ava \t  Marie\n Adams  ', number: '' }).name).toBe('Ava Marie Adams');
    // non-breaking spaces (as pasted from a web page or spreadsheet) count as spaces too
    const nbsp = String.fromCharCode(0xa0);
    expect(cleanDraft({ name: `${nbsp}Ava${nbsp}${nbsp}Adams${nbsp}`, number: `${nbsp}7${nbsp}` })).toMatchObject({
      name: 'Ava Adams',
      number: '7',
    });
    expect(cleanDraft({ name: '   ', number: '' }).name).toBe('');
  });

  it('strips a leading "#" and all spaces from the number', () => {
    expect(cleanDraft({ name: '', number: '#12' }).number).toBe('12');
    expect(cleanDraft({ name: '', number: ' #12 ' }).number).toBe('12');
    expect(cleanDraft({ name: '', number: '# 12' }).number).toBe('12');
    expect(cleanDraft({ name: '', number: '\t#\t7' }).number).toBe('7');
    expect(cleanDraft({ name: '', number: ' 1 2 ' }).number).toBe('12');
    expect(cleanDraft({ name: '', number: '#' }).number).toBe('');
    expect(cleanDraft({ name: '', number: ' # ' }).number).toBe('');
    expect(cleanDraft({ name: '', number: '   ' }).number).toBe('');
  });

  it('keeps leading zeros and letters exactly as typed', () => {
    for (const number of ['0', '00', '007', '07', '7A', 'GK', '0A']) {
      expect(cleanDraft({ name: '', number }).number).toBe(number);
    }
    expect(cleanDraft({ name: '', number: ' #007 ' }).number).toBe('007');
  });

  it('limits the lengths of name, number and note', () => {
    const clean = cleanDraft({ name: 'N'.repeat(500), number: '123456789', note: 'x'.repeat(5000) });
    expect(clean.name).toBe('N'.repeat(MAX_NAME_LENGTH));
    expect(clean.number).toBe('1234');
    expect(clean.number).toHaveLength(MAX_NUMBER_LENGTH);
    expect(clean.note).toBe('x'.repeat(200));
    // the "#" does not use up one of the four characters
    expect(cleanDraft({ name: '', number: '#1234' }).number).toBe('1234');
    expect(cleanDraft({ name: '', number: ' # 1 2 3 4 5' }).number).toBe('1234');
  });

  it('does not leave a space dangling where the text was cut', () => {
    const name = `${'a'.repeat(MAX_NAME_LENGTH - 1)} tail`;
    expect(cleanDraft({ name, number: '' }).name).toBe('a'.repeat(MAX_NAME_LENGTH - 1));
    const note = `${'b'.repeat(199)}   tail`;
    expect(cleanDraft({ name: 'x', number: '', note }).note).toBe('b'.repeat(199));
  });

  it('never cuts an emoji in half', () => {
    for (let pad = MAX_NAME_LENGTH - 6; pad <= MAX_NAME_LENGTH + 1; pad++) {
      const clean = cleanDraft({
        name: `${'a'.repeat(pad)}${'🏈'.repeat(10)}`,
        number: `${'1'.repeat(pad % 5)}🏈🏈🏈`,
        note: `${'n'.repeat(190 + (pad % 12))}${'🏈'.repeat(10)}`,
      });
      for (const text of [clean.name, clean.number, clean.note]) expect(wellFormed(text)).toBe(true);
      expect(clean.name.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
      expect(clean.number.length).toBeLessThanOrEqual(MAX_NUMBER_LENGTH);
      expect(clean.note.length).toBeLessThanOrEqual(200);
    }
  });

  it('fills in an empty note and trims a given one', () => {
    expect(cleanDraft({ name: 'A', number: '1' })).toEqual({ name: 'A', number: '1', note: '' });
    expect(cleanDraft({ name: 'A', number: '1', note: '  left footed \n' }).note).toBe('left footed');
  });

  it('gives the same answer when applied twice', () => {
    const drafts = [
      { name: '  Ava   Adams ', number: ' #12 ', note: ' x ' },
      { name: 'x'.repeat(59) + '  y', number: '##7', note: 'n'.repeat(300) },
      { name: '', number: '# # 4' },
      { name: `${'a'.repeat(59)}😀`, number: '1 2 3 4 5', note: `${'n'.repeat(199)}😀` },
      { name: '\t', number: '\n' },
    ];
    for (const draft of drafts) {
      const once = cleanDraft(draft);
      expect(cleanDraft(once)).toEqual(once);
    }
  });
});

describe('adding players', () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await createTeam(t.db, SOCCER)).id;
  });

  it('stores a tidied player and reads back exactly what addPlayer returned', async () => {
    const p = await addPlayer(t.db, teamId, { name: '  Ava   Adams ', number: ' #12 ', note: '  left foot  ' });
    expect(p).toMatchObject({ teamId, name: 'Ava Adams', number: '12', note: 'left foot', archivedAt: null });
    expect(p.createdAt).toBe(p.updatedAt);
    expect(await getPlayer(t.db, p.id)).toEqual(p);
    expect(await listPlayers(t.db, teamId)).toEqual([p]);
    expect(await getPlayer(t.db, 'nope')).toBeNull();
  });

  it('names a number-only player after the number', async () => {
    expect((await addPlayer(t.db, teamId, { name: '', number: '7' })).name).toBe('Player 7');
    expect((await addPlayer(t.db, teamId, { name: '   ', number: ' #00 ' })).name).toBe('Player 00');
    // a name-only player is fine as well
    expect(await addPlayer(t.db, teamId, { name: 'Zed', number: '' })).toMatchObject({ name: 'Zed', number: '' });
  });

  it('refuses a player with neither name nor number and saves nothing', async () => {
    for (const draft of [
      { name: '', number: '' },
      { name: '  \t ', number: '   ' },
      { name: '', number: '#' },
      { name: '\n', number: ' # ', note: 'a note alone is not enough' },
    ]) {
      await expect(addPlayer(t.db, teamId, draft)).rejects.toThrow(/name or a jersey number/);
    }
    expect(await count('players')).toBe(0);
  });

  it('refuses a player for a team that does not exist', async () => {
    await expect(addPlayer(t.db, 'missing', { name: 'Ghost', number: '1' })).rejects.toThrow();
    await expect(addPlayers(t.db, 'missing', [{ name: 'Ghost', number: '1' }])).rejects.toThrow();
    expect(await count('players')).toBe(0);
    expect(await count('game_players')).toBe(0);
  });

  it('stores unusual names and numbers verbatim', async () => {
    const drafts = [
      { name: "D'Angelo O'Neil-Smith", number: '007' },
      { name: '李小龙', number: '00' },
      { name: 'Zoë 🚀 Müller', number: '0' },
      { name: 'محمد', number: '7A' },
      { name: "x'); DROP TABLE players;--", number: "';--" },
      { name: '"; SELECT * FROM teams; --', number: '%' },
      { name: 'null', number: 'NaN' },
      { name: '1e3', number: '1e3' },
      { name: '0x1F', number: '-1' },
    ];
    const added = await addPlayers(t.db, teamId, drafts);
    expect(added.map((p) => ({ name: p.name, number: p.number }))).toEqual(drafts);
    for (const p of added) expect(await getPlayer(t.db, p.id)).toEqual(p);
    // nothing was turned into a number on the way in or out
    const types = await t.driver.getAllAsync<{ a: string; b: string }>(
      'SELECT DISTINCT typeof(name) AS a, typeof(number) AS b FROM players',
      []
    );
    expect(types).toEqual([{ a: 'text', b: 'text' }]);
    expect(await count('players')).toBe(drafts.length);
  });

  it('a 60-character name ending in an emoji is stored whole or not at all, never as half an emoji', async () => {
    for (let pad = MAX_NAME_LENGTH - 3; pad <= MAX_NAME_LENGTH; pad++) {
      const p = await addPlayer(t.db, teamId, { name: `${'a'.repeat(pad)}😀😀`, number: '😀😀😀' });
      expect(wellFormed(p.name)).toBe(true);
      expect(wellFormed(p.number)).toBe(true);
      expect(await getPlayer(t.db, p.id)).toEqual(p);
    }
  });

  it('bulk add skips blank rows, keeps the order and tidies each row once', async () => {
    const added = await addPlayers(t.db, teamId, [
      { name: ' Ava ', number: ' #1 ' },
      { name: '', number: '' },
      { name: '   ', number: ' # ' },
      { name: '', number: '9' },
      { name: 'Ben', number: '' },
      { name: 'Cal', number: '##5', note: ' fast ' },
    ]);
    expect(added.map((p) => [p.name, p.number, p.note])).toEqual([
      ['Ava', '1', ''],
      ['Player 9', '9', ''],
      ['Ben', '', ''],
      ['Cal', '5', 'fast'],
    ]);
    expect(new Set(added.map((p) => p.id)).size).toBe(4);
    expect(await count('players')).toBe(4);
    expect((await listPlayers(t.db, teamId)).map((p) => p.name)).toEqual(['Ava', 'Cal', 'Player 9', 'Ben']);
  });

  it('bulk add of nothing (or only blanks) adds nothing', async () => {
    expect(await addPlayers(t.db, teamId, [])).toEqual([]);
    expect(await addPlayers(t.db, teamId, [{ name: '', number: '' }, { name: ' ', number: '#' }])).toEqual([]);
    expect(await count('players')).toBe(0);
  });

  it('bulk add is all-or-nothing', async () => {
    await addPlayer(t.db, teamId, { name: 'Existing', number: '1' });
    const realNewId = t.env.newId;
    let calls = 0;
    // The third new player collides with the first one of the batch.
    t.env.newId = () => (++calls === 3 ? 'batch-1' : `batch-${calls}`);
    await expect(
      addPlayers(t.db, teamId, [
        { name: 'One', number: '11' },
        { name: 'Two', number: '12' },
        { name: 'Three', number: '13' },
        { name: 'Four', number: '14' },
      ])
    ).rejects.toThrow();
    t.env.newId = realNewId;
    expect((await listPlayers(t.db, teamId)).map((p) => p.name)).toEqual(['Existing']);
    // and the queue still works
    expect((await addPlayer(t.db, teamId, { name: 'Later', number: '2' })).name).toBe('Later');
  });

  it('many players added at once all arrive', async () => {
    const drafts = Array.from({ length: 150 }, (_, i) => ({ name: `Player ${i}`, number: String(i) }));
    const [bulk, ...singles] = await Promise.all([
      addPlayers(t.db, teamId, drafts),
      ...Array.from({ length: 20 }, (_, i) => addPlayer(t.db, teamId, { name: `Single ${i}`, number: '' })),
    ]);
    expect(bulk).toHaveLength(150);
    expect(singles).toHaveLength(20);
    const roster = await listPlayers(t.db, teamId);
    expect(roster).toHaveLength(170);
    expect(new Set(roster.map((p) => p.id)).size).toBe(170);
    expect(roster.slice(0, 150).map((p) => p.number)).toEqual(drafts.map((d) => d.number));
    expect((await listTeams(t.db))[0].playerCount).toBe(170);
  });
});

describe('listing players', () => {
  it('orders by jersey number the way a coach reads it', async () => {
    const team = await createTeam(t.db, SOCCER);
    await addPlayers(t.db, team.id, [
      { name: 'Ten', number: '10' },
      { name: 'NoNumber', number: '' },
      { name: 'SevenA', number: '7A' },
      { name: 'Two', number: '2' },
      { name: 'DoubleZero', number: '00' },
      { name: 'Zero', number: '0' },
    ]);
    expect((await listPlayers(t.db, team.id)).map((p) => p.number)).toEqual(['0', '00', '2', '10', '7A', '']);
  });

  it('breaks ties by name and sorts players without a number by name, last', async () => {
    const team = await createTeam(t.db, SOCCER);
    await addPlayers(t.db, team.id, [
      { name: 'zoe', number: '' },
      { name: 'Mia', number: '5' },
      { name: 'Abe', number: '' },
      { name: 'ava', number: '5' },
      { name: 'Seven', number: '07' },
      { name: 'Bond', number: '007' },
      { name: 'Plain', number: '7' },
      { name: 'Keeper', number: 'GK' },
      { name: 'Hundred', number: '100' },
    ]);
    expect((await listPlayers(t.db, team.id)).map((p) => `${p.number}:${p.name}`)).toEqual([
      '5:ava',
      '5:Mia',
      '7:Plain',
      '07:Seven',
      '007:Bond',
      '100:Hundred',
      'GK:Keeper',
      ':Abe',
      ':zoe',
    ]);
  });

  it('lists only the requested team', async () => {
    const a = await createTeam(t.db, { ...SOCCER, name: 'A' });
    const b = await createTeam(t.db, { ...SOCCER, name: 'B' });
    await addPlayers(t.db, a.id, [{ name: 'A1', number: '1' }, { name: 'A2', number: '2' }]);
    await addPlayer(t.db, b.id, { name: 'B1', number: '1' });
    expect((await listPlayers(t.db, a.id)).map((p) => p.name)).toEqual(['A1', 'A2']);
    expect((await listPlayers(t.db, b.id)).map((p) => p.name)).toEqual(['B1']);
    expect(await listPlayers(t.db, 'missing')).toEqual([]);
    expect(await listPlayers(t.db, "' OR '1'='1", { includeArchived: true })).toEqual([]);
  });

  it('hides archived players unless asked for them', async () => {
    const team = await createTeam(t.db, SOCCER);
    const [a, b] = await addPlayers(t.db, team.id, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const game = await newGame(team.id);
    await recordPlay(t.db, game.id, [a.id]);
    expect(await removePlayer(t.db, a.id)).toBe('archived');

    expect((await listPlayers(t.db, team.id)).map((p) => p.id)).toEqual([b.id]);
    expect((await listPlayers(t.db, team.id, {})).map((p) => p.id)).toEqual([b.id]);
    expect((await listPlayers(t.db, team.id, { includeArchived: false })).map((p) => p.id)).toEqual([b.id]);
    const all = await listPlayers(t.db, team.id, { includeArchived: true });
    expect(all.map((p) => p.id)).toEqual([a.id, b.id]);
    expect(all[0].archivedAt).not.toBeNull();
    expect(all[1].archivedAt).toBeNull();
  });
});

describe('updating players', () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await createTeam(t.db, SOCCER)).id;
  });

  it('tidies and saves the new details, keeping id, team and creation time', async () => {
    const p = await addPlayer(t.db, teamId, { name: 'Ava', number: '1', note: 'old' });
    await updatePlayer(t.db, p.id, { name: '  Ava   B ', number: ' #3 ', note: ' new ' });
    const after = (await getPlayer(t.db, p.id))!;
    expect(after).toEqual({ ...p, name: 'Ava B', number: '3', note: 'new', updatedAt: after.updatedAt });
    expect(after.updatedAt).toBeGreaterThan(p.updatedAt);
  });

  it('falls back to "Player <number>" when the name is cleared', async () => {
    const p = await addPlayer(t.db, teamId, { name: 'Ava', number: '1' });
    await updatePlayer(t.db, p.id, { name: ' ', number: '8' });
    expect(await getPlayer(t.db, p.id)).toMatchObject({ name: 'Player 8', number: '8' });
  });

  it('refuses to blank a player and changes nothing', async () => {
    const p = await addPlayer(t.db, teamId, { name: 'Ava', number: '1', note: 'n' });
    await expect(updatePlayer(t.db, p.id, { name: ' ', number: ' # ' })).rejects.toThrow(/name or a jersey number/);
    expect(await getPlayer(t.db, p.id)).toEqual(p);
  });

  it('keeps the note when the edit does not mention one, and clears it when asked to', async () => {
    const p = await addPlayer(t.db, teamId, { name: 'Ava', number: '1', note: 'allergic to bees' });
    await updatePlayer(t.db, p.id, { name: 'Ava Adams', number: '2' });
    expect(await getPlayer(t.db, p.id)).toMatchObject({ name: 'Ava Adams', number: '2', note: 'allergic to bees' });
    await updatePlayer(t.db, p.id, { name: 'Ava Adams', number: '2', note: '' });
    expect((await getPlayer(t.db, p.id))!.note).toBe('');
  });

  it('reports a player that no longer exists instead of pretending to save', async () => {
    const p = await addPlayer(t.db, teamId, { name: 'Ava', number: '1' });
    await removePlayer(t.db, p.id);
    await expect(updatePlayer(t.db, p.id, { name: 'Ava 2', number: '1' })).rejects.toThrow(/no longer exists/);
    await expect(updatePlayer(t.db, 'never-existed', { name: 'X', number: '1' })).rejects.toThrow(/no longer exists/);
    expect(await count('players')).toBe(0);
  });

  it('touches only the player it was asked to change', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    await updatePlayer(t.db, a.id, { name: 'A2', number: '9' });
    expect(await getPlayer(t.db, b.id)).toEqual(b);
  });

  it('editing an archived player does not bring them back onto the roster', async () => {
    const [a] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }]);
    const game = await newGame(teamId);
    await recordPlay(t.db, game.id, [a.id]);
    await removePlayer(t.db, a.id);
    await updatePlayer(t.db, a.id, { name: 'A renamed', number: '1' });
    const after = (await getPlayer(t.db, a.id))!;
    expect(after.name).toBe('A renamed');
    expect(after.archivedAt).not.toBeNull();
    expect(await listPlayers(t.db, teamId)).toEqual([]);
  });
});

describe('removing players', () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await createTeam(t.db, SOCCER)).id;
  });

  it('deletes a player who has never been in a game, along with lineup memberships', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    await saveLineup(t.db, { teamId, name: 'Both', playerIds: [a.id, b.id] });
    expect(await removePlayer(t.db, a.id)).toBe('deleted');
    expect(await getPlayer(t.db, a.id)).toBeNull();
    expect(await count('players')).toBe(1);
    expect(await count('lineup_players')).toBe(1);
    expect((await listLineups(t.db, teamId))[0].playerIds).toEqual([b.id]);
  });

  it('is a harmless no-op for a player that does not exist', async () => {
    const a = await addPlayer(t.db, teamId, { name: 'A', number: '1' });
    expect(await removePlayer(t.db, 'missing')).toBe('deleted');
    expect(await removePlayer(t.db, '%')).toBe('deleted');
    expect(await listPlayers(t.db, teamId)).toEqual([a]);
  });

  it('deletes a player whose only game is live and who has nothing recorded, and takes them out of it', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const game = await newGame(teamId);
    await setOnField(t.db, game.id, [a.id, b.id], true);
    expect(await removePlayer(t.db, a.id)).toBe('deleted');
    expect((await detail(game.id)).players.map((p) => p.playerId)).toEqual([b.id]);
    expect(await count('game_players')).toBe(1);
    // crediting the removed player is quietly ignored
    expect((await recordPlay(t.db, game.id, [a.id, b.id])).playerIds).toEqual([b.id]);
    await expect(recordPlay(t.db, game.id, [a.id])).rejects.toThrow(/at least one player/);
  });

  it('archives a player who has been credited with a play', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const game = await newGame(teamId);
    await setOnField(t.db, game.id, [a.id, b.id], true);
    await recordPlay(t.db, game.id, [a.id, b.id]);
    await saveLineup(t.db, { teamId, name: 'Both', playerIds: [a.id, b.id] });

    expect(await removePlayer(t.db, a.id)).toBe('archived');
    const archived = (await getPlayer(t.db, a.id))!;
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.updatedAt).toBeGreaterThanOrEqual(archived.archivedAt!);
    expect(archived).toMatchObject({ name: 'A', number: '1', teamId });

    // off the roster, out of lineups, off the field - but the record is intact
    expect((await listPlayers(t.db, teamId)).map((p) => p.id)).toEqual([b.id]);
    expect((await listLineups(t.db, teamId))[0].playerIds).toEqual([b.id]);
    expect(await count('lineup_players')).toBe(1);
    const d = await detail(game.id);
    const line = d.players.find((p) => p.playerId === a.id)!;
    expect(line).toMatchObject({ name: 'A', counted: 1, onField: false });
    expect(d.players.find((p) => p.playerId === b.id)!.onField).toBe(true);
    expect(d.lastPlay!.playerIds.sort()).toEqual([a.id, b.id].sort());
    expect((await listTeams(t.db))[0].playerCount).toBe(1);
  });

  it('archives a player who merely appeared in a finished game', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const game = await createGame(t.db, { teamId, opponent: 'T', gameDate: '2026-09-12', absentPlayerIds: [b.id] });
    await finishGame(t.db, game.id);
    expect(await removePlayer(t.db, a.id)).toBe('archived'); // played zero: the report must still say so
    expect(await removePlayer(t.db, b.id)).toBe('archived'); // was absent: ditto
    const d = await detail(game.id);
    expect(d.players.map((p) => [p.name, p.status, p.counted])).toEqual([
      ['A', 'active', 0],
      ['B', 'absent', 0],
    ]);
  });

  it('archives a player whose only history is a manual correction in a live game', async () => {
    const [a] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }]);
    const game = await newGame(teamId);
    await adjustPlayer(t.db, game.id, a.id, 2);
    expect(await removePlayer(t.db, a.id)).toBe('archived');
    expect((await detail(game.id)).players[0]).toMatchObject({ playerId: a.id, adjustment: 2 });
  });

  it('can be repeated on an archived player without losing anything', async () => {
    const [a] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }]);
    const game = await newGame(teamId);
    await recordPlay(t.db, game.id, [a.id]);
    expect(await removePlayer(t.db, a.id)).toBe('archived');
    expect(await removePlayer(t.db, a.id)).toBe('archived');
    expect((await getPlayer(t.db, a.id))!.archivedAt).not.toBeNull();
    expect((await detail(game.id)).players[0].counted).toBe(1);
    expect(await count('play_players')).toBe(1);
  });

  it('deletes an archived player for good once the games that kept them are gone', async () => {
    const [a] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }]);
    const game = await newGame(teamId);
    await recordPlay(t.db, game.id, [a.id]);
    await finishGame(t.db, game.id);
    expect(await removePlayer(t.db, a.id)).toBe('archived');
    await deleteGame(t.db, game.id);
    expect(await removePlayer(t.db, a.id)).toBe('deleted');
    expect(await getPlayer(t.db, a.id)).toBeNull();
    expect(await count('players')).toBe(0);
  });

  it('keeps archived players out of new games, new lineups and the roster count', async () => {
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const old = await newGame(teamId, 'Old');
    await recordPlay(t.db, old.id, [a.id]);
    await finishGame(t.db, old.id);
    await removePlayer(t.db, a.id);

    const next = await createGame(t.db, { teamId, opponent: 'Next', gameDate: '2026-09-19', absentPlayerIds: [a.id] });
    expect((await detail(next.id)).players.map((p) => p.playerId)).toEqual([b.id]);
    await expect(recordPlay(t.db, next.id, [a.id])).rejects.toThrow(/at least one player/);
    const lineup = await saveLineup(t.db, { teamId, name: 'Try', playerIds: [a.id, b.id] });
    expect(lineup.playerIds).toEqual([b.id]);
    expect((await listTeams(t.db))[0].playerCount).toBe(1);
    // the old report is untouched
    expect((await detail(old.id)).players.map((p) => [p.name, p.counted])).toEqual([
      ['A', 1],
      ['B', 0],
    ]);
  });

  it('removing a player never touches other players or other teams', async () => {
    const other = await createTeam(t.db, { ...SOCCER, name: 'Other' });
    const o = await addPlayer(t.db, other.id, { name: 'O', number: '1' });
    const otherLineup = await saveLineup(t.db, { teamId: other.id, name: 'O', playerIds: [o.id] });
    const otherGame = await newGame(other.id);
    await setOnField(t.db, otherGame.id, [o.id], true);
    const [a, b] = await addPlayers(t.db, teamId, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    const game = await newGame(teamId);
    await setOnField(t.db, game.id, [a.id, b.id], true);
    await recordPlay(t.db, game.id, [a.id, b.id]);

    await removePlayer(t.db, a.id);

    expect(await getPlayer(t.db, b.id)).toEqual(b);
    expect(await getPlayer(t.db, o.id)).toEqual(o);
    expect((await listLineups(t.db, other.id))[0]).toEqual(otherLineup);
    expect((await detail(otherGame.id)).players[0]).toMatchObject({ playerId: o.id, onField: true });
  });
});

describe('clearRoster', () => {
  it('deletes players without history and archives the rest', async () => {
    const team = await createTeam(t.db, SOCCER);
    const other = await createTeam(t.db, { ...SOCCER, name: 'Other' });
    const o = await addPlayer(t.db, other.id, { name: 'O', number: '1' });
    const otherLineup = await saveLineup(t.db, { teamId: other.id, name: 'O', playerIds: [o.id] });

    const [a, b, d, e] = await addPlayers(t.db, team.id, [
      { name: 'A', number: '1' },
      { name: 'B', number: '2' },
      { name: 'D', number: '4' },
      { name: 'E', number: '5' },
    ]);
    const done = await newGame(team.id, 'Done');
    await finishGame(t.db, done.id);
    expect(await removePlayer(t.db, e.id)).toBe('archived');
    const eBefore = await getPlayer(t.db, e.id);
    const c = await addPlayer(t.db, team.id, { name: 'C', number: '3' });
    const live = await newGame(team.id, 'Live');
    await setOnField(t.db, live.id, [a.id, c.id, d.id], true);
    await recordPlay(t.db, live.id, [a.id]);
    await adjustPlayer(t.db, live.id, d.id, 1);
    await saveLineup(t.db, { teamId: team.id, name: 'Main', playerIds: [a.id, b.id, c.id] });
    const playsBefore = await count('play_players');

    await clearRoster(t.db, team.id);

    expect(await listPlayers(t.db, team.id)).toEqual([]);
    const kept = await listPlayers(t.db, team.id, { includeArchived: true });
    expect(kept.map((p) => p.name)).toEqual(['A', 'B', 'D', 'E']);
    expect(kept.every((p) => p.archivedAt !== null)).toBe(true);
    expect(await getPlayer(t.db, c.id)).toBeNull();
    // someone who was already archived keeps their original archive date
    expect(await getPlayer(t.db, e.id)).toEqual(eBefore);

    // lineups survive, but empty
    const lineups = await listLineups(t.db, team.id);
    expect(lineups.map((l) => [l.name, l.playerIds])).toEqual([['Main', []]]);
    expect(await count('lineup_players', 'WHERE lineup_id = ?', [lineups[0].id])).toBe(0);

    // the live game keeps its record but nobody is on the field any more
    const d2 = await detail(live.id);
    expect(d2.players.map((p) => [p.name, p.counted, p.adjustment, p.onField])).toEqual([
      ['A', 1, 0, false],
      ['B', 0, 0, false],
      ['D', 0, 1, false],
    ]);
    expect(await count('play_players')).toBe(playsBefore);
    expect((await detail(done.id)).players.map((p) => p.name)).toEqual(['A', 'B', 'D', 'E']);

    // the other team did not notice
    expect(await listPlayers(t.db, other.id)).toEqual([o]);
    expect((await listLineups(t.db, other.id))[0]).toEqual(otherLineup);
    const teams = await listTeams(t.db);
    expect(teams.map((x) => [x.name, x.playerCount])).toEqual([
      ['Comets', 0],
      ['Other', 1],
    ]);

    // a fresh roster joins the live game straight away
    const fresh = await addPlayers(t.db, team.id, [{ name: 'New', number: '9' }]);
    expect((await detail(live.id)).players.map((p) => p.name)).toEqual(['A', 'B', 'D', 'New']);
    expect((await listPlayers(t.db, team.id)).map((p) => p.id)).toEqual([fresh[0].id]);
  });

  it('simply empties a roster that has no history', async () => {
    const team = await createTeam(t.db, SOCCER);
    const players = await addPlayers(t.db, team.id, [{ name: 'A', number: '1' }, { name: 'B', number: '2' }]);
    await saveLineup(t.db, { teamId: team.id, name: 'L', playerIds: players.map((p) => p.id) });
    await clearRoster(t.db, team.id);
    expect(await count('players')).toBe(0);
    expect(await count('lineup_players')).toBe(0);
    expect(await count('lineups')).toBe(1);
  });

  it('does nothing for an empty or unknown team, and can be repeated', async () => {
    const team = await createTeam(t.db, SOCCER);
    const keep = await createTeam(t.db, { ...SOCCER, name: 'Keep' });
    const k = await addPlayer(t.db, keep.id, { name: 'K', number: '1' });
    await clearRoster(t.db, team.id);
    await clearRoster(t.db, team.id);
    await clearRoster(t.db, 'missing');
    expect(await listPlayers(t.db, keep.id)).toEqual([k]);
  });
});

describe('a player added while a game is live', () => {
  it('joins every live game of their own team, and only those', async () => {
    const team = await createTeam(t.db, SOCCER);
    const other = await createTeam(t.db, { ...SOCCER, name: 'Other' });
    await addPlayer(t.db, team.id, { name: 'First', number: '1' });
    await addPlayer(t.db, other.id, { name: 'Stranger', number: '1' });
    const finished = await newGame(team.id, 'Finished');
    await finishGame(t.db, finished.id);
    const liveA = await newGame(team.id, 'Live A');
    const liveB = await newGame(team.id, 'Live B');
    const otherLive = await newGame(other.id, 'Elsewhere');

    const late = await addPlayer(t.db, team.id, { name: '  Late   Larry ', number: '#99', note: 'new kid' });

    for (const game of [liveA, liveB]) {
      const line = (await detail(game.id)).players.find((p) => p.playerId === late.id)!;
      expect(line).toEqual({
        gameId: game.id,
        playerId: late.id,
        name: 'Late Larry',
        number: '99',
        status: 'active',
        statusNote: '',
        onField: false,
        adjustment: 0,
        counted: 0,
      });
    }
    expect((await detail(finished.id)).players.map((p) => p.name)).toEqual(['First']);
    expect((await detail(otherLive.id)).players.map((p) => p.name)).toEqual(['Stranger']);
    expect(await count('game_players', 'WHERE player_id = ?', [late.id])).toBe(2);

    // and can be counted like anyone else
    expect((await recordPlay(t.db, liveA.id, [late.id])).playerIds).toEqual([late.id]);
    // having played, they are now archived rather than deleted when removed
    expect(await removePlayer(t.db, late.id)).toBe('archived');
  });

  it('bulk-added players join the live game too, and leave it again if deleted', async () => {
    const team = await createTeam(t.db, SOCCER);
    const game = await newGame(team.id);
    const added = await addPlayers(t.db, team.id, [
      { name: 'A', number: '1' },
      { name: '', number: '' },
      { name: 'B', number: '2' },
    ]);
    expect((await detail(game.id)).players.map((p) => p.name)).toEqual(['A', 'B']);
    expect(await removePlayer(t.db, added[0].id)).toBe('deleted');
    expect((await detail(game.id)).players.map((p) => p.name)).toEqual(['B']);
  });

  it('does not join a finished game, even after it is reopened', async () => {
    const team = await createTeam(t.db, SOCCER);
    await addPlayer(t.db, team.id, { name: 'First', number: '1' });
    const game = await newGame(team.id);
    await finishGame(t.db, game.id);
    await addPlayer(t.db, team.id, { name: 'Late', number: '2' });
    await reopenGame(t.db, game.id);
    expect((await detail(game.id)).players.map((p) => p.name)).toEqual(['First']);
  });
});
