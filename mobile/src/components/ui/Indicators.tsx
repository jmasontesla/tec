import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, Spacing, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export interface BadgeProps {
  label: string;
  tone?: Tone;
  icon?: IconName;
  /** Filled with the strong colour instead of the soft tint. */
  solid?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A small status pill: "Met", "Short 3", "Absent", "Live". */
export function Badge({ label, tone = 'neutral', icon, solid = false, style, testID }: BadgeProps) {
  const { colors } = useTheme();
  const c = toneColors(colors, tone);
  const fg = solid ? c.onSolid : c.fg;
  return (
    <View style={[styles.badge, { backgroundColor: solid ? c.solid : c.bg }, style]} testID={testID}>
      {icon ? <Icon name={icon} size={13} color={fg} /> : null}
      <AppText variant="caption" color={fg} weight="700" numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

export interface ProgressBarProps {
  /** 0..1 */
  fraction: number;
  tone?: Tone;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

export function ProgressBar({ fraction, tone = 'primary', height = 6, style }: ProgressBarProps) {
  const { colors } = useTheme();
  const c = toneColors(colors, tone);
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <View
      style={[{ height, borderRadius: height / 2, backgroundColor: colors.surfaceAlt, overflow: 'hidden' }, style]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}>
      <View style={{ width: `${pct * 100}%`, height, borderRadius: height / 2, backgroundColor: c.solid }} />
    </View>
  );
}

export interface TeamBadgeProps {
  name: string;
  color: string;
  size?: number;
}

/** A coloured circle with the team's initials. */
export function TeamBadge({ name, color, size = 44 }: TeamBadgeProps) {
  const { scheme } = useTheme();
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length === 0
      ? '?'
      : words.length === 1
        ? words[0].slice(0, 2).toUpperCase()
        : (words[0][0] + words[1][0]).toUpperCase();
  return (
    <View
      style={[
        styles.teamBadge,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
        // A dark team colour (black, navy) would melt into the dark background without an edge.
        scheme === 'dark' && styles.teamBadgeEdge,
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <AppText color="#FFFFFF" weight="800" style={{ fontSize: size * 0.38, lineHeight: size * 0.5 }}>
        {initials}
      </AppText>
    </View>
  );
}

export interface JerseyProps {
  number: string;
  size?: number;
  /** Filled with the brand colour (e.g. the player is on the field). */
  active?: boolean;
}

/** A rounded square showing a jersey number, used at the start of roster rows. */
export function Jersey({ number, size = 44, active = false }: JerseyProps) {
  const { colors } = useTheme();
  const text = number.trim() || '–';
  return (
    <View
      style={[
        styles.jersey,
        {
          width: size,
          height: size,
          backgroundColor: active ? colors.primary : colors.surfaceAlt,
        },
      ]}>
      <AppText
        variant="number"
        color={active ? 'onPrimary' : 'text'}
        style={{ fontSize: text.length > 2 ? size * 0.32 : size * 0.42, lineHeight: size * 0.52 }}
        numberOfLines={1}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
  },
  teamBadge: { alignItems: 'center', justifyContent: 'center' },
  teamBadgeEdge: { borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.34)' },
  jersey: { borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
});
