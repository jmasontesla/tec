import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button, EmptyState, Screen, type IconName } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { ID } from '@/domain/types';
import { useTheme } from '@/state/settings';

/**
 * The frame of a screen while it waits for the database. That normally takes a
 * few milliseconds, so the spinner only appears if the wait drags on - a
 * spinner that flashes for an instant is worse than none.
 */
export function LoadingScreen({ title = '' }: { title?: string }) {
  const { colors } = useTheme();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Screen title={title} testID="loading-screen">
      {slow ? (
        <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel="Loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : null}
    </Screen>
  );
}

export interface MissingScreenProps {
  title: string;
  icon: IconName;
  heading: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
  testID: string;
}

/**
 * A full screen "this is not here (any more)" message with one way out.
 * (The button is ours rather than EmptyState's so that it stays centred on a tablet.)
 */
export function MissingScreen({ title, icon, heading, message, actionLabel, onAction, testID }: MissingScreenProps) {
  return (
    <Screen title={title} testID={testID}>
      <EmptyState icon={icon} title={heading} message={message} />
      <View style={styles.action}>
        <Button title={actionLabel} onPress={onAction} size="lg" fullWidth testID={`${testID}-action`} />
      </View>
    </Screen>
  );
}

/** Shown when a link points at a team that has been deleted. */
export function TeamNotFoundScreen() {
  const router = useRouter();
  return (
    <MissingScreen
      title="Team"
      icon="help-buoy-outline"
      heading="Team not found"
      message="This team is no longer on this phone. It may have been deleted."
      actionLabel="Back to my teams"
      onAction={() => router.dismissTo('/')}
      testID="team-not-found"
    />
  );
}

/** Shown when a link points at a player or lineup that is no longer on the team. */
export function ItemNotFoundScreen({ what, teamId }: { what: 'player' | 'lineup'; teamId: ID }) {
  const router = useRouter();
  return (
    <MissingScreen
      title={what === 'player' ? 'Player' : 'Lineup'}
      icon="help-buoy-outline"
      heading={what === 'player' ? 'Player not found' : 'Lineup not found'}
      message={
        what === 'player'
          ? 'This player is no longer on the roster.'
          : 'This lineup is no longer saved for this team.'
      }
      actionLabel="Back to the team"
      onAction={() => router.dismissTo({ pathname: '/team/[teamId]', params: { teamId } })}
      testID={`${what}-not-found`}
    />
  );
}

/** Shown if the database could not be read at all (very rare). */
export function LoadFailedScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <MissingScreen
      title=""
      icon="cloud-offline-outline"
      heading="Couldn’t load this"
      message="Something went wrong reading your data. Please try again."
      actionLabel="Try again"
      onAction={onRetry}
      testID="load-failed"
    />
  );
}

/**
 * The latest value that was not null / undefined.
 *
 * Why: when a form deletes its own record (team, player, lineup) the live
 * query reports "gone" a moment before the screen has finished closing. This
 * keeps the form on screen for that moment instead of flashing "not found".
 */
export function useLastDefined<T>(value: T | null | undefined): T | null {
  const [last, setLast] = useState<T | null>(value ?? null);
  // Storing a value from a previous render: the one case where setting state while rendering is the React way.
  if (value != null && value !== last) setLast(value);
  return value ?? last;
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xxxl, alignItems: 'center' },
  action: { alignSelf: 'center', width: '100%', maxWidth: 360, paddingHorizontal: Spacing.xl },
});
