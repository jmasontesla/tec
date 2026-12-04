import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { Banner, Card, ListRow, Screen, Section, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { listGames } from '@/db/repos/games';
import { listPlayers } from '@/db/repos/players';
import { deleteTeam, getTeam, updateTeam } from '@/db/repos/teams';
import { formatCount } from '@/domain/stats';
import type { Team } from '@/domain/types';
import { successFeedback } from '@/lib/haptics';

import { useBackTo } from './navigation';
import { BRIEF_TOAST_MS, attempt } from './roster';
import { LoadFailedScreen, LoadingScreen, TeamNotFoundScreen, useLastDefined } from './States';
import { TeamForm, TeamFormFooter, useTeamForm } from './TeamForm';
import { draftFromTeam } from './teamDraft';

/** "/team/[teamId]/edit" - change a team's name, colour, sport and rule, or delete the team. */
export function EditTeamScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const team = useLiveQuery((db) => getTeam(db, teamId), [teamId], ['teams']);
  // Set while this screen deletes its own team, so the form stays up until the screen has closed.
  const [closing, setClosing] = useState(false);
  const lastTeam = useLastDefined(team.data);
  const shown = closing ? lastTeam : team.data;

  if (team.loading) return <LoadingScreen title="Edit team" />;
  if (!shown) return team.error ? <LoadFailedScreen onRetry={team.reload} /> : <TeamNotFoundScreen />;
  return <EditTeamForm key={shown.id} team={shown} onClosing={setClosing} />;
}

function EditTeamForm({ team, onClosing }: { team: Team; onClosing: (closing: boolean) => void }) {
  const db = useDb();
  const router = useRouter();
  const goBack = useBackTo(team.id);
  const { confirm, toast } = useDialogs();
  const players = useLiveQuery((d) => listPlayers(d, team.id), [team.id], ['players']);
  const games = useLiveQuery((d) => listGames(d, { teamId: team.id }), [team.id], ['games']);
  const form = useTeamForm(draftFromTeam(team), 'edit');
  const [busy, setBusy] = useState(false);
  // The delete question names how much will be erased, so it waits for those numbers.
  const countsLoading = players.loading || games.loading;

  const save = async () => {
    if (!form.valid || busy) return;
    setBusy(true);
    const result = await attempt(() => updateTeam(db, team.id, form.input));
    if (!result.ok) {
      setBusy(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    successFeedback();
    toast({ message: 'Team saved', tone: 'success', icon: 'checkmark-circle', duration: BRIEF_TOAST_MS });
    form.releaseGuard();
    goBack();
  };

  const remove = async () => {
    if (busy || countsLoading) return;
    const playerCount = players.data?.length ?? 0;
    const gameList = games.data ?? [];
    const hasLiveGame = gameList.some((game) => game.status === 'live');
    const confirmed = await confirm({
      title: `Delete ${team.name}?`,
      message:
        `This erases the team, its ${formatCount(playerCount, 'player', 'players')} and ` +
        `${formatCount(gameList.length, 'game', 'games')} from this phone` +
        `${hasLiveGame ? ', including the game in progress' : ''}. This cannot be undone.`,
      confirmLabel: 'Delete team',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    onClosing(true);
    const result = await attempt(() => deleteTeam(db, team.id));
    if (!result.ok) {
      setBusy(false);
      onClosing(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    toast({ message: `Deleted ${team.name}`, icon: 'trash-outline', duration: BRIEF_TOAST_MS });
    form.releaseGuard();
    // Closes this screen and the team screen underneath it.
    router.dismissTo('/');
  };

  return (
    <Screen
      title="Edit team"
      onBack={goBack}
      footer={<TeamFormFooter form={form} saving={busy} onSave={save} />}
      testID="team-edit-screen">
      <TeamForm form={form} />

      <Banner
        tone="neutral"
        icon="information-circle-outline"
        title="Changes apply to new games."
        message="Games already played keep the rule they were played under."
        style={styles.note}
        testID="team-edit-note"
      />

      <Section title="Danger zone">
        <Card flush>
          <ListRow
            title="Delete team"
            subtitle="Erases this team, its players and its games from this phone."
            icon="trash-outline"
            destructive
            chevron={false}
            disabled={busy || countsLoading}
            onPress={remove}
            testID="team-delete"
          />
        </Card>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { marginTop: Spacing.md },
});
