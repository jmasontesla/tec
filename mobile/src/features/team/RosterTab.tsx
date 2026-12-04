import { StyleSheet, View } from 'react-native';

import { PlayerRow } from '@/components/PlayerRow';
import { Banner, Button, Card, EmptyState } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { Player } from '@/domain/types';

import { joinNames, sharedNumbers } from './roster';

export interface RosterTabProps {
  players: readonly Player[];
  onAddPlayer: () => void;
  onImport: () => void;
  onOpenPlayer: (player: Player) => void;
}

/** The team's players in jersey order, with the two ways to add more. */
export function RosterTab({ players, onAddPlayer, onImport, onOpenPlayer }: RosterTabProps) {
  if (players.length === 0) {
    return (
      <View>
        <EmptyState
          icon="people-outline"
          title="No players yet"
          message="Scan your paper roster, paste a list, or add players one at a time."
          testID="roster-empty"
        />
        {/* Our own buttons rather than EmptyState's: these stay centred on a tablet and both carry an icon. */}
        <View style={styles.emptyActions}>
          <Button
            title="Scan or import a roster"
            icon="scan-outline"
            size="lg"
            fullWidth
            onPress={onImport}
            testID="team-import"
          />
          <Button
            title="Add a player"
            icon="person-add-outline"
            variant="ghost"
            fullWidth
            onPress={onAddPlayer}
            testID="team-add-player"
          />
        </View>
      </View>
    );
  }

  const shared = sharedNumbers(players);

  return (
    <View style={styles.tab}>
      <View style={styles.actions}>
        <Button
          title="Add player"
          icon="person-add-outline"
          onPress={onAddPlayer}
          style={styles.action}
          testID="team-add-player"
        />
        <Button
          title="Scan or import"
          icon="scan-outline"
          variant="secondary"
          onPress={onImport}
          style={styles.action}
          testID="team-import"
        />
      </View>

      {shared.length > 0 ? (
        <Banner
          tone="warning"
          icon="alert-circle-outline"
          title={
            shared.length === 1
              ? `More than one player wears #${shared[0]}`
              : `Shared numbers: ${joinNames(shared.map((number) => `#${number}`))}`
          }
          message="Tap a player to fix their number, or leave it if that is right."
          testID="roster-shared-numbers"
        />
      ) : null}

      <Card flush testID="roster-list">
        {players.map((player, index) => (
          <PlayerRow
            key={player.id}
            number={player.number}
            name={player.name}
            subtitle={player.note || undefined}
            onPress={() => onOpenPlayer(player)}
            divider={index < players.length - 1}
            testID={`player-row-${index}`}
          />
        ))}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: Spacing.md },
  // Side by side where there is room, stacked on the narrowest phones.
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  action: { flexGrow: 1, flexBasis: 150 },
  emptyActions: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 360,
    paddingHorizontal: Spacing.xl,
    gap: Spacing.sm,
    marginTop: -Spacing.lg,
  },
});
