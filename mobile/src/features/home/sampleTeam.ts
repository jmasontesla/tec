/**
 * A ready-made team so a new coach can try the app before typing in a roster:
 * 16 players, two saved lineups, and one finished game with a report to look at.
 */
import type { AppDatabase } from '@/db/database';
import { createGame, finishGame, recordPlay, setPeriod, setPlayerStatus } from '@/db/repos/games';
import { saveLineup } from '@/db/repos/lineups';
import { addPlayers } from '@/db/repos/players';
import { createTeam, deleteTeam } from '@/db/repos/teams';
import { TEAM_COLORS } from '@/constants/theme';
import { getSportPreset } from '@/domain/sports';
import type { ID, Team } from '@/domain/types';
import { shiftISODate, todayISO } from '@/lib/dates';

export const SAMPLE_TEAM_NAME = 'Sample Tigers';

/** Invented names - any resemblance to real players is coincidental. */
const SAMPLE_PLAYERS: readonly { number: string; name: string }[] = [
  { number: '2', name: 'Avery Brooks' },
  { number: '5', name: 'Mateo Alvarez' },
  { number: '7', name: 'Jordan Lee' },
  { number: '10', name: 'Sam Carter' },
  { number: '12', name: 'Riley Nguyen' },
  { number: '15', name: 'Chris Okafor' },
  { number: '21', name: 'Dakota Reyes' },
  { number: '24', name: 'Eli Thompson' },
  { number: '33', name: 'Noah Patel' },
  { number: '42', name: 'Jamie Sullivan' },
  { number: '50', name: 'Owen Fischer' },
  { number: '55', name: "Kai O'Connor" },
  { number: '63', name: 'Luca Romano' },
  { number: '71', name: 'Peyton Wright' },
  { number: '80', name: 'Micah Johnson' },
  { number: '88', name: 'Taylor Kim' },
];

export interface SampleTeamResult {
  team: Team;
  /** The finished sample game. */
  gameId: ID;
}

/** Create the sample team. Each call makes a separate copy. */
export async function createSampleTeam(db: AppDatabase): Promise<SampleTeamResult> {
  const preset = getSportPreset('football');
  const team = await createTeam(db, {
    name: SAMPLE_TEAM_NAME,
    sportKey: preset.key,
    color: TEAM_COLORS[3],
    unitSingular: preset.unitSingular,
    unitPlural: preset.unitPlural,
    minPlays: 8,
    fieldSize: preset.fieldSize,
    periodName: preset.periodName,
    periodCount: preset.periodCount,
  });
  try {
    return { team, gameId: await fillSampleTeam(db, team.id) };
  } catch (error) {
    // Do not leave a half-built team in the list. If even the clean-up fails, the first error is the one to report.
    await deleteTeam(db, team.id).catch(() => undefined);
    throw error;
  }
}

/** Roster, two lineups and one finished game. Returns the game's id. */
async function fillSampleTeam(db: AppDatabase, teamId: ID): Promise<ID> {
  const players = await addPlayers(db, teamId, SAMPLE_PLAYERS);
  const ids = players.map((p) => p.id);

  const offense = ids.slice(0, 11);
  const defense = ids.slice(5, 16);
  await saveLineup(db, { teamId, name: 'Offense', playerIds: offense });
  await saveLineup(db, { teamId, name: 'Defense', playerIds: defense });

  // A finished game from yesterday: one player absent, one excused, and the three
  // defense-only players left two plays short of the minimum.
  const absent = ids[15];
  const excused = ids[13];
  const game = await createGame(db, {
    teamId,
    opponent: 'Sample Bears',
    gameDate: shiftISODate(todayISO(), -1),
    absentPlayerIds: [absent],
    notes: 'This is a made-up game so you can see what a report looks like.',
  });
  await setPlayerStatus(db, game.id, excused, 'exempt', 'Sore ankle');
  const available = (group: readonly ID[]) => group.filter((id) => id !== absent && id !== excused);
  for (let quarter = 1; quarter <= 4; quarter++) {
    if (quarter > 1) await setPeriod(db, game.id, quarter);
    // Five offensive plays every quarter ...
    for (let play = 0; play < 5; play++) await recordPlay(db, game.id, available(offense));
    // ... but the defense only gets three plays in the second and fourth quarters.
    if (quarter % 2 === 0) {
      for (let play = 0; play < 3; play++) await recordPlay(db, game.id, available(defense));
    }
  }
  await finishGame(db, game.id);
  return game.id;
}
