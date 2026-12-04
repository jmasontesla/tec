/**
 * Edge cases for games that the main games.test.ts does not cover: finished and
 * missing games, undo combined with periods and corrections, summary numbers,
 * input validation, and roster / team changes while a game is running.
 */
import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { MAX_EXTRA_PERIODS, gameTotals, totalFor } from '../../domain/stats';
import type { GamePlayerStatus, Player, Team } from '../../domain/types';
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
  replaceOnField,
  setOnField,
  setPeriod,
  setPlayerStatus,
  undoLastPlay,
  updateGame,
} from '../repos/games';
import { addPlayer, addPlayers, getPlayer, listPlayers, removePlayer } from '../repos/players';
import { createTeam, deleteTeam, listTeams, updateTeam, type TeamInput } from '../repos/teams';

const FOOTBALL: TeamInput = {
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

let t: TestDb;
let team: Team;
let players: Player[];
let ava: string;
let ben: string;
let cal: string;
let dee: string;

beforeEach(async () => {
  t = await createTestDb();
  team = await createTeam(t.db, FOOTBALL);
  players = await addPlayers(t.db, team.id, [
    { number: '10', name: 'Ava Adams' },
    { number: '2', name: 'Ben Brown' },
    { number: '33', name: 'Cal Cole' },
    { number: '7', name: 'Dee Diaz' },
  ]);
  [ava, ben, cal, dee] = players.map((p) => p.id);
});

afterEach(() => {
  t.driver.close();
});

const newGame = (opponent = 'Tigers', gameDate = '2026-09-12', teamId = team.id) =>
  createGame(t.db, { teamId, opponent, gameDate });

async function detail(gameId: string) {
  const d = await getGameDetail(t.db, gameId);
  if (!d) throw new Error('game not found');
  return d;
}

async function line(gameId: string, playerId: string) {
  const found = (await detail(gameId)).players.find((p) => p.playerId === playerId);
  if (!found) throw new Error('player not in game');
  return found;
}

async function summaryOf(gameId: string) {
  const found = (await listGames(t.db)).find((g) => g.id === gameId);
  if (!found) throw new Error('game not listed');
  return found;
}

async function rowCount(table: string): Promise<number> {
  return (await t.driver.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;
}

const onFieldIds = async (gameId: string) =>
  (await detail(gameId)).players.filter((p) => p.onField).map((p) => p.playerId).sort();

function wellFormed(text: string): boolean {
  return Array.from(text).every((ch) => !/^[\uD800-\uDFFF]$/.test(ch));
}

// ---------------------------------------------------------------------------

describe('creating games', () => {
  it('returns exactly what is stored', async () => {
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: '  The   Mighty \n Ducks  ',
      gameDate: '2026-09-12',
      notes: '  wet field \n bring towels  ',
    });
    expect(game.opponent).toBe('The Mighty Ducks');
    expect(game.notes).toBe('wet field \n bring towels');
    expect(game).toMatchObject({ teamId: team.id, status: 'live', currentPeriod: 1, finishedAt: null });
    expect(game.createdAt).toBe(game.updatedAt);
    expect(await getGame(t.db, game.id)).toEqual(game);
    expect((await detail(game.id)).game).toEqual(game);
  });

  it('rejects dates that are not real calendar days, and saves nothing', async () => {
    const bad = [
      '',
      '2026-9-12',
      '26-09-12',
      '20260912',
      '2026/09/12',
      '12-09-2026',
      ' 2026-09-12',
      '2026-09-12 ',
      '2026-09-12\n',
      '2026-09-12T10:00:00Z',
      '2026-00-10',
      '2026-13-01',
      '2026-01-00',
      '2026-01-32',
      '2026-04-31',
      '2026-02-29', // 2026 is not a leap year
      '2100-02-29', // nor is 2100
      '2026-02-30',
      '2026-99-99',
      "2026-09-12'; DROP TABLE games;--",
    ];
    for (const gameDate of bad) {
      await expect(createGame(t.db, { teamId: team.id, opponent: 'X', gameDate })).rejects.toThrow(/date/);
    }
    expect(await rowCount('games')).toBe(0);
    expect(await rowCount('game_players')).toBe(0);
    for (const gameDate of ['2028-02-29', '2000-02-29', '2026-01-01', '2026-12-31', '2026-04-30', '1999-07-04']) {
      expect((await createGame(t.db, { teamId: team.id, opponent: 'X', gameDate })).gameDate).toBe(gameDate);
    }
  });

  it('keeps the opponent and notes to their limits without cutting badly', async () => {
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: `${'o'.repeat(59)} United of Somewhere Very Far Away`,
      gameDate: '2026-09-12',
      notes: `${'n'.repeat(499)}   and the rest of a very long story`,
    });
    expect(game.opponent).toBe('o'.repeat(59));
    expect(game.notes).toBe('n'.repeat(499));

    for (let pad = 56; pad <= 61; pad++) {
      const g = await createGame(t.db, {
        teamId: team.id,
        opponent: `${'o'.repeat(pad)}🦆🦆🦆`,
        gameDate: '2026-09-12',
        notes: `${'n'.repeat(440 + pad)}🦆🦆🦆`,
      });
      expect(g.opponent.length).toBeLessThanOrEqual(60);
      expect(g.notes.length).toBeLessThanOrEqual(500);
      expect(wellFormed(g.opponent)).toBe(true);
      expect(wellFormed(g.notes)).toBe(true);
      expect(await getGame(t.db, g.id)).toEqual(g);
    }
  });

  it('clamps a per-game minimum and tells 0 apart from "use the team default"', async () => {
    const min = async (minPlays?: number) =>
      (await createGame(t.db, { teamId: team.id, opponent: 'X', gameDate: '2026-09-12', minPlays })).minPlays;
    expect(await min()).toBe(3);
    expect(await min(undefined)).toBe(3);
    expect(await min(0)).toBe(0);
    expect(await min(-5)).toBe(0);
    expect(await min(2.5)).toBe(3);
    expect(await min(5000)).toBe(999);
  });

  it('ignores absent ids that are duplicated, unknown or from another team', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: 'X',
      gameDate: '2026-09-12',
      absentPlayerIds: [cal, cal, stranger.id, 'nobody', ''],
    });
    const d = await detail(game.id);
    expect(d.players.map((p) => [p.playerId, p.status])).toEqual([
      [ben, 'active'],
      [dee, 'active'],
      [ava, 'active'],
      [cal, 'absent'],
    ]);
    expect(await rowCount('game_players')).toBe(4);
  });

  it('copies "do not check the field size" and later roster edits do not rewrite a finished game', async () => {
    await updateTeam(t.db, team.id, { ...FOOTBALL, fieldSize: null, periodName: 'Half', periodCount: 2 });
    const game = await newGame();
    expect(game).toMatchObject({ fieldSize: null, periodName: 'Half', periodCount: 2 });
    await finishGame(t.db, game.id);
    await updateTeam(t.db, team.id, { ...FOOTBALL, name: 'Renamed', color: '#000000' });
    const [summary] = await listGames(t.db);
    // the team's own name and colour are live, the game's rules are a snapshot
    expect(summary).toMatchObject({ teamName: 'Renamed', teamColor: '#000000', periodName: 'Half', fieldSize: null });
  });

  it('lets two games of one team run at once and counts them separately', async () => {
    const g1 = await newGame('One');
    const g2 = await newGame('Two');
    await recordPlay(t.db, g1.id, [ava]);
    await recordPlay(t.db, g1.id, [ava, ben]);
    const first = await recordPlay(t.db, g2.id, [ben]);
    expect(first.seq).toBe(1);
    await setOnField(t.db, g2.id, [cal], true);
    await adjustPlayer(t.db, g2.id, dee, 2);

    expect((await line(g1.id, ava)).counted).toBe(2);
    expect((await line(g2.id, ava)).counted).toBe(0);
    expect((await line(g1.id, ben)).counted).toBe(1);
    expect((await line(g2.id, ben)).counted).toBe(1);
    expect(await onFieldIds(g1.id)).toEqual([]);
    expect(await onFieldIds(g2.id)).toEqual([cal]);
    expect((await line(g1.id, dee)).adjustment).toBe(0);
    expect((await detail(g1.id)).totalPlays).toBe(2);
    expect((await detail(g2.id)).totalPlays).toBe(1);
    expect((await undoLastPlay(t.db, g1.id))!.seq).toBe(2);
    expect((await detail(g2.id)).totalPlays).toBe(1);
  });
});

describe('a game for a team with no players', () => {
  it('can be created, listed and finished, but nothing can be counted', async () => {
    const empty = await createTeam(t.db, { ...FOOTBALL, name: 'Empty' });
    const game = await newGame('Nobody', '2026-09-12', empty.id);
    let d = await detail(game.id);
    expect(d.players).toEqual([]);
    expect(d).toMatchObject({ totalPlays: 0, lastPlay: null, lineups: [], byPeriod: {} });
    expect(gameTotals(d.players, d.game.minPlays)).toMatchObject({ eligible: 0, met: 0, allMet: false });

    await expect(recordPlay(t.db, game.id, [])).rejects.toThrow(/at least one player/);
    await expect(recordPlay(t.db, game.id, [ava])).rejects.toThrow(/at least one player/);
    expect(await undoLastPlay(t.db, game.id)).toBeNull();
    await expect(adjustPlayer(t.db, game.id, ava, 1)).rejects.toThrow(/not part of this game/);
    await replaceOnField(t.db, game.id, [ava]);
    await setOnField(t.db, game.id, [ava], true);
    expect(await rowCount('plays')).toBe(0);

    const [summary] = await listGames(t.db, { teamId: empty.id });
    expect(summary).toMatchObject({ id: game.id, totalPlays: 0, eligibleCount: 0, metCount: 0 });

    // The first player to be added joins straight away.
    const first = await addPlayer(t.db, empty.id, { name: 'First', number: '1' });
    d = await detail(game.id);
    expect(d.players.map((p) => p.playerId)).toEqual([first.id]);
    expect((await recordPlay(t.db, game.id, [first.id])).seq).toBe(1);

    await finishGame(t.db, game.id);
    expect((await detail(game.id)).game.status).toBe('final');
    expect((await listTeams(t.db)).find((x) => x.id === empty.id)).toMatchObject({ gameCount: 1, liveGameId: null });
  });
});

describe('finished games', () => {
  it('reject every game-day action and stay exactly as they were', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await recordPlay(t.db, game.id, [ava, ben]);
    await setPeriod(t.db, game.id, 2);
    await setPlayerStatus(t.db, game.id, cal, 'exempt', 'Sick');
    await finishGame(t.db, game.id);
    const before = await detail(game.id);
    expect(before.players.some((p) => p.onField)).toBe(false);

    await expect(setPeriod(t.db, game.id, 3)).rejects.toThrow(/ended/);
    await expect(setPlayerStatus(t.db, game.id, ava, 'absent', 'left early')).rejects.toThrow(/ended/);
    await expect(setPlayerStatus(t.db, game.id, cal, 'active')).rejects.toThrow(/ended/);
    await expect(setOnField(t.db, game.id, [ava], true)).rejects.toThrow(/ended/);
    await expect(setOnField(t.db, game.id, [ava], false)).rejects.toThrow(/ended/);
    await expect(replaceOnField(t.db, game.id, [ava, ben])).rejects.toThrow(/ended/);
    await expect(recordPlay(t.db, game.id, [ava])).rejects.toThrow(/ended/);
    await expect(undoLastPlay(t.db, game.id)).rejects.toThrow(/ended/);
    await expect(adjustPlayer(t.db, game.id, ava, -1)).rejects.toThrow(/ended/);

    expect(await detail(game.id)).toEqual(before);
  });

  it('finishing twice keeps the original finish time', async () => {
    const game = await newGame();
    await finishGame(t.db, game.id);
    const first = (await getGame(t.db, game.id))!;
    t.env.advance(60_000);
    await finishGame(t.db, game.id);
    expect(await getGame(t.db, game.id)).toEqual(first);
  });

  it('reopening restores a live game with nobody on the field and the count intact', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await recordPlay(t.db, game.id, [ava, ben]);
    await setPeriod(t.db, game.id, 4);
    await finishGame(t.db, game.id);
    await reopenGame(t.db, game.id);
    const d = await detail(game.id);
    expect(d.game).toMatchObject({ status: 'live', finishedAt: null, currentPeriod: 4 });
    expect(d.players.some((p) => p.onField)).toBe(false);
    expect(d.totalPlays).toBe(1);
    expect(await undoLastPlay(t.db, game.id)).toMatchObject({ seq: 1 });
    expect((await listTeams(t.db))[0].liveGameId).toBe(game.id);
    // reopening a game that is already live changes nothing that matters
    await reopenGame(t.db, game.id);
    expect((await detail(game.id)).game).toMatchObject({ status: 'live', finishedAt: null, currentPeriod: 4 });
  });

  it('can still be edited and deleted', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await finishGame(t.db, game.id);
    const finishedAt = (await getGame(t.db, game.id))!.finishedAt;
    const updated = await updateGame(t.db, game.id, { opponent: 'Lions', notes: 'forfeit' });
    expect(updated).toMatchObject({ opponent: 'Lions', notes: 'forfeit', status: 'final', finishedAt });
    await deleteGame(t.db, game.id);
    expect(await getGame(t.db, game.id)).toBeNull();
    expect(await rowCount('plays')).toBe(0);
    expect(await rowCount('game_players')).toBe(0);
  });
});

describe('games that do not exist', () => {
  it('read as empty', async () => {
    expect(await getGame(t.db, 'missing')).toBeNull();
    expect(await getGameDetail(t.db, 'missing')).toBeNull();
    expect(await listPlays(t.db, 'missing')).toEqual([]);
    expect(await listGames(t.db)).toEqual([]);
    expect(await listGames(t.db, { teamId: 'missing' })).toEqual([]);
  });

  it('reject every action with a clear message and create nothing', async () => {
    const live = await newGame();
    const before = await detail(live.id);
    for (const gameId of ['missing', '', "' OR '1'='1"]) {
      await expect(recordPlay(t.db, gameId, [ava])).rejects.toThrow(/no longer exists/);
      await expect(undoLastPlay(t.db, gameId)).rejects.toThrow(/no longer exists/);
      await expect(setPeriod(t.db, gameId, 2)).rejects.toThrow(/no longer exists/);
      await expect(setPlayerStatus(t.db, gameId, ava, 'absent')).rejects.toThrow(/no longer exists/);
      await expect(adjustPlayer(t.db, gameId, ava, 1)).rejects.toThrow(/no longer exists/);
      await expect(updateGame(t.db, gameId, { opponent: 'X' })).rejects.toThrow(/no longer exists/);
      await expect(finishGame(t.db, gameId)).rejects.toThrow(/no longer exists/);
      await expect(reopenGame(t.db, gameId)).rejects.toThrow(/no longer exists/);
      await expect(setOnField(t.db, gameId, [ava], true)).rejects.toThrow(/no longer exists/);
      await expect(replaceOnField(t.db, gameId, [ava])).rejects.toThrow(/no longer exists/);
      await expect(deleteGame(t.db, gameId)).resolves.toBeUndefined();
    }
    expect(await rowCount('games')).toBe(1);
    expect(await rowCount('plays')).toBe(0);
    // the game that does exist was not touched by any of it
    expect(await detail(live.id)).toEqual(before);
  });
});

describe('on-field selection', () => {
  it('ignores unknown ids and players from other teams', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const otherGame = await newGame('Elsewhere', '2026-09-12', other.id);
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, stranger.id, 'nobody', ava], true);
    expect(await onFieldIds(game.id)).toEqual([ava]);
    await replaceOnField(t.db, game.id, [stranger.id, ben, ben, 'nobody']);
    expect(await onFieldIds(game.id)).toEqual([ben]);
    expect(await onFieldIds(otherGame.id)).toEqual([]);
    await replaceOnField(t.db, game.id, []);
    expect(await onFieldIds(game.id)).toEqual([]);
  });

  it('survives a burst of taps in the order they were made', async () => {
    const game = await newGame();
    await Promise.all([
      setOnField(t.db, game.id, [ava, ben, cal, dee], true),
      setOnField(t.db, game.id, [ben], false),
      replaceOnField(t.db, game.id, [cal, dee]),
      setOnField(t.db, game.id, [ava], true),
      setOnField(t.db, game.id, [dee], false),
      setOnField(t.db, game.id, [dee], true),
      setOnField(t.db, game.id, [cal], false),
    ]);
    expect(await onFieldIds(game.id)).toEqual([ava, dee].sort());
  });

  it('counting a play does not depend on, or change, who is ticked', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava], true);
    await recordPlay(t.db, game.id, [ben, cal]);
    expect(await onFieldIds(game.id)).toEqual([ava]);
    expect((await line(game.id, ava)).counted).toBe(0);
    expect((await line(game.id, ben)).counted).toBe(1);
  });
});

describe('player status', () => {
  it('an absent player cannot be put on the field or credited', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await setPlayerStatus(t.db, game.id, ava, 'absent', 'went home');
    expect(await line(game.id, ava)).toMatchObject({ status: 'absent', statusNote: 'went home', onField: false });
    await setOnField(t.db, game.id, [ava], true);
    await replaceOnField(t.db, game.id, [ava, ben]);
    expect(await onFieldIds(game.id)).toEqual([ben]);
    expect((await recordPlay(t.db, game.id, [ava, ben])).playerIds).toEqual([ben]);
    await expect(recordPlay(t.db, game.id, [ava])).rejects.toThrow(/at least one player/);
    expect((await line(game.id, ava)).counted).toBe(0);
  });

  it('plays counted before a player was marked absent or exempt are kept', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava, ben]);
    await recordPlay(t.db, game.id, [ava, ben]);
    await setPlayerStatus(t.db, game.id, ava, 'absent');
    await setPlayerStatus(t.db, game.id, ben, 'exempt');
    const d = await detail(game.id);
    expect(d.players.find((p) => p.playerId === ava)).toMatchObject({ counted: 2, status: 'absent' });
    expect(d.players.find((p) => p.playerId === ben)).toMatchObject({ counted: 2, status: 'exempt' });
    expect(gameTotals(d.players, d.game.minPlays)).toMatchObject({ eligible: 2, absent: 1, exempt: 1 });
    // undo still removes the play from them
    await undoLastPlay(t.db, game.id);
    expect((await line(game.id, ava)).counted).toBe(1);
    // and coming back makes them eligible again, with their count
    await setPlayerStatus(t.db, game.id, ava, 'active');
    expect(await line(game.id, ava)).toMatchObject({ status: 'active', counted: 1, statusNote: '' });
  });

  it('an exempt player comes off the field but may go back on and be counted', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava], true);
    await setPlayerStatus(t.db, game.id, ava, 'exempt', 'Sore knee');
    expect(await onFieldIds(game.id)).toEqual([]);
    await setOnField(t.db, game.id, [ava], true);
    expect(await onFieldIds(game.id)).toEqual([ava]);
    expect((await recordPlay(t.db, game.id, [ava])).playerIds).toEqual([ava]);
    const d = await detail(game.id);
    expect(d.players.find((p) => p.playerId === ava)).toMatchObject({ status: 'exempt', counted: 1, onField: true });
    expect(gameTotals(d.players, d.game.minPlays)).toMatchObject({ eligible: 3, exempt: 1, onField: 1 });
    expect(await summaryOf(game.id)).toMatchObject({ eligibleCount: 3, metCount: 0, totalPlays: 1 });
  });

  it('trims and limits the reason, and drops it when the player is active', async () => {
    const game = await newGame();
    await setPlayerStatus(t.db, game.id, ava, 'exempt', `  ${'r'.repeat(79)} and more  `);
    expect((await line(game.id, ava)).statusNote).toBe('r'.repeat(79));
    await setPlayerStatus(t.db, game.id, ava, 'absent', `${'r'.repeat(79)}🤒🤒`);
    const note = (await line(game.id, ava)).statusNote;
    expect(note.length).toBeLessThanOrEqual(80);
    expect(wellFormed(note)).toBe(true);
    await setPlayerStatus(t.db, game.id, ava, 'absent');
    expect((await line(game.id, ava)).statusNote).toBe('');
    await setPlayerStatus(t.db, game.id, ava, 'active', 'should not be kept');
    expect(await line(game.id, ava)).toMatchObject({ status: 'active', statusNote: '' });
  });

  it('reports a player who is not in the game instead of pretending to save', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const game = await newGame();
    const before = await detail(game.id);
    await expect(setPlayerStatus(t.db, game.id, 'nobody', 'absent')).rejects.toThrow(/not part of this game/);
    await expect(setPlayerStatus(t.db, game.id, stranger.id, 'exempt', 'x')).rejects.toThrow(/not part of this game/);
    expect(await detail(game.id)).toEqual(before);
  });

  it('rejects a status that does not exist and changes nothing', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava], true);
    const before = await detail(game.id);
    await expect(setPlayerStatus(t.db, game.id, ava, 'benched' as GamePlayerStatus)).rejects.toThrow();
    await expect(setPlayerStatus(t.db, game.id, ava, '' as GamePlayerStatus)).rejects.toThrow();
    expect(await detail(game.id)).toEqual(before);
  });
});

describe('periods', () => {
  it('rounds, clamps and survives nonsense', async () => {
    const game = await newGame();
    const top = FOOTBALL.periodCount + MAX_EXTRA_PERIODS;
    expect(await setPeriod(t.db, game.id, 2.4)).toBe(2);
    expect(await setPeriod(t.db, game.id, 2.5)).toBe(3);
    expect(await setPeriod(t.db, game.id, -7)).toBe(1);
    expect(await setPeriod(t.db, game.id, top)).toBe(top);
    expect(await setPeriod(t.db, game.id, top + 1)).toBe(top);
    expect(await setPeriod(t.db, game.id, NaN)).toBe(1);
    expect(await setPeriod(t.db, game.id, Infinity)).toBe(top);
    expect(await setPeriod(t.db, game.id, -Infinity)).toBe(1);
    expect((await getGame(t.db, game.id))!.currentPeriod).toBe(1);
  });

  it('a play keeps the period it was counted in', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await setPeriod(t.db, game.id, 3);
    await recordPlay(t.db, game.id, [ava]);
    await setPeriod(t.db, game.id, 2);
    await recordPlay(t.db, game.id, [ava, ben]);
    await setPeriod(t.db, game.id, 6); // overtime
    await recordPlay(t.db, game.id, [ben]);
    expect((await listPlays(t.db, game.id)).map((p) => [p.seq, p.period])).toEqual([
      [1, 1],
      [2, 3],
      [3, 2],
      [4, 6],
    ]);
    expect((await detail(game.id)).byPeriod).toEqual({ [ava]: { 1: 1, 2: 1, 3: 1 }, [ben]: { 2: 1, 6: 1 } });
  });

  it('undo after changing period removes the last play wherever it was counted, and leaves the clock alone', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await setPeriod(t.db, game.id, 2);
    await recordPlay(t.db, game.id, [ava, ben]);
    await setPeriod(t.db, game.id, 3);

    const undone = await undoLastPlay(t.db, game.id);
    expect(undone).toMatchObject({ seq: 2, period: 2 });
    expect(undone!.playerIds.sort()).toEqual([ava, ben].sort());
    let d = await detail(game.id);
    expect(d.game.currentPeriod).toBe(3);
    expect(d.byPeriod).toEqual({ [ava]: { 1: 1 } });
    expect(d.lastPlay).toMatchObject({ seq: 1, period: 1, playerIds: [ava] });
    expect(d.totalPlays).toBe(1);

    // the next play reuses the sequence number but belongs to the current period
    expect(await recordPlay(t.db, game.id, [ben])).toMatchObject({ seq: 2, period: 3 });
    d = await detail(game.id);
    expect(d.byPeriod).toEqual({ [ava]: { 1: 1 }, [ben]: { 3: 1 } });

    expect(await undoLastPlay(t.db, game.id)).toMatchObject({ seq: 2, period: 3 });
    expect(await undoLastPlay(t.db, game.id)).toMatchObject({ seq: 1, period: 1 });
    expect(await undoLastPlay(t.db, game.id)).toBeNull();
    d = await detail(game.id);
    expect(d).toMatchObject({ totalPlays: 0, lastPlay: null, byPeriod: {} });
    expect(d.game.currentPeriod).toBe(3);
    expect(await rowCount('play_players')).toBe(0);
  });
});

describe('plays', () => {
  it('the play that recordPlay returns is the play that is stored', async () => {
    const game = await newGame();
    const first = await recordPlay(t.db, game.id, [ava, ben]);
    const second = await recordPlay(t.db, game.id, [cal]);
    const stored = await listPlays(t.db, game.id);
    const canon = (p: { playerIds: string[] }) => ({ ...p, playerIds: [...p.playerIds].sort() });
    expect(stored.map(canon)).toEqual([first, second].map(canon));
    expect(canon((await detail(game.id)).lastPlay!)).toEqual(canon(second));
    expect(second.createdAt).toBeGreaterThan(first.createdAt);
    expect((await getGame(t.db, game.id))!.updatedAt).toBeGreaterThan(game.updatedAt);
  });

  it('a huge list of repeated ids still credits each player once', async () => {
    const game = await newGame();
    const many = Array.from({ length: 500 }, (_, i) => [ava, ben, 'nobody'][i % 3]);
    const play = await recordPlay(t.db, game.id, many);
    expect(play.playerIds.sort()).toEqual([ava, ben].sort());
    expect(await rowCount('play_players')).toBe(2);
  });

  it('numbers plays per game and never hands out a number twice', async () => {
    const g1 = await newGame('One');
    const g2 = await newGame('Two');
    const seqs = await Promise.all([
      recordPlay(t.db, g1.id, [ava]),
      recordPlay(t.db, g2.id, [ava]),
      recordPlay(t.db, g1.id, [ben]),
      undoLastPlay(t.db, g1.id),
      recordPlay(t.db, g1.id, [cal]),
      recordPlay(t.db, g2.id, [ben]),
      recordPlay(t.db, g1.id, [dee]),
    ]);
    expect(seqs.map((p) => p!.seq)).toEqual([1, 1, 2, 2, 2, 2, 3]);
    expect((await listPlays(t.db, g1.id)).map((p) => [p.seq, p.playerIds])).toEqual([
      [1, [ava]],
      [2, [cal]],
      [3, [dee]],
    ]);
    expect((await listPlays(t.db, g2.id)).map((p) => p.seq)).toEqual([1, 2]);
    const dupes = await t.driver.getAllAsync(
      'SELECT game_id, seq, COUNT(*) AS n FROM plays GROUP BY game_id, seq HAVING n > 1',
      []
    );
    expect(dupes).toEqual([]);
  });

  it('a failed count in the middle of a burst does not disturb the numbering', async () => {
    const game = await newGame();
    const results = await Promise.allSettled([
      recordPlay(t.db, game.id, [ava]),
      recordPlay(t.db, game.id, []),
      recordPlay(t.db, game.id, [ben]),
      recordPlay(t.db, game.id, ['nobody']),
      recordPlay(t.db, game.id, [cal]),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'rejected', 'fulfilled']);
    expect((await listPlays(t.db, game.id)).map((p) => p.seq)).toEqual([1, 2, 3]);
    expect(await rowCount('plays')).toBe(3);
  });
});

describe('corrections', () => {
  it('rounds fractional corrections and always stores a whole number', async () => {
    const game = await newGame();
    expect(await adjustPlayer(t.db, game.id, ava, 0.4)).toBe(0);
    expect(await adjustPlayer(t.db, game.id, ava, 1.5)).toBe(2);
    expect(await adjustPlayer(t.db, game.id, ava, 0.6)).toBe(3);
    expect(await adjustPlayer(t.db, game.id, ava, -1.2)).toBe(2);
    expect((await line(game.id, ava)).adjustment).toBe(2);
    const stored = await t.driver.getFirstAsync<{ kind: string }>(
      'SELECT typeof(adjustment) AS kind FROM game_players WHERE game_id = ? AND player_id = ?',
      [game.id, ava]
    );
    expect(stored!.kind).toBe('integer');
  });

  it('never stores NaN or infinity, whatever it is handed', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await adjustPlayer(t.db, game.id, ava, 2);
    for (const delta of [NaN, Infinity, -Infinity]) {
      // Refusing and ignoring are both acceptable; corrupting the count is not.
      await adjustPlayer(t.db, game.id, ava, delta).catch(() => undefined);
      const a = await line(game.id, ava);
      expect([delta, a.counted, a.adjustment]).toEqual([delta, 1, 2]);
    }
    const stored = await t.driver.getAllAsync<{ kind: string }>(
      'SELECT DISTINCT typeof(adjustment) AS kind FROM game_players',
      []
    );
    expect(stored).toEqual([{ kind: 'integer' }]);
    expect(await summaryOf(game.id)).toMatchObject({ metCount: 1 });
    // still adjustable afterwards
    expect(await adjustPlayer(t.db, game.id, ava, -1)).toBe(2);
  });

  it('cannot push a total below zero however large the correction', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await recordPlay(t.db, game.id, [ava]);
    expect(await adjustPlayer(t.db, game.id, ava, -1_000_000)).toBe(0);
    expect(await line(game.id, ava)).toMatchObject({ counted: 2, adjustment: -2 });
    // so a single +1 is visible straight away
    expect(await adjustPlayer(t.db, game.id, ava, 1)).toBe(1);
    expect(await adjustPlayer(t.db, game.id, ben, -3)).toBe(0);
    expect((await line(game.id, ben)).adjustment).toBe(0);
  });

  it('works for absent and exempt players and only touches the one player in the one game', async () => {
    const g1 = await newGame('One');
    const g2 = await newGame('Two');
    await setPlayerStatus(t.db, g1.id, ava, 'absent');
    await setPlayerStatus(t.db, g1.id, ben, 'exempt');
    expect(await adjustPlayer(t.db, g1.id, ava, 2)).toBe(2);
    expect(await adjustPlayer(t.db, g1.id, ben, 1)).toBe(1);
    const d1 = await detail(g1.id);
    expect(d1.players.map((p) => [p.playerId, p.adjustment])).toEqual([
      [ben, 1],
      [dee, 0],
      [ava, 2],
      [cal, 0],
    ]);
    expect((await detail(g2.id)).players.every((p) => p.adjustment === 0)).toBe(true);
  });

  it('refuses players who are not in the game', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const game = await newGame();
    await expect(adjustPlayer(t.db, game.id, stranger.id, 1)).rejects.toThrow(/not part of this game/);
    await expect(adjustPlayer(t.db, game.id, '', 1)).rejects.toThrow(/not part of this game/);
    expect((await detail(game.id)).players.every((p) => p.adjustment === 0)).toBe(true);
  });
});

describe('corrections combined with undo', () => {
  it('undoing a play never leaves a correction bigger than the plays that remain', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava, ben]);
    await recordPlay(t.db, game.id, [ava]);
    expect(await adjustPlayer(t.db, game.id, ava, -2)).toBe(0); // counted 2, corrected to 0
    await undoLastPlay(t.db, game.id); // counted 1

    let a = await line(game.id, ava);
    expect(a.counted).toBe(1);
    expect(totalFor(a)).toBe(0);
    // The stored numbers must add up to the total that is shown - no hidden debt.
    expect(a.counted + a.adjustment).toBe(0);
    expect(a.adjustment).toBe(-1);

    // So the very next play, and the very next +1, are visible.
    await recordPlay(t.db, game.id, [ava]);
    a = await line(game.id, ava);
    expect(totalFor(a)).toBe(1);
    expect(await adjustPlayer(t.db, game.id, ava, 1)).toBe(2);
    expect(totalFor(await line(game.id, ava))).toBe(2);
  });

  it('undoing everything after a full negative correction ends at a clean zero', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await recordPlay(t.db, game.id, [ava]);
    await recordPlay(t.db, game.id, [ava]);
    await adjustPlayer(t.db, game.id, ava, -3);
    await undoLastPlay(t.db, game.id);
    await undoLastPlay(t.db, game.id);
    await undoLastPlay(t.db, game.id);
    expect(await line(game.id, ava)).toMatchObject({ counted: 0, adjustment: 0 });
    expect((await recordPlay(t.db, game.id, [ava])).seq).toBe(1);
    expect(totalFor(await line(game.id, ava))).toBe(1);
  });

  it('undo leaves corrections alone when they are still valid', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava, ben, cal]);
    await recordPlay(t.db, game.id, [ava, ben]);
    await recordPlay(t.db, game.id, [ava]);
    await adjustPlayer(t.db, game.id, ava, -1); // 3 counted -> 2
    await adjustPlayer(t.db, game.id, ben, -1); // 2 counted -> 1, not in the undone play
    await adjustPlayer(t.db, game.id, cal, 4); // 1 counted -> 5
    await adjustPlayer(t.db, game.id, dee, 2); // 0 counted -> 2

    await undoLastPlay(t.db, game.id);

    const d = await detail(game.id);
    const by = (playerId: string) => d.players.find((p) => p.playerId === playerId)!;
    expect(by(ava)).toMatchObject({ counted: 2, adjustment: -1 });
    expect(by(ben)).toMatchObject({ counted: 2, adjustment: -1 });
    expect(by(cal)).toMatchObject({ counted: 1, adjustment: 4 });
    expect(by(dee)).toMatchObject({ counted: 0, adjustment: 2 });
  });

  it('stays consistent through a long random mix of counting, undoing and correcting', async () => {
    const statuses: GamePlayerStatus[] = ['active', 'active', 'active', 'exempt', 'absent'];
    for (const seed of [1, 7, 42]) {
      let state = seed;
      const random = () => {
        state = (state * 1664525 + 1013904223) % 4294967296;
        return state / 4294967296;
      };
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
      const game = await createGame(t.db, {
        teamId: team.id,
        opponent: `Seed ${seed}`,
        gameDate: '2026-09-12',
        minPlays: 1 + (seed % 4),
      });
      const everyone = [ava, ben, cal, dee];

      for (let step = 0; step < 120; step++) {
        const roll = random();
        if (roll < 0.4) {
          const chosen = everyone.filter(() => random() < 0.5);
          await recordPlay(t.db, game.id, chosen).catch(() => undefined);
        } else if (roll < 0.6) {
          await undoLastPlay(t.db, game.id);
        } else if (roll < 0.85) {
          await adjustPlayer(t.db, game.id, pick(everyone), Math.floor(random() * 9) - 4);
        } else if (roll < 0.95) {
          await setPlayerStatus(t.db, game.id, pick(everyone), pick(statuses));
        } else {
          await setPeriod(t.db, game.id, 1 + Math.floor(random() * 6));
        }

        const d = await detail(game.id);
        const plays = await listPlays(t.db, game.id);
        const summary = await summaryOf(game.id);
        const totals = gameTotals(d.players, d.game.minPlays);
        const where = `seed ${seed}, step ${step}`;

        expect([where, plays.map((p) => p.seq)]).toEqual([where, plays.map((_, i) => i + 1)]);
        expect([where, d.totalPlays, summary.totalPlays]).toEqual([where, plays.length, plays.length]);
        expect([where, summary.eligibleCount, summary.metCount]).toEqual([where, totals.eligible, totals.met]);
        expect([where, d.lastPlay?.id ?? null]).toEqual([where, plays.length ? plays[plays.length - 1].id : null]);
        for (const p of d.players) {
          const credited = plays.filter((play) => play.playerIds.includes(p.playerId)).length;
          const perPeriod = Object.values(d.byPeriod[p.playerId] ?? {}).reduce((sum, n) => sum + n, 0);
          expect([where, p.name, p.counted, perPeriod]).toEqual([where, p.name, credited, credited]);
          // the stored correction never exceeds what there is to correct
          expect([where, p.name, p.counted + p.adjustment >= 0]).toEqual([where, p.name, true]);
          expect([where, p.name, p.status === 'active' || !p.onField]).toEqual([where, p.name, true]);
        }
      }
    }
  });
});

describe('listGames', () => {
  it('counts who has met the minimum using corrected totals', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava, ben, dee]);
    await recordPlay(t.db, game.id, [ben, dee]);
    await recordPlay(t.db, game.id, [ben, dee]);
    await adjustPlayer(t.db, game.id, ava, 2); // 1 + 2 = 3: met
    await adjustPlayer(t.db, game.id, ben, -1); // 3 - 1 = 2: not met
    await adjustPlayer(t.db, game.id, dee, 2); // 5, but ...
    await setPlayerStatus(t.db, game.id, dee, 'exempt'); // ... excused
    expect(await summaryOf(game.id)).toMatchObject({ totalPlays: 3, eligibleCount: 3, metCount: 1 });

    await updateGame(t.db, game.id, { minPlays: 2 });
    expect(await summaryOf(game.id)).toMatchObject({ eligibleCount: 3, metCount: 2 });
    await updateGame(t.db, game.id, { minPlays: 4 });
    expect(await summaryOf(game.id)).toMatchObject({ eligibleCount: 3, metCount: 0 });
  });

  it('with a minimum of zero every eligible player has met it', async () => {
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: 'X',
      gameDate: '2026-09-12',
      minPlays: 0,
      absentPlayerIds: [cal],
    });
    await setPlayerStatus(t.db, game.id, dee, 'exempt');
    expect(await summaryOf(game.id)).toMatchObject({ minPlays: 0, eligibleCount: 2, metCount: 2, totalPlays: 0 });
    const d = await detail(game.id);
    expect(gameTotals(d.players, 0)).toMatchObject({ eligible: 2, met: 2, allMet: true });
    // a team default of zero behaves the same way
    await updateTeam(t.db, team.id, { ...FOOTBALL, minPlays: 0 });
    const g2 = await newGame('Zero');
    expect(await summaryOf(g2.id)).toMatchObject({ minPlays: 0, eligibleCount: 4, metCount: 4 });
  });

  it('agrees with the game screen even for a correction that is larger than the count', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'X', gameDate: '2026-09-12', minPlays: 0 });
    await recordPlay(t.db, game.id, [ava]);
    // e.g. restored from a file written by an older version
    await t.driver.runAsync('UPDATE game_players SET adjustment = -5 WHERE game_id = ? AND player_id = ?', [game.id, ava]);
    for (const minPlays of [0, 1]) {
      await updateGame(t.db, game.id, { minPlays });
      const d = await detail(game.id);
      const totals = gameTotals(d.players, minPlays);
      expect(await summaryOf(game.id)).toMatchObject({ eligibleCount: totals.eligible, metCount: totals.met });
    }
    // and the next correction starts from the visible zero
    expect(await adjustPlayer(t.db, game.id, ava, 1)).toBe(1);
  });

  it('does not mix up plays from different games or teams', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other', minPlays: 1 });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const g1 = await createGame(t.db, { teamId: team.id, opponent: 'One', gameDate: '2026-09-12', minPlays: 2 });
    const g2 = await createGame(t.db, { teamId: team.id, opponent: 'Two', gameDate: '2026-09-13', minPlays: 2 });
    const g3 = await newGame('Three', '2026-09-14', other.id);
    await recordPlay(t.db, g1.id, [ava]);
    await recordPlay(t.db, g2.id, [ava]);
    await recordPlay(t.db, g2.id, [ava, ben]);
    await recordPlay(t.db, g3.id, [stranger.id]);
    const all = await listGames(t.db);
    expect(all.map((g) => [g.opponent, g.teamName, g.totalPlays, g.eligibleCount, g.metCount])).toEqual([
      ['Three', 'Other', 1, 1, 1],
      ['Two', 'Bulldogs', 2, 4, 1],
      ['One', 'Bulldogs', 1, 4, 0],
    ]);
  });

  it('lists newest date first, then most recently created', async () => {
    const a = await newGame('A', '2026-09-12');
    const b = await newGame('B', '2026-10-01');
    const c = await newGame('C', '2026-09-12');
    const d = await newGame('D', '2025-12-31');
    expect((await listGames(t.db)).map((g) => g.id)).toEqual([b.id, c.id, a.id, d.id]);
    await updateGame(t.db, d.id, { gameDate: '2027-01-01' });
    expect((await listGames(t.db)).map((g) => g.id)).toEqual([d.id, b.id, c.id, a.id]);
  });

  it('filters by team and status, together or apart', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const mineLive = await newGame('mine live');
    const mineDone = await newGame('mine done');
    await finishGame(t.db, mineDone.id);
    const theirsLive = await newGame('theirs live', '2026-09-12', other.id);
    const theirsDone = await newGame('theirs done', '2026-09-12', other.id);
    await finishGame(t.db, theirsDone.id);
    const idsOf = async (filter: Parameters<typeof listGames>[1]) => (await listGames(t.db, filter)).map((g) => g.id).sort();

    expect(await idsOf({})).toEqual([mineLive.id, mineDone.id, theirsLive.id, theirsDone.id].sort());
    expect(await idsOf({ teamId: team.id })).toEqual([mineLive.id, mineDone.id].sort());
    expect(await idsOf({ status: 'final' })).toEqual([mineDone.id, theirsDone.id].sort());
    expect(await idsOf({ teamId: other.id, status: 'live' })).toEqual([theirsLive.id]);
    expect(await idsOf({ teamId: other.id, status: 'final' })).toEqual([theirsDone.id]);
    expect(await idsOf({ teamId: 'missing', status: 'live' })).toEqual([]);
    expect(await idsOf({ teamId: "' OR '1'='1" })).toEqual([]);
    // an empty team id means "no team", not "every team"
    expect(await idsOf({ teamId: '' })).toEqual([]);
  });
});

describe('updateGame', () => {
  it('changes only what the patch mentions', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12', notes: 'n' });
    const same = await updateGame(t.db, game.id, {});
    expect(same).toEqual({ ...game, updatedAt: same.updatedAt });
    expect(same.updatedAt).toBeGreaterThan(game.updatedAt);

    const patched = await updateGame(t.db, game.id, { fieldSize: null });
    expect(patched).toEqual({ ...game, fieldSize: null, updatedAt: patched.updatedAt });
    expect(await getGame(t.db, game.id)).toEqual(patched);
  });

  it('tidies and clamps like createGame', async () => {
    const game = await newGame();
    const updated = await updateGame(t.db, game.id, {
      opponent: `  ${'o'.repeat(59)}   and the rest`,
      notes: `  ${'n'.repeat(600)}  `,
      minPlays: -2,
      fieldSize: 0,
      gameDate: '2028-02-29',
    });
    expect(updated).toMatchObject({
      opponent: 'o'.repeat(59),
      notes: 'n'.repeat(500),
      minPlays: 0,
      fieldSize: 1,
      gameDate: '2028-02-29',
    });
    expect((await updateGame(t.db, game.id, { minPlays: 4000, fieldSize: 400 })).minPlays).toBe(999);
    expect((await getGame(t.db, game.id))!.fieldSize).toBe(99);
  });

  it('applies nothing when any part of the patch is invalid', async () => {
    const game = await newGame();
    for (const gameDate of ['tomorrow', '2026-02-30', '2026-13-01', '']) {
      await expect(updateGame(t.db, game.id, { opponent: 'Changed', minPlays: 9, gameDate })).rejects.toThrow(/date/);
    }
    expect(await getGame(t.db, game.id)).toEqual(game);
  });

  it('cannot be used to change the status, the period or the owning team', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const game = await newGame();
    const sneaky = { status: 'final', currentPeriod: 9, teamId: other.id, id: 'hijack', finishedAt: 1 };
    const updated = await updateGame(t.db, game.id, sneaky as never);
    expect(updated).toEqual({ ...game, updatedAt: updated.updatedAt });
    expect(await getGame(t.db, game.id)).toEqual(updated);
    expect(await getGame(t.db, 'hijack')).toBeNull();
  });
});

describe('roster changes during a live game', () => {
  it('an archived player keeps their line and their plays, off the field', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await recordPlay(t.db, game.id, [ava, ben]);
    const playsBefore = await listPlays(t.db, game.id);

    expect(await removePlayer(t.db, ava)).toBe('archived');

    const d = await detail(game.id);
    expect(d.players.find((p) => p.playerId === ava)).toMatchObject({ name: 'Ava Adams', counted: 1, onField: false });
    expect(d.players.find((p) => p.playerId === ben)).toMatchObject({ counted: 1, onField: true });
    expect(await listPlays(t.db, game.id)).toEqual(playsBefore);
    expect(d.totalPlays).toBe(1);

    // The game can still be undone, corrected and finished.
    const undone = await undoLastPlay(t.db, game.id);
    expect(undone!.playerIds.sort()).toEqual([ava, ben].sort());
    expect(await adjustPlayer(t.db, game.id, ava, 1)).toBe(1);
    await setPlayerStatus(t.db, game.id, ava, 'exempt', 'Left the team');
    await finishGame(t.db, game.id);
    expect((await detail(game.id)).players.find((p) => p.playerId === ava)).toMatchObject({
      status: 'exempt',
      adjustment: 1,
    });
    // and the next game does not include them
    const next = await newGame('Next');
    expect((await detail(next.id)).players.map((p) => p.playerId)).not.toContain(ava);
    expect((await getPlayer(t.db, ava))!.archivedAt).not.toBeNull();
  });

  it('a player removed mid-game with nothing recorded simply leaves the game', async () => {
    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await setPlayerStatus(t.db, game.id, cal, 'exempt', 'Sick');
    expect(await removePlayer(t.db, ava)).toBe('deleted');
    expect(await removePlayer(t.db, cal)).toBe('deleted');
    const d = await detail(game.id);
    expect(d.players.map((p) => p.playerId).sort()).toEqual([ben, dee].sort());
    expect(await onFieldIds(game.id)).toEqual([ben]);
    expect(await summaryOf(game.id)).toMatchObject({ eligibleCount: 2 });
    expect((await listPlayers(t.db, team.id)).map((p) => p.id).sort()).toEqual([ben, dee].sort());
  });

  it('removing a player after undoing their only play deletes them cleanly', async () => {
    const game = await newGame();
    await recordPlay(t.db, game.id, [ava]);
    await undoLastPlay(t.db, game.id);
    expect(await removePlayer(t.db, ava)).toBe('deleted');
    expect(await getPlayer(t.db, ava)).toBeNull();
    expect((await detail(game.id)).players.map((p) => p.playerId)).not.toContain(ava);
  });
});

describe('deleting a team that has a live game', () => {
  it('takes the game with it and later taps fail cleanly', async () => {
    const keep = await createTeam(t.db, { ...FOOTBALL, name: 'Keep' });
    const keeper = await addPlayer(t.db, keep.id, { number: '1', name: 'Keeper' });
    const keepGame = await newGame('Stays', '2026-09-12', keep.id);
    await recordPlay(t.db, keepGame.id, [keeper.id]);

    const game = await newGame();
    await setOnField(t.db, game.id, [ava, ben], true);
    await recordPlay(t.db, game.id, [ava, ben]);
    await adjustPlayer(t.db, game.id, cal, 1);

    await deleteTeam(t.db, team.id);

    expect(await getGame(t.db, game.id)).toBeNull();
    expect(await getGameDetail(t.db, game.id)).toBeNull();
    expect(await listPlays(t.db, game.id)).toEqual([]);
    expect((await listGames(t.db)).map((g) => g.id)).toEqual([keepGame.id]);
    await expect(recordPlay(t.db, game.id, [ava])).rejects.toThrow(/no longer exists/);
    await expect(undoLastPlay(t.db, game.id)).rejects.toThrow(/no longer exists/);
    await expect(setOnField(t.db, game.id, [ava], false)).rejects.toThrow(/no longer exists/);
    await expect(finishGame(t.db, game.id)).rejects.toThrow(/no longer exists/);
    await expect(createGame(t.db, { teamId: team.id, opponent: 'X', gameDate: '2026-09-12' })).rejects.toThrow(/team/);

    expect(await rowCount('games')).toBe(1);
    expect(await rowCount('game_players')).toBe(1);
    expect(await rowCount('plays')).toBe(1);
    expect(await rowCount('play_players')).toBe(1);
    expect(await rowCount('players')).toBe(1);
    expect(await t.driver.getAllAsync('PRAGMA foreign_key_check', [])).toEqual([]);
    expect((await detail(keepGame.id)).players[0]).toMatchObject({ playerId: keeper.id, counted: 1 });
  });

  it('taps racing with the delete either land before it or fail after it, never half-way', async () => {
    const game = await newGame();
    const results = await Promise.allSettled([
      recordPlay(t.db, game.id, [ava]),
      recordPlay(t.db, game.id, [ava, ben]),
      setOnField(t.db, game.id, [cal], true),
      deleteTeam(t.db, team.id),
      recordPlay(t.db, game.id, [ava]),
      adjustPlayer(t.db, game.id, ava, 1),
      setOnField(t.db, game.id, [ava], true),
      undoLastPlay(t.db, game.id),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'rejected',
      'rejected',
      'rejected',
      'rejected',
    ]);
    for (const table of ['teams', 'players', 'games', 'game_players', 'plays', 'play_players']) {
      expect([table, await rowCount(table)]).toEqual([table, 0]);
    }
  });
});
