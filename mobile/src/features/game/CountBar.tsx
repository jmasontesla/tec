import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Icon } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { useTheme } from '@/state/settings';

/** The count button is the biggest target on the screen. */
const COUNT_HEIGHT = 64;

export interface CountBarProps {
  /** How many players are checked as on the field right now. */
  onField: number;
  /** How many should be on the field, when the team set that. */
  fieldSize: number | null;
  unitSingular: string;
  /** False when there is nothing to take back. */
  canUndo: boolean;
  onUndo: () => void;
  onCount: () => void;
}

/**
 * The bar pinned to the bottom of a game in progress: how many players are on
 * the field, Undo, and the big button that counts a play for all of them.
 */
export function CountBar({ onField, fieldSize, unitSingular, canUndo, onUndo, onCount }: CountBarProps) {
  const { colors } = useTheme();
  const nobody = onField === 0;
  const wrongNumber = !nobody && fieldSize != null && onField !== fieldSize;
  const warning = toneColors(colors, 'warning');

  return (
    <View style={styles.bar}>
      {/* Fixed height, so the buttons below never move when the wording changes. */}
      <View style={styles.fieldLine}>
        <View style={[styles.fieldPill, wrongNumber && { backgroundColor: warning.bg }]}>
          {wrongNumber ? <Icon name="alert-circle" size={16} color={warning.fg} /> : null}
          <AppText
            variant="label"
            color={wrongNumber ? warning.fg : 'textSecondary'}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            accessibilityLiveRegion="polite"
            testID="onfield-count">
            {wrongNumber ? `${onField} on the field - should be ${fieldSize}` : `${onField} on the field`}
          </AppText>
        </View>
      </View>
      <View style={styles.buttons}>
        <Button
          title="Undo"
          icon="arrow-undo"
          variant="secondary"
          size="lg"
          onPress={onUndo}
          disabled={!canUndo}
          accessibilityLabel={`Undo the last ${unitSingular}`}
          style={styles.undo}
          testID="undo-button"
        />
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
      </View>
    </View>
  );
}

export interface FinishedBarProps {
  onViewSummary: () => void;
  onReopen: () => void;
  /** True while the game is being reopened. */
  reopening: boolean;
}

/** The bottom bar of a game that has ended. */
export function FinishedBar({ onViewSummary, onReopen, reopening }: FinishedBarProps) {
  return (
    <View style={styles.buttons}>
      <Button
        title="Reopen game"
        variant="secondary"
        size="lg"
        onPress={onReopen}
        loading={reopening}
        style={styles.finishedButton}
        testID="game-reopen"
      />
      <Button
        title="View summary"
        icon="document-text-outline"
        size="lg"
        onPress={onViewSummary}
        style={styles.finishedButton}
        testID="game-view-summary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 6 },
  fieldLine: { height: 26, alignItems: 'center', justifyContent: 'center' },
  fieldPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    maxWidth: '100%',
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: 3,
  },
  buttons: { flexDirection: 'row', alignItems: 'stretch', gap: Spacing.md },
  undo: { minHeight: COUNT_HEIGHT, paddingHorizontal: Spacing.lg },
  count: {
    flex: 1,
    minHeight: COUNT_HEIGHT,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  finishedButton: { flex: 1 },
});
