import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import type { Player, Team } from '../../domain/types';
import type { Topic } from '../database';
import { createGame, finishGame, getGameDetail, recordPlay } from '../repos/games';
import { deleteLineup, getLineup, listLineups, saveLineup } from '../repos/lineups';
import { addPlayer, addPlayers, clearRoster, removePlayer, updatePlayer } from '../repos/players';
import { createTeam, deleteTeam, type TeamInput } from '../repos/teams';

const HOCKEY: TeamInput = {
  name: 'Otters',
  sportKey: 'hockey',
  color: '#0EA5E9',
  unitSingular: 'shift',
  unitPlural: 'shifts',
  minPlays: 4,
  fieldSize: 6,
  periodName: 'Period',
  periodCount: 3,
};

let t: TestDb;
let team: Team;
let other: Team;
let players: Player[];
let stranger: Player;

beforeEach(async () => {
  t = await createTestDb();
  team = await createTeam(t.db, HOCKEY);
  other = await createTeam(t.db, { ...HOCKEY, name: 'Rivals' });
  players = await addPlayers(t.db, team.id, [
    { number: '1', name: 'Ann' },
    { number: '2', name: 'Bo' },
    { number: '3', name: 'Cy' },
    { number: '4', name: 'Di' },
  ]);
  stranger = await addPlayer(t.db, other.id, { number: '9', name: 'Stranger' });
});

afterEach(() => {
  t.driver.close();
});

const id = (name: string) => players.find((p) => p.name === name)!.id;
const ids = (...names: string[]) => names.map(id);
const sorted = (list: readonly string[]) => [...list].sort();

async function rowCount(table: string): Promise<number> {
  return (await t.driver.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;
}

async function memberRows(lineupId: string): Promise<string[]> {
  const rows = await t.driver.getAllAsync<{ player_id: string }>(
    'SELECT player_id FROM lineup_players WHERE lineup_id = ? ORDER BY player_id',
    [lineupId]
  );
  return rows.map((r) => r.player_id);
}

/** Member order is not part of a lineup's meaning, so compare lineups with sorted members. */
function canonical<L extends { playerIds: readonly string[] }>(lineup: L): L {
  return { ...lineup, playerIds: sorted(lineup.playerIds) };
}

describe('creating a lineup', () => {
  it('saves the name and members and reads back what saveLineup returned', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'Starters', playerIds: ids('Ann', 'Cy') });
    expect(lineup).toMatchObject({ teamId: team.id, name: 'Starters', sortOrder: 0 });
    expect(sorted(lineup.playerIds)).toEqual(sorted(ids('Ann', 'Cy')));
    expect(lineup.createdAt).toBe(lineup.updatedAt);

    expect(canonical((await getLineup(t.db, lineup.id))!)).toEqual(canonical(lineup));
    expect((await listLineups(t.db, team.id)).map(canonical)).toEqual([canonical(lineup)]);
    expect(await memberRows(lineup.id)).toEqual(sorted(ids('Ann', 'Cy')));
  });

  it('allows an empty lineup', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'Later', playerIds: [] });
    expect(lineup.playerIds).toEqual([]);
    expect((await getLineup(t.db, lineup.id))!.playerIds).toEqual([]);
    expect(await rowCount('lineup_players')).toBe(0);
  });

  it('tidies the name and limits it to 30 characters', async () => {
    const tidy = await saveLineup(t.db, { teamId: team.id, name: '  Power \t  Play\n 1 ', playerIds: [] });
    expect(tidy.name).toBe('Power Play 1');
    const long = await saveLineup(t.db, { teamId: team.id, name: 'L'.repeat(200), playerIds: [] });
    expect(long.name).toBe('L'.repeat(30));
    expect((await getLineup(t.db, long.id))!.name).toBe('L'.repeat(30));
    // no space left dangling at the cut
    const cut = await saveLineup(t.db, { teamId: team.id, name: `${'x'.repeat(29)} tail`, playerIds: [] });
    expect(cut.name).toBe('x'.repeat(29));
  });

  it('never stores half an emoji in a name', async () => {
    for (let pad = 26; pad <= 31; pad++) {
      const lineup = await saveLineup(t.db, { teamId: team.id, name: `${'x'.repeat(pad)}🏒🏒🏒`, playerIds: [] });
      expect(lineup.name.length).toBeLessThanOrEqual(30);
      expect(Array.from(lineup.name).every((ch) => !/^[\uD800-\uDFFF]$/.test(ch))).toBe(true);
      expect((await getLineup(t.db, lineup.id))!.name).toBe(lineup.name);
    }
  });

  it('stores awkward names verbatim', async () => {
    for (const name of ["O'Brien's line", '"); DROP TABLE lineups;--', '第一线 🥅', '% _ \\ ?']) {
      const lineup = await saveLineup(t.db, { teamId: team.id, name, playerIds: ids('Ann') });
      expect(lineup.name).toBe(name);
      expect((await getLineup(t.db, lineup.id))!.name).toBe(name);
    }
    expect(await rowCount('lineups')).toBe(4);
  });

  it('refuses a blank name and saves nothing', async () => {
    await expect(saveLineup(t.db, { teamId: team.id, name: '', playerIds: ids('Ann') })).rejects.toThrow(/name/);
    await expect(saveLineup(t.db, { teamId: team.id, name: ' \n\t ', playerIds: ids('Ann') })).rejects.toThrow(/name/);
    expect(await rowCount('lineups')).toBe(0);
    expect(await rowCount('lineup_players')).toBe(0);
  });

  it('refuses a lineup for a team that does not exist and saves nothing', async () => {
    await expect(saveLineup(t.db, { teamId: 'missing', name: 'Ghosts', playerIds: ids('Ann') })).rejects.toThrow();
    expect(await rowCount('lineups')).toBe(0);
    expect(await rowCount('lineup_players')).toBe(0);
  });

  it('ignores duplicate player ids', async () => {
    const lineup = await saveLineup(t.db, {
      teamId: team.id,
      name: 'Dupes',
      playerIds: [id('Ann'), id('Bo'), id('Ann'), id('Ann'), id('Bo')],
    });
    expect(sorted(lineup.playerIds)).toEqual(sorted(ids('Ann', 'Bo')));
    expect(lineup.playerIds).toHaveLength(2);
    expect(await memberRows(lineup.id)).toEqual(sorted(ids('Ann', 'Bo')));
  });

  it('leaves out players from other teams, archived players and unknown ids', async () => {
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Rivals', gameDate: '2026-01-10' });
    await recordPlay(t.db, game.id, [id('Di')]);
    expect(await removePlayer(t.db, id('Di'))).toBe('archived');

    const lineup = await saveLineup(t.db, {
      teamId: team.id,
      name: 'Mixed',
      playerIds: [stranger.id, id('Ann'), id('Di'), 'no-such-player', '', "' OR 1=1 --", id('Bo')],
    });
    expect(sorted(lineup.playerIds)).toEqual(sorted(ids('Ann', 'Bo')));
    expect(await memberRows(lineup.id)).toEqual(sorted(ids('Ann', 'Bo')));
    expect(sorted((await getLineup(t.db, lineup.id))!.playerIds)).toEqual(sorted(ids('Ann', 'Bo')));

    // a lineup made only of outsiders is saved, but empty
    const empty = await saveLineup(t.db, { teamId: team.id, name: 'Outsiders', playerIds: [stranger.id, id('Di')] });
    expect(empty.playerIds).toEqual([]);
    expect(await memberRows(empty.id)).toEqual([]);
  });

  it('notifies the lineups topic, and only when something was saved', async () => {
    const calls: Topic[][] = [];
    t.db.subscribe((topics) => calls.push([...topics]));
    await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: [] });
    await expect(saveLineup(t.db, { teamId: team.id, name: '', playerIds: [] })).rejects.toThrow();
    expect(calls).toEqual([['lineups']]);
  });
});

describe('ordering', () => {
  it('numbers lineups in the order they were created, per team', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'Zulu', playerIds: [] });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'alpha', playerIds: [] });
    const o = await saveLineup(t.db, { teamId: other.id, name: 'Theirs', playerIds: [] });
    const c = await saveLineup(t.db, { teamId: team.id, name: 'Mike', playerIds: [] });
    expect([a.sortOrder, b.sortOrder, c.sortOrder]).toEqual([0, 1, 2]);
    expect(o.sortOrder).toBe(0);
    // listed by position, not by name
    expect((await listLineups(t.db, team.id)).map((l) => l.name)).toEqual(['Zulu', 'alpha', 'Mike']);
    expect((await listLineups(t.db, other.id)).map((l) => l.name)).toEqual(['Theirs']);
  });

  it('a new lineup goes to the end even after one in the middle was deleted', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: [] });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: [] });
    const c = await saveLineup(t.db, { teamId: team.id, name: 'C', playerIds: [] });
    await deleteLineup(t.db, b.id);
    const d = await saveLineup(t.db, { teamId: team.id, name: 'D', playerIds: [] });
    expect(d.sortOrder).toBeGreaterThan(c.sortOrder);
    expect((await listLineups(t.db, team.id)).map((l) => l.name)).toEqual(['A', 'C', 'D']);
    await deleteLineup(t.db, d.id);
    await deleteLineup(t.db, c.id);
    await deleteLineup(t.db, a.id);
    expect((await saveLineup(t.db, { teamId: team.id, name: 'Fresh', playerIds: [] })).sortOrder).toBe(0);
  });

  it('gives lineups created in one burst distinct, increasing positions', async () => {
    const created = await Promise.all(
      Array.from({ length: 12 }, (_, i) => saveLineup(t.db, { teamId: team.id, name: `L${i}`, playerIds: [] }))
    );
    expect(created.map((l) => l.sortOrder)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect((await listLineups(t.db, team.id)).map((l) => l.name)).toEqual(created.map((l) => l.name));
  });

  it('renaming a lineup does not move it', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: [] });
    await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: [] });
    await saveLineup(t.db, { id: a.id, teamId: team.id, name: 'Zzz', playerIds: [] });
    expect((await listLineups(t.db, team.id)).map((l) => l.name)).toEqual(['Zzz', 'B']);
  });
});

describe('updating a lineup', () => {
  it('replaces the name and the whole member list', async () => {
    const created = await saveLineup(t.db, { teamId: team.id, name: 'First', playerIds: ids('Ann', 'Bo') });
    const updated = await saveLineup(t.db, {
      id: created.id,
      teamId: team.id,
      name: '  Second  line ',
      playerIds: ids('Bo', 'Cy', 'Di'),
    });
    expect(updated).toMatchObject({
      id: created.id,
      teamId: team.id,
      name: 'Second line',
      sortOrder: created.sortOrder,
      createdAt: created.createdAt,
    });
    expect(updated.updatedAt).toBeGreaterThan(created.updatedAt);
    expect(sorted(updated.playerIds)).toEqual(sorted(ids('Bo', 'Cy', 'Di')));
    expect(canonical((await getLineup(t.db, created.id))!)).toEqual(canonical(updated));
    expect(await memberRows(created.id)).toEqual(sorted(ids('Bo', 'Cy', 'Di')));
    expect(await rowCount('lineups')).toBe(1);
  });

  it('can empty a lineup', async () => {
    const created = await saveLineup(t.db, { teamId: team.id, name: 'First', playerIds: ids('Ann', 'Bo') });
    const updated = await saveLineup(t.db, { id: created.id, teamId: team.id, name: 'First', playerIds: [] });
    expect(updated.playerIds).toEqual([]);
    expect(await memberRows(created.id)).toEqual([]);
  });

  it('applies the same de-duplication and roster rules as creating', async () => {
    const created = await saveLineup(t.db, { teamId: team.id, name: 'First', playerIds: ids('Ann') });
    const updated = await saveLineup(t.db, {
      id: created.id,
      teamId: team.id,
      name: 'First',
      playerIds: [id('Cy'), stranger.id, id('Cy'), 'nobody'],
    });
    expect(updated.playerIds).toEqual(ids('Cy'));
    expect(await memberRows(created.id)).toEqual(ids('Cy'));
  });

  it('refuses a lineup that no longer exists, without creating one', async () => {
    await expect(saveLineup(t.db, { id: 'gone', teamId: team.id, name: 'Ghost', playerIds: ids('Ann') })).rejects.toThrow(
      /no longer exists/
    );
    expect(await rowCount('lineups')).toBe(0);
    expect(await rowCount('lineup_players')).toBe(0);
  });

  it('a rejected update leaves the old name and members exactly as they were', async () => {
    const created = await saveLineup(t.db, { teamId: team.id, name: 'Keep me', playerIds: ids('Ann', 'Bo') });
    await expect(saveLineup(t.db, { id: created.id, teamId: team.id, name: '   ', playerIds: ids('Cy') })).rejects.toThrow(
      /name/
    );
    expect(canonical((await getLineup(t.db, created.id))!)).toEqual(canonical(created));
    expect(await memberRows(created.id)).toEqual(sorted(ids('Ann', 'Bo')));
  });

  it('cannot be tricked into holding players of another team by passing the wrong team', async () => {
    const created = await saveLineup(t.db, { teamId: team.id, name: 'Ours', playerIds: ids('Ann', 'Bo') });
    const updated = await saveLineup(t.db, {
      id: created.id,
      teamId: other.id,
      name: 'Ours',
      playerIds: [stranger.id, id('Cy')],
    });
    // The lineup still belongs to its own team and only holds that team's players.
    expect(updated.teamId).toBe(team.id);
    expect(updated.playerIds).toEqual(ids('Cy'));
    expect(await memberRows(created.id)).toEqual(ids('Cy'));
    expect((await listLineups(t.db, team.id)).map((l) => l.id)).toEqual([created.id]);
    expect(await listLineups(t.db, other.id)).toEqual([]);
    const row = await t.driver.getFirstAsync<{ team_id: string }>('SELECT team_id FROM lineups WHERE id = ?', [created.id]);
    expect(row!.team_id).toBe(team.id);
    // every member of every lineup is on the lineup's own team
    const strays = await t.driver.getAllAsync(
      `SELECT lp.* FROM lineup_players lp JOIN lineups l ON l.id = lp.lineup_id JOIN players p ON p.id = lp.player_id
        WHERE p.team_id <> l.team_id`,
      []
    );
    expect(strays).toEqual([]);
  });

  it('touches only the lineup it was asked to change', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: ids('Ann', 'Cy') });
    await saveLineup(t.db, { id: a.id, teamId: team.id, name: 'A2', playerIds: ids('Di') });
    expect(canonical((await getLineup(t.db, b.id))!)).toEqual(canonical(b));
  });
});

describe('getLineup', () => {
  it('returns null for a lineup that does not exist', async () => {
    expect(await getLineup(t.db, 'missing')).toBeNull();
    expect(await getLineup(t.db, '')).toBeNull();
    await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: [] });
    expect(await getLineup(t.db, "' OR '1'='1")).toBeNull();
  });

  it('returns the right lineup among several, with only its own members', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: ids('Cy') });
    const o = await saveLineup(t.db, { teamId: other.id, name: 'O', playerIds: [stranger.id] });
    expect(canonical((await getLineup(t.db, a.id))!)).toEqual(canonical(a));
    expect(canonical((await getLineup(t.db, b.id))!)).toEqual(canonical(b));
    expect(canonical((await getLineup(t.db, o.id))!)).toEqual(canonical(o));
  });
});

describe('deleting a lineup', () => {
  it('removes the lineup and its memberships but not the players', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: ids('Ann') });
    await deleteLineup(t.db, a.id);
    expect(await getLineup(t.db, a.id)).toBeNull();
    expect((await listLineups(t.db, team.id)).map((l) => l.id)).toEqual([b.id]);
    expect(await memberRows(a.id)).toEqual([]);
    expect(await rowCount('lineup_players')).toBe(1);
    expect(await rowCount('players')).toBe(5);
  });

  it('is a harmless no-op for a lineup that does not exist', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann') });
    await expect(deleteLineup(t.db, 'missing')).resolves.toBeUndefined();
    await expect(deleteLineup(t.db, '%')).resolves.toBeUndefined();
    expect(canonical((await getLineup(t.db, a.id))!)).toEqual(canonical(a));
  });

  it('goes away with its team', async () => {
    const mine = await saveLineup(t.db, { teamId: team.id, name: 'Mine', playerIds: ids('Ann') });
    const theirs = await saveLineup(t.db, { teamId: other.id, name: 'Theirs', playerIds: [stranger.id] });
    await deleteTeam(t.db, team.id);
    expect(await getLineup(t.db, mine.id)).toBeNull();
    expect(await listLineups(t.db, team.id)).toEqual([]);
    expect(canonical((await getLineup(t.db, theirs.id))!)).toEqual(canonical(theirs));
    expect(await rowCount('lineup_players')).toBe(1);
  });
});

describe('roster changes', () => {
  it('a deleted player drops out of every lineup; the lineups stay', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const b = await saveLineup(t.db, { teamId: team.id, name: 'B', playerIds: ids('Ann') });
    expect(await removePlayer(t.db, id('Ann'))).toBe('deleted');
    expect((await getLineup(t.db, a.id))!.playerIds).toEqual(ids('Bo'));
    expect((await getLineup(t.db, b.id))!.playerIds).toEqual([]);
    expect((await listLineups(t.db, team.id)).map((l) => l.name)).toEqual(['A', 'B']);
    expect(await rowCount('lineup_players')).toBe(1);
  });

  it('an archived player drops out of every lineup for good', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const game = await createGame(t.db, { teamId: team.id, opponent: 'Rivals', gameDate: '2026-01-10' });
    await recordPlay(t.db, game.id, ids('Ann', 'Bo'));
    await finishGame(t.db, game.id);
    expect(await removePlayer(t.db, id('Ann'))).toBe('archived');

    expect((await getLineup(t.db, lineup.id))!.playerIds).toEqual(ids('Bo'));
    expect(await memberRows(lineup.id)).toEqual(ids('Bo'));
    // re-saving with the archived player's id does not sneak them back in
    const resaved = await saveLineup(t.db, { id: lineup.id, teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    expect(resaved.playerIds).toEqual(ids('Bo'));
    // the lineups offered on game day agree
    const live = await createGame(t.db, { teamId: team.id, opponent: 'Next', gameDate: '2026-01-17' });
    expect((await getGameDetail(t.db, live.id))!.lineups.map((l) => l.playerIds)).toEqual([ids('Bo')]);
  });

  it('never lists a member who is archived, even if a stale row exists', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    // e.g. restored from an old backup: the membership row is there but the player is archived
    await t.driver.runAsync('UPDATE players SET archived_at = 123 WHERE id = ?', [id('Ann')]);
    expect((await getLineup(t.db, lineup.id))!.playerIds).toEqual(ids('Bo'));
    expect((await listLineups(t.db, team.id))[0].playerIds).toEqual(ids('Bo'));
  });

  it('renaming a member changes nothing about the lineup', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    await updatePlayer(t.db, id('Ann'), { name: 'Annabel', number: '11' });
    expect(canonical((await getLineup(t.db, lineup.id))!)).toEqual(canonical(lineup));
  });

  it('clearing the roster empties the lineups without deleting them', async () => {
    const a = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann', 'Bo') });
    const theirs = await saveLineup(t.db, { teamId: other.id, name: 'Theirs', playerIds: [stranger.id] });
    await clearRoster(t.db, team.id);
    expect((await listLineups(t.db, team.id)).map((l) => [l.id, l.playerIds])).toEqual([[a.id, []]]);
    expect((await getLineup(t.db, theirs.id))!.playerIds).toEqual([stranger.id]);
  });

  it('a new player with a recycled jersey number is not put into old lineups', async () => {
    const lineup = await saveLineup(t.db, { teamId: team.id, name: 'A', playerIds: ids('Ann') });
    await removePlayer(t.db, id('Ann'));
    await addPlayer(t.db, team.id, { name: 'Ann', number: '1' });
    expect((await getLineup(t.db, lineup.id))!.playerIds).toEqual([]);
  });
});
