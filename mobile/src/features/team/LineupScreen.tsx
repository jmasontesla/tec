import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PlayerRow } from '@/components/PlayerRow';
import { AppText, Button, Card, Chip, EmptyState, Icon, Screen, TextField, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { deleteLineup, listLineups, saveLineup } from '@/db/repos/lineups';
import { listPlayers } from '@/db/repos/players';
import { getTeam } from '@/db/repos/teams';
import type { ID, Lineup, Player, Team } from '@/domain/types';
import { successFeedback, tapFeedback } from '@/lib/haptics';

import { useBackTo } from './navigation';
import { attempt, fieldHint, lineupNameIdeas } from './roster';
import { ItemNotFoundScreen, LoadFailedScreen, LoadingScreen, TeamNotFoundScreen, useLastDefined } from './States';
import { useUnsavedGuard } from './useUnsavedGuard';

/** The longest lineup name the database keeps (see saveLineup). */
const MAX_LINEUP_NAME_LENGTH = 30;

/** "/team/[teamId]/lineup/[lineupId]" - name a group of players (lineupId "new") or change / delete one. */
export function LineupScreen() {
  const { teamId, lineupId } = useLocalSearchParams<{ teamId: string; lineupId: string }>();
  const isNew = lineupId === 'new';
  const team = useLiveQuery((db) => getTeam(db, teamId), [teamId], ['teams']);
  const players = useLiveQuery((db) => listPlayers(db, teamId), [teamId], ['players']);
  const lineups = useLiveQuery((db) => listLineups(db, teamId), [teamId], ['lineups', 'players']);
  // Set while this screen deletes its own lineup, so the form stays up until the screen has closed.
  const [closing, setClosing] = useState(false);
  const found = isNew ? null : lineups.data?.find((l) => l.id === lineupId);
  const lastFound = useLastDefined(found);
  const lineup = closing ? lastFound : (found ?? null);

  const title = isNew ? 'New lineup' : 'Edit lineup';
  if (team.loading || players.loading || lineups.loading) return <LoadingScreen title={title} />;
  if (team.error || players.error || lineups.error) {
    return (
      <LoadFailedScreen
        onRetry={() => {
          team.reload();
          players.reload();
          lineups.reload();
        }}
      />
    );
  }
  if (!team.data) return <TeamNotFoundScreen />;
  if (!isNew && !lineup) return <ItemNotFoundScreen what="lineup" teamId={teamId} />;

  return (
    <LineupForm
      key={lineupId}
      team={team.data}
      lineup={lineup}
      players={players.data ?? []}
      otherNames={(lineups.data ?? []).filter((l) => l.id !== lineupId).map((l) => l.name)}
      onClosing={setClosing}
    />
  );
}

interface LineupFormProps {
  team: Team;
  /** The lineup being edited, or null when making a new one. */
  lineup: Lineup | null;
  players: readonly Player[];
  /** Names of the team's other lineups. */
  otherNames: readonly string[];
  onClosing: (closing: boolean) => void;
}

function LineupForm({ team, lineup, players, otherNames, onClosing }: LineupFormProps) {
  const db = useDb();
  const goBack = useBackTo(team.id);
  const { confirm, toast } = useDialogs();

  const [name, setName] = useState(lineup?.name ?? '');
  const [picked, setPicked] = useState<readonly ID[]>(lineup?.playerIds ?? []);
  const [busy, setBusy] = useState(false);

  const cleanName = name.replace(/\s+/g, ' ').trim();
  const valid = cleanName.length > 0;
  // Only players still on the roster count, in roster order.
  const chosen = players.filter((p) => picked.includes(p.id));
  const savedIds = lineup?.playerIds ?? [];
  const changed =
    cleanName !== (lineup?.name ?? '') ||
    chosen.length !== savedIds.length ||
    chosen.some((p) => !savedIds.includes(p.id));
  const releaseGuard = useUnsavedGuard(changed);

  const nameTaken = valid && otherNames.some((other) => other.trim().toLowerCase() === cleanName.toLowerCase());
  const ideas = lineup ? [] : lineupNameIdeas(team.sportKey, otherNames);
  const hint = fieldHint(chosen.length, team.fieldSize);

  const toggle = (id: ID) => {
    tapFeedback();
    setPicked((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));
  };

  const leave = () => {
    releaseGuard();
    goBack();
  };

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const result = await attempt(() =>
      saveLineup(db, { id: lineup?.id, teamId: team.id, name: cleanName, playerIds: chosen.map((p) => p.id) })
    );
    if (!result.ok) {
      setBusy(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    successFeedback();
    toast({ message: `Saved ${result.value.name}`, tone: 'success', icon: 'checkmark-circle' });
    leave();
  };

  const remove = async () => {
    if (!lineup || busy) return;
    const confirmed = await confirm({
      title: `Delete the lineup "${lineup.name}"?`,
      message: 'The players stay on your roster.',
      confirmLabel: 'Delete lineup',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    onClosing(true);
    const result = await attempt(() => deleteLineup(db, lineup.id));
    if (!result.ok) {
      setBusy(false);
      onClosing(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    toast({ message: `Deleted ${lineup.name}`, icon: 'trash-outline' });
    leave();
  };

  return (
    <Screen
      title={lineup ? 'Edit lineup' : 'New lineup'}
      subtitle={team.name}
      onBack={goBack}
      footer={
        <View style={styles.footer}>
          {valid ? null : (
            <AppText variant="caption" color="textSecondary" align="center" testID="lineup-save-hint">
              Give the lineup a name to save it.
            </AppText>
          )}
          <Button
            title="Save lineup"
            size="lg"
            fullWidth
            onPress={save}
            disabled={!valid || busy}
            testID="lineup-save"
          />
        </View>
      }
      testID="lineup-screen">
      <TextField
        label="Lineup name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Offense"
        maxLength={MAX_LINEUP_NAME_LENGTH}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="done"
        help={nameTaken ? `You already have a lineup called ${cleanName}.` : undefined}
        containerStyle={styles.name}
        testID="lineup-name"
      />
      {ideas.length > 0 ? (
        <View style={styles.ideas}>
          {ideas.map((idea, index) => (
            <Chip
              key={idea}
              label={idea}
              selected={cleanName.toLowerCase() === idea.toLowerCase()}
              onPress={() => setName(idea)}
              accessibilityLabel={`Name it ${idea}`}
              testID={`lineup-idea-${index}`}
            />
          ))}
        </View>
      ) : null}

      {players.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No players yet"
          message="Add players to the roster first, then come back and pick who is in this lineup."
          testID="lineup-no-players"
        />
      ) : (
        <>
          <View style={styles.listHeader}>
            <View style={styles.listHeaderText}>
              <AppText variant="subheading" testID="lineup-count" accessibilityLiveRegion="polite">
                {`${chosen.length} selected`}
              </AppText>
              {hint ? (
                <AppText
                  variant="caption"
                  color={hint.tone === 'warning' ? 'warningStrong' : hint.tone === 'success' ? 'successStrong' : 'textSecondary'}
                  testID="lineup-field-hint">
                  {hint.text}
                </AppText>
              ) : null}
            </View>
            <Button
              title="Select none"
              variant="ghost"
              onPress={() => setPicked([])}
              disabled={chosen.length === 0}
              testID="lineup-select-none"
            />
          </View>
          <Card flush testID="lineup-players">
            {players.map((player, index) => {
              const selected = picked.includes(player.id);
              return (
                <PlayerRow
                  key={player.id}
                  number={player.number}
                  name={player.name}
                  active={selected}
                  right={
                    <Icon
                      name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                      size={26}
                      color={selected ? 'primary' : 'borderStrong'}
                    />
                  }
                  onPress={() => toggle(player.id)}
                  divider={index < players.length - 1}
                  testID={`lineup-player-${index}`}
                />
              );
            })}
          </Card>
        </>
      )}

      {lineup ? (
        <Button
          title="Delete lineup"
          icon="trash-outline"
          variant="dangerGhost"
          onPress={remove}
          disabled={busy}
          style={styles.remove}
          testID="lineup-delete"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { marginTop: Spacing.sm },
  // The row gap is larger than the column gap so the chips' enlarged touch areas never overlap.
  ideas: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.sm, rowGap: Spacing.md, marginTop: Spacing.md },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.xl,
    marginBottom: Spacing.sm,
    paddingLeft: Spacing.xs,
  },
  listHeaderText: { flex: 1, gap: 2 },
  remove: { marginTop: Spacing.xxl, alignSelf: 'flex-start' },
  footer: { gap: Spacing.sm },
});
