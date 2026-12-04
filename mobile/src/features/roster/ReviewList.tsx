import { useCallback, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText, Banner, Button, Card, Icon, ListRow, useDialogs } from '@/components/ui';
import { MAX_CONTENT_WIDTH, Spacing } from '@/constants/theme';

import { Notice } from './Notice';
import { NUMBER_COLUMN_WIDTH, ROW_INSET, ReviewRowView } from './ReviewRowView';
import { numbersSnapshot, rowLabel, type ReviewRow } from './reviewModel';
import { useKeepFocusedVisible } from './useKeepFocusedVisible';
import type { ReviewRows } from './useReviewRows';

// Dragging the list puts the keyboard away on a phone. In a browser the same setting takes the
// cursor out of the field on *any* scroll - including the one that brings the field into view.
const DISMISS_KEYBOARD = Platform.OS === 'web' ? 'none' : 'on-drag';

export interface ReviewListProps {
  review: ReviewRows;
  teamName: string;
}

/**
 * The scrolling body of the "Check the list" step: what needs attention, one
 * editable row per player, "Add a row", and the lines that were left out.
 */
export function ReviewList({ review, teamName }: ReviewListProps) {
  const { state, dispatch, statuses, summary } = review;
  const { toast } = useDialogs();
  const { viewportRef, scrollRef, keyboardOverlap, onScroll, onViewportLayout, onFieldFocus, onFieldBlur } =
    useKeepFocusedVisible();
  const [skippedOpen, setSkippedOpen] = useState(false);
  const { width } = useWindowDimensions();
  // On a phone the list runs edge to edge and brings its own side margin. On a tablet the screen
  // already centres it in a column, so the margin shrinks to nothing and the rows line up with the
  // button underneath.
  const sideMargin = Math.max(0, Math.min(Spacing.lg, Spacing.lg - (width - MAX_CONTENT_WIDTH) / 2));

  // One identity for the life of the list: the memoised rows compare this prop.
  const removeRow = useCallback(
    (row: ReviewRow, index: number) => {
      dispatch({ type: 'remove', id: row.id });
      // An empty row has nothing to bring back.
      if (row.name.trim() === '' && row.number.trim() === '') return;
      toast({
        message: `Removed ${rowLabel(row, index)}`,
        actionLabel: 'Undo',
        onAction: () => dispatch({ type: 'insert', row, index }),
        duration: 4500,
      });
    },
    [dispatch, toast]
  );

  const removeNumbers = () => {
    const numbers = numbersSnapshot(state.rows);
    dispatch({ type: 'removeNumbers' });
    toast({
      message: 'Numbers removed',
      actionLabel: 'Undo',
      onAction: () => dispatch({ type: 'restoreNumbers', numbers }),
      duration: 6000,
    });
  };

  const skippedCount = state.skipped.length;

  return (
    <View ref={viewportRef} style={styles.viewport} onLayout={onViewportLayout}>
      <ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.content,
          { paddingHorizontal: sideMargin },
          // Room to scroll the last rows out from under a keyboard that covers the list.
          keyboardOverlap > 0 ? { paddingBottom: Spacing.xxl + keyboardOverlap } : null,
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={DISMISS_KEYBOARD}
        showsVerticalScrollIndicator={false}
        testID="review-list">
        <AppText color="textSecondary">
          Fix anything that looks wrong. Nothing is added to {teamName} until you tap Add.
        </AppText>

        {summary.flagged > 0 ? (
          <Banner
            tone="warning"
            icon="alert-circle"
            title={summary.flagged === 1 ? '1 row needs a look' : `${summary.flagged} rows need a look`}
            message={summary.flagged === 1 ? 'It is highlighted in the list.' : 'They are highlighted in the list.'}
            testID="review-flagged"
          />
        ) : null}

        {summary.onTeam > 0 ? (
          <Banner
            tone="neutral"
            icon="checkmark-circle"
            title={
              summary.onTeam === 1 ? '1 player is already on the team' : `${summary.onTeam} players are already on the team`
            }
            message={summary.onTeam === 1 ? 'That row is left out, so nobody is added twice.' : 'Those rows are left out, so nobody is added twice.'}
            testID="review-on-team"
          />
        ) : null}

        {state.offerRemoveNumbers ? (
          <Notice
            tone="warning"
            icon="list"
            title="These look like list numbers (1, 2, 3 ...), not jersey numbers."
            message="You can add the real jersey numbers afterwards."
            testID="review-sequential">
            <Button
              title="Remove numbers"
              variant="secondary"
              icon="backspace-outline"
              onPress={removeNumbers}
              testID="review-remove-numbers"
            />
            <Button
              title="Keep them"
              variant="ghost"
              onPress={() => dispatch({ type: 'keepNumbers' })}
              testID="review-keep-numbers"
            />
          </Notice>
        ) : null}

        <View style={styles.list}>
          {state.rows.length > 0 ? (
            <View style={styles.columns} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AppText variant="overline" color="textSecondary" style={styles.numberColumn}>
                No.
              </AppText>
              <AppText variant="overline" color="textSecondary">
                Name
              </AppText>
            </View>
          ) : (
            <AppText color="textSecondary" align="center" style={styles.none} testID="review-empty">
              There is nobody in the list. Add a row, or go back and try again.
            </AppText>
          )}

          {state.rows.map((row, index) => {
            const status = statuses[index];
            return (
              <ReviewRowView
                key={row.id}
                row={row}
                index={index}
                blank={status.blank}
                needsName={status.needsName}
                onTeam={status.onTeam}
                numberTwice={status.numberTwice}
                clash={status.clash}
                autoFocus={row.id === state.focusRowId}
                dispatch={dispatch}
                onRemove={removeRow}
                onFieldFocus={onFieldFocus}
                onFieldBlur={onFieldBlur}
              />
            );
          })}
        </View>

        <Button
          title="Add a row"
          variant="secondary"
          icon="add"
          onPress={() => dispatch({ type: 'addBlank' })}
          accessibilityHint="Adds an empty row at the end of the list"
          testID="review-add-row"
        />

        {skippedCount > 0 ? (
          <Card flush>
            <ListRow
              icon="eye-off-outline"
              title={skippedCount === 1 ? '1 line was left out' : `${skippedCount} lines were left out`}
              subtitle="Headings, coaches and other text that did not look like a player."
              right={<Icon name={skippedOpen ? 'chevron-up' : 'chevron-down'} size={20} color="textSecondary" />}
              onPress={() => setSkippedOpen((open) => !open)}
              divider={skippedOpen}
              accessibilityLabel={`${skippedCount === 1 ? '1 line was' : `${skippedCount} lines were`} left out. ${
                skippedOpen ? 'Hide' : 'Show'
              }`}
              testID="review-skipped"
            />
            {skippedOpen
              ? state.skipped.map((line, index) => (
                  <ListRow
                    key={line.id}
                    title={line.text}
                    divider={index < skippedCount - 1}
                    right={
                      <Button
                        title="Add"
                        variant="secondary"
                        icon="add"
                        onPress={() => dispatch({ type: 'addSkipped', id: line.id })}
                        accessibilityLabel={`Add "${line.text}" as a player`}
                        testID={`review-skipped-${index}-add`}
                      />
                    }
                    testID={`review-skipped-${index}`}
                  />
                ))
              : null}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  content: {
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xxl,
    gap: Spacing.md,
  },
  list: { gap: Spacing.xs },
  columns: {
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: ROW_INSET,
    marginTop: Spacing.xs,
  },
  numberColumn: { width: NUMBER_COLUMN_WIDTH },
  none: { paddingVertical: Spacing.xl },
});
