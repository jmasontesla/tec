import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText, Card, EmptyState, ListRow, Screen, TeamBadge } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLiveQuery } from '@/db/provider';
import { listTeams } from '@/db/repos/teams';
import type { ID } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { NewGameForm } from './NewGameForm';

export interface NewGameScreenProps {
  /** The team to start a game for. Without it the coach is asked (or the only team is used). */
  teamId?: ID;
}

/**
 * "Start a game". Works out which team the game is for, then shows the form:
 * opponent, date, this game's minimum, and who is here today.
 */
export function NewGameScreen({ teamId: givenTeamId }: NewGameScreenProps) {
  const router = useRouter();
  const { colors } = useTheme();
  const [pickedTeamId, setPickedTeamId] = useState<ID | null>(null);
  // The list of teams is only needed when the screen was opened without one.
  const teams = useLiveQuery(
    (db) => (givenTeamId ? Promise.resolve([]) : listTeams(db)),
    [givenTeamId],
    ['teams', 'players', 'games']
  );

  const onlyTeamId = teams.data?.length === 1 ? teams.data[0].id : null;
  const teamId = givenTeamId || pickedTeamId || onlyTeamId;

  if (teamId) {
    return (
      <NewGameForm
        // A different team means a different roster: start the form afresh.
        key={teamId}
        teamId={teamId}
        // After choosing from the list, "back" returns to the list rather than leaving the screen.
        onBack={pickedTeamId && !givenTeamId ? () => setPickedTeamId(null) : undefined}
      />
    );
  }

  if (teams.loading) {
    return (
      <Screen title="New game" testID="new-game-screen">
        <View style={styles.loading}>
          <ActivityIndicator color={colors.textTertiary} />
        </View>
      </Screen>
    );
  }

  const list = teams.data ?? [];
  if (list.length === 0) {
    return (
      <Screen title="New game" testID="new-game-screen">
        <EmptyState
          icon="people-outline"
          title="Create a team first"
          message="A game needs a team and its players. It only takes a minute to set one up."
          actionLabel="Create a team"
          actionIcon="add"
          // Replaces this screen, so "back" from the new team does not land on an empty page.
          onAction={() => router.replace('/team/new')}
          testID="new-game-no-teams"
        />
      </Screen>
    );
  }

  return (
    <Screen title="New game" subtitle="Which team is playing?" testID="new-game-screen">
      <AppText color="textSecondary" style={styles.lead}>
        Choose the team this game is for.
      </AppText>
      <Card flush>
        {list.map((team, index) => {
          const players = `${team.playerCount} ${team.playerCount === 1 ? 'player' : 'players'}`;
          return (
            <ListRow
              key={team.id}
              title={team.name}
              subtitle={team.liveGameId ? `${players} · game in progress` : players}
              left={<TeamBadge name={team.name} color={team.color} />}
              onPress={() => setPickedTeamId(team.id)}
              divider={index < list.length - 1}
              testID={`choose-team-${index}`}
            />
          );
        })}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xxxl * 2, alignItems: 'center' },
  lead: { marginBottom: Spacing.md, paddingHorizontal: Spacing.xs },
});
