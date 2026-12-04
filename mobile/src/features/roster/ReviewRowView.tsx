import { memo, useRef, type Dispatch } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Icon, IconButton, SwitchRow, TextField } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { MAX_NAME_LENGTH, MAX_NUMBER_LENGTH } from '@/db/repos/players';
import { useTheme } from '@/state/settings';

import {
  rowLabel,
  rowReasons,
  sourceWorthShowing,
  type ReviewAction,
  type ReviewRow,
  type RowStatus,
} from './reviewModel';
import type { ViewInstance } from './useKeepFocusedVisible';

/** Width of the jersey-number column; the list header lines up with it. */
export const NUMBER_COLUMN_WIDTH = 68;
/** Space between the edge of a row and its fields; the list header lines up with it. */
export const ROW_INSET = 6;

export interface ReviewRowViewProps {
  row: ReviewRow;
  /** Position in the list (0-based) - part of the testIDs. */
  index: number;
  // The row's status arrives as separate plain values (not one object made anew on every
  // keystroke) so that React.memo can tell that an untouched row has not changed.
  blank: boolean;
  needsName: boolean;
  onTeam: boolean;
  numberTwice: boolean;
  clash: string | null;
  /** Put the cursor in the name field when the row first appears (a row that was just added). */
  autoFocus: boolean;
  dispatch: Dispatch<ReviewAction>;
  onRemove: (row: ReviewRow, index: number) => void;
  onFieldFocus: (row: ViewInstance | null) => void;
  onFieldBlur: (row: ViewInstance | null) => void;
}

/**
 * One editable player in the review list: number, name, remove - plus a line
 * saying why the row is highlighted, when it is.
 *
 * Memoised on purpose: the list can hold 40+ of these and every keystroke
 * re-renders the list, so each row must be able to skip itself.
 */
export const ReviewRowView = memo(function ReviewRowView({
  row,
  index,
  blank,
  needsName,
  onTeam,
  numberTwice,
  clash,
  autoFocus,
  dispatch,
  onRemove,
  onFieldFocus,
  onFieldBlur,
}: ReviewRowViewProps) {
  const { colors } = useTheme();
  const box = useRef<ViewInstance>(null);

  const status: RowStatus = { blank, needsName, onTeam, numberTwice, clash, willSave: false };
  const reasons = rowReasons(row, status);
  const leftOut = onTeam && !row.includeAnyway;
  const tone = needsName ? toneColors(colors, 'danger') : toneColors(colors, 'warning');
  const flagged = reasons.length > 0;
  const readAs = sourceWorthShowing(row);
  const position = `row ${index + 1}`;
  const testID = `review-row-${index}`;

  const focus = () => onFieldFocus(box.current);
  const blur = () => onFieldBlur(box.current);

  return (
    <View
      ref={box}
      testID={testID}
      style={[
        styles.box,
        flagged && { borderColor: tone.solid, backgroundColor: tone.bg },
        leftOut && { borderColor: colors.border, backgroundColor: colors.surfaceAlt },
      ]}>
      <View style={[styles.fields, leftOut && styles.dimmed]}>
        <TextField
          value={row.number}
          onChangeText={(value) => dispatch({ type: 'setNumber', id: row.id, value })}
          onFocus={focus}
          onBlur={blur}
          placeholder="No."
          keyboardType="number-pad"
          maxLength={MAX_NUMBER_LENGTH}
          selectTextOnFocus
          accessibilityLabel={`Jersey number, ${position}`}
          containerStyle={styles.number}
          testID={`${testID}-number`}
        />
        <TextField
          value={row.name}
          onChangeText={(value) => dispatch({ type: 'setName', id: row.id, value })}
          onFocus={focus}
          onBlur={blur}
          placeholder="Player name"
          maxLength={MAX_NAME_LENGTH}
          autoCapitalize="words"
          autoCorrect={false}
          autoFocus={autoFocus}
          returnKeyType="done"
          accessibilityLabel={`Player name, ${position}`}
          containerStyle={styles.name}
          testID={`${testID}-name`}
        />
        <IconButton
          icon="close"
          color={colors.textSecondary}
          onPress={() => onRemove(row, index)}
          accessibilityLabel={`Remove ${rowLabel(row, index)}`}
          testID={`${testID}-remove`}
        />
      </View>

      {flagged ? (
        <View style={styles.reason} testID={`${testID}-warning`}>
          <Icon name="alert-circle" size={18} color={tone.fg} />
          <View style={styles.reasonText}>
            <AppText variant="label" color={tone.fg}>
              {reasons.join(' \u00B7 ')}
            </AppText>
            {readAs ? (
              <AppText variant="caption" color={tone.fg} numberOfLines={2}>
                Read as: {readAs}
              </AppText>
            ) : null}
          </View>
        </View>
      ) : null}

      {onTeam ? (
        <SwitchRow
          icon="checkmark-circle"
          title="Already on the team"
          subtitle={row.includeAnyway ? 'Will be added a second time' : 'Left out. Turn on to add anyway.'}
          value={row.includeAnyway}
          onValueChange={(value) => dispatch({ type: 'setInclude', id: row.id, value })}
          testID={`${testID}-include`}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  box: {
    borderRadius: Radius.md + ROW_INSET,
    borderWidth: 2,
    // Always present (see-through when there is nothing to flag) so rows do not jump when a warning appears.
    borderColor: 'transparent',
    padding: ROW_INSET - 2,
  },
  fields: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  dimmed: { opacity: 0.55 },
  number: { width: NUMBER_COLUMN_WIDTH },
  name: { flex: 1, minWidth: 0 },
  reason: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
  reasonText: { flex: 1, gap: 2 },
});
