import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { AppText, Banner, Button, Icon, Screen, TextField, useDialogs, type TextFieldProps } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { listGames } from '@/db/repos/games';
import {
  MAX_NAME_LENGTH,
  MAX_NUMBER_LENGTH,
  addPlayer,
  cleanDraft,
  listPlayers,
  removePlayer,
  updatePlayer,
} from '@/db/repos/players';
import { getTeam } from '@/db/repos/teams';
import { formatCount } from '@/domain/stats';
import type { Player, Team } from '@/domain/types';
import { successFeedback } from '@/lib/haptics';

import { useBackTo } from './navigation';
import { BRIEF_TOAST_MS, attempt, joinNames, playerLabel, playersWearing } from './roster';
import { ItemNotFoundScreen, LoadFailedScreen, LoadingScreen, TeamNotFoundScreen, useLastDefined } from './States';
import { useUnsavedGuard } from './useUnsavedGuard';

/** Longest note the database keeps for a player. */
const MAX_NOTE_LENGTH = 200;

/**
 * The keyboard for the jersey number box.
 *
 * The iPhone number pad has no return key, so "return moves on to the name"
 * could never work with it. There the box gets the "numbers and punctuation"
 * keyboard instead: digits first, plus a return key (and letters within reach
 * for a "7A"). Android's number pad and the browser already have a "next" key.
 */
const NUMBER_KEYBOARD: Pick<TextFieldProps, 'keyboardType' | 'inputMode'> =
  Platform.OS === 'ios'
    ? { keyboardType: 'numbers-and-punctuation' }
    : { keyboardType: 'number-pad', inputMode: 'numeric' };

/** "/team/[teamId]/player/[playerId]" - add a player (playerId "new") or edit / remove one. */
export function PlayerScreen() {
  const { teamId, playerId } = useLocalSearchParams<{ teamId: string; playerId: string }>();
  const isNew = playerId === 'new';
  const team = useLiveQuery((db) => getTeam(db, teamId), [teamId], ['teams']);
  const players = useLiveQuery((db) => listPlayers(db, teamId), [teamId], ['players']);
  const liveGames = useLiveQuery((db) => listGames(db, { teamId, status: 'live' }), [teamId], ['games']);
  // Set while this screen removes its own player, so the form stays up until the screen has closed.
  const [closing, setClosing] = useState(false);
  const found = isNew ? null : players.data?.find((p) => p.id === playerId);
  const lastFound = useLastDefined(found);
  const player = closing ? lastFound : (found ?? null);

  const title = isNew ? 'Add player' : 'Edit player';
  if (team.loading || players.loading) return <LoadingScreen title={title} />;
  if (team.error || players.error) {
    return (
      <LoadFailedScreen
        onRetry={() => {
          team.reload();
          players.reload();
        }}
      />
    );
  }
  if (!team.data) return <TeamNotFoundScreen />;
  if (!isNew && !player) return <ItemNotFoundScreen what="player" teamId={teamId} />;

  return (
    <PlayerForm
      key={playerId}
      team={team.data}
      player={player}
      roster={players.data ?? []}
      gameInProgress={(liveGames.data?.length ?? 0) > 0}
      onClosing={setClosing}
    />
  );
}

interface PlayerFormProps {
  team: Team;
  /** The player being edited, or null when adding. */
  player: Player | null;
  roster: readonly Player[];
  gameInProgress: boolean;
  onClosing: (closing: boolean) => void;
}

function PlayerForm({ team, player, roster, gameInProgress, onClosing }: PlayerFormProps) {
  const db = useDb();
  const goBack = useBackTo(team.id);
  const { confirm, toast } = useDialogs();
  const numberInput = useRef<TextInputInstance>(null);
  const nameInput = useRef<TextInputInstance>(null);

  const [number, setNumber] = useState(player?.number ?? '');
  const [name, setName] = useState(player?.name ?? '');
  const [note, setNote] = useState(player?.note ?? '');
  const [busy, setBusy] = useState(false);
  // "Added #12 Sam Carter" - the player saved last with "Save and add another".
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  const draft = cleanDraft({ number, name, note });
  const valid = draft.name.length > 0;
  const changed =
    draft.number !== (player?.number ?? '') || draft.name !== (player?.name ?? '') || draft.note !== (player?.note ?? '');
  const releaseGuard = useUnsavedGuard(changed);
  const twins = playersWearing(roster, draft.number, player?.id);

  const leave = () => {
    releaseGuard();
    goBack();
  };

  const save = async (addAnother: boolean) => {
    if (!valid || busy) return;
    setBusy(true);
    const result = await attempt<Pick<Player, 'number' | 'name'>>(async () => {
      if (!player) return addPlayer(db, team.id, draft);
      await updatePlayer(db, player.id, draft);
      return draft;
    });
    if (!result.ok) {
      setBusy(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    successFeedback();
    if (!addAnother) {
      leave();
      return;
    }
    // Ready for the next player straight away: blank form, cursor back in the number box.
    setNumber('');
    setName('');
    setNote('');
    setBusy(false);
    const added = `Added ${playerLabel(result.value)}`;
    // Kept in the form as well: the toast is gone after a moment, this line stays while the next player is typed.
    setLastAdded(added);
    toast({ message: added, tone: 'success', icon: 'checkmark-circle', duration: BRIEF_TOAST_MS });
    numberInput.current?.focus();
  };

  const remove = async () => {
    if (!player || busy) return;
    const confirmed = await confirm({
      title: `Remove ${player.name} from the team?`,
      message: 'They come off the roster and out of your saved lineups. Games they already played keep their record.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    onClosing(true);
    const result = await attempt(() => removePlayer(db, player.id));
    if (!result.ok) {
      setBusy(false);
      onClosing(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    toast({
      message: result.value === 'archived' ? 'Removed. Their past games are kept.' : `Removed ${player.name}.`,
      icon: 'person-remove-outline',
      duration: result.value === 'archived' ? undefined : BRIEF_TOAST_MS,
    });
    leave();
  };

  return (
    <Screen
      title={player ? 'Edit player' : 'Add player'}
      subtitle={team.name}
      onBack={goBack}
      footer={
        <View style={styles.footer}>
          {valid ? null : (
            <AppText variant="caption" color="textSecondary" align="center" testID="player-save-hint">
              Type the player’s name to save.
            </AppText>
          )}
          <View style={styles.buttons}>
            <Button
              title="Save"
              variant={player ? 'primary' : 'secondary'}
              size={player ? 'lg' : 'md'}
              onPress={() => save(false)}
              disabled={!valid || busy}
              style={styles.save}
              testID="player-save"
            />
            {player ? null : (
              <Button
                title="Save and add another"
                onPress={() => save(true)}
                disabled={!valid || busy}
                style={styles.saveAndAdd}
                testID="player-save-add"
              />
            )}
          </View>
        </View>
      }
      testID="player-screen">
      {!player && gameInProgress ? (
        <Banner
          tone="primary"
          icon="information-circle-outline"
          title="New players join the game in progress."
          style={styles.banner}
          testID="player-live-note"
        />
      ) : null}

      <View style={styles.row}>
        <TextField
          ref={numberInput}
          label="Number"
          value={number}
          // Kept as text, never turned into a number, so "00" stays "00".
          onChangeText={(text) => setNumber(text.replace(/[\s#]/g, ''))}
          placeholder="Optional"
          maxLength={MAX_NUMBER_LENGTH}
          {...NUMBER_KEYBOARD}
          autoCapitalize="characters"
          autoCorrect={false}
          autoFocus={!player}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => nameInput.current?.focus()}
          containerStyle={styles.number}
          testID="player-number"
        />
        <TextField
          ref={nameInput}
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="First and last name"
          maxLength={MAX_NAME_LENGTH}
          autoCapitalize="words"
          autoCorrect={false}
          // When adding, the keyboard's return key saves this player and starts the next one.
          returnKeyType={player ? 'done' : 'next'}
          submitBehavior={player ? 'blurAndSubmit' : 'submit'}
          onSubmitEditing={player ? undefined : () => save(true)}
          containerStyle={styles.name}
          testID="player-name"
        />
      </View>

      {twins.length > 0 ? (
        <View style={styles.warning} testID="player-number-warning">
          <Icon name="alert-circle-outline" size={18} color="warningStrong" />
          <AppText variant="caption" color="warningStrong" style={styles.warningText} accessibilityLiveRegion="polite">
            {`#${draft.number} is also worn by ${joinNames(twins.map((p) => p.name))}`}
          </AppText>
        </View>
      ) : null}

      <TextField
        label="Note (optional)"
        value={note}
        onChangeText={setNote}
        placeholder="e.g. leaves at halftime"
        maxLength={MAX_NOTE_LENGTH}
        returnKeyType="done"
        containerStyle={styles.note}
        testID="player-note"
      />

      {player ? (
        <Button
          title="Remove from team"
          icon="person-remove-outline"
          variant="dangerGhost"
          onPress={remove}
          disabled={busy}
          style={styles.remove}
          testID="player-delete"
        />
      ) : (
        <View style={styles.progress}>
          {lastAdded ? (
            <View style={styles.added} testID="player-last-added">
              <Icon name="checkmark-circle" size={18} color="successStrong" />
              <AppText variant="label" color="successStrong" style={styles.addedText} accessibilityLiveRegion="polite">
                {lastAdded}
              </AppText>
            </View>
          ) : null}
          <AppText variant="caption" color="textSecondary" testID="player-roster-count">
            {roster.length === 0
              ? 'This will be the first player on the roster.'
              : `${formatCount(roster.length, 'player', 'players')} on the roster so far.`}
          </AppText>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  banner: { marginBottom: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md, marginTop: Spacing.sm },
  number: { width: 104 },
  name: { flex: 1 },
  warning: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, marginTop: Spacing.sm },
  warningText: { flex: 1 },
  note: { marginTop: Spacing.lg },
  progress: { marginTop: Spacing.lg, paddingHorizontal: Spacing.xs, gap: Spacing.xs },
  added: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  addedText: { flex: 1 },
  remove: { marginTop: Spacing.xxl, alignSelf: 'flex-start' },
  footer: { gap: Spacing.sm },
  // Side by side where there is room, stacked on the narrowest phones.
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  save: { flexGrow: 1, flexBasis: 90 },
  saveAndAdd: { flexGrow: 2, flexBasis: 210 },
});
