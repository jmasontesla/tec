/**
 * The instant, in-memory game actions (src/domain/gameSession.ts) must agree
 * with what the database does for the same action (src/db/repos/games.ts).
 *
 * Every test runs an action twice - on a real test database and on an
 * in-memory copy of the game - and compares the in-memory result with the game
 * as read back from the database. The in-memory copy is deep-frozen first, so
 * any action that changes its input instead of returning a new game fails.
 */
import {
  adjustPlayer,
  createGame,
  finishGame,
  getGameDetail,
  recordPlay,
  replaceOnField,
  setOnField,
  setPeriod,
  setPlayerStatus,
  undoLastPlay,
} from '@/db/repos/games';
import { addPlayers } from '@/db/repos/players';
import { createTeam, type TeamInput } from '@/db/repos/teams';
import { MAX_EXTRA_PERIODS, gameTotals, totalFor } from '@/domain/stats';
import type { GameDetail, GamePlayer } from '@/domain/types';

import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import {
  applyAdjust,
  applyCountPlay,
  applyPeriod,
  applyReplaceOnField,
  applySetOnField,
  applyStatus,
  applyToggle,
  applyUndo,
  onFieldIds,
} from '../gameSession';

const RULES: TeamInput = {
  name: 'Bulldogs',
  sportKey: 'football',
  color: '#2563EB',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 3,
  periodName: 'Quarter',
  periodCount: 4,
};

interface Fixture {
  t: TestDb;
  gameId: string;
  /** Player ids: ava #1, ben #2, cal #3, dee #4, eve #5, finn #6 */
  ava: string;
  ben: string;
  cal: string;
  dee: string;
  eve: string;
  finn: string;
}

const open: TestDb[] = [];

afterEach(() => {
  for (const t of open.splice(0)) t.driver.close();
});

async function setup(): Promise<Fixture> {
  const t = await createTestDb();
  open.push(t);
  const team = await createTeam(t.db, RULES);
  const players = await addPlayers(t.db, team.id, [
    { number: '1', name: 'Ava Adams' },
    { number: '2', name: 'Ben Brown' },
    { number: '3', name: 'Cal Cole' },
    { number: '4', name: 'Dee Diaz' },
    { number: '5', name: 'Eve Evans' },
    { number: '6', name: 'Finn Ford' },
  ]);
  const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
  const [ava, ben, cal, dee, eve, finn] = players.map((p) => p.id);
  return { t, gameId: game.id, ava, ben, cal, dee, eve, finn };
}

/** The game as the database has it. */
async function load(f: Fixture): Promise<GameDetail> {
  const detail = await getGameDetail(f.t.db, f.gameId);
  if (!detail) throw new Error('game not found');
  return detail;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Everything that must match between memory and disk. Left out on purpose:
 * `game.updatedAt` (only the database stamps it), `lastPlay` (compared
 * separately, because the id and time of an unsaved play are placeholders) and
 * empty per-period maps (memory keeps `{}` for a player whose only play was
 * undone; the database simply has no row).
 */
function comparable(detail: GameDetail) {
  return {
    game: { ...detail.game, updatedAt: 0 },
    team: detail.team,
    players: detail.players,
    totalPlays: detail.totalPlays,
    lineups: detail.lineups,
    byPeriod: Object.fromEntries(Object.entries(detail.byPeriod).filter(([, counts]) => Object.keys(counts).length > 0)),
  };
}

/**
 * Run one action both ways and check that they agree.
 * Returns the in-memory result, so a test can chain several actions without
 * ever re-reading the database (which is how drift would show up).
 */
async function both(
  f: Fixture,
  memory: GameDetail,
  apply: (detail: GameDetail) => GameDetail,
  save: () => Promise<unknown>
): Promise<GameDetail> {
  const frozen = deepFreeze(memory);
  const before = clone(memory);
  const next = apply(frozen);
  // The input was not changed (deepFreeze makes most mutations throw; this catches the rest).
  expect(frozen).toEqual(before);
  await save();
  const stored = await load(f);
  expect(comparable(next)).toEqual(comparable(stored));
  return next;
}

/** As `both`, for an action the database refuses: the in-memory game must come back untouched. */
async function bothRefused(
  f: Fixture,
  memory: GameDetail,
  apply: (detail: GameDetail) => GameDetail,
  save: () => Promise<unknown>,
  reason: RegExp
): Promise<void> {
  const frozen = deepFreeze(memory);
  const next = apply(frozen);
  await expect(save()).rejects.toThrow(reason);
  const stored = await load(f);
  expect(next).toBe(frozen);
  expect(comparable(next)).toEqual(comparable(stored));
}

const player = (detail: GameDetail, id: string): GamePlayer => {
  const found = detail.players.find((p) => p.playerId === id);
  if (!found) throw new Error('player not in game');
  return found;
};

const onField = (detail: GameDetail) => detail.players.filter((p) => p.onField).map((p) => p.number);

/** Count one play both ways, crediting whoever is on the field in memory. */
async function countBoth(f: Fixture, memory: GameDetail, playId = 'pending-1'): Promise<GameDetail> {
  const ids = onFieldIds(memory);
  const next = await both(
    f,
    memory,
    (d) => applyCountPlay(d, playId, 123),
    () => recordPlay(f.t.db, f.gameId, ids)
  );
  // The unsaved play matches the saved one in everything but its placeholder id and time.
  const stored = (await load(f)).lastPlay;
  expect(next.lastPlay).toMatchObject({ id: playId, createdAt: 123, gameId: f.gameId });
  expect(next.lastPlay?.seq).toBe(stored?.seq);
  expect(next.lastPlay?.period).toBe(stored?.period);
  expect([...(next.lastPlay?.playerIds ?? [])].sort()).toEqual([...(stored?.playerIds ?? [])].sort());
  return next;
}

describe('onFieldIds', () => {
  it('lists the players a play would be credited to', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ben, f.dee], true);
    await setPlayerStatus(f.t.db, f.gameId, f.eve, 'exempt', 'Sore knee');
    await setOnField(f.t.db, f.gameId, [f.eve], true);
    const detail = await load(f);
    // An excused player may still take the field and is credited; nobody absent ever is.
    expect(onFieldIds(detail)).toEqual([f.ben, f.dee, f.eve]);
    const play = await recordPlay(f.t.db, f.gameId, onFieldIds(detail));
    expect([...play.playerIds].sort()).toEqual([f.ben, f.dee, f.eve].sort());
  });

  it('is empty for a new game', async () => {
    const f = await setup();
    expect(onFieldIds(await load(f))).toEqual([]);
  });
});

describe('applySetOnField matches setOnField', () => {
  it('checks and unchecks several players at once', async () => {
    const f = await setup();
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applySetOnField(d, [f.ava, f.cal, f.eve], true),
      () => setOnField(f.t.db, f.gameId, [f.ava, f.cal, f.eve], true)
    );
    expect(onField(memory)).toEqual(['1', '3', '5']);
    memory = await both(
      f,
      memory,
      (d) => applySetOnField(d, [f.cal, f.finn], false),
      () => setOnField(f.t.db, f.gameId, [f.cal, f.finn], false)
    );
    expect(onField(memory)).toEqual(['1', '5']);
  });

  it('ignores absent players, unknown ids and repeats', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.ben, 'absent', 'Sick');
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applySetOnField(d, [f.ava, f.ben, 'nobody', f.ava], true),
      () => setOnField(f.t.db, f.gameId, [f.ava, f.ben, 'nobody', f.ava], true)
    );
    expect(onField(memory)).toEqual(['1']);
  });

  it('lets an excused player take the field', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.dee, 'exempt', 'Returning from injury');
    const memory = await both(
      f,
      await load(f),
      (d) => applySetOnField(d, [f.dee], true),
      () => setOnField(f.t.db, f.gameId, [f.dee], true)
    );
    expect(onField(memory)).toEqual(['4']);
  });

  it('returns the very same game when nothing changes', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    const memory = deepFreeze(await load(f));
    expect(applySetOnField(memory, [f.ava], true)).toBe(memory);
    expect(applySetOnField(memory, [f.ben], false)).toBe(memory);
    expect(applySetOnField(memory, [], true)).toBe(memory);
    expect(applySetOnField(memory, ['nobody'], true)).toBe(memory);
  });

  it('keeps the untouched players as the very same objects', async () => {
    const f = await setup();
    const memory = deepFreeze(await load(f));
    const next = applySetOnField(memory, [f.cal], true);
    expect(next).not.toBe(memory);
    expect(player(next, f.ava)).toBe(player(memory, f.ava));
    expect(player(next, f.cal)).not.toBe(player(memory, f.cal));
    expect(next.game).toBe(memory.game);
    expect(next.byPeriod).toBe(memory.byPeriod);
  });
});

describe('applyToggle matches setOnField for one player', () => {
  it('flips a player on and then off again', async () => {
    const f = await setup();
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyToggle(d, f.ben),
      () => setOnField(f.t.db, f.gameId, [f.ben], true)
    );
    expect(onField(memory)).toEqual(['2']);
    memory = await both(
      f,
      memory,
      (d) => applyToggle(d, f.ben),
      () => setOnField(f.t.db, f.gameId, [f.ben], false)
    );
    expect(onField(memory)).toEqual([]);
  });

  it('cannot put an absent player on the field', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.cal, 'absent');
    const memory = deepFreeze(await load(f));
    const next = applyToggle(memory, f.cal);
    await setOnField(f.t.db, f.gameId, [f.cal], true);
    expect(next).toBe(memory);
    expect(comparable(next)).toEqual(comparable(await load(f)));
  });

  it('ignores a player who is not in the game', async () => {
    const f = await setup();
    const memory = deepFreeze(await load(f));
    expect(applyToggle(memory, 'nobody')).toBe(memory);
    await setOnField(f.t.db, f.gameId, ['nobody'], true);
    expect(comparable(memory)).toEqual(comparable(await load(f)));
  });
});

describe('applyReplaceOnField matches replaceOnField', () => {
  it('puts exactly the given players on and takes everyone else off', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben, f.cal], true);
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyReplaceOnField(d, [f.cal, f.dee, f.eve]),
      () => replaceOnField(f.t.db, f.gameId, [f.cal, f.dee, f.eve])
    );
    expect(onField(memory)).toEqual(['3', '4', '5']);
  });

  it('leaves absent players off, keeps excused ones, and ignores unknown ids', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.ava, 'absent', 'Away');
    await setPlayerStatus(f.t.db, f.gameId, f.ben, 'exempt', 'Injured');
    const memory = await both(
      f,
      await load(f),
      (d) => applyReplaceOnField(d, [f.ava, f.ben, f.cal, 'nobody']),
      () => replaceOnField(f.t.db, f.gameId, [f.ava, f.ben, f.cal, 'nobody'])
    );
    expect(onField(memory)).toEqual(['2', '3']);
  });

  it('clears the field when given nobody', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    const memory = await both(
      f,
      await load(f),
      (d) => applyReplaceOnField(d, []),
      () => replaceOnField(f.t.db, f.gameId, [])
    );
    expect(onField(memory)).toEqual([]);
  });

  it('returns the very same game when the field already matches', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    const memory = deepFreeze(await load(f));
    expect(applyReplaceOnField(memory, [f.ben, f.ava])).toBe(memory);
  });
});

describe('applyCountPlay matches recordPlay', () => {
  it('credits everyone on the field, play after play', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben, f.cal], true);
    let memory = await load(f);
    memory = await countBoth(f, memory, 'pending-1');
    memory = await countBoth(f, memory, 'pending-2');
    memory = await countBoth(f, memory, 'pending-3');
    expect(memory.totalPlays).toBe(3);
    expect(memory.players.map((p) => p.counted)).toEqual([3, 3, 3, 0, 0, 0]);
    expect(memory.lastPlay?.seq).toBe(3);
    expect(memory.byPeriod[f.ava]).toEqual({ 1: 3 });
    expect(gameTotals(memory.players, memory.game.minPlays)).toMatchObject({ met: 3, short: 3 });
  });

  it('files each play under the period it was counted in', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    let memory = await load(f);
    memory = await countBoth(f, memory);
    memory = await both(
      f,
      memory,
      (d) => applyPeriod(d, 3),
      () => setPeriod(f.t.db, f.gameId, 3)
    );
    memory = await countBoth(f, memory);
    memory = await countBoth(f, memory);
    memory = await both(
      f,
      memory,
      (d) => applyPeriod(d, 5),
      () => setPeriod(f.t.db, f.gameId, 5)
    );
    memory = await countBoth(f, memory);
    expect(memory.byPeriod[f.ava]).toEqual({ 1: 1, 3: 2, 5: 1 });
    expect(memory.lastPlay?.period).toBe(5);
  });

  it('credits an excused player who is on the field, and never an absent one', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben, f.cal], true);
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ben, 'exempt', 'Sore ankle'),
      () => setPlayerStatus(f.t.db, f.gameId, f.ben, 'exempt', 'Sore ankle')
    );
    // Excusing a player takes them off the field; the coach may put them back on.
    expect(onField(memory)).toEqual(['1', '3']);
    memory = await both(
      f,
      memory,
      (d) => applySetOnField(d, [f.ben], true),
      () => setOnField(f.t.db, f.gameId, [f.ben], true)
    );
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.cal, 'absent', 'Left early'),
      () => setPlayerStatus(f.t.db, f.gameId, f.cal, 'absent', 'Left early')
    );
    memory = await countBoth(f, memory);
    expect(memory.players.map((p) => p.counted)).toEqual([1, 1, 0, 0, 0, 0]);
    expect(gameTotals(memory.players, memory.game.minPlays)).toMatchObject({ eligible: 4, exempt: 1, absent: 1 });
  });

  it('does nothing when nobody is on the field (the database refuses it too)', async () => {
    const f = await setup();
    await bothRefused(
      f,
      await load(f),
      (d) => applyCountPlay(d, 'pending-1', 123),
      () => recordPlay(f.t.db, f.gameId, []),
      /at least one player/
    );
  });

  it('does nothing once the game has ended', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await finishGame(f.t.db, f.gameId);
    await bothRefused(
      f,
      await load(f),
      (d) => applyCountPlay(d, 'pending-1', 123),
      () => recordPlay(f.t.db, f.gameId, [f.ava]),
      /has ended/
    );
  });
});

describe('applyUndo matches undoLastPlay', () => {
  it('takes back the last play for exactly the players who were credited', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    await recordPlay(f.t.db, f.gameId, [f.ava, f.ben]);
    await replaceOnField(f.t.db, f.gameId, [f.ben, f.cal]);
    await recordPlay(f.t.db, f.gameId, [f.ben, f.cal]);
    const memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(memory.totalPlays).toBe(1);
    expect(memory.players.map((p) => p.counted)).toEqual([1, 1, 0, 0, 0, 0]);
    // Who is on the field is not part of a play, so undo leaves it alone.
    expect(onField(memory)).toEqual(['2', '3']);
    // The play before the undone one is not held in memory; the next read restores it.
    expect(memory.lastPlay).toBeNull();
    expect((await load(f)).lastPlay?.seq).toBe(1);
  });

  it('removes the play from the period it was counted in, even after moving on', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await setPeriod(f.t.db, f.gameId, 2);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await setPeriod(f.t.db, f.gameId, 3);
    let memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(memory.byPeriod[f.ava]).toEqual({ 1: 1, 2: 1 });
    expect(memory.game.currentPeriod).toBe(3);
    // A second undo needs the game to be read again first (as the game screen does).
    memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(memory.byPeriod[f.ava]).toEqual({ 1: 1 });
    memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(memory.totalPlays).toBe(0);
    expect(memory.players.every((p) => p.counted === 0)).toBe(true);
  });

  it('undoes a play that was counted in memory a moment ago', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.dee], true);
    let memory = await load(f);
    memory = await countBoth(f, memory, 'pending-1');
    memory = await countBoth(f, memory, 'pending-2');
    memory = await both(f, memory, applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(memory.totalPlays).toBe(1);
    expect(memory.players.map((p) => p.counted)).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('still takes the play back from a player who was marked absent afterwards', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    await recordPlay(f.t.db, f.gameId, [f.ava, f.ben]);
    await setPlayerStatus(f.t.db, f.gameId, f.ben, 'absent', 'Went home');
    const memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(player(memory, f.ben)).toMatchObject({ status: 'absent', counted: 0 });
  });

  it('keeps a positive correction when the play under it is undone', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await adjustPlayer(f.t.db, f.gameId, f.ava, 2);
    const memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    expect(player(memory, f.ava)).toMatchObject({ counted: 0, adjustment: 2 });
    expect(totalFor(player(memory, f.ava))).toBe(2);
  });

  it('does nothing when there is no play to take back', async () => {
    const f = await setup();
    const memory = deepFreeze(await load(f));
    expect(applyUndo(memory)).toBe(memory);
    await expect(undoLastPlay(f.t.db, f.gameId)).resolves.toBeNull();
    expect(comparable(memory)).toEqual(comparable(await load(f)));
  });

  it('does nothing once the game has ended', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await finishGame(f.t.db, f.gameId);
    await bothRefused(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId), /has ended/);
  });

  it('shows the same totals as the database when a negative correction outlives its plays', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await adjustPlayer(f.t.db, f.gameId, f.ava, -2);
    const memory = applyUndo(deepFreeze(await load(f)));
    await undoLastPlay(f.t.db, f.gameId);
    const stored = await load(f);
    // What the coach sees agrees ...
    expect(totalFor(player(memory, f.ava))).toBe(totalFor(player(stored, f.ava)));
    expect(totalFor(player(stored, f.ava))).toBe(0);
    expect(player(stored, f.ava)).toMatchObject({ counted: 1, adjustment: -1 });
  });

  // The database never leaves a player "in debt": a negative correction is trimmed to the plays
  // that are left. Memory must do the same, or the next play counted for that player would show
  // as 0 on screen while the database has 1.
  it('trims a negative correction on undo exactly like the database', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await adjustPlayer(f.t.db, f.gameId, f.ava, -2);
    let memory = await both(f, await load(f), applyUndo, () => undoLastPlay(f.t.db, f.gameId));
    // ... and so the next play shows up for that player straight away.
    memory = await countBoth(f, memory);
    expect(totalFor(player(memory, f.ava))).toBe(1);
  });
});

describe('applyAdjust matches adjustPlayer', () => {
  it('adds and removes plays by hand', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    await recordPlay(f.t.db, f.gameId, [f.ava, f.ben]);
    await recordPlay(f.t.db, f.gameId, [f.ava, f.ben]);
    let memory = await load(f);
    for (const [id, delta] of [
      [f.ava, 1],
      [f.ava, 1],
      [f.ben, -1],
      [f.cal, 3],
      [f.ava, -3],
      [f.cal, -1],
    ] as const) {
      memory = await both(
        f,
        memory,
        (d) => applyAdjust(d, id, delta),
        () => adjustPlayer(f.t.db, f.gameId, id, delta)
      );
    }
    expect(player(memory, f.ava)).toMatchObject({ counted: 2, adjustment: -1 });
    expect(player(memory, f.ben)).toMatchObject({ counted: 2, adjustment: -1 });
    expect(player(memory, f.cal)).toMatchObject({ counted: 0, adjustment: 2 });
  });

  it('never takes a total below zero, however large the correction', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ava, -5),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, -5)
    );
    expect(player(memory, f.ava)).toMatchObject({ counted: 2, adjustment: -2 });
    expect(totalFor(player(memory, f.ava))).toBe(0);
    // A player with nothing counted cannot go negative at all.
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ben, -1),
      () => adjustPlayer(f.t.db, f.gameId, f.ben, -1)
    );
    expect(player(memory, f.ben).adjustment).toBe(0);
    // ... and after being floored, +1 really does add one.
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ava, 1),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, 1)
    );
    expect(totalFor(player(memory, f.ava))).toBe(1);
  });

  it('keeps a correction through more counting', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ava, 2),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, 2)
    );
    memory = await countBoth(f, memory);
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ava, -3),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, -3)
    );
    expect(player(memory, f.ava)).toMatchObject({ counted: 1, adjustment: -1 });
    expect(totalFor(player(memory, f.ava))).toBe(0);
  });

  it('rounds a fractional correction the same way', async () => {
    const f = await setup();
    let memory = await load(f);
    for (const delta of [1.4, 2.5, -0.4, -1.5, 0.5]) {
      memory = await both(
        f,
        memory,
        (d) => applyAdjust(d, f.ava, delta),
        () => adjustPlayer(f.t.db, f.gameId, f.ava, delta)
      );
    }
    expect(Number.isInteger(player(memory, f.ava).adjustment)).toBe(true);
  });

  it('corrects absent and excused players too', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.ava, 'absent', 'Late');
    await setPlayerStatus(f.t.db, f.gameId, f.ben, 'exempt', 'Injured');
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ava, 2),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, 2)
    );
    memory = await both(
      f,
      memory,
      (d) => applyAdjust(d, f.ben, 1),
      () => adjustPlayer(f.t.db, f.gameId, f.ben, 1)
    );
    expect(player(memory, f.ava)).toMatchObject({ status: 'absent', adjustment: 2 });
    expect(player(memory, f.ben)).toMatchObject({ status: 'exempt', adjustment: 1 });
  });

  it('returns the very same game for a correction of zero or one that changes nothing', async () => {
    const f = await setup();
    const memory = deepFreeze(await load(f));
    expect(applyAdjust(memory, f.ava, 0)).toBe(memory);
    expect(applyAdjust(memory, f.ava, -1)).toBe(memory);
    expect(applyAdjust(memory, f.ava, 0.2)).toBe(memory);
    expect(applyAdjust(memory, 'nobody', 1)).toBe(memory);
    await adjustPlayer(f.t.db, f.gameId, f.ava, 0);
    await adjustPlayer(f.t.db, f.gameId, f.ava, -1);
    expect(comparable(memory)).toEqual(comparable(await load(f)));
  });

  it('refuses an unknown player in the database and ignores it in memory', async () => {
    const f = await setup();
    await bothRefused(
      f,
      await load(f),
      (d) => applyAdjust(d, 'nobody', 1),
      () => adjustPlayer(f.t.db, f.gameId, 'nobody', 1),
      /not part of this game/
    );
  });

  it('does nothing once the game has ended', async () => {
    const f = await setup();
    await finishGame(f.t.db, f.gameId);
    await bothRefused(
      f,
      await load(f),
      (d) => applyAdjust(d, f.ava, 1),
      () => adjustPlayer(f.t.db, f.gameId, f.ava, 1),
      /has ended/
    );
  });

  it('ignores a correction that is not a number, like the database', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    await adjustPlayer(f.t.db, f.gameId, f.ava, 1);
    let memory = await load(f);
    for (const delta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      memory = await both(
        f,
        memory,
        (d) => applyAdjust(d, f.ava, delta),
        () => adjustPlayer(f.t.db, f.gameId, f.ava, delta)
      );
    }
    expect(player(memory, f.ava)).toMatchObject({ counted: 1, adjustment: 1 });
  });
});

describe('applyStatus matches setPlayerStatus', () => {
  it('marks a player absent: off the field, reason kept, plays kept', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava, f.ben], true);
    await recordPlay(f.t.db, f.gameId, [f.ava, f.ben]);
    const memory = await both(
      f,
      await load(f),
      (d) => applyStatus(d, f.ava, 'absent', '  Went home sick  '),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'absent', '  Went home sick  ')
    );
    expect(player(memory, f.ava)).toMatchObject({
      status: 'absent',
      statusNote: 'Went home sick',
      onField: false,
      counted: 1,
    });
    expect(onField(memory)).toEqual(['2']);
    expect(gameTotals(memory.players, memory.game.minPlays)).toMatchObject({ eligible: 5, absent: 1 });
  });

  it('marks a player excused, with or without a reason', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.cal], true);
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.cal, 'exempt', 'Sore ankle'),
      () => setPlayerStatus(f.t.db, f.gameId, f.cal, 'exempt', 'Sore ankle')
    );
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.dee, 'exempt'),
      () => setPlayerStatus(f.t.db, f.gameId, f.dee, 'exempt')
    );
    expect(player(memory, f.cal)).toMatchObject({ status: 'exempt', statusNote: 'Sore ankle', onField: false });
    expect(player(memory, f.dee)).toMatchObject({ status: 'exempt', statusNote: '' });
  });

  it('brings a player back: the reason is cleared and they stay off the field until checked', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.ava, 'absent', 'Late');
    let memory = await load(f);
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ava, 'active', 'this note is dropped'),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'active', 'this note is dropped')
    );
    expect(player(memory, f.ava)).toMatchObject({ status: 'active', statusNote: '', onField: false });
    memory = await both(
      f,
      memory,
      (d) => applyToggle(d, f.ava),
      () => setOnField(f.t.db, f.gameId, [f.ava], true)
    );
    expect(onField(memory)).toEqual(['1']);
  });

  it('keeps an active player on the field when "active" is applied again', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    const memory = await both(
      f,
      await load(f),
      (d) => applyStatus(d, f.ava, 'active'),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'active')
    );
    expect(player(memory, f.ava)).toMatchObject({ status: 'active', onField: true });
  });

  it('changes straight from absent to excused and replaces the reason', async () => {
    const f = await setup();
    await setPlayerStatus(f.t.db, f.gameId, f.ben, 'absent', 'Late');
    const memory = await both(
      f,
      await load(f),
      (d) => applyStatus(d, f.ben, 'exempt', 'Arrived injured'),
      () => setPlayerStatus(f.t.db, f.gameId, f.ben, 'exempt', 'Arrived injured')
    );
    expect(player(memory, f.ben)).toMatchObject({ status: 'exempt', statusNote: 'Arrived injured' });
  });

  it('keeps a reason of exactly 80 characters and cuts a longer one', async () => {
    const f = await setup();
    let memory = await load(f);
    const exact = 'x'.repeat(80);
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ava, 'exempt', exact),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'exempt', exact)
    );
    expect(player(memory, f.ava).statusNote).toBe(exact);
    const long = 'y'.repeat(200);
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ben, 'absent', long),
      () => setPlayerStatus(f.t.db, f.gameId, f.ben, 'absent', long)
    );
    expect(player(memory, f.ben).statusNote).toBe('y'.repeat(80));
  });

  it('refuses an unknown player in the database and ignores it in memory', async () => {
    const f = await setup();
    await bothRefused(
      f,
      await load(f),
      (d) => applyStatus(d, 'nobody', 'absent', 'x'),
      () => setPlayerStatus(f.t.db, f.gameId, 'nobody', 'absent', 'x'),
      /not part of this game/
    );
  });

  it('does nothing once the game has ended', async () => {
    const f = await setup();
    await finishGame(f.t.db, f.gameId);
    await bothRefused(
      f,
      await load(f),
      (d) => applyStatus(d, f.ava, 'absent', 'x'),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'absent', 'x'),
      /has ended/
    );
  });

  it('cuts an over-long reason exactly like the database', async () => {
    const f = await setup();
    let memory = await load(f);
    const endsInSpace = `${'a'.repeat(79)} and more`;
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ava, 'exempt', endsInSpace),
      () => setPlayerStatus(f.t.db, f.gameId, f.ava, 'exempt', endsInSpace)
    );
    // The cut never leaves a space dangling at the end ...
    expect(player(memory, f.ava).statusNote).toBe('a'.repeat(79));
    const splitsAnEmoji = `${'b'.repeat(79)}🏈 and more`;
    memory = await both(
      f,
      memory,
      (d) => applyStatus(d, f.ben, 'absent', splitsAnEmoji),
      () => setPlayerStatus(f.t.db, f.gameId, f.ben, 'absent', splitsAnEmoji)
    );
    // ... or half an emoji.
    expect(player(memory, f.ben).statusNote).toBe('b'.repeat(79));
  });
});

describe('applyPeriod matches setPeriod', () => {
  it('moves forwards, backwards and into overtime', async () => {
    const f = await setup();
    let memory = await load(f);
    for (const period of [2, 3, 4, 5, 2, 1, RULES.periodCount + MAX_EXTRA_PERIODS]) {
      memory = await both(
        f,
        memory,
        (d) => applyPeriod(d, period),
        () => setPeriod(f.t.db, f.gameId, period)
      );
      expect(memory.game.currentPeriod).toBe(period);
    }
  });

  it('returns the very same game when the period does not change', async () => {
    const f = await setup();
    const memory = deepFreeze(await load(f));
    expect(applyPeriod(memory, 1)).toBe(memory);
    await setPeriod(f.t.db, f.gameId, 1);
    expect(comparable(memory)).toEqual(comparable(await load(f)));
  });

  it('changes nothing but the period', async () => {
    const f = await setup();
    await setOnField(f.t.db, f.gameId, [f.ava], true);
    await recordPlay(f.t.db, f.gameId, [f.ava]);
    const memory = deepFreeze(await load(f));
    const next = applyPeriod(memory, 2);
    expect(next.players).toBe(memory.players);
    expect(next.byPeriod).toBe(memory.byPeriod);
    expect(next.lastPlay).toBe(memory.lastPlay);
    expect(next.game).toEqual({ ...memory.game, currentPeriod: 2 });
  });

  it('does nothing once the game has ended', async () => {
    const f = await setup();
    await finishGame(f.t.db, f.gameId);
    await bothRefused(
      f,
      await load(f),
      (d) => applyPeriod(d, 2),
      () => setPeriod(f.t.db, f.gameId, 2),
      /has ended/
    );
  });
});

describe('a finished game', () => {
  // The database refuses to check players on or off the field once a game has ended;
  // the in-memory copy must agree.
  it('cannot have players checked on or off the field, like in the database', async () => {
    const f = await setup();
    await finishGame(f.t.db, f.gameId);
    const memory = await load(f);
    await bothRefused(
      f,
      memory,
      (d) => applySetOnField(d, [f.ava], true),
      () => setOnField(f.t.db, f.gameId, [f.ava], true),
      /has ended/
    );
    await bothRefused(
      f,
      memory,
      (d) => applyToggle(d, f.ben),
      () => setOnField(f.t.db, f.gameId, [f.ben], true),
      /has ended/
    );
    await bothRefused(
      f,
      memory,
      (d) => applyReplaceOnField(d, [f.cal]),
      () => replaceOnField(f.t.db, f.gameId, [f.cal]),
      /has ended/
    );
  });
});

describe('a whole game, action by action', () => {
  it('stays identical in memory and in the database without ever re-reading', async () => {
    const f = await setup();
    const { db } = f.t;
    let memory = await load(f);
    let pending = 0;
    const count = async () => {
      memory = await countBoth(f, memory, `pending-${++pending}`);
    };
    const act = async (apply: (d: GameDetail) => GameDetail, save: () => Promise<unknown>) => {
      memory = await both(f, memory, apply, save);
    };

    await act(
      (d) => applyStatus(d, f.finn, 'absent', 'Out of town'),
      () => setPlayerStatus(db, f.gameId, f.finn, 'absent', 'Out of town')
    );
    await act(
      (d) => applySetOnField(d, [f.ava, f.ben, f.cal, f.finn], true),
      () => setOnField(db, f.gameId, [f.ava, f.ben, f.cal, f.finn], true)
    );
    await count();
    await count();
    await act(
      (d) => applyToggle(d, f.cal),
      () => setOnField(db, f.gameId, [f.cal], false)
    );
    await act(
      (d) => applyToggle(d, f.dee),
      () => setOnField(db, f.gameId, [f.dee], true)
    );
    await count();
    await act(
      (d) => applyPeriod(d, 2),
      () => setPeriod(db, f.gameId, 2)
    );
    await act(
      (d) => applyReplaceOnField(d, [f.dee, f.eve, f.finn]),
      () => replaceOnField(db, f.gameId, [f.dee, f.eve, f.finn])
    );
    await count();
    await count();
    await act(applyUndo, () => undoLastPlay(db, f.gameId));
    await act(
      (d) => applyAdjust(d, f.cal, 1),
      () => adjustPlayer(db, f.gameId, f.cal, 1)
    );
    await act(
      (d) => applyAdjust(d, f.eve, -4),
      () => adjustPlayer(db, f.gameId, f.eve, -4)
    );
    await act(
      (d) => applyStatus(d, f.eve, 'exempt', 'Twisted ankle'),
      () => setPlayerStatus(db, f.gameId, f.eve, 'exempt', 'Twisted ankle')
    );
    await act(
      (d) => applyPeriod(d, 5),
      () => setPeriod(db, f.gameId, 5)
    );
    await count(); // only Dee is left on the field
    await act(
      (d) => applyStatus(d, f.finn, 'active'),
      () => setPlayerStatus(db, f.gameId, f.finn, 'active')
    );
    await act(
      (d) => applySetOnField(d, [f.finn, f.ava], true),
      () => setOnField(db, f.gameId, [f.finn, f.ava], true)
    );
    await count();

    expect(Object.fromEntries(memory.players.map((p) => [p.number, totalFor(p)]))).toEqual({
      '1': 4,
      '2': 3,
      '3': 3,
      '4': 4,
      '5': 0,
      '6': 1,
    });
    expect(memory.totalPlays).toBe(6);
    expect(memory.byPeriod[f.dee]).toEqual({ 1: 1, 2: 1, 5: 2 });
    expect(gameTotals(memory.players, memory.game.minPlays)).toMatchObject({
      eligible: 5,
      met: 4,
      short: 1,
      exempt: 1,
      absent: 0,
      onField: 3,
    });
  });
});
