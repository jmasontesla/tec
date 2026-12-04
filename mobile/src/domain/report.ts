/**
 * Turns a finished (or in-progress) game into something a coach can hand to
 * the league: a plain-text summary for a message, and a printable HTML sheet
 * that becomes a PDF.
 */
import { APP_NAME } from '@/constants/app';
import { formatGameDate } from '@/lib/dates';

import { byNumber, capitalize, formatCount, gameTotals, progressFor, shortPeriodLabel } from './stats';
import type { GameDetail, GamePlayer } from './types';

export interface ReportRow {
  playerId: string;
  number: string;
  name: string;
  /** Recorded count per period column, in the same order as `periods`. */
  perPeriod: number[];
  adjustment: number;
  total: number;
  remaining: number;
  status: 'met' | 'short' | 'absent' | 'exempt';
  statusLabel: string;
  note: string;
}

export interface GameReport {
  title: string;
  dateLabel: string;
  sportUnitPlural: string;
  minPlays: number;
  totalPlays: number;
  /** Period numbers that have a column: 1..N. */
  periods: number[];
  periodLabels: string[];
  rows: ReportRow[];
  eligible: number;
  met: number;
  short: number;
  absent: number;
  exempt: number;
  allMet: boolean;
  isFinal: boolean;
  headline: string;
  notes: string;
}

function rowFor(p: GamePlayer, detail: GameDetail, periods: number[]): ReportRow {
  const { game } = detail;
  const progress = progressFor(p, game.minPlays);
  const counts = detail.byPeriod[p.playerId] ?? {};
  let status: ReportRow['status'];
  let statusLabel: string;
  if (p.status === 'absent') {
    status = 'absent';
    statusLabel = 'Absent';
  } else if (p.status === 'exempt') {
    status = 'exempt';
    statusLabel = 'Excused';
  } else if (progress.standing === 'met') {
    status = 'met';
    statusLabel = 'Met';
  } else {
    status = 'short';
    statusLabel = `Short by ${progress.remaining}`;
  }
  return {
    playerId: p.playerId,
    number: p.number,
    name: p.name,
    perPeriod: periods.map((period) => counts[period] ?? 0),
    adjustment: p.adjustment,
    total: progress.total,
    remaining: progress.remaining,
    status,
    statusLabel,
    note: p.statusNote,
  };
}

/** Collect everything the report shows, in display order (by jersey number). */
export function buildGameReport(detail: GameDetail): GameReport {
  const { game, team } = detail;
  const totals = gameTotals(detail.players, game.minPlays);

  let lastPeriod = Math.max(game.periodCount, game.currentPeriod);
  for (const counts of Object.values(detail.byPeriod)) {
    for (const period of Object.keys(counts)) lastPeriod = Math.max(lastPeriod, Number(period));
  }
  const periods = Array.from({ length: lastPeriod }, (_, i) => i + 1);

  const rows = [...detail.players].sort(byNumber).map((p) => rowFor(p, detail, periods));
  const opponent = game.opponent.trim();
  const title = opponent ? `${team.name} vs ${opponent}` : team.name;

  let headline: string;
  if (totals.eligible === 0) headline = 'No players were counted in this game.';
  else if (totals.allMet) {
    headline = `All ${totals.eligible} players met the minimum of ${formatCount(game.minPlays, game.unitSingular, game.unitPlural)}.`;
  } else {
    headline = `${totals.met} of ${totals.eligible} players met the minimum of ${formatCount(
      game.minPlays,
      game.unitSingular,
      game.unitPlural
    )}. ${totals.short} ${totals.short === 1 ? 'is' : 'are'} short.`;
  }

  return {
    title,
    dateLabel: formatGameDate(game.gameDate),
    sportUnitPlural: game.unitPlural,
    minPlays: game.minPlays,
    totalPlays: detail.totalPlays,
    periods,
    periodLabels: periods.map((p) => shortPeriodLabel(game.periodName, p, game.periodCount)),
    rows,
    eligible: totals.eligible,
    met: totals.met,
    short: totals.short,
    absent: totals.absent,
    exempt: totals.exempt,
    allMet: totals.allMet,
    isFinal: game.status === 'final',
    headline,
    notes: game.notes.trim(),
  };
}

function playerLabel(row: Pick<ReportRow, 'number' | 'name'>): string {
  return row.number ? `#${row.number} ${row.name}` : row.name;
}

/** A short plain-text summary that reads well in a text message or email. */
export function reportText(detail: GameDetail): string {
  const r = buildGameReport(detail);
  const { game } = detail;
  const lines: string[] = [];
  lines.push(`${r.title} - ${r.dateLabel}`);
  lines.push(
    `Minimum: ${formatCount(r.minPlays, game.unitSingular, game.unitPlural)} | ${capitalize(game.unitPlural)} counted: ${r.totalPlays}${
      r.isFinal ? '' : ' (game in progress)'
    }`
  );
  lines.push(r.headline);

  const short = r.rows.filter((row) => row.status === 'short').sort((a, b) => b.remaining - a.remaining);
  const met = r.rows.filter((row) => row.status === 'met');
  const out = r.rows.filter((row) => row.status === 'absent' || row.status === 'exempt');

  if (short.length) {
    lines.push('', 'BELOW THE MINIMUM');
    for (const row of short) lines.push(`${playerLabel(row)}: ${row.total} of ${r.minPlays} (${row.statusLabel.toLowerCase()})`);
  }
  if (met.length) {
    lines.push('', 'MET THE MINIMUM');
    for (const row of met) lines.push(`${playerLabel(row)}: ${row.total}`);
  }
  if (out.length) {
    lines.push('', 'NOT COUNTED');
    for (const row of out) {
      const reason = row.note ? ` (${row.note})` : '';
      const played = row.total > 0 ? `, played ${row.total}` : '';
      lines.push(`${playerLabel(row)}: ${row.statusLabel.toLowerCase()}${reason}${played}`);
    }
  }
  if (r.notes) lines.push('', `Notes: ${r.notes}`);
  lines.push('', `Tracked with ${APP_NAME}`);
  return lines.join('\n');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A printable one-page sheet (letter / A4) with a signature block. */
export function reportHtml(detail: GameDetail): string {
  const r = buildGameReport(detail);
  const { game, team } = detail;
  const e = escapeHtml;
  const accent = /^#[0-9a-fA-F]{6}$/.test(team.color) ? team.color : '#1F6FEB';
  const showAdjust = r.rows.some((row) => row.adjustment !== 0);
  const showPeriods = r.periods.length > 1 && r.periods.length <= 12;

  const head = [
    '<th class="num">#</th>',
    '<th class="left">Player</th>',
    ...(showPeriods ? r.periodLabels.map((label) => `<th>${e(label)}</th>`) : []),
    ...(showAdjust ? ['<th>Adj.</th>'] : []),
    '<th>Total</th>',
    '<th class="left">Result</th>',
  ].join('');

  const body = r.rows
    .map((row) => {
      const cells = [
        `<td class="num">${e(row.number)}</td>`,
        `<td class="left name">${e(row.name)}</td>`,
        ...(showPeriods ? row.perPeriod.map((n) => `<td>${n || ''}</td>`) : []),
        ...(showAdjust ? [`<td>${row.adjustment > 0 ? `+${row.adjustment}` : row.adjustment || ''}</td>`] : []),
        `<td class="total">${row.status === 'absent' ? '' : row.total}</td>`,
        `<td class="left result ${row.status}">${e(row.statusLabel)}${row.note ? ` <span class="note">(${e(row.note)})</span>` : ''}</td>`,
      ];
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('\n');

  const facts = [
    `Minimum: <b>${e(formatCount(r.minPlays, game.unitSingular, game.unitPlural))}</b>`,
    `${e(capitalize(game.unitPlural))} counted: <b>${r.totalPlays}</b>`,
    `Players counted: <b>${r.eligible}</b>`,
    ...(r.absent ? [`Absent: <b>${r.absent}</b>`] : []),
    ...(r.exempt ? [`Excused: <b>${r.exempt}</b>`] : []),
  ].join(' &nbsp;&middot;&nbsp; ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${e(r.title)} - ${e(r.dateLabel)}</title>
<style>
  @page { margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, 'Helvetica Neue', Helvetica, Roboto, Arial, sans-serif; color: #111827; margin: 0; font-size: 11pt; }
  .bar { height: 6px; background: ${accent}; border-radius: 3px; margin-bottom: 10px; }
  h1 { font-size: 18pt; margin: 0 0 2px; }
  .sub { color: #4B5563; margin: 0 0 10px; }
  .headline { font-size: 12pt; font-weight: 600; padding: 8px 10px; border-radius: 6px; margin: 0 0 6px; }
  .headline.ok { background: #E7F6EC; color: #14532D; }
  .headline.warn { background: #FEF3C7; color: #78350F; }
  .facts { color: #374151; margin: 0 0 12px; font-size: 10pt; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #E5E7EB; padding: 5px 6px; text-align: center; }
  th { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.04em; color: #4B5563; border-bottom: 2px solid #9CA3AF; }
  tr { page-break-inside: avoid; }
  .left { text-align: left; }
  .num { width: 34px; font-weight: 700; }
  .name { font-weight: 500; }
  .total { font-weight: 700; }
  .result.met { color: #166534; font-weight: 600; }
  .result.short { color: #B91C1C; font-weight: 700; }
  .result.absent, .result.exempt { color: #6B7280; }
  .note { font-weight: 400; color: #6B7280; }
  .notes { margin-top: 12px; font-size: 10pt; white-space: pre-wrap; }
  .sign { display: flex; gap: 24px; margin-top: 30px; page-break-inside: avoid; }
  .sign div { flex: 1; border-top: 1px solid #111827; padding-top: 4px; font-size: 9pt; color: #4B5563; }
  .foot { margin-top: 16px; font-size: 8pt; color: #9CA3AF; }
</style>
</head>
<body>
  <div class="bar"></div>
  <h1>${e(r.title)}</h1>
  <p class="sub">${e(r.dateLabel)}${r.isFinal ? '' : ' &nbsp;&middot;&nbsp; Game in progress'}</p>
  <p class="headline ${r.allMet || r.eligible === 0 ? 'ok' : 'warn'}">${e(r.headline)}</p>
  <p class="facts">${facts}</p>
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>
${body}
    </tbody>
  </table>
  ${r.notes ? `<p class="notes"><b>Notes:</b> ${e(r.notes)}</p>` : ''}
  <div class="sign">
    <div>Coach signature</div>
    <div>Opposing coach / league official</div>
  </div>
  <p class="foot">Tracked with ${e(APP_NAME)}</p>
</body>
</html>`;
}

/** File name (without extension) for an exported report. */
export function reportFileName(detail: GameDetail): string {
  const opponent = detail.game.opponent.trim();
  return [detail.team.name, opponent ? `vs ${opponent}` : '', detail.game.gameDate].filter(Boolean).join(' ');
}
