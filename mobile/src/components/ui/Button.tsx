import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  title: string;
  onPress: () => void;
  /** primary = filled brand colour, secondary = outlined, ghost = text only. Default "primary". */
  variant?: ButtonVariant;
  /** Default "md" (48pt tall). "lg" is 56pt for the main action on a screen. */
  size?: ButtonSize;
  icon?: IconName;
  /** Put the icon after the title instead of before it. */
  iconRight?: boolean;
  disabled?: boolean;
  /** Show a spinner and ignore presses. */
  loading?: boolean;
  /** Stretch to the full width of the parent. Default false. */
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}

const HEIGHT: Record<ButtonSize, number> = { sm: 38, md: MIN_TOUCH, lg: 56 };
const PADDING: Record<ButtonSize, number> = { sm: Spacing.md, md: Spacing.lg, lg: Spacing.xl };
const ICON: Record<ButtonSize, number> = { sm: 16, md: 20, lg: 22 };

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight = false,
  disabled = false,
  loading = false,
  fullWidth = false,
  style,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const { colors } = useTheme();
  const inactive = disabled || loading;

  const look = {
    primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.onPrimary, border: 'transparent' },
    secondary: { bg: colors.surface, pressed: colors.surfacePressed, fg: colors.text, border: colors.borderStrong },
    ghost: { bg: 'transparent', pressed: colors.surfacePressed, fg: colors.primaryStrong, border: 'transparent' },
    danger: { bg: colors.danger, pressed: colors.dangerStrong, fg: colors.onDanger, border: 'transparent' },
    dangerGhost: { bg: 'transparent', pressed: colors.dangerSoft, fg: colors.danger, border: 'transparent' },
  }[variant];

  const iconNode = icon ? <Icon name={icon} size={ICON[size]} color={look.fg} /> : null;

  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      aria-busy={loading}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: HEIGHT[size],
          paddingHorizontal: PADDING[size],
          backgroundColor: pressed ? look.pressed : look.bg,
          borderColor: look.border,
          opacity: inactive ? 0.45 : 1,
          alignSelf: fullWidth ? 'stretch' : 'auto',
        },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <View style={styles.content}>
          {!iconRight && iconNode}
          <AppText
            variant={size === 'sm' ? 'label' : 'bodyStrong'}
            color={look.fg}
            weight="700"
            numberOfLines={1}
            style={styles.title}>
            {title}
          </AppText>
          {iconRight && iconNode}
        </View>
      )}
    </Pressable>
  );
}

export interface IconButtonProps {
  icon: IconName;
  onPress: () => void;
  /** Required: what the button does, for screen readers. */
  accessibilityLabel: string;
  /** Icon size in points. The tap target is always 48pt. Default 24. */
  size?: number;
  color?: string;
  /** Draw a soft filled circle behind the icon. */
  filled?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  size = 24,
  color,
  filled = false,
  disabled = false,
  style,
  testID,
}: IconButtonProps) {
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
        styles.iconButton,
        {
          backgroundColor: pressed ? colors.surfacePressed : filled ? colors.surfaceAlt : 'transparent',
          opacity: disabled ? 0.35 : 1,
        },
        style,
      ]}>
      <Icon name={icon} size={size} color={color ?? colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  title: {
    flexShrink: 1,
  },
  iconButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
