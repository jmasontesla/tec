import { getGameDetail, listGames } from '@/db/repos/games';
import { listLineups } from '@/db/repos/lineups';
import { listPlayers } from '@/db/repos/players';
import { gameTotals, totalFor } from '@/domain/stats';

import { createTestDb } from '../../../../test-utils/nodeSqlite';
import { createSampleTeam, SAMPLE_TEAM_NAME } from '../sampleTeam';

describe('createSampleTeam', () => {
  test('creates a team with players, lineups and a finished game worth looking at', async () => {
    const { db } = await createTestDb();
    const { team, gameId } = await createSampleTeam(db);
    expect(team.name).toBe(SAMPLE_TEAM_NAME);
    expect(team.minPlays).toBe(8);

    const players = await listPlayers(db, team.id);
    expect(players).toHaveLength(16);
    expect(new Set(players.map((p) => p.number)).size).toBe(16);

    const lineups = await listLineups(db, team.id);
    expect(lineups.map((l) => l.name)).toEqual(['Offense', 'Defense']);
    expect(lineups.every((l) => l.playerIds.length === 11)).toBe(true);

    const games = await listGames(db, { teamId: team.id });
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ id: gameId, status: 'final', opponent: 'Sample Bears' });

    const detail = (await getGameDetail(db, gameId))!;
    const totals = gameTotals(detail.players, detail.game.minPlays);
    // A realistic mix: most players made it, a few did not, one absent, one excused.
    expect(totals.absent).toBe(1);
    expect(totals.exempt).toBe(1);
    expect(totals.eligible).toBe(14);
    expect(totals.short).toBe(3);
    expect(totals.met).toBe(11);
    expect(totals.playsOwed).toBe(6);
    expect(detail.totalPlays).toBe(26);
    expect(detail.players.some((p) => p.onField)).toBe(false);
    expect(Math.max(...detail.players.map(totalFor))).toBeLessThanOrEqual(26);
    // Counts are spread over all four quarters.
    const periods = new Set(Object.values(detail.byPeriod).flatMap((c) => Object.keys(c)));
    expect([...periods].sort()).toEqual(['1', '2', '3', '4']);
  });

  test('can be created twice without clashing', async () => {
    const { db } = await createTestDb();
    const a = await createSampleTeam(db);
    const b = await createSampleTeam(db);
    expect(a.team.id).not.toBe(b.team.id);
    expect(await listGames(db)).toHaveLength(2);
  });
});
