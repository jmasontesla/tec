/**
 * Pure functions that turn raw counts into the answers a coach needs:
 * who has met the minimum, who is short, and by how much.
 */
import type { GamePlayer, GamePlayerStatus } from './types';

/** Plays credited to a player: recorded plays plus any manual correction. */
export function totalFor(p: Pick<GamePlayer, 'counted' | 'adjustment'>): number {
  return Math.max(0, p.counted + p.adjustment);
}

export type Standing =
  /** Reached the minimum. */
  | 'met'
  /** Within reach: at least two thirds of the way there. */
  | 'close'
  /** Well short of the minimum. */
  | 'short'
  /** Not counted against the minimum (absent or exempt). */
  | 'excused';

export interface PlayerProgress {
  total: number;
  /** How many more are needed to reach the minimum (0 when met or excused). */
  remaining: number;
  /** 0..1 progress toward the minimum. */
  fraction: number;
  standing: Standing;
}

export function isEligible(status: GamePlayerStatus): boolean {
  return status === 'active';
}

export function progressFor(
  p: Pick<GamePlayer, 'counted' | 'adjustment' | 'status'>,
  minPlays: number
): PlayerProgress {
  const total = totalFor(p);
  if (!isEligible(p.status)) {
    return { total, remaining: 0, fraction: minPlays > 0 ? Math.min(1, total / minPlays) : 1, standing: 'excused' };
  }
  if (minPlays <= 0 || total >= minPlays) {
    return { total, remaining: 0, fraction: 1, standing: 'met' };
  }
  const fraction = total / minPlays;
  return {
    total,
    remaining: minPlays - total,
    fraction,
    standing: fraction >= 2 / 3 ? 'close' : 'short',
  };
}

export interface GameTotals {
  /** Players expected to reach the minimum. */
  eligible: number;
  met: number;
  /** Eligible players still below the minimum. */
  short: number;
  absent: number;
  exempt: number;
  onField: number;
  /** Sum of plays still owed across all short players. */
  playsOwed: number;
  /** True when every eligible player has reached the minimum. */
  allMet: boolean;
}

export function gameTotals(players: readonly GamePlayer[], minPlays: number): GameTotals {
  let eligible = 0;
  let met = 0;
  let absent = 0;
  let exempt = 0;
  let onField = 0;
  let playsOwed = 0;
  for (const p of players) {
    if (p.status === 'absent') {
      absent++;
      continue;
    }
    if (p.onField) onField++;
    if (p.status === 'exempt') {
      exempt++;
      continue;
    }
    eligible++;
    const progress = progressFor(p, minPlays);
    if (progress.standing === 'met') met++;
    else playsOwed += progress.remaining;
  }
  return {
    eligible,
    met,
    short: eligible - met,
    absent,
    exempt,
    onField,
    playsOwed,
    allMet: eligible > 0 && met === eligible,
  };
}

/**
 * Compare two jersey numbers the way a coach expects: numerically when both
 * are numbers ("2" before "10"), with "0" before "00", blanks last.
 */
export function compareJersey(a: string, b: string): number {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return 0;
  if (ta === '') return 1;
  if (tb === '') return -1;
  const na = /^\d+$/.test(ta) ? parseInt(ta, 10) : NaN;
  const nb = /^\d+$/.test(tb) ? parseInt(tb, 10) : NaN;
  const aNum = !Number.isNaN(na);
  const bNum = !Number.isNaN(nb);
  if (aNum && bNum) {
    if (na !== nb) return na - nb;
    // "0" before "00"
    return ta.length - tb.length;
  }
  if (aNum) return -1;
  if (bNum) return 1;
  return ta.localeCompare(tb, undefined, { numeric: true, sensitivity: 'base' });
}

export function compareName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

/** Order players by jersey number, then name. Stable and deterministic. */
export function byNumber<T extends { number: string; name: string }>(a: T, b: T): number {
  return compareJersey(a.number, b.number) || compareName(a.name, b.name);
}

export function byName<T extends { number: string; name: string }>(a: T, b: T): number {
  return compareName(a.name, b.name) || compareJersey(a.number, b.number);
}

export type GameSort = 'number' | 'name' | 'needs';

/**
 * Sort players for the game screen.
 * "needs" puts the players furthest from the minimum first, excused players
 * last, and absent players at the very end.
 */
export function sortGamePlayers(
  players: readonly GamePlayer[],
  sort: GameSort,
  minPlays: number
): GamePlayer[] {
  const list = [...players];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'number') return list.sort(byNumber);
  const rank = (p: GamePlayer) => (p.status === 'active' ? 0 : p.status === 'exempt' ? 1 : 2);
  return list.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const pa = progressFor(a, minPlays);
    const pb = progressFor(b, minPlays);
    if (pa.remaining !== pb.remaining) return pb.remaining - pa.remaining;
    if (pa.total !== pb.total) return pa.total - pb.total;
    return byNumber(a, b);
  });
}

/** "1 play" / "3 plays" */
export function formatCount(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** Capitalise the first letter: "plays" -> "Plays". */
export function capitalize(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Sports whose extra segments are just numbered on ("Inning 8", "Set 4"). */
function numbersOnPastRegulation(periodName: string): boolean {
  const n = periodName.trim().toLowerCase();
  return n.startsWith('inning') || n.startsWith('set') || n.startsWith('game');
}

/**
 * Short label for a segment: "Q3" for Quarter, "Inn 3" for Inning, "H2" for
 * Half, "P2" for Period. Segments past regulation read "OT", "OT2", ...
 * (except for innings / sets, which simply keep counting).
 */
export function shortPeriodLabel(periodName: string, period: number, periodCount?: number): string {
  const n = periodName.trim().toLowerCase();
  if (periodCount != null && period > periodCount && !numbersOnPastRegulation(periodName)) {
    const extra = period - periodCount;
    return extra === 1 ? 'OT' : `OT${extra}`;
  }
  if (n.startsWith('quarter')) return `Q${period}`;
  if (n.startsWith('half')) return `H${period}`;
  if (n.startsWith('inning')) return `Inn ${period}`;
  if (n.startsWith('set')) return `Set ${period}`;
  if (n.startsWith('period')) return `P${period}`;
  // Take a whole character, so that a name starting with an emoji is not cut in half.
  const initial = Array.from(periodName.trim())[0] ?? 'P';
  return `${initial.toUpperCase()}${period}`;
}

/** Full label for a segment: "Quarter 3", "Inning 5", "Overtime", "Overtime 2". */
export function periodLabel(periodName: string, period: number, periodCount?: number): string {
  if (periodCount != null && period > periodCount && !numbersOnPastRegulation(periodName)) {
    const extra = period - periodCount;
    return extra === 1 ? 'Overtime' : `Overtime ${extra}`;
  }
  return `${periodName.trim() || 'Period'} ${period}`;
}

/** How far past regulation the period stepper is allowed to go. */
export const MAX_EXTRA_PERIODS = 6;
