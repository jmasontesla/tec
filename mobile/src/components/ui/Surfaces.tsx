import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH, Radius, Spacing, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export interface CardProps {
  children: ReactNode;
  /** Makes the whole card tappable. */
  onPress?: () => void;
  /** Remove the default inner padding (for cards that contain rows). */
  flush?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

/** A rounded surface that groups related content. */
export function Card({ children, onPress, flush = false, style, accessibilityLabel, testID }: CardProps) {
  const { colors } = useTheme();
  const base: StyleProp<ViewStyle> = [
    styles.card,
    { backgroundColor: colors.surface, borderColor: colors.border, padding: flush ? 0 : Spacing.lg },
  ];
  if (!onPress) {
    return (
      <View style={[base, style]} testID={testID}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={({ pressed }) => [base, pressed && { backgroundColor: colors.surfacePressed }, style]}>
      {children}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// ListRow
// ---------------------------------------------------------------------------

export interface ListRowProps {
  title: string;
  subtitle?: string;
  /** Leading element (icon, badge, jersey number ...). */
  left?: ReactNode;
  /** Shorthand for a leading icon. */
  icon?: IconName;
  /** Trailing element (value text, switch, badge ...). */
  right?: ReactNode;
  /** Show a chevron at the far right. Default: true when `onPress` is set and there is no `right`. */
  chevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Colour the title red (destructive actions). */
  destructive?: boolean;
  disabled?: boolean;
  /** Draw a hairline under the row. Use on every row of a group except the last. */
  divider?: boolean;
  accessibilityLabel?: string;
  /**
   * Set for rows that work as a checkbox (picking players for a lineup, marking
   * attendance). Screen readers then announce the row as checked / not checked.
   */
  checked?: boolean;
  testID?: string;
}

/** One row of a list or settings group. Place rows inside <Card flush>. */
export function ListRow({
  title,
  subtitle,
  left,
  icon,
  right,
  chevron,
  onPress,
  onLongPress,
  destructive = false,
  disabled = false,
  divider = false,
  accessibilityLabel,
  checked,
  testID,
}: ListRowProps) {
  const { colors } = useTheme();
  const showChevron = chevron ?? (onPress !== undefined && right === undefined);
  const content = (
    <>
      {left ?? (icon ? <Icon name={icon} size={22} color={destructive ? 'danger' : 'textSecondary'} /> : null)}
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" color={destructive ? 'danger' : 'text'} numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={3}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right}
      {showChevron ? <Icon name="chevron-forward" size={18} color="textTertiary" /> : null}
    </>
  );
  const rowStyle: StyleProp<ViewStyle> = [
    styles.row,
    divider && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    disabled && { opacity: 0.45 },
  ];
  if (!onPress && !onLongPress) {
    return (
      <View style={rowStyle} testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
      accessibilityState={checked === undefined ? { disabled } : { disabled, checked }}
      // react-native-web does not turn accessibilityState into ARIA attributes.
      aria-checked={checked}
      testID={testID}
      style={({ pressed }) => [rowStyle, pressed && { backgroundColor: colors.surfacePressed }]}>
      {content}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

export interface SectionProps {
  /** Small all-caps label above the content. */
  title?: string;
  /** Element at the right end of the title line (e.g. a small "Add" button). */
  action?: ReactNode;
  /** Helper text under the content. */
  footnote?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A titled block of content with standard vertical spacing. */
export function Section({ title, action, footnote, children, style }: SectionProps) {
  return (
    <View style={[styles.section, style]}>
      {title || action ? (
        <View style={styles.sectionHeader}>
          <AppText variant="overline" color="textSecondary" style={styles.sectionTitle} accessibilityRole="header">
            {title ?? ''}
          </AppText>
          {action}
        </View>
      ) : null}
      {children}
      {footnote ? (
        <AppText variant="caption" color="textSecondary" style={styles.footnote}>
          {footnote}
        </AppText>
      ) : null}
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: inset }} />;
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  message?: string;
  /** Primary call to action. */
  actionLabel?: string;
  onAction?: () => void;
  actionIcon?: IconName;
  /** Optional second, quieter action. */
  secondaryLabel?: string;
  onSecondary?: () => void;
  testID?: string;
  /** testIDs for the two buttons. */
  actionTestID?: string;
  secondaryTestID?: string;
}

/** Friendly placeholder for a list with nothing in it yet. */
export function EmptyState({
  icon,
  title,
  message,
  actionLabel,
  onAction,
  actionIcon,
  secondaryLabel,
  onSecondary,
  testID,
  actionTestID,
  secondaryTestID,
}: EmptyStateProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.empty} testID={testID}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
        <Icon name={icon} size={34} color="primaryStrong" />
      </View>
      <AppText variant="heading" align="center">
        {title}
      </AppText>
      {message ? (
        <AppText color="textSecondary" align="center" style={styles.emptyMessage}>
          {message}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <Button
          title={actionLabel}
          onPress={onAction}
          icon={actionIcon}
          size="lg"
          style={styles.emptyAction}
          testID={actionTestID}
        />
      ) : null}
      {secondaryLabel && onSecondary ? (
        <Button title={secondaryLabel} onPress={onSecondary} variant="ghost" testID={secondaryTestID} />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

export interface BannerProps {
  tone?: Tone;
  icon?: IconName;
  title: string;
  message?: string;
  /** Makes the banner tappable and shows a chevron. */
  onPress?: () => void;
  /** Small text button inside the banner. */
  actionLabel?: string;
  onAction?: () => void;
  actionTestID?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** A coloured notice: tips, warnings, "game in progress", results. */
export function Banner({
  tone = 'primary',
  icon,
  title,
  message,
  onPress,
  actionLabel,
  onAction,
  actionTestID,
  style,
  testID,
}: BannerProps) {
  const { colors } = useTheme();
  const c = toneColors(colors, tone);
  const body = (
    <>
      {icon ? <Icon name={icon} size={24} color={c.fg} /> : null}
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" color={c.fg}>
          {title}
        </AppText>
        {message ? (
          <AppText variant="caption" color={c.fg}>
            {message}
          </AppText>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          testID={actionTestID}
          style={({ pressed }) => [styles.bannerAction, { borderColor: c.fg, opacity: pressed ? 0.6 : 1 }]}>
          <AppText variant="label" color={c.fg}>
            {actionLabel}
          </AppText>
        </Pressable>
      ) : null}
      {onPress ? <Icon name="chevron-forward" size={18} color={c.fg} /> : null}
    </>
  );
  const boxStyle: StyleProp<ViewStyle> = [styles.banner, { backgroundColor: c.bg }, style];
  if (!onPress) {
    return (
      <View style={boxStyle} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={message ? `${title}. ${message}` : title}
      testID={testID}
      style={({ pressed }) => [boxStyle, pressed && { opacity: 0.8 }]}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    minHeight: MIN_TOUCH + 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  rowText: { flex: 1, gap: 2 },
  section: { marginTop: Spacing.xl, gap: Spacing.sm },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
    paddingHorizontal: Spacing.xs,
  },
  sectionTitle: { flex: 1 },
  footnote: { paddingHorizontal: Spacing.xs },
  empty: {
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.xxxl,
    gap: Spacing.sm,
  },
  emptyIcon: {
    width: 76,
    height: 76,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  emptyMessage: { maxWidth: 360 },
  // Full width on a phone; on a tablet it stays in the middle, under the centred text.
  emptyAction: { marginTop: Spacing.md, alignSelf: 'center', maxWidth: 360, width: '100%' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  bannerAction: {
    minHeight: 40,
    justifyContent: 'center',
    borderWidth: 1.5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
  },
});
