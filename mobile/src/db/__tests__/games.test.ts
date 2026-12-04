import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { gameTotals, totalFor } from '../../domain/stats';
import type { Player, Team } from '../../domain/types';
import {
  adjustPlayer,
  createGame,
  deleteGame,
  finishGame,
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
import { saveLineup } from '../repos/lineups';
import { addPlayer, addPlayers, removePlayer, updatePlayer } from '../repos/players';
import { createTeam, listTeams, updateTeam, type TeamInput } from '../repos/teams';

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

beforeEach(async () => {
  t = await createTestDb();
  team = await createTeam(t.db, FOOTBALL);
  players = await addPlayers(t.db, team.id, [
    { number: '10', name: 'Ava Adams' },
    { number: '2', name: 'Ben Brown' },
    { number: '33', name: 'Cal Cole' },
    { number: '7', name: 'Dee Diaz' },
  ]);
});

afterEach(() => {
  t.driver.close();
});

const id = (name: string) => players.find((p) => p.name === name)!.id;

async function detail(gameId: string) {
  const d = await getGameDetail(t.db, gameId);
  if (!d) throw new Error('game not found');
  return d;
}

describe('createGame', () => {
  it('copies the team rules and roster into the game', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: '  Tigers ', gameDate: '2026-09-12' });
    expect(game).toMatchObject({
      opponent: 'Tigers',
      minPlays: 3,
      unitPlural: 'plays',
      fieldSize: 2,
      periodName: 'Quarter',
      periodCount: 4,
      currentPeriod: 1,
      status: 'live',
    });
    const d = await detail(game.id);
    expect(d.players.map((p) => p.number)).toEqual(['2', '7', '10', '33']);
    expect(d.players.every((p) => p.status === 'active' && !p.onField && p.counted === 0)).toBe(true);
    expect(d.totalPlays).toBe(0);
    expect(d.lastPlay).toBeNull();
  });

  it('supports a per-game minimum and marks absent players', async () => {
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: 'Tigers',
      gameDate: '2026-09-12',
      minPlays: 8,
      absentPlayerIds: [id('Cal Cole')],
    });
    expect(game.minPlays).toBe(8);
    const d = await detail(game.id);
    expect(d.players.find((p) => p.name === 'Cal Cole')!.status).toBe('absent');
    expect(gameTotals(d.players, d.game.minPlays)).toMatchObject({ eligible: 3, absent: 1 });
  });

  it('rejects a bad date or missing team', async () => {
    await expect(createGame(t.db, { teamId: team.id, opponent: '', gameDate: '9/12/26' })).rejects.toThrow(/date/);
    await expect(createGame(t.db, { teamId: 'nope', opponent: '', gameDate: '2026-09-12' })).rejects.toThrow(/team/);
  });

  it('later team edits do not change an existing game', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await updateTeam(t.db, team.id, { ...FOOTBALL, minPlays: 20, unitSingular: 'snap', unitPlural: 'snaps' });
    const d = await detail(game.id);
    expect(d.game.minPlays).toBe(3);
    expect(d.game.unitPlural).toBe('plays');
    expect(d.team.minPlays).toBe(20);
  });
});

describe('counting plays', () => {
  it('credits exactly the players on the field and tracks totals', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    const p1 = await recordPlay(t.db, game.id, [id('Ava Adams'), id('Ben Brown')]);
    const p2 = await recordPlay(t.db, game.id, [id('Ava Adams'), id('Cal Cole')]);
    const p3 = await recordPlay(t.db, game.id, [id('Ava Adams')]);
    expect([p1.seq, p2.seq, p3.seq]).toEqual([1, 2, 3]);

    const d = await detail(game.id);
    const count = (name: string) => d.players.find((p) => p.name === name)!.counted;
    expect(count('Ava Adams')).toBe(3);
    expect(count('Ben Brown')).toBe(1);
    expect(count('Cal Cole')).toBe(1);
    expect(count('Dee Diaz')).toBe(0);
    expect(d.totalPlays).toBe(3);
    expect(d.lastPlay).toMatchObject({ seq: 3, playerIds: [id('Ava Adams')] });

    const totals = gameTotals(d.players, d.game.minPlays);
    expect(totals).toMatchObject({ eligible: 4, met: 1, short: 3, playsOwed: 2 + 2 + 3, allMet: false });
  });

  it('ignores duplicate ids, absent players and players from another team', async () => {
    const other = await createTeam(t.db, { ...FOOTBALL, name: 'Other' });
    const stranger = await addPlayer(t.db, other.id, { number: '1', name: 'Stranger' });
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: 'Tigers',
      gameDate: '2026-09-12',
      absentPlayerIds: [id('Dee Diaz')],
    });
    const play = await recordPlay(t.db, game.id, [id('Ava Adams'), id('Ava Adams'), id('Dee Diaz'), stranger.id]);
    expect(play.playerIds).toEqual([id('Ava Adams')]);
    const d = await detail(game.id);
    expect(d.players.find((p) => p.name === 'Ava Adams')!.counted).toBe(1);
    expect(d.players.find((p) => p.name === 'Dee Diaz')!.counted).toBe(0);
  });

  it('refuses to count a play with nobody on the field and saves nothing', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await expect(recordPlay(t.db, game.id, [])).rejects.toThrow(/at least one player/);
    await expect(recordPlay(t.db, game.id, ['not-a-player'])).rejects.toThrow(/at least one player/);
    expect((await detail(game.id)).totalPlays).toBe(0);
    // the failed attempts must not burn sequence numbers
    expect((await recordPlay(t.db, game.id, [id('Ava Adams')])).seq).toBe(1);
  });

  it('keeps every rapid-fire play, in order', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    const results = await Promise.all(
      Array.from({ length: 25 }, () => recordPlay(t.db, game.id, [id('Ava Adams'), id('Ben Brown')]))
    );
    expect(results.map((p) => p.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    const d = await detail(game.id);
    expect(d.totalPlays).toBe(25);
    expect(d.players.find((p) => p.name === 'Ben Brown')!.counted).toBe(25);
  });

  it('undo removes only the most recent play and can be repeated', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await recordPlay(t.db, game.id, [id('Ben Brown')]);
    const undone = await undoLastPlay(t.db, game.id);
    expect(undone).toMatchObject({ seq: 2, playerIds: [id('Ben Brown')] });
    let d = await detail(game.id);
    expect(d.totalPlays).toBe(1);
    expect(d.players.find((p) => p.name === 'Ben Brown')!.counted).toBe(0);
    expect(d.players.find((p) => p.name === 'Ava Adams')!.counted).toBe(1);

    expect((await undoLastPlay(t.db, game.id))!.seq).toBe(1);
    expect(await undoLastPlay(t.db, game.id)).toBeNull();
    d = await detail(game.id);
    expect(d.totalPlays).toBe(0);
    // numbering restarts cleanly after undo
    expect((await recordPlay(t.db, game.id, [id('Ava Adams')])).seq).toBe(1);
  });

  it('tags plays with the current period and reports counts per period', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    expect(await setPeriod(t.db, game.id, 2)).toBe(2);
    await recordPlay(t.db, game.id, [id('Ava Adams'), id('Ben Brown')]);
    const d = await detail(game.id);
    expect(d.game.currentPeriod).toBe(2);
    expect(d.byPeriod[id('Ava Adams')]).toEqual({ 1: 2, 2: 1 });
    expect(d.byPeriod[id('Ben Brown')]).toEqual({ 2: 1 });
    const plays = await listPlays(t.db, game.id);
    expect(plays.map((p) => [p.seq, p.period, p.playerIds.length])).toEqual([
      [1, 1, 1],
      [2, 1, 1],
      [3, 2, 2],
    ]);
  });

  it('keeps the period within sensible bounds (allowing overtime)', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    expect(await setPeriod(t.db, game.id, 0)).toBe(1);
    expect(await setPeriod(t.db, game.id, 5)).toBe(5);
    expect(await setPeriod(t.db, game.id, 500)).toBe(10);
  });
});

describe('on-field selection', () => {
  it('persists checks so a restarted app shows the same players on the field', async () => {
    const game = await createGame(t.db, {
      teamId: team.id,
      opponent: 'Tigers',
      gameDate: '2026-09-12',
      absentPlayerIds: [id('Dee Diaz')],
    });
    await setOnField(t.db, game.id, [id('Ava Adams'), id('Ben Brown'), id('Dee Diaz')], true);
    let d = await detail(game.id);
    expect(d.players.filter((p) => p.onField).map((p) => p.name)).toEqual(['Ben Brown', 'Ava Adams']);

    await setOnField(t.db, game.id, [id('Ava Adams')], false);
    d = await detail(game.id);
    expect(d.players.filter((p) => p.onField).map((p) => p.name)).toEqual(['Ben Brown']);

    await replaceOnField(t.db, game.id, [id('Cal Cole'), id('Dee Diaz')]);
    d = await detail(game.id);
    expect(d.players.filter((p) => p.onField).map((p) => p.name)).toEqual(['Cal Cole']);
  });
});

describe('player status and corrections', () => {
  it('takes an excused or absent player off the field and out of the minimum', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await setOnField(t.db, game.id, [id('Ava Adams')], true);
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await setPlayerStatus(t.db, game.id, id('Ava Adams'), 'exempt', '  Injured ankle ');
    let d = await detail(game.id);
    const ava = d.players.find((p) => p.name === 'Ava Adams')!;
    expect(ava).toMatchObject({ status: 'exempt', statusNote: 'Injured ankle', onField: false, counted: 1 });
    expect(gameTotals(d.players, 3)).toMatchObject({ eligible: 3, exempt: 1 });

    await setPlayerStatus(t.db, game.id, id('Ava Adams'), 'active', 'ignored');
    d = await detail(game.id);
    expect(d.players.find((p) => p.name === 'Ava Adams')).toMatchObject({ status: 'active', statusNote: '' });
  });

  it('adjusts a total up and down but never below zero', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    expect(await adjustPlayer(t.db, game.id, id('Ava Adams'), 2)).toBe(3);
    expect(await adjustPlayer(t.db, game.id, id('Ava Adams'), -1)).toBe(2);
    expect(await adjustPlayer(t.db, game.id, id('Ava Adams'), -10)).toBe(0);
    const d = await detail(game.id);
    const ava = d.players.find((p) => p.name === 'Ava Adams')!;
    expect(ava.counted).toBe(1);
    expect(ava.adjustment).toBe(-1);
    expect(totalFor(ava)).toBe(0);
    await expect(adjustPlayer(t.db, game.id, 'nobody', 1)).rejects.toThrow(/not part of this game/);
  });
});

describe('finishing, reopening and deleting', () => {
  it('locks a finished game and unlocks it when reopened', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await setOnField(t.db, game.id, [id('Ava Adams')], true);
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await finishGame(t.db, game.id);

    let d = await detail(game.id);
    expect(d.game.status).toBe('final');
    expect(d.game.finishedAt).not.toBeNull();
    expect(d.players.some((p) => p.onField)).toBe(false);
    await expect(recordPlay(t.db, game.id, [id('Ava Adams')])).rejects.toThrow(/ended/);
    await expect(undoLastPlay(t.db, game.id)).rejects.toThrow(/ended/);
    await expect(adjustPlayer(t.db, game.id, id('Ava Adams'), 1)).rejects.toThrow(/ended/);

    await reopenGame(t.db, game.id);
    d = await detail(game.id);
    expect(d.game.status).toBe('live');
    expect(d.game.finishedAt).toBeNull();
    expect((await recordPlay(t.db, game.id, [id('Ava Adams')])).seq).toBe(2);
  });

  it('summarises games for lists', async () => {
    const g1 = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-05', minPlays: 1 });
    await recordPlay(t.db, g1.id, [id('Ava Adams'), id('Ben Brown')]);
    await adjustPlayer(t.db, g1.id, id('Cal Cole'), 1);
    await setPlayerStatus(t.db, g1.id, id('Dee Diaz'), 'exempt', 'Sick');
    await finishGame(t.db, g1.id);
    const g2 = await createGame(t.db, { teamId: team.id, opponent: 'Lions', gameDate: '2026-09-12' });

    const all = await listGames(t.db);
    expect(all.map((g) => g.opponent)).toEqual(['Lions', 'Tigers']);
    expect(all[1]).toMatchObject({ teamName: 'Bulldogs', totalPlays: 1, eligibleCount: 3, metCount: 3, status: 'final' });
    expect(all[0]).toMatchObject({ totalPlays: 0, eligibleCount: 4, metCount: 0, status: 'live' });

    expect((await listGames(t.db, { status: 'live' })).map((g) => g.id)).toEqual([g2.id]);
    expect((await listGames(t.db, { teamId: 'someone-else' })).length).toBe(0);

    const teams = await listTeams(t.db);
    expect(teams[0]).toMatchObject({ playerCount: 4, gameCount: 2, liveGameId: g2.id });
  });

  it('edits game details, including after the game has ended', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await finishGame(t.db, game.id);
    const updated = await updateGame(t.db, game.id, { opponent: 'Panthers', minPlays: 5, notes: ' rain delay ' });
    expect(updated).toMatchObject({ opponent: 'Panthers', minPlays: 5, notes: 'rain delay', gameDate: '2026-09-12' });
    await expect(updateGame(t.db, game.id, { gameDate: 'tomorrow' })).rejects.toThrow(/date/);
    expect((await detail(game.id)).game.opponent).toBe('Panthers');
  });

  it('deleting a game removes its plays but not the roster', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await deleteGame(t.db, game.id);
    expect(await getGameDetail(t.db, game.id)).toBeNull();
    const left = await t.driver.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM play_players', []);
    expect(left!.n).toBe(0);
    expect((await listTeams(t.db))[0].playerCount).toBe(4);
  });
});

describe('roster changes around games', () => {
  it('a player added mid-game joins the live game; renames flow into live games only', async () => {
    const old = await createGame(t.db, { teamId: team.id, opponent: 'Old', gameDate: '2026-09-01' });
    await finishGame(t.db, old.id);
    const live = await createGame(t.db, { teamId: team.id, opponent: 'Live', gameDate: '2026-09-12' });

    const late = await addPlayer(t.db, team.id, { number: '99', name: 'Late Larry' });
    expect((await detail(live.id)).players.map((p) => p.name)).toContain('Late Larry');
    expect((await detail(old.id)).players.map((p) => p.name)).not.toContain('Late Larry');

    await updatePlayer(t.db, id('Ava Adams'), { number: '11', name: 'Ava Adams-Smith' });
    expect((await detail(live.id)).players.find((p) => p.playerId === id('Ava Adams'))).toMatchObject({
      name: 'Ava Adams-Smith',
      number: '11',
    });
    expect((await detail(old.id)).players.find((p) => p.playerId === id('Ava Adams'))).toMatchObject({
      name: 'Ava Adams',
      number: '10',
    });
    expect(late.number).toBe('99');
  });

  it('removing a player with history archives them and keeps the record', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Tigers', gameDate: '2026-09-12' });
    await recordPlay(t.db, game.id, [id('Ava Adams')]);
    await saveLineup(t.db, { teamId: team.id, name: 'Offense', playerIds: [id('Ava Adams'), id('Ben Brown')] });

    expect(await removePlayer(t.db, id('Ava Adams'))).toBe('archived');
    expect(await removePlayer(t.db, id('Ben Brown'))).toBe('deleted');

    const d = await detail(game.id);
    expect(d.players.map((p) => p.name)).toEqual(['Dee Diaz', 'Ava Adams', 'Cal Cole']);
    expect(d.players.find((p) => p.name === 'Ava Adams')!.counted).toBe(1);
    expect(d.lineups[0].playerIds).toEqual([]);
    expect((await listTeams(t.db))[0].playerCount).toBe(2);
  });
});
