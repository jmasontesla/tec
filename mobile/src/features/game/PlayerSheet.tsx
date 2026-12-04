import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Icon, SegmentedControl, Sheet, type IconName } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { progressFor, shortPeriodLabel, totalFor } from '@/domain/stats';
import type { Game, GamePlayer, GamePlayerStatus } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { countWords, firstName, periodBreakdown, playerHeading, standingTone, standingWords } from './gameView';

const STATUS_OPTIONS = [
  { value: 'active', label: 'Playing' },
  { value: 'absent', label: 'Absent' },
  { value: 'exempt', label: 'Excused' },
] as const;

export interface PlayerSheetProps {
  visible: boolean;
  /** The player being shown. Null only before the first player has been opened. */
  player: GamePlayer | null;
  game: Game;
  /** The player's counted plays per quarter / inning: `detail.byPeriod[playerId]`. */
  periodCounts: Record<number, number> | undefined;
  onClose: () => void;
  /** Correct the total by one. */
  onAdjust: (delta: 1 | -1) => void;
  onStatusChange: (status: GamePlayerStatus) => void;
  /** Ask for (or change) the reason a player is absent or excused. */
  onEditReason: () => void;
  /** Open the roster screen for this player. */
  onEditPlayer: () => void;
}

/**
 * Everything about one player in this game, opened by pressing and holding
 * their tile: the count so far, a way to correct it, and whether they are
 * playing, absent or excused.
 */
export function PlayerSheet({
  visible,
  player,
  game,
  periodCounts,
  onClose,
  onAdjust,
  onStatusChange,
  onEditReason,
  onEditPlayer,
}: PlayerSheetProps) {
  return (
    <Sheet visible={visible && player !== null} onClose={onClose} title={player ? playerHeading(player) : ''} testID="player-sheet">
      {player ? (
        <Details
          player={player}
          game={game}
          periodCounts={periodCounts}
          onAdjust={onAdjust}
          onStatusChange={onStatusChange}
          onEditReason={onEditReason}
          onEditPlayer={onEditPlayer}
        />
      ) : null}
    </Sheet>
  );
}

type DetailsProps = Omit<PlayerSheetProps, 'visible' | 'onClose' | 'player'> & { player: GamePlayer };

function Details({ player, game, periodCounts, onAdjust, onStatusChange, onEditReason, onEditPlayer }: DetailsProps) {
  const { colors } = useTheme();
  const total = totalFor(player);
  const progress = progressFor(player, game.minPlays);
  const tone = toneColors(colors, standingTone(progress.standing));
  const who = firstName(player.name) || 'this player';

  const verdict =
    player.status === 'absent'
      ? 'absent from this game'
      : player.status === 'exempt'
        ? 'excused from the minimum'
        : progress.remaining > 0
          ? standingWords(player, progress)
          : 'met the minimum';
  const verdictIcon: IconName =
    player.status !== 'active' ? 'remove-circle-outline' : progress.remaining > 0 ? 'alert-circle' : 'checkmark-circle';

  // The correction that is really in effect (a negative one can never take the total below zero).
  const correction = total - player.counted;
  const breakdown =
    periodBreakdown(periodCounts, (period) => shortPeriodLabel(game.periodName, period, game.periodCount)) ||
    `No ${game.unitPlural} counted yet`;
  const history = correction === 0 ? breakdown : `${breakdown} · includes ${correction > 0 ? '+' : ''}${correction} correction`;

  return (
    <View style={styles.sheet}>
      <View style={styles.summary}>
        <AppText variant="title" testID="player-total">
          {countWords(total, game.minPlays, game.unitSingular, game.unitPlural)}
        </AppText>
        <View style={styles.verdict}>
          <Icon name={verdictIcon} size={18} color={tone.fg} />
          <AppText variant="bodyStrong" color={tone.fg} style={styles.verdictText} testID="player-standing">
            {verdict}
          </AppText>
        </View>
        <AppText variant="caption" color="textSecondary" testID="player-history">
          {history}
        </AppText>
      </View>

      <View style={styles.block}>
        <AppText variant="label" color="textSecondary">
          Fix the count
        </AppText>
        <View style={styles.adjust}>
          <StepButton
            icon="remove"
            onPress={() => onAdjust(-1)}
            disabled={total <= 0}
            accessibilityLabel={`Take one ${game.unitSingular} away from ${who}`}
            testID="player-adjust-minus"
          />
          <View style={styles.adjustValue} accessible accessibilityLabel={`${total} ${total === 1 ? game.unitSingular : game.unitPlural}`}>
            <AppText variant="display" align="center" style={styles.adjustNumber} testID="player-adjust-value">
              {total}
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center" numberOfLines={1}>
              {total === 1 ? game.unitSingular : game.unitPlural}
            </AppText>
          </View>
          <StepButton
            icon="add"
            onPress={() => onAdjust(1)}
            accessibilityLabel={`Add one ${game.unitSingular} for ${who}`}
            testID="player-adjust-plus"
          />
        </View>
        <AppText variant="caption" color="textSecondary" align="center">
          Add or take away one at a time to correct a mistake.
        </AppText>
      </View>

      <View style={styles.block}>
        <AppText variant="label" color="textSecondary">
          In this game
        </AppText>
        <SegmentedControl options={STATUS_OPTIONS} value={player.status} onChange={onStatusChange} testID="player-status" />
        {player.status === 'active' ? null : (
          <View style={styles.reason}>
            <AppText variant="caption" color="textSecondary" style={styles.reasonText} testID="player-status-note">
              {player.statusNote ? `Reason: ${player.statusNote}` : 'No reason given'}
            </AppText>
            <Button
              title={player.statusNote ? 'Change reason' : 'Add a reason'}
              variant="ghost"
              onPress={onEditReason}
              testID="player-reason-edit"
            />
          </View>
        )}
        <AppText variant="caption" color="textSecondary">
          Absent and excused players do not count against the minimum. Excused players can still be put on the field.
        </AppText>
      </View>

      <Button
        title="Edit name or number"
        icon="create-outline"
        variant="secondary"
        onPress={onEditPlayer}
        fullWidth
        testID="player-edit"
      />
    </View>
  );
}

interface StepButtonProps {
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel: string;
  testID: string;
}

/** A large square + / - button (bigger than the kit's stepper, for use with a thumb in a hurry). */
function StepButton({ icon, onPress, disabled = false, accessibilityLabel, testID }: StepButtonProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.step,
        {
          backgroundColor: pressed ? colors.surfacePressed : colors.surfaceAlt,
          borderColor: colors.borderStrong,
          opacity: disabled ? 0.35 : 1,
        },
      ]}>
      <Icon name={icon} size={30} color="text" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: Spacing.xl, paddingBottom: Spacing.xs },
  summary: { gap: Spacing.xs },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  verdictText: { flexShrink: 1 },
  block: { gap: Spacing.sm },
  adjust: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.xl },
  // Wide enough for three digits, so the buttons do not move as the number changes.
  adjustValue: { minWidth: 84, alignItems: 'center' },
  adjustNumber: { fontVariant: ['tabular-nums'] },
  step: {
    width: 64,
    height: 56,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reason: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  reasonText: { flex: 1 },
});
