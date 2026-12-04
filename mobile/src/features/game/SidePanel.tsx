import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Icon, IconButton, ProgressBar } from '@/components/ui';
import { Radius, SHORT_WINDOW_HEIGHT, Spacing, toneColors } from '@/constants/theme';
import { MAX_EXTRA_PERIODS, periodLabel } from '@/domain/stats';
import { useTheme } from '@/state/settings';

/** Width of the panel, and the narrowest window that still leaves room for three tiles beside it. */
const PANEL_WIDTH = 236;
const MIN_WINDOW_WIDTH = 560;

/**
 * True when the game screen should put its controls beside the players instead of
 * above and below them: a phone held sideways, where height is the scarce thing.
 */
export function useSidePanelLayout(): boolean {
  const { width, height } = useWindowDimensions();
  return height < SHORT_WINDOW_HEIGHT && width >= MIN_WINDOW_WIDTH && width > height;
}

export interface SidePanelProps {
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
  /** How many players are checked as on the field right now. */
  onField: number;
  /** How many should be on the field, when the team set that. */
  fieldSize: number | null;
  /** False once the game has ended: the panel then offers the summary instead of counting. */
  live: boolean;
  canUndo: boolean;
  reopening: boolean;
  onPeriodChange: (period: number) => void;
  onUndo: () => void;
  onCount: () => void;
  onViewSummary: () => void;
  onReopen: () => void;
}

/**
 * Everything that sits above and below the players on an upright phone (the period,
 * the totals, Undo and the big count button), stacked in one column at the right-hand
 * edge for a phone held sideways. The element ids are the same as in the upright layout.
 */
export function SidePanel({
  periodName,
  currentPeriod,
  periodCount,
  totalPlays,
  unitSingular,
  unitPlural,
  met,
  eligible,
  allMet,
  onField,
  fieldSize,
  live,
  canUndo,
  reopening,
  onPeriodChange,
  onUndo,
  onCount,
  onViewSummary,
  onReopen,
}: SidePanelProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const label = periodLabel(periodName, currentPeriod, periodCount);
  const lastPeriod = periodCount + MAX_EXTRA_PERIODS;
  const segment = periodName.trim().toLowerCase() || 'period';
  const nobody = onField === 0;
  const wrongNumber = !nobody && fieldSize != null && onField !== fieldSize;
  const warning = toneColors(colors, 'warning');

  return (
    <View
      style={[
        styles.panel,
        {
          width: PANEL_WIDTH + insets.right,
          paddingRight: insets.right + Spacing.md,
          paddingBottom: Math.max(insets.bottom, Spacing.sm),
          backgroundColor: colors.surface,
          borderLeftColor: colors.border,
        },
      ]}
      testID="game-side-panel">
      {/* Scrolls only if the window is too short for everything (a small phone with large text). */}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
        <View style={styles.period}>
          <IconButton
            icon="chevron-back"
            onPress={() => onPeriodChange(currentPeriod - 1)}
            disabled={!live || currentPeriod <= 1}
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
            disabled={!live || currentPeriod >= lastPeriod}
            accessibilityLabel={`Next ${segment}`}
            testID="period-next"
          />
        </View>

        <View style={styles.numbers}>
          <View
            style={styles.total}
            accessible
            accessibilityLabel={`${totalPlays} ${totalPlays === 1 ? unitSingular : unitPlural} counted`}>
            <AppText variant="number" maxFontSizeMultiplier={1.2} style={styles.totalNumber} testID="game-total">
              {totalPlays}
            </AppText>
            <AppText variant="caption" color="textSecondary" numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {totalPlays === 1 ? unitSingular : unitPlural}
            </AppText>
          </View>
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
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={styles.metText}
                testID="game-met">
                {met}/{eligible} met
              </AppText>
            </View>
            <ProgressBar fraction={eligible > 0 ? met / eligible : 0} tone={allMet ? 'success' : 'primary'} height={4} />
          </View>
        </View>

        {live ? (
          <>
            <View style={[styles.fieldPill, wrongNumber && { backgroundColor: warning.bg }]}>
              {wrongNumber ? <Icon name="alert-circle" size={16} color={warning.fg} /> : null}
              {/* Shorter than the upright wording ("4 on the field - should be 11") so it stays on one line. */}
              <AppText
                variant="label"
                color={wrongNumber ? warning.fg : 'textSecondary'}
                numberOfLines={1}
                align="center"
                maxFontSizeMultiplier={1.2}
                accessibilityLiveRegion="polite"
                accessibilityLabel={
                  wrongNumber ? `${onField} on the field, should be ${fieldSize}` : `${onField} on the field`
                }
                style={styles.fieldText}
                testID="onfield-count">
                {wrongNumber ? `${onField} of ${fieldSize} on the field` : `${onField} on the field`}
              </AppText>
            </View>
            <Pressable
              onPress={onCount}
              disabled={nobody}
              accessibilityRole="button"
              accessibilityLabel={
                nobody
                  ? "Check who's on the field"
                  : `Count ${unitSingular} for the ${onField} ${onField === 1 ? 'player' : 'players'} on the field`
              }
              accessibilityState={{ disabled: nobody }}
              testID="count-button"
              style={({ pressed }) => [
                styles.count,
                { backgroundColor: pressed ? colors.primaryPressed : colors.primary, opacity: nobody ? 0.45 : 1 },
              ]}>
              <AppText
                variant={nobody ? 'subheading' : 'title'}
                color="onPrimary"
                align="center"
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                maxFontSizeMultiplier={1.2}>
                {nobody ? "Check who's on the field" : `Count ${unitSingular}`}
              </AppText>
            </Pressable>
            <Button
              title="Undo"
              icon="arrow-undo"
              variant="secondary"
              onPress={onUndo}
              disabled={!canUndo}
              accessibilityLabel={`Undo the last ${unitSingular}`}
              fullWidth
              testID="undo-button"
            />
          </>
        ) : (
          <View style={styles.finished}>
            <Button
              title="View summary"
              icon="document-text-outline"
              onPress={onViewSummary}
              fullWidth
              testID="game-view-summary"
            />
            <Button
              title="Reopen game"
              variant="secondary"
              onPress={onReopen}
              loading={reopening}
              fullWidth
              testID="game-reopen"
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: Spacing.md, paddingTop: Spacing.xs },
  // flexGrow lets the count button take whatever height is left over.
  // The gaps are tight on purpose: on the smallest phones every point of height counts.
  content: { flexGrow: 1, gap: 6 },
  period: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  periodLabel: { flex: 1, paddingHorizontal: 2 },
  numbers: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  total: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.xs },
  totalNumber: { fontSize: 26, lineHeight: 30 },
  met: { flex: 1, gap: Spacing.xs },
  metLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: Spacing.xs },
  metText: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  fieldPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: 3,
  },
  fieldText: { flexShrink: 1 },
  count: {
    flexGrow: 1,
    minHeight: 64,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  finished: { flexGrow: 1, justifyContent: 'flex-end', gap: Spacing.sm },
});
