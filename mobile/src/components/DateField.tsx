import { StyleSheet, View } from 'react-native';

import { AppText, IconButton } from '@/components/ui';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { formatGameDate, shiftISODate, todayISO } from '@/lib/dates';
import { useTheme } from '@/state/settings';

export interface DateFieldProps {
  /** "YYYY-MM-DD" */
  value: string;
  onChange: (value: string) => void;
  label?: string;
  testID?: string;
}

/**
 * A simple date control for game dates: the date in words with buttons for the
 * day before and after. Games are almost always "today", so a full calendar
 * would only slow coaches down.
 */
export function DateField({ value, onChange, label = 'Date', testID }: DateFieldProps) {
  const { colors } = useTheme();
  const today = todayISO();
  const relative = value === today ? 'Today' : value === shiftISODate(today, -1) ? 'Yesterday' : value === shiftISODate(today, 1) ? 'Tomorrow' : null;
  return (
    <View style={styles.field} testID={testID}>
      <AppText variant="label" color="textSecondary">
        {label}
      </AppText>
      <View style={[styles.box, { backgroundColor: colors.surface, borderColor: colors.borderStrong }]}>
        <IconButton
          icon="chevron-back"
          onPress={() => onChange(shiftISODate(value, -1))}
          accessibilityLabel="Previous day"
          testID={testID ? `${testID}-prev` : undefined}
        />
        <View style={styles.text} accessible accessibilityLabel={`${label}: ${formatGameDate(value)}`}>
          <AppText variant="bodyStrong" align="center" testID={testID ? `${testID}-value` : undefined}>
            {formatGameDate(value)}
          </AppText>
          {relative ? (
            <AppText variant="caption" color="textSecondary" align="center">
              {relative}
            </AppText>
          ) : null}
        </View>
        <IconButton
          icon="chevron-forward"
          onPress={() => onChange(shiftISODate(value, 1))}
          accessibilityLabel="Next day"
          testID={testID ? `${testID}-next` : undefined}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  box: {
    minHeight: MIN_TOUCH + 2,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.xs,
  },
  text: { flex: 1, paddingVertical: Spacing.xs },
});
