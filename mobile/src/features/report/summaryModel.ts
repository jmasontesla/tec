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
  if (report.allMet) {
    return {
      tone: 'success',
      icon: 'checkmark-circle',
      title:
        report.eligible === 1
          ? `The 1 player counted ${report.isFinal ? 'met' : 'has met'} the minimum`
          : `All ${report.eligible} players ${report.isFinal ? 'met' : 'have met'} the minimum`,
      detail:
        report.minPlays <= 0
          ? 'No minimum was set for this game.'
          : report.eligible === 1
            ? `They got at least ${minimum}.`
            : `Every player got at least ${minimum}.`,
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
  return {
    tone: 'warning',
    icon: 'time-outline',
    title: `${report.met} of ${people(report.eligible)} ${report.met === 1 ? 'has' : 'have'} met the minimum`,
    detail: `${shortPeople} still ${report.short === 1 ? 'needs' : 'need'} more ${units.unitPlural}`,
  };
}

/** "+2" / "-1" */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/**
 * Where a player's count came from, e.g. "Q1 3 · Q2 2 · correction +1".
 * Segments the player did not play in are left out. Returns '' when there is
 * nothing worth adding to the total (one-segment games, or nothing counted).
 */
export function breakdownLine(report: GameReport, row: ReportRow): string {
  const parts: string[] = [];
  if (report.periods.length > 1) {
    row.perPeriod.forEach((count, index) => {
      if (count <= 0) return;
      const label = report.periodLabels[index] ?? String(index + 1);
      // "Inn 1 1" is hard to read, so labels that contain a space get a colon: "Inn 1: 1".
      parts.push(/\s/.test(label) ? `${label}: ${count}` : `${label} ${count}`);
    });
  }
  if (row.adjustment !== 0) parts.push(`${parts.length ? 'correction' : 'Includes a correction of'} ${signed(row.adjustment)}`);
  return parts.join(' · ');
}

/** The lines under a player's name in the summary lists. */
export function rowSubtitle(report: GameReport, row: ReportRow, units: UnitWords): string {
  const total = formatCount(row.total, units.unitSingular, units.unitPlural);
  const breakdown = breakdownLine(report, row);
  if (row.status === 'short') {
    const lines = [`${row.total} of ${formatCount(report.minPlays, units.unitSingular, units.unitPlural)}`];
    if (breakdown) lines.push(breakdown);
    return lines.join('\n');
  }
  if (row.status === 'met') {
    return breakdown ? `${total}\n${breakdown}` : total;
  }
  // Absent / excused: the reason first, then anything they did play.
  const reason =
    row.note || (row.status === 'absent' ? 'Not at the game' : 'Excused from the minimum for this game');
  return row.total > 0 ? `${reason}\nWas in for ${total}` : reason;
}

/** The label of the pill at the right of a player's row. */
export function rowBadge(row: ReportRow): { label: string; tone: Tone; icon?: IconName } {
  if (row.status === 'short') return { label: `Short ${row.remaining}`, tone: 'danger' };
  if (row.status === 'met') return { label: 'Met', tone: 'success', icon: 'checkmark-circle' };
  return { label: row.statusLabel, tone: 'neutral' };
}

/** One sentence describing a player's result, for the detail sheet. */
export function resultSentence(report: GameReport, row: ReportRow, units: UnitWords): string {
  const minimum = formatCount(report.minPlays, units.unitSingular, units.unitPlural);
  switch (row.status) {
    case 'met':
      return report.minPlays > 0 ? `Met the minimum of ${minimum}.` : 'No minimum was set for this game.';
    case 'short':
      return `${formatCount(row.remaining, units.unitSingular, units.unitPlural)} short of the minimum of ${minimum}.`;
    case 'absent':
      return 'Absent, so not counted toward the minimum.';
    default:
      return 'Excused, so not counted toward the minimum.';
  }
}

/** Plain words for a manual correction: "The coach added 2 plays by hand." */
export function correctionSentence(row: ReportRow, units: UnitWords): string {
  if (row.adjustment === 0) return '';
  const amount = formatCount(Math.abs(row.adjustment), units.unitSingular, units.unitPlural);
  return row.adjustment > 0 ? `${amount} added by hand as a correction.` : `${amount} taken off by hand as a correction.`;
}
