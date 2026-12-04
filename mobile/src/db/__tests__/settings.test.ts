import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { DEFAULT_SETTINGS, type AppSettings } from '../../domain/types';
import type { Topic } from '../database';
import { loadSettings, saveSettings } from '../repos/settings';
import { createTeam, deleteTeam } from '../repos/teams';

let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
});

afterEach(() => {
  t.driver.close();
});

const rawRows = () =>
  t.driver.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM settings ORDER BY key', []);

const putRaw = (key: string, value: string) =>
  t.driver.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
    key,
    value,
  ]);

/** Pretend to be a careless caller that ignores the types. */
const sloppy = (patch: Record<string, unknown>) => patch as unknown as Partial<AppSettings>;

const EVERYTHING_CHANGED: AppSettings = {
  haptics: false,
  keepAwake: false,
  theme: 'dark',
  gameSort: 'needs',
  gameLayout: 'list',
  onboarded: true,
};

describe('defaults', () => {
  it('a new database loads the defaults without storing anything', async () => {
    expect(await loadSettings(t.db)).toEqual(DEFAULT_SETTINGS);
    expect(await rawRows()).toEqual([]);
  });

  it('hands out a fresh object each time, never the shared defaults', async () => {
    const before = { ...DEFAULT_SETTINGS };
    const first = await loadSettings(t.db);
    expect(first).not.toBe(DEFAULT_SETTINGS);
    first.theme = 'dark';
    first.haptics = false;
    expect(DEFAULT_SETTINGS).toEqual(before);
    expect(await loadSettings(t.db)).toEqual(before);
  });
});

describe('save and load', () => {
  it('round-trips every setting', async () => {
    await saveSettings(t.db, EVERYTHING_CHANGED);
    expect(await loadSettings(t.db)).toEqual(EVERYTHING_CHANGED);
    // and back again, so that false -> true and true -> false are both covered
    await saveSettings(t.db, DEFAULT_SETTINGS);
    expect(await loadSettings(t.db)).toEqual(DEFAULT_SETTINGS);
    expect(await rawRows()).toHaveLength(Object.keys(DEFAULT_SETTINGS).length);
  });

  it('round-trips each allowed value of each setting on its own', async () => {
    const options: { [K in keyof AppSettings]: AppSettings[K][] } = {
      haptics: [true, false],
      keepAwake: [true, false],
      theme: ['system', 'light', 'dark'],
      gameSort: ['number', 'name', 'needs'],
      gameLayout: ['grid', 'list'],
      onboarded: [true, false],
    };
    for (const [key, values] of Object.entries(options)) {
      for (const value of values) {
        await saveSettings(t.db, { [key]: value });
        expect(await loadSettings(t.db)).toMatchObject({ [key]: value });
      }
    }
  });

  it('a partial save changes only the keys it mentions', async () => {
    await saveSettings(t.db, { theme: 'dark' });
    expect(await loadSettings(t.db)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
    expect((await rawRows()).map((r) => r.key)).toEqual(['theme']);

    await saveSettings(t.db, { gameLayout: 'list', onboarded: true });
    expect(await loadSettings(t.db)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', gameLayout: 'list', onboarded: true });

    await saveSettings(t.db, { theme: 'light' });
    expect(await loadSettings(t.db)).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', gameLayout: 'list', onboarded: true });
    // one row per key, never duplicates
    expect((await rawRows()).map((r) => r.key)).toEqual(['gameLayout', 'onboarded', 'theme']);
  });

  it('skips undefined values and an empty patch', async () => {
    await saveSettings(t.db, { theme: 'dark', haptics: false });
    await saveSettings(t.db, { theme: undefined, haptics: undefined });
    await saveSettings(t.db, {});
    expect(await loadSettings(t.db)).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', haptics: false });
  });

  it('keeps the last value when saves are fired without waiting', async () => {
    const themes = ['dark', 'light', 'system', 'dark', 'light'] as const;
    await Promise.all(themes.map((theme) => saveSettings(t.db, { theme })));
    expect((await loadSettings(t.db)).theme).toBe('light');
  });

  it('notifies the settings topic only', async () => {
    const calls: Topic[][] = [];
    t.db.subscribe((topics) => calls.push([...topics]));
    await saveSettings(t.db, { haptics: false });
    expect(calls).toEqual([['settings']]);
  });

  it('survives deleting every team', async () => {
    await saveSettings(t.db, EVERYTHING_CHANGED);
    const team = await createTeam(t.db, {
      name: 'Bulldogs',
      sportKey: 'football',
      color: '#2563EB',
      unitSingular: 'play',
      unitPlural: 'plays',
      minPlays: 3,
      fieldSize: 11,
      periodName: 'Quarter',
      periodCount: 4,
    });
    await deleteTeam(t.db, team.id);
    expect(await loadSettings(t.db)).toEqual(EVERYTHING_CHANGED);
  });
});

describe('unknown keys', () => {
  it('are not stored', async () => {
    await saveSettings(t.db, sloppy({ volume: 11, theme: 'dark', 'drop table settings': true }));
    expect(await rawRows()).toEqual([{ key: 'theme', value: '"dark"' }]);
  });

  it('are ignored when loading', async () => {
    await putRaw('volume', '11');
    await putRaw('Theme', '"dark"');
    await putRaw('theme ', '"dark"');
    await putRaw('', 'true');
    const loaded = await loadSettings(t.db);
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(Object.keys(loaded).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });

  it('includes names that every JavaScript object happens to have', async () => {
    const inherited = ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__proto__', 'isPrototypeOf'];
    // not stored ...
    await saveSettings(t.db, sloppy(Object.fromEntries(inherited.map((k) => [k, 'x']))));
    expect(await rawRows()).toEqual([]);
    // ... and harmless if they are somehow in the table
    for (const key of inherited) await putRaw(key, '"boom"');
    await putRaw('theme', '"dark"');
    const loaded = await loadSettings(t.db);
    expect(loaded).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
    expect(Object.keys(loaded).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    expect(Object.getPrototypeOf(loaded)).toBe(Object.prototype);
    expect(String(loaded)).toBe('[object Object]');
    expect(({} as Record<string, unknown>).boom).toBeUndefined();
  });
});

describe('unreadable values', () => {
  it('falls back to the default for corrupt JSON, leaving good keys alone', async () => {
    await saveSettings(t.db, EVERYTHING_CHANGED);
    await putRaw('theme', '{"oops');
    await putRaw('haptics', '');
    await putRaw('gameSort', 'needs'); // not JSON: the quotes are missing
    await putRaw('onboarded', 'TRUE');
    expect(await loadSettings(t.db)).toEqual({
      ...EVERYTHING_CHANGED,
      theme: DEFAULT_SETTINGS.theme,
      haptics: DEFAULT_SETTINGS.haptics,
      gameSort: DEFAULT_SETTINGS.gameSort,
      onboarded: DEFAULT_SETTINGS.onboarded,
    });
  });

  it('falls back to the default for values of the wrong type', async () => {
    const wrong: Record<keyof AppSettings, string[]> = {
      haptics: ['"true"', '1', '0', 'null', '[]', '{}', '"yes"'],
      keepAwake: ['"false"', '1', 'null', '[true]'],
      theme: ['"purple"', '"Dark"', '"dark "', '""', 'true', '0', 'null', '["dark"]', '{"theme":"dark"}'],
      gameSort: ['"jersey"', '"NUMBER"', '1', 'null', 'false'],
      gameLayout: ['"table"', '"Grid"', '2', 'null', 'true'],
      onboarded: ['"true"', '1', 'null', '"done"'],
    };
    for (const [key, values] of Object.entries(wrong)) {
      for (const value of values) {
        await putRaw(key, value);
        expect([key, value, await loadSettings(t.db)]).toEqual([key, value, DEFAULT_SETTINGS]);
      }
      await t.driver.runAsync('DELETE FROM settings', []);
    }
  });

  it('does not let one bad row spoil the rest', async () => {
    await putRaw('haptics', 'false');
    await putRaw('theme', 'not json at all');
    await putRaw('gameLayout', '"list"');
    await putRaw('keepAwake', '"nope"');
    expect(await loadSettings(t.db)).toEqual({ ...DEFAULT_SETTINGS, haptics: false, gameLayout: 'list' });
  });

  it('recovers as soon as a good value is saved over a bad one', async () => {
    await putRaw('theme', '{{{{');
    await saveSettings(t.db, { theme: 'dark' });
    expect((await loadSettings(t.db)).theme).toBe('dark');
  });

  it('does not replace a good stored value with a bad one', async () => {
    await saveSettings(t.db, EVERYTHING_CHANGED);
    await saveSettings(
      t.db,
      sloppy({ theme: 'purple', haptics: 'yes', keepAwake: null, gameSort: 7, gameLayout: ['list'], onboarded: {} })
    );
    expect(await loadSettings(t.db)).toEqual(EVERYTHING_CHANGED);
  });
});
