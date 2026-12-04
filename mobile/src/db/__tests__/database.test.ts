import { createNodeDriver, createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { ALL_TOPICS, AppDatabase, type Topic } from '../database';
import type { SqlDriver, SqlValue } from '../driver';
import { createGame, recordPlay, setOnField } from '../repos/games';
import { saveLineup } from '../repos/lineups';
import { addPlayer } from '../repos/players';
import { saveSettings } from '../repos/settings';
import { createTeam, deleteTeam, getTeam, listTeams, type TeamInput } from '../repos/teams';
import { MIGRATIONS, SCHEMA_VERSION, migrate } from '../schema';

const TEAM: TeamInput = {
  name: 'Bulldogs',
  sportKey: 'football',
  color: '#2563EB',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 2,
  periodName: 'Quarter',
  periodCount: 4,
};

const TABLES = [
  'game_players',
  'games',
  'lineup_players',
  'lineups',
  'play_players',
  'players',
  'plays',
  'settings',
  'teams',
];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type TestDriver = SqlDriver & { close(): void };

/** A driver that writes down every statement it is asked to run, in order. */
function recordingDriver(inner: TestDriver = createNodeDriver()): { driver: TestDriver; log: string[] } {
  const log: string[] = [];
  const note = (sql: string) => log.push(sql.trim().replace(/\s+/g, ' '));
  const driver: TestDriver = {
    async execAsync(sql: string) {
      note(sql);
      return inner.execAsync(sql);
    },
    async runAsync(sql: string, params: SqlValue[]) {
      note(sql);
      return inner.runAsync(sql, params);
    },
    async getAllAsync<T>(sql: string, params: SqlValue[]) {
      note(sql);
      return inner.getAllAsync<T>(sql, params);
    },
    async getFirstAsync<T>(sql: string, params: SqlValue[]) {
      note(sql);
      return inner.getFirstAsync<T>(sql, params);
    },
    close: () => inner.close(),
  };
  return { driver, log };
}

async function tableNames(driver: SqlDriver): Promise<string[]> {
  const rows = await driver.getAllAsync<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    []
  );
  return rows.map((r) => r.name);
}

async function userVersion(driver: SqlDriver): Promise<number> {
  return (await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []))!.user_version;
}

async function settingKeys(driver: SqlDriver): Promise<string[]> {
  const rows = await driver.getAllAsync<{ key: string }>('SELECT key FROM settings ORDER BY rowid', []);
  return rows.map((r) => r.key);
}

const put = 'INSERT INTO settings (key, value) VALUES (?, ?)';

let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
});

afterEach(() => {
  t.driver.close();
});

describe('AppDatabase write queue', () => {
  it('runs concurrent writes one at a time, in the order they were requested', async () => {
    const order: string[] = [];
    const job = (name: string, delay: number) =>
      t.db.write([], async (tx) => {
        order.push(`${name}:start`);
        await sleep(delay);
        await tx.run(put, [name, '1']);
        await sleep(delay);
        order.push(`${name}:end`);
        return name;
      });
    // The slowest job is requested first; a queue that interleaved would let the fast ones overtake it.
    const results = await Promise.all([job('a', 25), job('b', 5), job('c', 0), job('d', 10)]);
    expect(results).toEqual(['a', 'b', 'c', 'd']);
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end', 'c:start', 'c:end', 'd:start', 'd:end']);
    expect(await settingKeys(t.driver)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never loses an update when many read-modify-write jobs are fired at once', async () => {
    await t.driver.runAsync(put, ['counter', '0']);
    const bump = () =>
      t.db.write([], async (tx) => {
        const row = await tx.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['counter']);
        const next = Number(row!.value) + 1;
        // Give every other queued job a chance to barge in before the write.
        await sleep(0);
        await tx.run('UPDATE settings SET value = ? WHERE key = ?', [String(next), 'counter']);
        return next;
      });
    const results = await Promise.all(Array.from({ length: 40 }, bump));
    expect(results).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    const row = await t.driver.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['counter']);
    expect(row!.value).toBe('40');
  });

  it('wraps each write in its own transaction and never nests them', async () => {
    const { driver, log } = recordingDriver();
    await migrate(driver);
    const db = new AppDatabase(driver, t.env);
    log.length = 0;
    await Promise.all([
      db.write([], async (tx) => {
        await sleep(5);
        await tx.run(put, ['a', '1']);
      }),
      db.write([], (tx) => tx.run(put, ['b', '2'])),
      db.read((tx) => tx.all('SELECT key FROM settings')),
    ]);
    expect(log).toEqual([
      'BEGIN IMMEDIATE',
      'INSERT INTO settings (key, value) VALUES (?, ?)',
      'COMMIT',
      'BEGIN IMMEDIATE',
      'INSERT INTO settings (key, value) VALUES (?, ?)',
      'COMMIT',
      'SELECT key FROM settings',
    ]);
    driver.close();
  });

  it('serialises real repository calls fired without awaiting', async () => {
    const teamPromise = createTeam(t.db, TEAM);
    // Everything below is queued before the team even exists.
    const team = await teamPromise;
    const pending = [
      addPlayer(t.db, team.id, { name: 'Ava', number: '1' }),
      addPlayer(t.db, team.id, { name: 'Ben', number: '2' }),
      listTeams(t.db),
      addPlayer(t.db, team.id, { name: 'Cal', number: '3' }),
      listTeams(t.db),
      deleteTeam(t.db, team.id),
      listTeams(t.db),
    ] as const;
    const [, , afterTwo, , afterThree, , afterDelete] = await Promise.all(pending);
    expect(afterTwo[0].playerCount).toBe(2);
    expect(afterThree[0].playerCount).toBe(3);
    expect(afterDelete).toEqual([]);
  });

  it('returns whatever the write function returns', async () => {
    expect(await t.db.write([], async () => 42)).toBe(42);
    expect(await t.db.write([], async () => undefined)).toBeUndefined();
    const obj = { a: 1 };
    expect(await t.db.write([], async () => obj)).toBe(obj);
  });

  it('idle() resolves only after everything queued before it has finished', async () => {
    let done = 0;
    for (let i = 0; i < 5; i++) {
      void t.db.write([], async (tx) => {
        await sleep(2);
        await tx.run(put, [`k${i}`, '1']);
        done++;
      });
    }
    await t.db.idle();
    expect(done).toBe(5);
    expect(await settingKeys(t.driver)).toHaveLength(5);
  });
});

describe('AppDatabase rollback', () => {
  it('saves nothing when the write function throws, and passes the error on', async () => {
    const boom = new Error('boom');
    await expect(
      t.db.write(['teams'], async (tx) => {
        await tx.run(put, ['half', '1']);
        await tx.run(put, ['done', '2']);
        throw boom;
      })
    ).rejects.toBe(boom);
    expect(await settingKeys(t.driver)).toEqual([]);
  });

  it('rolls back when the function throws before returning a promise', async () => {
    const write = t.db.write([], () => {
      throw new Error('synchronous failure');
    });
    await expect(write).rejects.toThrow('synchronous failure');
    // No transaction was left open.
    await expect(t.db.write([], (tx) => tx.run(put, ['after', '1']))).resolves.toEqual({ changes: 1 });
  });

  it('rolls back everything when a statement fails half way through', async () => {
    await expect(
      t.db.write([], async (tx) => {
        await tx.run(put, ['first', '1']);
        await tx.run(put, ['first', 'duplicate key']);
      })
    ).rejects.toThrow(/UNIQUE|constraint/i);
    expect(await settingKeys(t.driver)).toEqual([]);
  });

  it('sends ROLLBACK (not COMMIT) to the connection after a failure', async () => {
    const { driver, log } = recordingDriver();
    await migrate(driver);
    const db = new AppDatabase(driver, t.env);
    log.length = 0;
    await expect(
      db.write(['teams'], async (tx) => {
        await tx.run(put, ['x', '1']);
        throw new Error('no');
      })
    ).rejects.toThrow('no');
    expect(log).toEqual(['BEGIN IMMEDIATE', 'INSERT INTO settings (key, value) VALUES (?, ?)', 'ROLLBACK']);
    driver.close();
  });

  it('a failed write does not poison the queue for the writes and reads behind it', async () => {
    const outcomes = await Promise.allSettled([
      t.db.write([], (tx) => tx.run(put, ['one', '1'])),
      t.db.write([], async (tx) => {
        await tx.run(put, ['doomed', '1']);
        throw new Error('second fails');
      }),
      t.db.write([], (tx) => tx.run(put, ['three', '3'])),
      t.db.read((tx) => tx.all<{ key: string }>('SELECT key FROM settings ORDER BY rowid')),
      t.db.write([], (tx) => tx.run('INSERT INTO no_such_table VALUES (1)')),
      t.db.read(async () => {
        throw new Error('a read can fail too');
      }),
      t.db.write([], (tx) => tx.run(put, ['seven', '7'])),
    ]);
    expect(outcomes.map((o) => o.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
      'rejected',
      'rejected',
      'fulfilled',
    ]);
    expect((outcomes[3] as PromiseFulfilledResult<{ key: string }[]>).value.map((r) => r.key)).toEqual(['one', 'three']);
    expect(await settingKeys(t.driver)).toEqual(['one', 'three', 'seven']);
    await expect(t.db.idle()).resolves.toBeUndefined();
  });

  it('a failed repository call leaves no trace and later calls still work', async () => {
    await expect(createTeam(t.db, { ...TEAM, name: '   ' })).rejects.toThrow(/name/);
    await expect(addPlayer(t.db, 'no-such-team', { name: 'Ghost', number: '1' })).rejects.toThrow();
    for (const table of TABLES) {
      const row = await t.driver.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []);
      expect([table, row!.n]).toEqual([table, 0]);
    }
    const team = await createTeam(t.db, TEAM);
    expect(await getTeam(t.db, team.id)).toEqual(team);
  });

  it('keeps going when the connection refuses to start a transaction', async () => {
    // Somebody else left a transaction open on the connection.
    await t.driver.execAsync('BEGIN');
    await expect(t.db.write([], (tx) => tx.run(put, ['a', '1']))).rejects.toThrow(/transaction/i);
    await t.driver.execAsync('ROLLBACK');
    await expect(t.db.write([], (tx) => tx.run(put, ['b', '2']))).resolves.toEqual({ changes: 1 });
    expect(await settingKeys(t.driver)).toEqual(['b']);
  });
});

describe('AppDatabase read', () => {
  it('sees data committed by a write that was queued just before it', async () => {
    void t.db.write([], async (tx) => {
      await sleep(10);
      await tx.run(put, ['slow', '1']);
    });
    const rows = await t.db.read((tx) => tx.all<{ key: string }>('SELECT key FROM settings'));
    expect(rows).toEqual([{ key: 'slow' }]);
  });

  it('never sees the half-finished work of a write that then fails', async () => {
    const failed = t.db.write([], async (tx) => {
      await tx.run(put, ['temp', '1']);
      await sleep(10);
      throw new Error('nope');
    });
    const read = t.db.read((tx) => tx.all('SELECT key FROM settings'));
    await expect(failed).rejects.toThrow('nope');
    expect(await read).toEqual([]);
  });

  it('passes parameters through untouched and returns null for no row', async () => {
    await t.db.write([], (tx) => tx.run(put, ["o'brien; DROP TABLE settings;--", '"v"']));
    expect(
      await t.db.read((tx) => tx.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ["o'brien; DROP TABLE settings;--"]))
    ).toEqual({ value: '"v"' });
    expect(await t.db.read((tx) => tx.first('SELECT value FROM settings WHERE key = ?', ['missing']))).toBeNull();
    expect(await tableNames(t.driver)).toEqual(TABLES);
  });

  it('does not notify anybody', async () => {
    const listener = jest.fn();
    t.db.subscribe(listener);
    await t.db.read((tx) => tx.all('SELECT * FROM teams'));
    await t.db.idle();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('AppDatabase listeners', () => {
  const sorted = (topics: ReadonlySet<Topic>) => [...topics].sort();

  it('tells subscribers which topics changed, once per write', async () => {
    const calls: Topic[][] = [];
    t.db.subscribe((topics) => calls.push(sorted(topics)));
    await t.db.write(['teams'], async () => {});
    await t.db.write(['players', 'games'], async () => {});
    await t.db.write(['games', 'games', 'teams'], async () => {});
    await t.db.write(ALL_TOPICS, async () => {});
    expect(calls).toEqual([['teams'], ['games', 'players'], ['games', 'teams'], [...ALL_TOPICS].sort()]);
  });

  it('says nothing for writes that declare no topics', async () => {
    const listener = jest.fn();
    t.db.subscribe(listener);
    await t.db.write([], (tx) => tx.run(put, ['quiet', '1']));
    expect(listener).not.toHaveBeenCalled();
  });

  it('notifies only after the transaction has committed', async () => {
    const { driver, log } = recordingDriver();
    await migrate(driver);
    const db = new AppDatabase(driver, t.env);
    const seen: { lastStatement: string; rows: Promise<unknown[]> }[] = [];
    db.subscribe(() => {
      seen.push({
        lastStatement: log[log.length - 1],
        // A plain query on the connection, outside the queue: it can only see committed rows
        // if the transaction is really over.
        rows: driver.getAllAsync('SELECT key FROM settings', []),
      });
    });
    let notifiedBeforeResolve = false;
    await db
      .write(['settings'], async (tx) => {
        await tx.run(put, ['k', '1']);
        expect(seen).toHaveLength(0);
      })
      .then(() => {
        notifiedBeforeResolve = seen.length === 1;
      });
    expect(notifiedBeforeResolve).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0].lastStatement).toBe('COMMIT');
    expect(await seen[0].rows).toEqual([{ key: 'k' }]);
    // and the connection is no longer inside a transaction
    await expect(driver.execAsync('BEGIN; ROLLBACK;')).resolves.toBeUndefined();
    driver.close();
  });

  it('does not notify when the write rolls back', async () => {
    const listener = jest.fn();
    t.db.subscribe(listener);
    await expect(
      t.db.write(ALL_TOPICS, async (tx) => {
        await tx.run(put, ['k', '1']);
        throw new Error('rolled back');
      })
    ).rejects.toThrow('rolled back');
    await expect(t.db.write(['teams'], (tx) => tx.run('INSERT INTO nowhere VALUES (1)'))).rejects.toThrow();
    await t.db.idle();
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not notify when the commit itself fails', async () => {
    const inner = createNodeDriver();
    await migrate(inner);
    let failCommit = true;
    const driver: TestDriver = {
      ...inner,
      async execAsync(sql: string) {
        if (failCommit && sql === 'COMMIT') throw new Error('disk full');
        return inner.execAsync(sql);
      },
    };
    const db = new AppDatabase(driver, t.env);
    const listener = jest.fn();
    db.subscribe(listener);
    await expect(db.write(['settings'], (tx) => tx.run(put, ['k', '1']))).rejects.toThrow('disk full');
    expect(listener).not.toHaveBeenCalled();
    expect(await settingKeys(inner)).toEqual([]);
    // The failed commit was rolled back, so the next write can start a transaction.
    failCommit = false;
    await db.write(['settings'], (tx) => tx.run(put, ['k2', '1']));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await settingKeys(inner)).toEqual(['k2']);
    inner.close();
  });

  it('a listener that throws breaks neither the write nor the other listeners', async () => {
    const before = jest.fn();
    const after = jest.fn();
    t.db.subscribe(before);
    t.db.subscribe(() => {
      throw new Error('screen exploded');
    });
    t.db.subscribe(after);
    await expect(t.db.write(['teams'], async (tx) => (await tx.run(put, ['k', '1'])).changes)).resolves.toBe(1);
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(await settingKeys(t.driver)).toEqual(['k']);
    // The queue is still healthy.
    await expect(t.db.write(['teams'], (tx) => tx.run(put, ['k2', '1']))).resolves.toEqual({ changes: 1 });
    expect(after).toHaveBeenCalledTimes(2);
  });

  it('stops calling a listener once it has unsubscribed', async () => {
    const stays = jest.fn();
    const leaves = jest.fn();
    t.db.subscribe(stays);
    const unsubscribe = t.db.subscribe(leaves);
    await t.db.write(['teams'], async () => {});
    unsubscribe();
    unsubscribe(); // twice is harmless
    await t.db.write(['teams'], async () => {});
    expect(leaves).toHaveBeenCalledTimes(1);
    expect(stays).toHaveBeenCalledTimes(2);
  });

  it('copes with listeners that unsubscribe or subscribe during a notification', async () => {
    const calls: string[] = [];
    let unsubscribeSelf: () => void = () => {};
    unsubscribeSelf = t.db.subscribe(() => {
      calls.push('once');
      unsubscribeSelf();
      t.db.subscribe(() => calls.push('late'));
    });
    t.db.subscribe(() => calls.push('always'));
    await t.db.write(['teams'], async () => {});
    expect(calls).toEqual(['once', 'always']);
    await t.db.write(['teams'], async () => {});
    expect(calls).toEqual(['once', 'always', 'always', 'late']);
  });

  it('lets a listener start another write without deadlocking', async () => {
    let chained: Promise<unknown> | null = null;
    t.db.subscribe((topics) => {
      if (topics.has('teams')) chained = t.db.write(['settings'], (tx) => tx.run(put, ['from-listener', '1']));
    });
    await t.db.write(['teams'], (tx) => tx.run(put, ['first', '1']));
    await chained;
    expect(await settingKeys(t.driver)).toEqual(['first', 'from-listener']);
  });

  it('repository functions announce the areas they touch, and only on success', async () => {
    const calls: Topic[][] = [];
    t.db.subscribe((topics) => calls.push(sorted(topics)));
    const last = () => calls[calls.length - 1];

    const team = await createTeam(t.db, TEAM);
    expect(last()).toEqual(['teams']);
    const ava = await addPlayer(t.db, team.id, { name: 'Ava', number: '1' });
    expect(last()).toEqual(['games', 'players', 'teams']);
    await saveLineup(t.db, { teamId: team.id, name: 'Starters', playerIds: [ava.id] });
    expect(last()).toEqual(['lineups']);
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    expect(last()).toEqual(['games', 'teams']);
    await saveSettings(t.db, { haptics: false });
    expect(last()).toEqual(['settings']);
    await recordPlay(t.db, game.id, [ava.id]);
    expect(last()).toEqual(['games']);

    const count = calls.length;
    // Ticking a player on or off the field is deliberately silent ...
    await setOnField(t.db, game.id, [ava.id], true);
    // ... and failures never notify.
    await expect(recordPlay(t.db, game.id, [])).rejects.toThrow();
    await expect(createTeam(t.db, { ...TEAM, name: '' })).rejects.toThrow();
    await expect(createGame(t.db, { teamId: 'nope', opponent: '', gameDate: '2026-09-12' })).rejects.toThrow();
    await t.db.idle();
    expect(calls).toHaveLength(count);

    await deleteTeam(t.db, team.id);
    expect(last()).toEqual(['games', 'lineups', 'players', 'teams']);
  });
});

describe('migrate', () => {
  it('creates every table and stamps the schema version', async () => {
    const driver = createNodeDriver();
    expect(await tableNames(driver)).toEqual([]);
    expect(await userVersion(driver)).toBe(0);
    await migrate(driver);
    expect(await tableNames(driver)).toEqual(TABLES);
    expect(await userVersion(driver)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(MIGRATIONS.length);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    driver.close();
  });

  it('turns foreign keys on for the connection, even when they were off', async () => {
    const driver = createNodeDriver();
    await driver.execAsync('PRAGMA foreign_keys = OFF');
    expect(await driver.getFirstAsync('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 0 });
    await migrate(driver);
    expect(await driver.getFirstAsync('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 1 });
    // ... including on later launches, when there is nothing left to migrate
    await driver.execAsync('PRAGMA foreign_keys = OFF');
    await migrate(driver);
    expect(await driver.getFirstAsync('PRAGMA foreign_keys', [])).toEqual({ foreign_keys: 1 });
    driver.close();
  });

  it('really enforces references and status values afterwards', async () => {
    await expect(
      t.driver.runAsync(
        `INSERT INTO players (id, team_id, name, created_at, updated_at) VALUES ('p', 'no-team', 'Ghost', 1, 1)`,
        []
      )
    ).rejects.toThrow(/FOREIGN KEY/i);
    await expect(
      t.driver.runAsync(`INSERT INTO lineup_players (lineup_id, player_id) VALUES ('nope', 'nope')`, [])
    ).rejects.toThrow(/FOREIGN KEY/i);
    const team = await createTeam(t.db, TEAM);
    const player = await addPlayer(t.db, team.id, { name: 'Ava', number: '1' });
    const insertGame = (status: string) =>
      t.driver.runAsync(
        `INSERT INTO games (id, team_id, game_date, min_plays, unit_singular, unit_plural, period_name, period_count,
                            status, created_at, updated_at)
         VALUES (?, ?, '2026-09-12', 1, 'play', 'plays', 'Quarter', 4, ?, 1, 1)`,
        [`g-${status}`, team.id, status]
      );
    await expect(insertGame('paused')).rejects.toThrow(/CHECK/i);
    await expect(insertGame('LIVE')).rejects.toThrow(/CHECK/i);
    await expect(insertGame('live')).resolves.toEqual({ changes: 1 });
    await expect(
      t.driver.runAsync(`INSERT INTO game_players (game_id, player_id, name, status) VALUES ('g-live', ?, 'Ava', 'benched')`, [
        player.id,
      ])
    ).rejects.toThrow(/CHECK/i);
    await expect(
      t.driver.runAsync(`INSERT INTO plays (id, game_id, seq, period, created_at) VALUES ('p1', 'g-live', 1, 1, 1)`, [])
    ).resolves.toEqual({ changes: 1 });
    await expect(
      t.driver.runAsync(`INSERT INTO plays (id, game_id, seq, period, created_at) VALUES ('p2', 'g-live', 1, 1, 1)`, [])
    ).rejects.toThrow(/UNIQUE/i);
  });

  it('is safe to run on every launch and keeps the data that is there', async () => {
    const { driver, log } = recordingDriver();
    await migrate(driver);
    const db = new AppDatabase(driver, t.env);
    const team = await createTeam(db, TEAM);
    log.length = 0;
    await migrate(driver);
    await migrate(driver);
    await migrate(driver);
    // Nothing but the two pragmas per launch: no DDL, no transaction.
    expect(log).toEqual([
      'PRAGMA foreign_keys = ON',
      'PRAGMA user_version',
      'PRAGMA foreign_keys = ON',
      'PRAGMA user_version',
      'PRAGMA foreign_keys = ON',
      'PRAGMA user_version',
    ]);
    expect(await userVersion(driver)).toBe(SCHEMA_VERSION);
    expect(await tableNames(driver)).toEqual(TABLES);
    expect(await getTeam(db, team.id)).toEqual(team);
    driver.close();
  });

  it('refuses, with a message a user can act on, to open data from a newer app', async () => {
    const driver = createNodeDriver();
    await migrate(driver);
    const db = new AppDatabase(driver, t.env);
    const team = await createTeam(db, TEAM);
    await driver.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);

    const attempt = migrate(driver);
    await expect(attempt).rejects.toThrow(/newer version of the app/i);
    await expect(attempt).rejects.toThrow(/update the app/i);
    await expect(attempt).rejects.toThrow(new RegExp(`data version ${SCHEMA_VERSION + 1}\\b`));
    await expect(attempt).rejects.toThrow(new RegExp(`supports ${SCHEMA_VERSION}\\b`));

    // Nothing was downgraded or wiped.
    expect(await userVersion(driver)).toBe(SCHEMA_VERSION + 1);
    expect(await tableNames(driver)).toEqual(TABLES);
    expect(await getTeam(db, team.id)).toEqual(team);
    driver.close();
  });

  it('does not create anything in a brand-new file that claims to be from the future', async () => {
    const { driver, log } = recordingDriver();
    await driver.execAsync('PRAGMA user_version = 999');
    log.length = 0;
    await expect(migrate(driver)).rejects.toThrow(/newer version/i);
    expect(await tableNames(driver)).toEqual([]);
    expect(log.some((sql) => /^(BEGIN|CREATE|COMMIT)/i.test(sql))).toBe(false);
    driver.close();
  });

  it('applies a migration completely or not at all', async () => {
    const inner = createNodeDriver();
    let sabotage = true;
    const flaky: TestDriver = {
      ...inner,
      async execAsync(sql: string) {
        // Fail after the tables have been created but before the version is stamped.
        if (sabotage && /PRAGMA user_version =/.test(sql)) throw new Error('power cut');
        return inner.execAsync(sql);
      },
    };
    await expect(migrate(flaky)).rejects.toThrow('power cut');
    expect(await tableNames(inner)).toEqual([]);
    expect(await userVersion(inner)).toBe(0);

    // The next launch starts from scratch and succeeds.
    sabotage = false;
    await migrate(flaky);
    expect(await tableNames(inner)).toEqual(TABLES);
    expect(await userVersion(inner)).toBe(SCHEMA_VERSION);
    inner.close();
  });
});
