import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Chip } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { GamePlayer, ID, Lineup } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { isLineupOnField, lineupAvailableIds, type PlayerFilter } from './gameView';

export interface QuickRowProps {
  lineups: readonly Lineup[];
  players: readonly GamePlayer[];
  unitPlural: string;
  filter: PlayerFilter;
  onFilterChange: (filter: PlayerFilter) => void;
  /** Put exactly these players on the field (an empty list clears the field). */
  onReplaceOnField: (playerIds: readonly ID[]) => void;
}

/**
 * One row of shortcuts that scrolls sideways: put a saved lineup on the field
 * with one tap, clear the field, and choose which players are shown.
 */
export function QuickRow({ lineups, players, unitPlural, filter, onFilterChange, onReplaceOnField }: QuickRowProps) {
  const { colors } = useTheme();
  const anyOnField = players.some((p) => p.onField && p.status !== 'absent');
  const hasFieldChips = lineups.length > 0 || anyOnField;

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        testID="quick-row">
        {lineups.map((lineup, index) => {
          const available = lineupAvailableIds(lineup, players);
          return (
            <Chip
              key={lineup.id}
              label={lineup.name}
              icon="people"
              selected={isLineupOnField(lineup, players)}
              disabled={available.length === 0}
              onPress={() => onReplaceOnField(lineup.playerIds)}
              accessibilityLabel={`Put the ${lineup.name} lineup on the field`}
              testID={`lineup-chip-${index}`}
            />
          );
        })}
        {anyOnField ? (
          <Chip
            label="Clear"
            icon="close"
            onPress={() => onReplaceOnField([])}
            accessibilityLabel="Take everyone off the field"
            testID="field-clear"
          />
        ) : null}
        {hasFieldChips ? <View style={[styles.rule, { backgroundColor: colors.borderStrong }]} /> : null}
        <AppText variant="caption" color="textSecondary">
          Show
        </AppText>
        <Chip
          label="All"
          selected={filter === 'all'}
          onPress={() => onFilterChange('all')}
          accessibilityLabel="Show all players"
          testID="filter-all"
        />
        <Chip
          label={`Needs ${unitPlural}`}
          selected={filter === 'need'}
          onPress={() => onFilterChange('need')}
          accessibilityLabel={`Show only players who still need ${unitPlural}`}
          testID="filter-need"
        />
        <Chip
          label="On the field"
          selected={filter === 'field'}
          onPress={() => onFilterChange('field')}
          accessibilityLabel="Show only players on the field"
          testID="filter-field"
        />
      </ScrollView>
    </View>
  );
}

/** What the player area says when the chosen filter hides everyone. */
export function emptyFilterMessage(filter: PlayerFilter, unitPlural: string): string {
  if (filter === 'need') return `Nobody needs more ${unitPlural} right now. Everyone who is playing has reached the minimum.`;
  if (filter === 'field') return 'Nobody is on the field yet. Show all players to check who is going in.';
  return 'There are no players in this game.';
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
  rule: { width: StyleSheet.hairlineWidth, height: 24, marginHorizontal: Spacing.xs },
});
