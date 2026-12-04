/**
 * Small pure helpers shared by the game-day components: how players are
 * ordered and filtered, and the words used to describe them. No React in here.
 */
import type { Tone } from '@/constants/theme';
import {
  formatCount,
  progressFor,
  sortGamePlayers,
  type GameSort,
  type PlayerProgress,
  type Standing,
} from '@/domain/stats';
import type { GamePlayer, ID, Lineup } from '@/domain/types';

/** Which players the game screen is showing. */
export type PlayerFilter = 'all' | 'need' | 'field';

/**
 * The order players are shown in: the coach's chosen sort, with absent players
 * always at the end. It depends only on names, numbers, counts and attendance -
 * never on who is checked - so tiles stay put while the coach is tapping.
 */
export function orderPlayers(players: readonly GamePlayer[], sort: GameSort, minPlays: number): GamePlayer[] {
  const sorted = sortGamePlayers(players, sort, minPlays);
  return [...sorted.filter((p) => p.status !== 'absent'), ...sorted.filter((p) => p.status === 'absent')];
}

/** True when the player is expected to reach the minimum and has not yet. */
export function needsPlays(player: GamePlayer, minPlays: number): boolean {
  return player.status === 'active' && progressFor(player, minPlays).remaining > 0;
}

export function matchesFilter(player: GamePlayer, filter: PlayerFilter, minPlays: number): boolean {
  if (filter === 'need') return needsPlays(player, minPlays);
  if (filter === 'field') return player.onField && player.status !== 'absent';
  return true;
}

/** The testID E2E tests use to find a player: `tile-<jersey number>`, or `tile-<name>` without a number. */
export function tileTestId(player: { number: string; name: string }): string {
  return `tile-${player.number.trim() || player.name.trim()}`;
}

/** "Sam Carter" -> "Sam"; used where space is very tight. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** "Sam Carter" -> "Sam C." - enough to tell two Sams apart on a small tile. */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? '';
  const initial = Array.from(words[words.length - 1])[0] ?? '';
  return `${words[0]} ${initial.toUpperCase()}.`;
}

/** "#12 Sam Carter", or just the name for a player without a number. */
export function playerHeading(player: { number: string; name: string }): string {
  const number = player.number.trim();
  const name = player.name.trim() || 'Unnamed player';
  return number ? `#${number} ${name}` : name;
}

/** The colour family that shows how a player stands against the minimum. */
export function standingTone(standing: Standing): Tone {
  switch (standing) {
    case 'met':
      return 'success';
    case 'close':
      return 'warning';
    case 'short':
      return 'danger';
    default:
      return 'neutral';
  }
}

/** "5/8", or just "5" when the game has no minimum. */
export function countText(total: number, minPlays: number): string {
  return minPlays > 0 ? `${total}/${minPlays}` : String(total);
}

/** "5 of 8 plays", or "5 plays" when the game has no minimum. */
export function countWords(total: number, minPlays: number, unitSingular: string, unitPlural: string): string {
  return minPlays > 0
    ? `${total} of ${minPlays} ${minPlays === 1 ? unitSingular : unitPlural}`
    : formatCount(total, unitSingular, unitPlural);
}

/** "needs 3 more" / "met" / "excused" / "absent" - the short verdict shown beside a count. */
export function standingWords(player: Pick<GamePlayer, 'status'>, progress: PlayerProgress): string {
  if (player.status === 'absent') return 'absent';
  if (player.status === 'exempt') return 'excused';
  return progress.remaining > 0 ? `needs ${progress.remaining} more` : 'met';
}

/** What a screen reader says for a player tile or row. */
export function playerSpokenLabel(
  player: Pick<GamePlayer, 'number' | 'name' | 'status' | 'onField'>,
  total: number,
  minPlays: number,
  unitSingular: string,
  unitPlural: string
): string {
  const parts: string[] = [];
  if (player.number.trim()) parts.push(`Number ${player.number.trim()}`);
  parts.push(player.name.trim() || 'Unnamed player');
  parts.push(countWords(total, minPlays, unitSingular, unitPlural));
  if (player.status === 'absent') parts.push('absent');
  else {
    if (player.status === 'exempt') parts.push('excused');
    parts.push(player.onField ? 'on the field' : 'not on the field');
  }
  return parts.join(', ');
}

/** The lineup's players who can actually take the field in this game (in the game and not absent). */
export function lineupAvailableIds(lineup: Lineup, players: readonly GamePlayer[]): ID[] {
  const available = new Set(players.filter((p) => p.status !== 'absent').map((p) => p.playerId));
  return lineup.playerIds.filter((id) => available.has(id));
}

/** True when exactly this lineup (everyone in it who is here, and nobody else) is on the field. */
export function isLineupOnField(lineup: Lineup, players: readonly GamePlayer[]): boolean {
  const wanted = lineupAvailableIds(lineup, players);
  if (wanted.length === 0) return false;
  const onField = players.filter((p) => p.onField && p.status !== 'absent');
  if (onField.length !== wanted.length) return false;
  const ids = new Set(wanted);
  return onField.every((p) => ids.has(p.playerId));
}

/** How many players the "finish anyway?" question names before it says "and N more". */
const SHORT_LIST_LIMIT = 3;

/**
 * The warning shown before finishing a game in which some players are still
 * short, e.g. "3 players are still short of the minimum: #63 Luca (needs 2),
 * #71 Peyton (needs 2), #80 Micah (needs 1)." Returns null when nobody is short.
 */
export function shortPlayersMessage(players: readonly GamePlayer[], minPlays: number): string | null {
  const short = sortGamePlayers(players, 'needs', minPlays).filter((p) => needsPlays(p, minPlays));
  if (short.length === 0) return null;
  const named = short.slice(0, SHORT_LIST_LIMIT).map((p) => {
    const number = p.number.trim();
    const who = number ? `#${number} ${firstName(p.name)}`.trim() : shortName(p.name) || 'Unnamed player';
    return `${who} (needs ${progressFor(p, minPlays).remaining})`;
  });
  const rest = short.length - named.length;
  const list = rest > 0 ? `${named.join(', ')} and ${rest} more` : named.join(', ');
  const lead = short.length === 1 ? '1 player is still short of the minimum' : `${short.length} players are still short of the minimum`;
  return `${lead}: ${list}.`;
}

/** "Q1 3 · Q2 2" (or "Inn 1: 1 · Inn 2: 1") - a player's counted plays for each segment they played in. */
export function periodBreakdown(
  counts: Record<number, number> | undefined,
  label: (period: number) => string
): string {
  if (!counts) return '';
  return Object.keys(counts)
    .map(Number)
    .filter((period) => counts[period] > 0)
    .sort((a, b) => a - b)
    .map((period) => {
      const name = label(period);
      // "Q1 3" reads fine; "Inn 1 1" does not, so labels with a space get a colon: "Inn 1: 1".
      return `${name}${name.includes(' ') ? ':' : ''} ${counts[period]}`;
    })
    .join(' · ');
}
