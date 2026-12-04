import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText, Card, Icon, type IconName } from '@/components/ui';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/state/settings';

export interface OptionCardProps {
  icon: IconName;
  title: string;
  /** One line saying what happens when the option is chosen. */
  description: string;
  onPress: () => void;
  /** Show a spinner in place of the arrow while the option's action is running. */
  busy?: boolean;
  testID?: string;
}

/**
 * A large, clearly labelled choice: icon, title and a one-line description.
 * Used wherever the coach picks one of a few ways to do something.
 */
export function OptionCard({ icon, title, description, onPress, busy = false, testID }: OptionCardProps) {
  const { colors } = useTheme();
  return (
    <Card onPress={onPress} accessibilityLabel={`${title}. ${description}`} testID={testID} style={styles.card}>
      <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
        <Icon name={icon} size={26} color="primaryStrong" />
      </View>
      <View style={styles.text}>
        <AppText variant="subheading">{title}</AppText>
        <AppText variant="caption" color="textSecondary">
          {description}
        </AppText>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Icon name="chevron-forward" size={18} color="textTertiary" />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: MIN_TOUCH + Spacing.xxl,
  },
  icon: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 2 },
});
