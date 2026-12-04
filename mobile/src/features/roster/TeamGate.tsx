import { useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { EmptyState, Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLiveQuery, type LiveQuery } from '@/db/provider';
import { listPlayers } from '@/db/repos/players';
import { getTeam } from '@/db/repos/teams';
import type { Player, Team } from '@/domain/types';
import { useTheme } from '@/state/settings';

export interface TeamRoster {
  team: Team;
  /** The current roster, ordered by jersey number. */
  players: Player[];
}

/** A team and its current roster, kept fresh. `data` is null when the team does not exist (any more). */
export function useTeamRoster(teamId: string | undefined): LiveQuery<TeamRoster | null> {
  return useLiveQuery(
    async (db) => {
      if (!teamId) return null;
      const team = await getTeam(db, teamId);
      return team ? { team, players: await listPlayers(db, teamId) } : null;
    },
    [teamId],
    ['teams', 'players']
  );
}

/** A screen that is still loading its data. */
export function LoadingScreen({ title }: { title: string }) {
  const { colors } = useTheme();
  return (
    <Screen title={title}>
      <View style={styles.loading} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    </Screen>
  );
}

/** Shown when the team in the address has been deleted, or the data could not be read. */
export function TeamMissingScreen({ title, failed = false, onRetry }: { title: string; failed?: boolean; onRetry?: () => void }) {
  const router = useRouter();
  const home = () => router.replace('/');
  return (
    <Screen title={title} onBack={home}>
      {failed ? (
        <EmptyState
          icon="alert-circle-outline"
          title="Something went wrong"
          message="This team could not be opened. Please try again."
          actionLabel="Try again"
          onAction={onRetry}
          secondaryLabel="Back to home"
          onSecondary={home}
          testID="team-load-failed"
        />
      ) : (
        <EmptyState
          icon="help-circle-outline"
          title="This team is not here any more"
          message="It may have been deleted. Your other teams are on the home screen."
          actionLabel="Back to home"
          onAction={home}
          actionIcon="home-outline"
          testID="team-not-found"
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xxxl * 2, alignItems: 'center' },
});
