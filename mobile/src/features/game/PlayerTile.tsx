import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Icon } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { progressFor } from '@/domain/stats';
import type { GamePlayerStatus, ID } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { CountPill, MiniBar, TILE_FONT_SCALE } from './PlayerBits';
import { firstName, playerSpokenLabel, shortName, standingTone, tileTestId } from './gameView';

/** Tiles never get shorter than this, however narrow the screen. */
export const TILE_MIN_HEIGHT = 92;
/** How long a press must be held before the player's sheet opens instead of a check. */
export const LONG_PRESS_MS = 350;

export interface PlayerTileProps {
  playerId: ID;
  number: string;
  name: string;
  /** Plays credited so far (counted plus any correction). */
  total: number;
  minPlays: number;
  status: GamePlayerStatus;
  onField: boolean;
  unitSingular: string;
  unitPlural: string;
  width: number;
  /** The game has ended: show the tile but ignore taps. */
  locked: boolean;
  onToggle: (playerId: ID) => void;
  onOpen: (playerId: ID) => void;
}

/**
 * One player in the grid. A filled tile with a check mark is ON the field; an
 * outlined tile is off. The fill and the icon both change, so the difference
 * is obvious in sunlight and does not rely on telling colours apart.
 *
 * Wrapped in memo and given plain values (not the player object) because the
 * game is re-read from the database after every tap: only the tiles whose
 * numbers actually changed should draw again.
 */
export const PlayerTile = memo(function PlayerTile({
  playerId,
  number,
  name,
  total,
  minPlays,
  status,
  onField,
  unitSingular,
  unitPlural,
  width,
  locked,
  onToggle,
  onOpen,
}: PlayerTileProps) {
  const { colors } = useTheme();
  const absent = status === 'absent';
  const on = onField && !absent;
  const progress = progressFor({ counted: total, adjustment: 0, status }, minPlays);
  const tone = toneColors(colors, standingTone(progress.standing));

  const jersey = number.trim();
  // Without a jersey number the first name takes the big slot, so tiles are never a wall of dashes.
  const big = jersey || firstName(name) || '–';
  const small = jersey ? shortName(name) : name.trim().split(/\s+/).slice(1).join(' ');

  const fg = on ? colors.onPrimary : colors.text;
  const fgSoft = on ? colors.onPrimary : colors.textSecondary;

  return (
    <Pressable
      onPress={() => onToggle(playerId)}
      onLongPress={() => onOpen(playerId)}
      delayLongPress={LONG_PRESS_MS}
      disabled={locked}
      accessibilityRole="button"
      accessibilityLabel={playerSpokenLabel({ number, name, status, onField }, total, minPlays, unitSingular, unitPlural)}
      accessibilityHint={locked ? undefined : absent ? 'Opens more options' : 'Press and hold for more options'}
      accessibilityState={{ selected: on, disabled: locked }}
      // The browser build only understands the aria- form of "selected".
      aria-selected={on}
      testID={tileTestId({ number, name })}
      style={({ pressed }) => [
        styles.tile,
        {
          width,
          backgroundColor: on
            ? pressed
              ? colors.primaryPressed
              : colors.primary
            : pressed
              ? colors.surfacePressed
              : absent
                ? colors.bg
                : colors.surface,
          borderColor: on ? colors.primary : colors.borderStrong,
          borderStyle: absent ? 'dashed' : 'solid',
        },
      ]}>
      <View style={[styles.body, absent && styles.dimmed]}>
        <View style={styles.top}>
          <AppText
            variant="number"
            color={fg}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            maxFontSizeMultiplier={TILE_FONT_SCALE}
            style={[styles.big, !jersey && styles.bigName]}>
            {big}
          </AppText>
          {absent ? null : (
            <Icon
              name={on ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={on ? colors.onPrimary : colors.borderStrong}
            />
          )}
        </View>
        <AppText
          variant="caption"
          color={fgSoft}
          numberOfLines={1}
          maxFontSizeMultiplier={TILE_FONT_SCALE}
          style={styles.name}>
          {small || ' '}
        </AppText>
        <View style={styles.countRow}>
          {absent && total === 0 ? null : <CountPill total={total} minPlays={minPlays} standing={progress.standing} />}
          {status === 'active' ? null : (
            <AppText
              variant="caption"
              color={fgSoft}
              weight="700"
              numberOfLines={1}
              maxFontSizeMultiplier={TILE_FONT_SCALE}
              style={styles.statusLabel}>
              {absent ? 'Absent' : 'Excused'}
            </AppText>
          )}
        </View>
        <MiniBar
          fraction={absent ? 0 : progress.fraction}
          // On a filled tile the bar is drawn in the tile's own text colour; the pill carries the status colour.
          fill={on ? colors.onPrimary : status === 'active' ? tone.solid : colors.textTertiary}
          track={on ? colors.primaryPressed : absent ? 'transparent' : colors.surfaceAlt}
        />
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    minHeight: TILE_MIN_HEIGHT,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    paddingHorizontal: Spacing.sm,
    paddingTop: 6,
    paddingBottom: Spacing.sm,
  },
  body: { flex: 1 },
  dimmed: { opacity: 0.6 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.xs, minHeight: 30 },
  big: { flexShrink: 1, fontSize: 26, lineHeight: 30 },
  bigName: { fontSize: 18 },
  name: { fontSize: 12, lineHeight: 16 },
  countRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 22, marginTop: Spacing.xs, marginBottom: 6 },
  statusLabel: { flexShrink: 1, fontSize: 11, lineHeight: 14 },
});
