import { memo } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { AppText, Icon } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { progressFor } from '@/domain/stats';
import type { GamePlayerStatus, ID } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { CountPill, MiniBar, TILE_FONT_SCALE } from './PlayerBits';
import { playerSpokenLabel, shortName, standingTone, tileTestId } from './gameView';

/** Tiles never get shorter than this, however narrow the screen. */
export const TILE_MIN_HEIGHT = 92;
/** How long a press must be held before the player's sheet opens instead of a check. */
export const LONG_PRESS_MS = 350;
/** The screen-reader action that opens a player's sheet (the same as pressing and holding). */
export const MORE_OPTIONS_ACTION = [{ name: 'longpress', label: 'More options' }] as const;
/** Padding plus border on both sides: the part of a tile's width that text cannot use. */
const TILE_CHROME = 2 * Spacing.sm + 3;

/**
 * The text size for a player shown by name alone: as large as possible (12-15pt) while the longest
 * word still fits on one line, so "Christopher" is not broken in the middle on a narrow phone.
 */
function nameFontSize(name: string, available: number): number {
  const longest = Math.max(1, ...name.split(/\s+/).map((word) => word.length));
  // A bold letter is a little under 0.6 of the text size wide on average.
  return Math.max(12, Math.min(15, Math.floor(available / (longest * 0.6))));
}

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
  /** The finger came up again (after a tap or after pressing and holding). */
  onRelease?: (event: GestureResponderEvent) => void;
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
  onRelease,
}: PlayerTileProps) {
  const { colors } = useTheme();
  const absent = status === 'absent';
  const on = onField && !absent;
  const progress = progressFor({ counted: total, adjustment: 0, status }, minPlays);
  const tone = toneColors(colors, standingTone(progress.standing));

  const jersey = number.trim();
  const fullName = name.trim() || 'Unnamed player';

  const fg = on ? colors.onPrimary : colors.text;
  const fgSoft = on ? colors.onPrimary : colors.textSecondary;
  const statusLabel = absent ? 'Absent' : status === 'exempt' ? 'Excused' : null;
  const nameSize = nameFontSize(fullName, width - TILE_CHROME);
  // An absent player who never played has no count worth showing.
  const showPill = !(absent && total === 0);
  const statusText = statusLabel ? (
    <AppText
      variant="caption"
      color={fgSoft}
      weight="700"
      numberOfLines={1}
      maxFontSizeMultiplier={TILE_FONT_SCALE}
      style={styles.statusLabel}>
      {statusLabel}
    </AppText>
  ) : null;
  // With a jersey number the label sits on the last line of the tile whenever a count is shown too.
  const labelUnderCount = Boolean(jersey && statusLabel && showPill);

  // The on / off mark. A finished game and an absent player cannot be checked, so they show none.
  const mark =
    absent || locked ? null : (
      <Icon
        name={on ? 'checkmark-circle' : 'ellipse-outline'}
        size={jersey ? 22 : 20}
        color={on ? colors.onPrimary : colors.textTertiary}
      />
    );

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
        {jersey ? (
          <>
            <View style={styles.head}>
              <AppText
                variant="number"
                color={fg}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.6}
                maxFontSizeMultiplier={TILE_FONT_SCALE}
                // Longer numbers ("100", "12A") get a smaller size so they fit beside the check mark.
                style={[styles.number, jersey.length === 3 && styles.number3, jersey.length > 3 && styles.number4]}>
                {jersey}
              </AppText>
              {mark}
            </View>
            <AppText
              variant="caption"
              color={fgSoft}
              numberOfLines={1}
              maxFontSizeMultiplier={TILE_FONT_SCALE}
              style={styles.name}>
              {shortName(fullName)}
            </AppText>
          </>
        ) : (
          // Without a jersey number the name is what the coach looks for, so it gets the whole width of the
          // tile (the on / off mark moves down beside the count) and a size that keeps each word on one line.
          <View style={styles.nameBlock}>
            <AppText
              variant="subheading"
              color={fg}
              numberOfLines={statusLabel ? 1 : 2}
              maxFontSizeMultiplier={TILE_FONT_SCALE}
              style={{ fontSize: nameSize, lineHeight: nameSize + 4 }}>
              {fullName}
            </AppText>
            {statusText}
          </View>
        )}
        <View style={[styles.countRow, !jersey && styles.countRowNameOnly]}>
          {showPill ? (
            <CountPill total={total} minPlays={minPlays} standing={progress.standing} compact={!jersey} />
          ) : null}
          {jersey && statusLabel && !showPill ? statusText : null}
          {jersey || !mark ? null : <View style={styles.lowMark}>{mark}</View>}
        </View>
        {labelUnderCount ? (
          // "Excused" / "Absent" takes the place of the progress bar (which means nothing for a player who
          // is not counted against the minimum). Beside the count it was cut short on narrow phones.
          <View style={styles.statusLine}>{statusText}</View>
        ) : (
          <MiniBar
            fraction={absent ? 0 : progress.fraction}
            // On a filled tile the bar is drawn in the tile's own text colour; the pill carries the status colour.
            fill={on ? colors.onPrimary : status === 'active' ? tone.solid : colors.textTertiary}
            track={on ? colors.primaryPressed : absent ? 'transparent' : colors.surfaceAlt}
            style={styles.bar}
          />
        )}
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
  // The number line and the name line together are 46pt tall; a name-only tile uses the same 46pt.
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Spacing.xs },
  number: { flexShrink: 1, fontSize: 26, lineHeight: 30 },
  number3: { fontSize: 23 },
  number4: { fontSize: 19 },
  nameBlock: { minHeight: 46, paddingTop: 3 },
  name: { fontSize: 12, lineHeight: 16 },
  countRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 22, marginTop: Spacing.xs },
  // The bar and the status line take up the same 10pt, so a tile keeps its height when a player is excused.
  // (The 14pt line of text runs 4pt into the tile's bottom padding, which is what the padding is for.)
  bar: { marginTop: 6 },
  statusLine: { height: 10, flexDirection: 'row', alignItems: 'flex-start' },
  statusLabel: { flexShrink: 1, fontSize: 11, lineHeight: 14 },
  countRowNameOnly: { justifyContent: 'space-between', gap: Spacing.xs },
  // Sits a little into the tile's padding, so even "35/35" fits beside it on the narrowest phones.
  // The fixed height stops the icon's own line box (a little taller than the icon) from stretching the row.
  lowMark: { height: 20, justifyContent: 'center', marginLeft: 'auto', marginRight: -4 },
});
