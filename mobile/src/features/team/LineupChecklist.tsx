import { StyleSheet, View } from 'react-native';

import { PlayerRow } from '@/components/PlayerRow';
import { AppText, Button, Card, Icon } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { ID, Player } from '@/domain/types';

import { fieldHint } from './roster';

export interface LineupChecklistProps {
  /** The team's roster, in jersey order. */
  players: readonly Player[];
  /** Ids of the players in the lineup. */
  picked: readonly ID[];
  /** How many players the field holds, or null when the team does not check that. */
  fieldSize: number | null;
  onToggle: (id: ID) => void;
  onClear: () => void;
}

/** "11 selected" plus the roster as a checklist: tap a player to put them in or take them out. */
export function LineupChecklist({ players, picked, fieldSize, onToggle, onClear }: LineupChecklistProps) {
  const count = players.filter((p) => picked.includes(p.id)).length;
  const hint = fieldHint(count, fieldSize);
  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <AppText variant="subheading" testID="lineup-count" accessibilityLiveRegion="polite">
            {`${count} selected`}
          </AppText>
          {hint ? (
            <AppText
              variant="caption"
              color={hint.tone === 'warning' ? 'warningStrong' : hint.tone === 'success' ? 'successStrong' : 'textSecondary'}
              testID="lineup-field-hint">
              {hint.text}
            </AppText>
          ) : null}
        </View>
        <Button
          title="Select none"
          variant="ghost"
          onPress={onClear}
          disabled={count === 0}
          accessibilityHint="Takes every player out of this lineup"
          testID="lineup-select-none"
        />
      </View>
      <Card flush testID="lineup-players">
        {players.map((player, index) => {
          const selected = picked.includes(player.id);
          return (
            <PlayerRow
              key={player.id}
              number={player.number}
              name={player.name}
              active={selected}
              // Announced as a checkbox ("checked" / "not checked") rather than as a plain button.
              checked={selected}
              right={
                <Icon
                  name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={26}
                  // The empty circle must still be visible in sunlight, so it is not drawn in a border colour.
                  color={selected ? 'primary' : 'textTertiary'}
                />
              }
              onPress={() => onToggle(player.id)}
              divider={index < players.length - 1}
              testID={`lineup-player-${index}`}
            />
          );
        })}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.xl,
    marginBottom: Spacing.sm,
    paddingLeft: Spacing.xs,
  },
  headerText: { flex: 1, gap: 2 },
});
