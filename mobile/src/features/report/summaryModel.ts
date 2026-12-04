/**
 * The wording and grouping used by the on-screen game summary. Pure functions
 * (no React) so that every sentence a coach reads can be unit-tested.
 */
import type { IconName } from '@/components/ui';
import type { Tone } from '@/constants/theme';
import type { GameReport, ReportRow } from '@/domain/report';
import { formatCount } from '@/domain/stats';
import type { CountingRules } from '@/domain/types';

/** The words a game uses for what it counts ("play" / "plays"). */
export type UnitWords = Pick<CountingRules, 'unitSingular' | 'unitPlural'>;

export interface SummaryGroups {
  /** Players below the minimum, the one furthest from it first. */
  short: ReportRow[];
  /** Players who reached the minimum, by jersey number. */
  met: ReportRow[];
  /** Absent and excused players, by jersey number. */
  notCounted: ReportRow[];
}

/** Split the report's rows into the three lists shown on the summary. */
export function groupRows(report: GameReport): SummaryGroups {
  return {
    // Array.prototype.sort is stable, so players who are equally short stay in jersey order.
    short: report.rows.filter((row) => row.status === 'short').sort((a, b) => b.remaining - a.remaining),
    met: report.rows.filter((row) => row.status === 'met'),
    notCounted: report.rows.filter((row) => row.status === 'absent' || row.status === 'exempt'),
  };
}

/** True when the game was played without a minimum (the coach is "just counting"). */
export function hasNoMinimum(report: GameReport): boolean {
  return report.minPlays <= 0;
}

/** Heading of the list of players who are not short: there is nothing to "meet" without a minimum. */
export function metListTitle(report: GameReport): string {
  return hasNoMinimum(report) ? 'Players' : 'Met the minimum';
}

export interface Verdict {
  tone: Tone;
  icon: IconName;
  /** The headline, in large type. */
  title: string;
  /** One supporting line under the headline. */
  detail: string;
}

const people = (n: number) => (n === 1 ? '1 player' : `${n} players`);

/**
 * The verdict at the top of the summary. A finished game gets a plain result;
 * a game that is still being played is worded as "so far", in a softer colour,
 * because the players who are short can still get in.
 */
export function verdictFor(report: GameReport, units: UnitWords): Verdict {
  const minimum = formatCount(report.minPlays, units.unitSingular, units.unitPlural);
  if (report.eligible === 0) {
    return {
      tone: 'neutral',
      icon: 'people-outline',
      title: 'No players were counted',
      detail:
        report.absent + report.exempt > 0
          ? 'Everyone in this game was marked absent or excused.'
          : 'There are no players in this game.',
    };
  }
  if (hasNoMinimum(report)) {
    // "Everyone met the minimum" would be an odd thing to celebrate when there is none.
    return {
      tone: 'primary',
      icon: 'information-circle',
      title: 'No minimum for this game',
      detail: `Each player’s ${units.unitPlural} are listed below.`,
    };
  }
  if (report.allMet) {
    return {
      tone: 'success',
      icon: 'checkmark-circle',
      title:
        report.eligible === 1
          ? `The 1 player counted ${report.isFinal ? 'met' : 'has met'} the minimum`
          : `All ${report.eligible} players ${report.isFinal ? 'met' : 'have met'} the minimum`,
      detail:
        report.eligible === 1
          ? `They ${report.isFinal ? 'got' : 'have'} at least ${minimum}.`
          : `Every player ${report.isFinal ? 'got' : 'has'} at least ${minimum}.`,
    };
  }
  const shortPeople = people(report.short);
  if (report.isFinal) {
    return {
      tone: 'danger',
      icon: 'alert-circle',
      title: `${report.met} of ${people(report.eligible)} met the minimum`,
      detail: `${shortPeople} ${report.short === 1 ? 'is' : 'are'} short`,
    };
  }
  const verb = report.met === 1 || report.eligible === 1 ? 'has' : 'have';
  return {
    tone: 'warning',
    icon: 'time-outline',
    title: `${report.met} of ${people(report.eligible)} ${verb} met the minimum`,
    detail: `${shortPeople} still ${report.short === 1 ? 'needs' : 'need'} more ${units.unitPlural}`,
  };
}

/** "+2" / "-1" */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/** "Inn 1" + "Inn 8" -> "Inn 1–8"; "Q1" + "OT" -> "Q1–OT". */
function labelRange(first: string, last: string): string {
  const a = /^(\S+) (\d+)$/.exec(first);
  const b = /^(\S+) (\d+)$/.exec(last);
  return a && b && a[1] === b[1] ? `${first}–${b[2]}` : `${first}–${last}`;
}

/**
 * Which segments a player's count came from, e.g. "Q1 3 · Q2 2 · OT 1".
 * Segments the player did not play in are left out. Returns '' when there is
 * nothing worth adding to the total (one-segment games, or nothing counted).
 */
export function breakdownLine(report: GameReport, row: ReportRow): string {
  if (report.periods.length <= 1) return '';
  const label = (index: number) => report.periodLabels[index] ?? String(index + 1);
  const parts: string[] = [];

  // Sports that count whole segments (innings, quarters, sets) give at most one per segment.
  // Then the numbers add nothing, and "Inn 1 · Inn 2 · Inn 4" is shorter and easier to read.
  if (row.perPeriod.every((count) => count <= 1)) {
    let index = 0;
    while (index < row.perPeriod.length) {
      if (row.perPeriod[index] <= 0) {
        index += 1;
        continue;
      }
      let end = index;
      while (end + 1 < row.perPeriod.length && row.perPeriod[end + 1] > 0) end += 1;
      // Three or more in a row become a range ("Inn 1–6"), so a full game still fits on a narrow phone.
      if (end - index >= 2) parts.push(labelRange(label(index), label(end)));
      else for (let i = index; i <= end; i++) parts.push(label(i));
      index = end + 1;
    }
    return parts.join(' · ');
  }

  row.perPeriod.forEach((count, index) => {
    if (count <= 0) return;
    // "Inn 1 2" is hard to read, so labels that contain a space get a colon: "Inn 1: 2".
    parts.push(/\s/.test(label(index)) ? `${label(index)}: ${count}` : `${label(index)} ${count}`);
  });
  return parts.join(' · ');
}

/**
 * The lines under a player's name in the summary lists.
 *
 * The list row shows three lines at most, so what matters goes first: the
 * count, then a manual correction (on the same line, so it can never be cut
 * off), and last the segment-by-segment breakdown, which is also in the
 * player's detail sheet.
 */
export function rowSubtitle(report: GameReport, row: ReportRow, units: UnitWords): string {
  const total = formatCount(row.total, units.unitSingular, units.unitPlural);
  if (row.status === 'absent' || row.status === 'exempt') {
    // The reason first (with the status, which a screen reader would otherwise not hear:
    // it is only in the pill at the end of the row), then anything they did play.
    const played = row.total > 0;
    const reason = row.note
      ? `${row.statusLabel}: ${row.note}`
      : row.status === 'exempt'
        ? 'Excused from the minimum for this game'
        : // "Not at the game" would contradict the next line for someone who left after playing.
          played
          ? 'Marked absent'
          : 'Not at the game';
    return played ? `${reason}\nWas in for ${total}` : reason;
  }
  const count =
    row.status === 'short' ? `${row.total} of ${formatCount(report.minPlays, units.unitSingular, units.unitPlural)}` : total;
  // In brackets, and kept together by a no-break space, so that it reads well when a narrow phone
  // wraps it onto its own line.
  const first = row.adjustment !== 0 ? `${count} (correction\u00A0${signed(row.adjustment)})` : count;
  const breakdown = breakdownLine(report, row);
  return breakdown ? `${first}\n${breakdown}` : first;
}

/**
 * The pill at the right of a player's row, or null when there is nothing to
 * say (a game without a minimum has nobody who "met" it).
 */
export function rowBadge(report: GameReport, row: ReportRow): { label: string; tone: Tone; icon?: IconName } | null {
  if (row.status === 'short') return { label: `Short ${row.remaining}`, tone: 'danger' };
  if (row.status === 'met') return hasNoMinimum(report) ? null : { label: 'Met', tone: 'success', icon: 'checkmark-circle' };
  return { label: row.statusLabel, tone: 'neutral' };
}

/** One sentence describing a player's result, for the detail sheet. */
export function resultSentence(report: GameReport, row: ReportRow, units: UnitWords): string {
  const minimum = formatCount(report.minPlays, units.unitSingular, units.unitPlural);
  switch (row.status) {
    case 'met':
      return hasNoMinimum(report) ? 'No minimum was set for this game.' : `Met the minimum of ${minimum}.`;
    case 'short':
      return `${formatCount(row.remaining, units.unitSingular, units.unitPlural)} short of the minimum of ${minimum}.`;
    case 'absent':
      return 'Absent, so not counted toward the minimum.';
    default:
      return 'Excused, so not counted toward the minimum.';
  }
}

/** Plain words for a manual correction: "2 plays added by hand as a correction." */
export function correctionSentence(row: ReportRow, units: UnitWords): string {
  if (row.adjustment === 0) return '';
  const amount = formatCount(Math.abs(row.adjustment), units.unitSingular, units.unitPlural);
  return row.adjustment > 0 ? `${amount} added by hand as a correction.` : `${amount} taken off by hand as a correction.`;
}
