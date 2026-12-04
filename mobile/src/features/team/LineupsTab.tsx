import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, EmptyState, ListRow } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { formatCount } from '@/domain/stats';
import type { Lineup } from '@/domain/types';

const WHAT_LINEUPS_ARE_FOR =
  'Save groups like Offense, Defense or Starters and put them on the field with one tap during a game.';

export interface LineupsTabProps {
  lineups: readonly Lineup[];
  onOpenLineup: (lineup: Lineup) => void;
  onNewLineup: () => void;
}

/** Saved groups of players, and the button to make another. */
export function LineupsTab({ lineups, onOpenLineup, onNewLineup }: LineupsTabProps) {
  if (lineups.length === 0) {
    return (
      <View>
        <EmptyState icon="people-outline" title="No lineups yet" message={WHAT_LINEUPS_ARE_FOR} testID="lineups-empty" />
        <View style={styles.emptyActions}>
          <Button title="New lineup" icon="add" size="lg" fullWidth onPress={onNewLineup} testID="team-new-lineup" />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.tab}>
      <AppText color="textSecondary" style={styles.intro} testID="lineups-intro">
        {WHAT_LINEUPS_ARE_FOR}
      </AppText>
      <Card flush testID="lineups-list">
        {lineups.map((lineup, index) => (
          <ListRow
            key={lineup.id}
            title={lineup.name}
            subtitle={
              lineup.playerIds.length > 0 ? formatCount(lineup.playerIds.length, 'player', 'players') : 'No players yet'
            }
            icon="people-outline"
            onPress={() => onOpenLineup(lineup)}
            divider={index < lineups.length - 1}
            testID={`lineup-row-${index}`}
          />
        ))}
      </Card>
      <Button title="New lineup" icon="add" variant="secondary" onPress={onNewLineup} testID="team-new-lineup" />
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: Spacing.md },
  intro: { paddingHorizontal: Spacing.xs },
  emptyActions: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 360,
    paddingHorizontal: Spacing.xl,
    marginTop: -Spacing.lg,
  },
});
