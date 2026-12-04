import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/state/settings';

export interface Step {
  title: string;
  detail?: string;
}

/** A short numbered how-to list (the welcome screen and "How MinPlay works"). */
export function NumberedSteps({ steps }: { steps: readonly Step[] }) {
  const { colors } = useTheme();
  return (
    <View style={styles.list}>
      {steps.map((step, index) => (
        <View
          key={step.title}
          style={styles.step}
          // Read each step as one sentence instead of three separate fragments.
          accessible
          accessibilityLabel={`Step ${index + 1}. ${step.title}.${step.detail ? ` ${step.detail}` : ''}`}>
          <View style={[styles.number, { backgroundColor: colors.primarySoft }]}>
            <AppText variant="subheading" color="primaryStrong">
              {index + 1}
            </AppText>
          </View>
          <View style={styles.text}>
            <AppText variant="bodyStrong">{step.title}</AppText>
            {step.detail ? <AppText color="textSecondary">{step.detail}</AppText> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const NUMBER_SIZE = 32;

const styles = StyleSheet.create({
  list: { gap: Spacing.lg },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  number: {
    width: NUMBER_SIZE,
    height: NUMBER_SIZE,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Nudge the text down so that its first line is centred on the number.
  text: { flex: 1, gap: Spacing.xxs, paddingTop: Spacing.xs },
});
