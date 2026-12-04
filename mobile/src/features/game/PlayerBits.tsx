/**
 * The two small pieces every player tile and row share: the "5/8" count pill
 * and the thin progress bar under it.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText, Icon } from '@/components/ui';
import { Radius, toneColors } from '@/constants/theme';
import type { Standing } from '@/domain/stats';
import { useTheme } from '@/state/settings';

import { countText, standingTone } from './gameView';

/** Tile text grows only a little with the system font size, so big-text users never get clipped numbers. */
export const TILE_FONT_SCALE = 1.15;

export interface CountPillProps {
  total: number;
  minPlays: number;
  standing: Standing;
  /** A narrower pill (no check mark, less padding) for the places where it shares a line with something else. */
  compact?: boolean;
}

/**
 * "5/8" on its own tinted background. Carrying its own background keeps the
 * status colour readable whether the tile behind it is white, dark or the
 * brand blue; the check mark means "met" for anyone who cannot tell the
 * colours apart.
 */
export function CountPill({ total, minPlays, standing, compact = false }: CountPillProps) {
  const { colors } = useTheme();
  const tone = toneColors(colors, standingTone(standing));
  return (
    <View style={[styles.pill, compact && styles.pillCompact, { backgroundColor: tone.bg }]}>
      {standing === 'met' && !compact ? <Icon name="checkmark-sharp" size={12} color={tone.fg} /> : null}
      <AppText variant="label" color={tone.fg} weight="800" numberOfLines={1} maxFontSizeMultiplier={TILE_FONT_SCALE} style={styles.pillText}>
        {countText(total, minPlays)}
      </AppText>
    </View>
  );
}

export interface MiniBarProps {
  /** 0..1 */
  fraction: number;
  /** Colour of the filled part. */
  fill: string;
  /** Colour of the empty part. */
  track: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A 4pt progress bar whose two colours are chosen by the caller (the UI kit's
 * ProgressBar always draws a light track, which disappears on a filled tile).
 */
export function MiniBar({ fraction, fill, track, style }: MiniBarProps) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <View style={[styles.bar, { backgroundColor: track }, style]}>
      <View style={[styles.barFill, { width: `${pct * 100}%`, backgroundColor: fill }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 22,
    borderRadius: Radius.pill,
    paddingHorizontal: 7,
  },
  pillCompact: { paddingHorizontal: 6 },
  pillText: { fontVariant: ['tabular-nums'], lineHeight: 18 },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden' },
  barFill: { height: 4, borderRadius: 2 },
});
