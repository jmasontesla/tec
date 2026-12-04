/**
 * Small roster helpers shared by the team screens. Pure functions - no React in here.
 */
import { compareJersey } from '@/domain/stats';
import type { GameSummary, ID } from '@/domain/types';

/** How jersey numbers are compared when looking for doubles: "7a" and "7A" are the same shirt. */
function jerseyKey(number: string): string {
  return number.trim().toUpperCase();
}

/** Jersey numbers worn by more than one of the given players, in jersey order. */
export function sharedNumbers(players: readonly { number: string }[]): string[] {
  const counts = new Map<string, number>();
  for (const player of players) {
    const key = jerseyKey(player.number);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([number]) => number)
    .sort(compareJersey);
}

/** The other players who already wear `number` (never the player being edited). */
export function playersWearing<T extends { id: ID; number: string }>(
  players: readonly T[],
  number: string,
  exceptId?: ID
): T[] {
  const key = jerseyKey(number);
  if (!key) return [];
  return players.filter((p) => p.id !== exceptId && jerseyKey(p.number) === key);
}

/** "Ann", "Ann and Bo", "Ann, Bo and Cy" */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "#12 Sam Carter", or just the name for a player without a number. */
export function playerLabel(player: { number: string; name: string }): string {
  return player.number ? `#${player.number} ${player.name}` : player.name;
}

/** Games in progress first, then the rest in the order given (the database lists newest first). */
export function liveFirst(games: readonly GameSummary[]): GameSummary[] {
  const rank = (game: GameSummary) => (game.status === 'live' ? 0 : 1);
  // Array.prototype.sort is stable, so each group keeps its newest-first order.
  return [...games].sort((a, b) => rank(a) - rank(b));
}

/** Quick names offered for a new lineup, minus the ones the team already uses. */
export function lineupNameIdeas(sportKey: string, takenNames: readonly string[]): string[] {
  const ideas = sportKey.includes('football') ? ['Offense', 'Defense', 'Special teams'] : ['Starters', 'Second group'];
  const taken = new Set(takenNames.map((name) => name.trim().toLowerCase()));
  return ideas.filter((idea) => !taken.has(idea.toLowerCase()));
}

/** How a lineup's size compares with the number of players the field holds. */
export function fieldHint(
  selected: number,
  fieldSize: number | null
): { text: string; tone: 'neutral' | 'success' | 'warning' } | null {
  if (fieldSize == null) return null;
  if (selected === fieldSize) return { text: `Your field holds ${fieldSize}. This lineup fills it.`, tone: 'success' };
  if (selected > fieldSize) {
    return { text: `Your field holds ${fieldSize}. That is ${selected - fieldSize} too many.`, tone: 'warning' };
  }
  return { text: `Your field holds ${fieldSize}. Pick ${fieldSize - selected} more to fill it.`, tone: 'neutral' };
}

/**
 * How long a routine "saved" / "deleted" confirmation stays up. Shorter than
 * the kit's default: it only confirms what the coach just did, and it should
 * be gone again before the next thing is tapped.
 */
export const BRIEF_TOAST_MS = 2200;

/** The message of a failed database call, or a friendly fallback. */
export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; message: string };

/**
 * Run a database write and report failure as a value instead of an exception,
 * so screens can show the message in a toast without try/catch in every handler.
 */
export async function attempt<T>(work: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
