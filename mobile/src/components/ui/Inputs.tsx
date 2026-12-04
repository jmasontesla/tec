import { useState, type Ref } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { MIN_TOUCH, Radius, Spacing, Typography } from '@/constants/theme';
import { tapFeedback } from '@/lib/haptics';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

// ---------------------------------------------------------------------------
// TextField
// ---------------------------------------------------------------------------

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'ref'> {
  /** Label shown above the input. */
  label?: string;
  /** Helper text shown under the input. */
  help?: string;
  /** Error text; replaces the helper text and turns the border red. */
  error?: string | null;
  /** Extra style for the outer container. */
  containerStyle?: StyleProp<ViewStyle>;
  /** Extra style for the input itself (for example centred text for a jersey number). */
  inputStyle?: StyleProp<TextStyle>;
  /** To focus the field from code: `ref.current?.focus()`. */
  ref?: Ref<TextInputInstance>;
}

/** A labelled text input with helper / error text. */
export function TextField({
  label,
  help,
  error,
  containerStyle,
  inputStyle,
  ref,
  onFocus,
  onBlur,
  ...input
}: TextFieldProps) {
  const { colors, scheme } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.primary : colors.borderStrong;
  return (
    <View style={[styles.field, containerStyle]}>
      {label ? (
        <AppText variant="label" color="textSecondary">
          {label}
        </AppText>
      ) : null}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.textTertiary}
        selectionColor={colors.primary}
        keyboardAppearance={scheme}
        accessibilityLabel={label}
        maxFontSizeMultiplier={1.4}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          Typography.body,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor,
            borderWidth: focused || error ? 2 : 1,
            // keep the text from shifting when the border gets thicker
            paddingHorizontal: focused || error ? Spacing.md - 1 : Spacing.md,
          },
          input.multiline ? styles.multiline : null,
          inputStyle,
        ]}
      />
      {error ? (
        <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : help ? (
        <AppText variant="caption" color="textSecondary">
          {help}
        </AppText>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// NumberStepper
// ---------------------------------------------------------------------------

export interface NumberStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Text read by screen readers, e.g. "Minimum plays". */
  accessibilityLabel: string;
  /** Short unit shown after the number, e.g. "plays". */
  suffix?: string;
  testID?: string;
}

/** A compact  [-]  12  [+]  control for small whole numbers. */
export function NumberStepper({
  value,
  onChange,
  min = 0,
  max = 99,
  step = 1,
  accessibilityLabel,
  suffix,
  testID,
}: NumberStepperProps) {
  const { colors } = useTheme();
  const set = (next: number) => {
    const clamped = Math.min(max, Math.max(min, next));
    if (clamped !== value) {
      tapFeedback();
      onChange(clamped);
    }
  };
  const button = (icon: IconName, delta: number, label: string, disabled: boolean) => (
    <Pressable
      onPress={() => set(value + delta)}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${accessibilityLabel}`}
      testID={testID ? `${testID}-${delta > 0 ? 'plus' : 'minus'}` : undefined}
      style={({ pressed }) => [
        styles.stepButton,
        { backgroundColor: pressed ? colors.surfacePressed : colors.surfaceAlt, opacity: disabled ? 0.35 : 1 },
      ]}>
      <Icon name={icon} size={22} color="text" />
    </Pressable>
  );
  return (
    <View
      style={styles.stepper}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min, max, now: value, text: suffix ? `${value} ${suffix}` : String(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => set(value + (e.nativeEvent.actionName === 'increment' ? step : -step))}
      testID={testID}>
      {button('remove', -step, 'Decrease', value <= min)}
      <View style={styles.stepValue}>
        <AppText variant="number" align="center" testID={testID ? `${testID}-value` : undefined}>
          {value}
        </AppText>
        {suffix ? (
          <AppText variant="caption" color="textSecondary" align="center" numberOfLines={1}>
            {suffix}
          </AppText>
        ) : null}
      </View>
      {button('add', step, 'Increase', value >= max)}
    </View>
  );
}

// ---------------------------------------------------------------------------
// SegmentedControl
// ---------------------------------------------------------------------------

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Small count shown after the label. */
  count?: number;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A row of mutually exclusive choices (2-4 options). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
  testID,
}: SegmentedControlProps<T>) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.segments, { backgroundColor: colors.surfaceAlt }, style]}
      accessibilityRole="tablist"
      testID={testID}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (!selected) {
                tapFeedback();
                onChange(option.value);
              }
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            // react-native-web does not turn accessibilityState into ARIA attributes.
            aria-selected={selected}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityLabel={option.count != null ? `${option.label}, ${option.count}` : option.label}
            testID={testID ? `${testID}-${option.value}` : undefined}
            style={[
              styles.segment,
              selected && { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
            ]}>
            {option.icon ? <Icon name={option.icon} size={16} color={selected ? 'text' : 'textSecondary'} /> : null}
            <AppText variant="label" color={selected ? 'text' : 'textSecondary'} numberOfLines={1}>
              {option.label}
            </AppText>
            {option.count != null ? (
              <AppText variant="caption" color={selected ? 'primaryStrong' : 'textTertiary'}>
                {option.count}
              </AppText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Chip
// ---------------------------------------------------------------------------

export interface ChipProps {
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  icon?: IconName;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}

/** A small pill button: filters, quick picks, saved lineups. */
export function Chip({
  label,
  onPress,
  onLongPress,
  selected = false,
  icon,
  disabled = false,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: ChipProps) {
  const { colors } = useTheme();
  const fg = selected ? colors.onPrimary : colors.text;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || (!onPress && !onLongPress)}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected, disabled }}
      aria-pressed={selected}
      testID={testID}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.primary : pressed ? colors.surfacePressed : colors.surface,
          borderColor: selected ? colors.primary : colors.borderStrong,
          opacity: disabled ? 0.45 : 1,
        },
      ]}>
      {icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <AppText variant="label" color={fg} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// SwitchRow
// ---------------------------------------------------------------------------

/** react-native-web's Switch takes its "on" thumb colour from a web-only prop. */
const WEB_SWITCH_PROPS = Platform.OS === 'web' ? ({ activeThumbColor: '#FFFFFF' } as object) : null;

export interface SwitchRowProps {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  icon?: IconName;
  divider?: boolean;
  testID?: string;
}

/** A settings row with an on/off switch. Place inside <Card flush>. */
export function SwitchRow({ title, subtitle, value, onValueChange, icon, divider = false, testID }: SwitchRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      aria-checked={value}
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      testID={testID}
      style={[
        styles.switchRow,
        divider && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
      ]}>
      {icon ? <Icon name={icon} size={22} color="textSecondary" /> : null}
      <View style={styles.switchText}>
        <AppText variant="bodyStrong">{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="textSecondary">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ true: colors.primary, false: colors.borderStrong }}
        thumbColor="#FFFFFF"
        ios_backgroundColor={colors.borderStrong}
        {...WEB_SWITCH_PROPS}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: {
    minHeight: MIN_TOUCH + 2,
    borderRadius: Radius.md,
    paddingVertical: Spacing.md,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  stepButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: { minWidth: 56, alignItems: 'center' },
  segments: {
    flexDirection: 'row',
    borderRadius: Radius.md,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: Radius.md - 3,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: Spacing.sm,
  },
  chip: {
    minHeight: 38,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
  },
  switchRow: {
    minHeight: MIN_TOUCH + 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  switchText: { flex: 1, gap: 2 },
});
