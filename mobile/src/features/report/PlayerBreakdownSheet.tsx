import { StyleSheet, View } from 'react-native';

import { AppText, Badge, Divider, Sheet } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { GameReport, ReportRow } from '@/domain/report';
import { periodLabel } from '@/domain/stats';
import type { Game } from '@/domain/types';

import { correctionSentence, resultSentence, rowBadge, signed } from './summaryModel';

interface Props {
  visible: boolean;
  /**
   * The player to show. Kept separate from `visible` so the caller can leave the
   * player in place while the sheet fades out (otherwise it would empty first).
   */
  row: ReportRow | null;
  report: GameReport;
  game: Game;
  onClose: () => void;
}

/** A small panel showing where one player's count came from, segment by segment. */
export function PlayerBreakdownSheet({ visible, row, report, game, onClose }: Props) {
  return (
    <Sheet
      visible={visible && row !== null}
      onClose={onClose}
      title={row ? (row.number ? `#${row.number} ${row.name}` : row.name || 'Unnamed player') : undefined}
      subtitle={row ? resultSentence(report, row, game) : undefined}
      testID="summary-player-sheet">
      {row ? <Breakdown row={row} report={report} game={game} /> : null}
    </Sheet>
  );
}

function Breakdown({ row, report, game }: { row: ReportRow; report: GameReport; game: Game }) {
  const badge = rowBadge(report, row);
  const correction = correctionSentence(row, game);
  // Nothing to break down in a game with a single segment, or for a player who was never
  // counted (a column of zeros says no more than the total does).
  const showPeriods = report.periods.length > 1 && row.perPeriod.some((count) => count > 0);
  const hasDetail = showPeriods || row.adjustment !== 0;

  return (
    <View style={styles.body}>
      {badge ? (
        <Badge label={badge.label} tone={badge.tone} icon={badge.icon} testID="summary-player-sheet-badge" />
      ) : null}

      {row.note ? (
        <AppText color="textSecondary" testID="summary-player-sheet-note">
          Reason: {row.note}
        </AppText>
      ) : null}

      <View>
        {/* The total comes first: on a small phone a long game (extra innings) scrolls, and the
            number the coach opened the sheet for must not be the part that is off screen. */}
        <Line
          label={`Total ${game.unitPlural}`}
          value={String(row.total)}
          strong
          testID="summary-player-sheet-total"
        />
        {hasDetail ? <Divider /> : null}
        {showPeriods
          ? report.periods.map((period, index) => (
              <Line
                key={period}
                label={periodLabel(game.periodName, period, game.periodCount)}
                value={String(row.perPeriod[index] ?? 0)}
                muted={(row.perPeriod[index] ?? 0) === 0}
                testID={`summary-player-sheet-period-${period}`}
              />
            ))
          : null}
        {row.adjustment !== 0 ? (
          <Line label="Correction by hand" value={signed(row.adjustment)} testID="summary-player-sheet-correction" />
        ) : null}
      </View>

      {correction ? (
        <AppText variant="caption" color="textSecondary">
          {correction}
        </AppText>
      ) : null}
    </View>
  );
}

function Line({
  label,
  value,
  strong = false,
  muted = false,
  testID,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
  testID?: string;
}) {
  // Segments the player sat out are quieter, but still dark enough to read in sunlight.
  const color = muted ? 'textSecondary' : 'text';
  return (
    <View style={styles.line} accessible accessibilityLabel={`${label}: ${value}`} testID={testID}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} color={color} style={styles.lineLabel}>
        {label}
      </AppText>
      <AppText variant="number" color={color}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.md, paddingBottom: Spacing.sm },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
    minHeight: 36,
  },
  lineLabel: { flex: 1 },
});
