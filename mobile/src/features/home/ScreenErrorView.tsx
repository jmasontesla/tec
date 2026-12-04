import { useRouter, type ErrorBoundaryProps } from 'expo-router';
import { StyleSheet } from 'react-native';

import { AppText, EmptyState, Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';

/**
 * Shown in place of a screen that failed unexpectedly. The rest of the app
 * (the other screens, the saved data) is unaffected, so the coach can try the
 * screen again or go back to their teams.
 */
export function ScreenErrorView({ error, retry }: ErrorBoundaryProps) {
  const router = useRouter();
  return (
    <Screen title="Something went wrong" testID="screen-error">
      <EmptyState
        icon="alert-circle-outline"
        title="This screen hit a problem"
        message="Your teams and games are safe. Try again, or go back to your teams."
        actionLabel="Try again"
        onAction={() => void retry()}
        actionTestID="screen-error-retry"
        secondaryLabel="Go to my teams"
        onSecondary={() => router.dismissTo('/')}
        secondaryTestID="screen-error-home"
      />
      <AppText variant="caption" color="textTertiary" align="center" selectable style={styles.detail}>
        {error.message}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  detail: { marginTop: Spacing.lg },
});
