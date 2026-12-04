/**
 * The words on the home screen that are built from data. Kept apart from the
 * components so they can be tested without rendering anything.
 */
import { getSportPreset } from '@/domain/sports';
import { formatCount } from '@/domain/stats';
import type { GameSummary, TeamSummary } from '@/domain/types';

type TeamFacts = Pick<TeamSummary, 'name' | 'sportKey' | 'playerCount' | 'minPlays' | 'unitSingular' | 'unitPlural'>;

function playersText(count: number): string {
  return count === 0 ? 'no players yet' : formatCount(count, 'player', 'players');
}

/** "🏈 Tackle football · 16 players · min 8 plays" - the second line of a team row. */
export function teamSubtitle(team: TeamFacts): string {
  const sport = getSportPreset(team.sportKey);
  const minimum =
    team.minPlays > 0 ? `min ${formatCount(team.minPlays, team.unitSingular, team.unitPlural)}` : 'no minimum';
  return `${sport.emoji} ${sport.name} · ${playersText(team.playerCount)} · ${minimum}`;
}

/** The same facts worded for a screen reader: no emoji, nothing abbreviated. */
export function teamSpokenLabel(team: TeamFacts): string {
  const sport = getSportPreset(team.sportKey);
  const minimum =
    team.minPlays > 0
      ? `minimum ${formatCount(team.minPlays, team.unitSingular, team.unitPlural)}`
      : 'no minimum set';
  return `${team.name}, ${sport.name}, ${playersText(team.playerCount)}, ${minimum}`;
}

type LiveGameFacts = Pick<
  GameSummary,
  'teamName' | 'opponent' | 'totalPlays' | 'unitSingular' | 'unitPlural' | 'metCount' | 'eligibleCount'
>;

/** "Tigers vs Bears · 23 plays · 9/14 met" - the line under "Game in progress". */
export function liveGameMessage(game: LiveGameFacts): string {
  const opponent = game.opponent.trim();
  const parts = [
    opponent ? `${game.teamName} vs ${opponent}` : game.teamName,
    formatCount(game.totalPlays, game.unitSingular, game.unitPlural),
  ];
  // With nobody expected to reach the minimum, "0/0 met" would only confuse.
  if (game.eligibleCount > 0) parts.push(`${game.metCount}/${game.eligibleCount} met`);
  return parts.join(' · ');
}
