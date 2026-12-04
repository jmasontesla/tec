import { memo } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { AppText, Icon, IconButton, Jersey } from '@/components/ui';
import { Spacing, toneColors } from '@/constants/theme';
import { progressFor } from '@/domain/stats';
import type { GamePlayerStatus, ID } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { CountPill, MiniBar, TILE_FONT_SCALE } from './PlayerBits';
import { LONG_PRESS_MS, MORE_OPTIONS_ACTION } from './PlayerTile';
import { playerSpokenLabel, standingTone, tileTestId } from './gameView';

export interface PlayerListRowProps {
  playerId: ID;
  number: string;
  name: string;
  total: number;
  minPlays: number;
  status: GamePlayerStatus;
  onField: boolean;
  unitSingular: string;
  unitPlural: string;
  /** Draw a hairline under the row (every row except the last). */
  divider: boolean;
  /** The game has ended: show the row but ignore taps. */
  locked: boolean;
  onToggle: (playerId: ID) => void;
  onOpen: (playerId: ID) => void;
  /** The finger came up again (after a tap or after pressing and holding). */
  onRelease?: (event: GestureResponderEvent) => void;
}

/**
 * One player in the list layout: jersey, full name, count with a progress
 * bar, a "more" button and a large check box. Memoised for the same reason as
 * PlayerTile.
 */
export const PlayerListRow = memo(function PlayerListRow({
  playerId,
  number,
  name,
  total,
  minPlays,
  status,
  onField,
  unitSingular,
  unitPlural,
  divider,
  locked,
  onToggle,
  onOpen,
  onRelease,
}: PlayerListRowProps) {
  const { colors } = useTheme();
  const absent = status === 'absent';
  const on = onField && !absent;
  const progress = progressFor({ counted: total, adjustment: 0, status }, minPlays);
  const tone = toneColors(colors, standingTone(progress.standing));
  const displayName = name.trim() || 'Unnamed player';

  return (
    <Pressable
      onPress={() => onToggle(playerId)}
      onLongPress={() => onOpen(playerId)}
      onPressOut={onRelease}
      delayLongPress={LONG_PRESS_MS}
      disabled={locked}
      accessibilityRole="button"
      accessibilityLabel={playerSpokenLabel({ number, name, status, onField }, total, minPlays, unitSingular, unitPlural)}
      accessibilityHint={locked ? undefined : absent ? 'Opens more options' : 'Press and hold for more options'}
      accessibilityState={{ selected: on, disabled: locked }}
      // The browser build only understands the aria- form of "selected".
      aria-selected={on}
      // Lists "More options" among a screen reader's actions, for people who cannot press and hold.
      accessibilityActions={locked ? undefined : MORE_OPTIONS_ACTION}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') onOpen(playerId);
      }}
      testID={tileTestId({ number, name })}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed ? colors.surfacePressed : on ? colors.primarySoft : 'transparent',
          borderBottomColor: colors.border,
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
        },
      ]}>
      <View style={[styles.main, absent && styles.dimmed]}>
        <Jersey number={number} active={on} />
        <View style={styles.text}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {displayName}
          </AppText>
          <View style={styles.countRow}>
            {absent && total === 0 ? null : <CountPill total={total} minPlays={minPlays} standing={progress.standing} />}
            {status === 'active' ? (
              <MiniBar fraction={progress.fraction} fill={tone.solid} track={colors.surfaceAlt} style={styles.bar} />
            ) : (
              <AppText variant="caption" color="textSecondary" weight="700" numberOfLines={1} maxFontSizeMultiplier={TILE_FONT_SCALE}>
                {absent ? 'Absent' : 'Excused'}
              </AppText>
            )}
          </View>
        </View>
      </View>
      {locked ? null : (
        <IconButton
          icon="ellipsis-horizontal"
          onPress={() => onOpen(playerId)}
          accessibilityLabel={`More options for ${displayName}`}
          color={colors.textSecondary}
          testID={`more-${tileTestId({ number, name }).slice('tile-'.length)}`}
        />
      )}
      <View style={styles.check}>
        {absent || locked ? null : (
          <Icon name={on ? 'checkbox' : 'square-outline'} size={34} color={on ? colors.primary : colors.textTertiary} />
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.sm,
    paddingVertical: Spacing.sm,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  dimmed: { opacity: 0.6 },
  text: { flex: 1, gap: Spacing.xs },
  countRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 22 },
  bar: { flex: 1, maxWidth: 160 },
  check: { width: 40, alignItems: 'center', justifyContent: 'center' },
});
