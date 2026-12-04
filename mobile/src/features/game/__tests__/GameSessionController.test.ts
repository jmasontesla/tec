import { createGame, getGameDetail, listPlays } from '@/db/repos/games';
import { saveLineup } from '@/db/repos/lineups';
import { addPlayers } from '@/db/repos/players';
import { createTeam } from '@/db/repos/teams';
import { gameTotals, totalFor } from '@/domain/stats';
import type { GameDetail } from '@/domain/types';

import { createTestDb, type TestDb } from '../../../../test-utils/nodeSqlite';
import { DOUBLE_TAP_GUARD_MS, GameSessionController } from '../GameSessionController';

const RULES = {
  name: 'Tigers',
  sportKey: 'football',
  color: '#1F6FEB',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 3,
  periodName: 'Quarter',
  periodCount: 4,
};

interface Fixture extends TestDb {
  gameId: string;
  ids: string[];
  now: { value: number };
  session: GameSessionController;
}

async function setup(playerCount = 5): Promise<Fixture> {
  const t = await createTestDb();
  const team = await createTeam(t.db, RULES);
  const players = await addPlayers(
    t.db,
    team.id,
    Array.from({ length: playerCount }, (_, i) => ({ name: `Player ${i + 1}`, number: String(i + 1) }))
  );
  const game = await createGame(t.db, { teamId: team.id, opponent: 'Bears', gameDate: '2026-10-03' });
  const now = { value: 1_000_000 };
  const session = new GameSessionController(t.db, game.id, () => now.value);
  session.start();
  await session.whenSettled();
  return { ...t, gameId: game.id, ids: players.map((p) => p.id), now, session };
}

/** Everything that should match between memory and disk (the temporary id of an unsaved play aside). */
function comparable(detail: GameDetail | null) {
  if (!detail) return null;
  return {
    game: { ...detail.game, updatedAt: 0 },
    players: detail.players,
    totalPlays: detail.totalPlays,
    byPeriod: Object.fromEntries(Object.entries(detail.byPeriod).filter(([, counts]) => Object.keys(counts).length > 0)),
  };
}

async function expectInSync(f: Fixture) {
  await f.session.whenSettled();
  const stored = await getGameDetail(f.db, f.gameId);
  expect(comparable(f.session.getSnapshot().detail)).toEqual(comparable(stored));
  expect(f.session.getSnapshot().detail?.lastPlay).toEqual(stored?.lastPlay);
}

function count(f: Fixture): boolean {
  f.now.value += DOUBLE_TAP_GUARD_MS + 1;
  return f.session.countPlay();
}

function totals(f: Fixture): Record<string, number> {
  const detail = f.session.getSnapshot().detail!;
  return Object.fromEntries(detail.players.map((p) => [p.number, totalFor(p)]));
}

describe('GameSessionController', () => {
  test('loads the game and reports a missing one', async () => {
    const f = await setup();
    const state = f.session.getSnapshot();
    expect(state.phase).toBe('ready');
    expect(state.detail?.players).toHaveLength(5);
    expect(state.saving).toBe(false);

    const missing = new GameSessionController(f.db, 'nope');
    missing.start();
    await missing.whenSettled();
    expect(missing.getSnapshot().phase).toBe('missing');
    expect(missing.getSnapshot().detail).toBeNull();
  });

  test('taps show up immediately, before anything is saved', async () => {
    const f = await setup();
    f.session.toggle(f.ids[0]);
    f.session.toggle(f.ids[1]);
    // No awaiting: the in-memory game already reflects both taps.
    const detail = f.session.getSnapshot().detail!;
    expect(detail.players.filter((p) => p.onField).map((p) => p.number)).toEqual(['1', '2']);
    expect(f.session.getSnapshot().saving).toBe(true);

    expect(count(f)).toBe(true);
    expect(totals(f)).toEqual({ '1': 1, '2': 1, '3': 0, '4': 0, '5': 0 });
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(1);
    await expectInSync(f);
    expect(f.session.getSnapshot().saving).toBe(false);
  });

  test('a burst of mixed actions ends up identical in memory and on disk', async () => {
    const f = await setup(8);
    const [a, b, c, d, e, g] = f.ids;
    f.session.setOnField([a, b, c], true);
    count(f);
    count(f);
    f.session.toggle(c); // off
    f.session.toggle(d); // on
    count(f);
    f.session.setPeriod(2);
    f.session.replaceOnField([e, g]);
    count(f);
    f.session.undo();
    count(f);
    f.session.adjust(a, 2);
    f.session.adjust(b, -5); // cannot go below zero
    f.session.setStatus(g, 'exempt', 'Injured');
    f.session.setStatus(f.ids[7], 'absent', 'Sick');
    count(f); // only e is left on the field
    // Everything above is visible at once ...
    expect(totals(f)).toEqual({ '1': 5, '2': 0, '3': 2, '4': 1, '5': 2, '6': 1, '7': 0, '8': 0 });
    // ... and the database agrees once the saves finish.
    await expectInSync(f);
    expect(f.session.getSnapshot().error).toBeNull();
    const plays = await listPlays(f.db, f.gameId);
    expect(plays.map((p) => p.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(plays.map((p) => p.period)).toEqual([1, 1, 1, 2, 2]);
    const stored = (await getGameDetail(f.db, f.gameId))!;
    expect(gameTotals(stored.players, stored.game.minPlays)).toMatchObject({ eligible: 6, absent: 1, exempt: 1 });
  });

  test('an accidental double tap counts once', async () => {
    const f = await setup();
    f.session.toggle(f.ids[0]);
    f.now.value += 5_000;
    expect(f.session.countPlay()).toBe(true);
    f.now.value += DOUBLE_TAP_GUARD_MS - 50;
    expect(f.session.countPlay()).toBe(false);
    f.now.value += 100;
    expect(f.session.countPlay()).toBe(true);
    await expectInSync(f);
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(2);
  });

  test('counting with nobody on the field does nothing', async () => {
    const f = await setup();
    expect(count(f)).toBe(false);
    expect(f.session.undo()).toBe(false);
    await expectInSync(f);
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(0);
  });

  test('undo works repeatedly, including for plays counted before the screen opened', async () => {
    const f = await setup();
    f.session.setOnField([f.ids[0], f.ids[1]], true);
    count(f);
    f.session.toggle(f.ids[1]);
    count(f);
    count(f);
    await expectInSync(f);

    // A fresh session (as if the app was reopened) only knows the last play.
    const reopened = new GameSessionController(f.db, f.gameId, () => f.now.value);
    reopened.start();
    await reopened.whenSettled();
    expect(reopened.undo()).toBe(true);
    expect(reopened.undo()).toBe(true);
    expect(reopened.undo()).toBe(true);
    await reopened.whenSettled();
    expect(reopened.undo()).toBe(false);
    const detail = reopened.getSnapshot().detail!;
    expect(detail.totalPlays).toBe(0);
    expect(detail.players.every((p) => p.counted === 0)).toBe(true);
    expect(detail.lastPlay).toBeNull();
    // The players stay checked, ready to count again.
    expect(detail.players.filter((p) => p.onField).map((p) => p.number)).toEqual(['1']);
    reopened.dispose();
  });

  test('absent players cannot be checked or counted; excused players can still play', async () => {
    const f = await setup();
    const [a, b, c] = f.ids;
    f.session.setOnField([a, b], true);
    f.session.setStatus(a, 'absent');
    f.session.setStatus(b, 'exempt', 'Coming back from injury');
    // Both come off the field when their status changes.
    expect(f.session.getSnapshot().detail!.players.filter((p) => p.onField)).toHaveLength(0);
    f.session.toggle(a); // ignored
    f.session.toggle(b); // allowed
    f.session.toggle(c);
    count(f);
    expect(totals(f)).toMatchObject({ '1': 0, '2': 1, '3': 1 });
    await expectInSync(f);
    // Back to active clears the note.
    f.session.setStatus(a, 'active');
    await expectInSync(f);
    expect(f.session.getSnapshot().detail!.players[0]).toMatchObject({ status: 'active', statusNote: '' });
  });

  test('periods are clamped and counted per period', async () => {
    const f = await setup();
    f.session.toggle(f.ids[0]);
    count(f);
    f.session.setPeriod(3);
    count(f);
    count(f);
    f.session.setPeriod(99);
    expect(f.session.getSnapshot().detail!.game.currentPeriod).toBe(10); // 4 quarters + 6 overtimes
    f.session.setPeriod(0);
    expect(f.session.getSnapshot().detail!.game.currentPeriod).toBe(1);
    await expectInSync(f);
    expect(f.session.getSnapshot().detail!.byPeriod[f.ids[0]]).toEqual({ 1: 1, 3: 2 });
  });

  test('finishing locks the game; reopening unlocks it', async () => {
    const f = await setup();
    f.session.toggle(f.ids[0]);
    count(f);
    expect(await f.session.finish()).toBe(true);
    let detail = f.session.getSnapshot().detail!;
    expect(detail.game.status).toBe('final');
    expect(detail.players.some((p) => p.onField)).toBe(false);
    // Nothing can change while the game is final.
    f.session.toggle(f.ids[1]);
    expect(count(f)).toBe(false);
    expect(f.session.undo()).toBe(false);
    f.session.adjust(f.ids[0], 3);
    f.session.setPeriod(2);
    await expectInSync(f);
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(1);

    expect(await f.session.reopen()).toBe(true);
    detail = f.session.getSnapshot().detail!;
    expect(detail.game.status).toBe('live');
    f.session.toggle(f.ids[1]);
    expect(count(f)).toBe(true);
    await expectInSync(f);
  });

  test('editing game details is saved and shown', async () => {
    const f = await setup();
    expect(await f.session.update({ opponent: '  Lions ', minPlays: 6, fieldSize: null })).toBe(true);
    await f.session.whenSettled();
    expect(f.session.getSnapshot().detail!.game).toMatchObject({ opponent: 'Lions', minPlays: 6, fieldSize: null });
    expect(await f.session.update({ gameDate: 'not a date' })).toBe(false);
    expect(f.session.getSnapshot().error).toMatch(/date/i);
    f.session.clearError();
    expect(f.session.getSnapshot().error).toBeNull();
  });

  test('picks up changes made elsewhere in the app', async () => {
    const f = await setup();
    const teamId = f.session.getSnapshot().detail!.team.id;
    await addPlayers(f.db, teamId, [{ name: 'Late Arrival', number: '99' }]);
    await saveLineup(f.db, { teamId, name: 'Starters', playerIds: [f.ids[0], f.ids[1]] });
    await f.session.whenSettled();
    const detail = f.session.getSnapshot().detail!;
    expect(detail.players.map((p) => p.number)).toContain('99');
    expect(detail.lineups.map((l) => l.name)).toEqual(['Starters']);
  });

  test('a failed save is reported and the screen falls back to what is stored', async () => {
    const f = await setup();
    f.session.toggle(f.ids[0]);
    count(f);
    await f.session.whenSettled();
    // Break the next write only.
    const original = f.driver.runAsync.bind(f.driver);
    let failed = false;
    f.driver.runAsync = async (sql, params) => {
      if (!failed && sql.startsWith('INSERT INTO plays')) {
        failed = true;
        throw new Error('disk full');
      }
      return original(sql, params);
    };
    count(f);
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(2); // shown optimistically
    await f.session.whenSettled();
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(1); // put back
    expect(f.session.getSnapshot().error).toBe('disk full');
    // The next successful action clears the message.
    count(f);
    await expectInSync(f);
    expect(f.session.getSnapshot().error).toBeNull();
    expect(f.session.getSnapshot().detail!.totalPlays).toBe(2);
  });

  test('listeners are told about every change and can unsubscribe', async () => {
    const f = await setup();
    let calls = 0;
    const off = f.session.subscribe(() => calls++);
    f.session.toggle(f.ids[0]);
    expect(calls).toBeGreaterThan(0);
    await f.session.whenSettled();
    off();
    const before = calls;
    f.session.toggle(f.ids[0]);
    await f.session.whenSettled();
    expect(calls).toBe(before);
  });

  test('can be stopped and started again (React strict mode does this)', async () => {
    const f = await setup();
    f.session.dispose();
    f.session.start();
    f.session.toggle(f.ids[2]);
    count(f);
    await expectInSync(f);
    f.session.dispose();
    // After dispose, outside changes no longer trigger reads, but direct actions still save safely.
    f.session.toggle(f.ids[3]);
    await expectInSync(f);
  });

  test('five hundred rapid actions stay consistent', async () => {
    const f = await setup(12);
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const roll = rand(100);
      const id = f.ids[rand(f.ids.length)];
      if (roll < 45) f.session.toggle(id);
      else if (roll < 75) count(f);
      else if (roll < 83) f.session.undo();
      else if (roll < 88) f.session.adjust(id, rand(2) ? 1 : -1);
      else if (roll < 92) f.session.setPeriod(1 + rand(5));
      else if (roll < 95) f.session.setStatus(id, (['active', 'absent', 'exempt'] as const)[rand(3)]);
      else if (roll < 98) f.session.replaceOnField(f.ids.filter(() => rand(2) === 0));
      else await f.session.whenSettled();
    }
    await expectInSync(f);
    expect(f.session.getSnapshot().error).toBeNull();
  });
});
