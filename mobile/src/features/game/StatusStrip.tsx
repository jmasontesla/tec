import { StyleSheet, View } from 'react-native';

import { AppText, Icon, IconButton, ProgressBar } from '@/components/ui';
import { MAX_CONTENT_WIDTH, Spacing } from '@/constants/theme';
import { MAX_EXTRA_PERIODS, periodLabel } from '@/domain/stats';
import { useTheme } from '@/state/settings';

export interface StatusStripProps {
  periodName: string;
  currentPeriod: number;
  periodCount: number;
  totalPlays: number;
  unitSingular: string;
  unitPlural: string;
  /** Players who have reached the minimum / players expected to. */
  met: number;
  eligible: number;
  allMet: boolean;
  /** The game has ended: the period can no longer be changed. */
  locked: boolean;
  onPeriodChange: (period: number) => void;
}

/**
 * The always-visible row under the header: which quarter / inning it is, how
 * many plays have been counted, and how many players have reached the minimum.
 */
export function StatusStrip({
  periodName,
  currentPeriod,
  periodCount,
  totalPlays,
  unitSingular,
  unitPlural,
  met,
  eligible,
  allMet,
  locked,
  onPeriodChange,
}: StatusStripProps) {
  const { colors } = useTheme();
  const label = periodLabel(periodName, currentPeriod, periodCount);
  const lastPeriod = periodCount + MAX_EXTRA_PERIODS;
  const segment = periodName.trim().toLowerCase() || 'period';

  return (
    <View style={[styles.strip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.inner}>
        <View style={styles.period}>
          <IconButton
            icon="chevron-back"
            onPress={() => onPeriodChange(currentPeriod - 1)}
            disabled={locked || currentPeriod <= 1}
            accessibilityLabel={`Previous ${segment}`}
            testID="period-prev"
          />
          <View style={styles.periodLabel} accessible accessibilityLabel={label}>
            <AppText variant="label" align="center" numberOfLines={2} maxFontSizeMultiplier={1.2} testID="period-label">
              {label}
            </AppText>
          </View>
          <IconButton
            icon="chevron-forward"
            onPress={() => onPeriodChange(currentPeriod + 1)}
            disabled={locked || currentPeriod >= lastPeriod}
            accessibilityLabel={`Next ${segment}`}
            testID="period-next"
          />
        </View>

        <View style={[styles.rule, { backgroundColor: colors.border }]} />

        <View
          style={styles.total}
          accessible
          accessibilityLabel={`${totalPlays} ${totalPlays === 1 ? unitSingular : unitPlural} counted`}>
          <AppText variant="number" align="center" maxFontSizeMultiplier={1.2} style={styles.totalNumber} testID="game-total">
            {totalPlays}
          </AppText>
          <AppText variant="caption" color="textSecondary" align="center" numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {totalPlays === 1 ? unitSingular : unitPlural}
          </AppText>
        </View>

        <View style={[styles.rule, { backgroundColor: colors.border }]} />

        <View
          style={styles.met}
          accessible
          accessibilityLabel={`${met} of ${eligible} players have reached the minimum`}>
          <View style={styles.metLine}>
            {allMet ? <Icon name="checkmark-circle" size={16} color="success" /> : null}
            <AppText
              variant="bodyStrong"
              color={allMet ? 'successStrong' : 'text'}
              weight="700"
              // On the narrowest phones "12/15 met" wraps onto two lines rather than being cut off.
              numberOfLines={2}
              maxFontSizeMultiplier={1.2}
              style={styles.metText}
              testID="game-met">
              {met}/{eligible} met
            </AppText>
          </View>
          <ProgressBar fraction={eligible > 0 ? met / eligible : 0} tone={allMet ? 'success' : 'primary'} height={4} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.xs,
    paddingVertical: Spacing.xs,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  period: { flexShrink: 1, flexDirection: 'row', alignItems: 'center' },
  // A fixed width keeps the arrows in the same place whatever the label says. It can shrink on the
  // narrowest phones, but never below one word ("Overtime"), so a long label wraps between words.
  periodLabel: { width: 88, flexShrink: 1, minWidth: 64, paddingHorizontal: 2 },
  rule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', marginVertical: Spacing.sm },
  // Wide enough for a three-digit total, so the strip does not shift as the count grows.
  total: { minWidth: 54, alignItems: 'center' },
  totalNumber: { fontSize: 26, lineHeight: 30 },
  met: { flex: 1, minWidth: 72, gap: Spacing.xs, paddingHorizontal: Spacing.xs },
  metLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  metText: { flexShrink: 1, fontVariant: ['tabular-nums'] },
});
