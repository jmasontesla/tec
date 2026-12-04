import { usePreventRemove, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Icon, Screen, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb } from '@/db/provider';
import { addPlayers } from '@/db/repos/players';
import type { RosterParseResult } from '@/domain/rosterParser';
import { formatCount } from '@/domain/stats';
import type { Player, Team } from '@/domain/types';
import { successFeedback } from '@/lib/haptics';

import { ReviewList } from './ReviewList';
import { errorText } from './errorText';
import { useReviewRows } from './useReviewRows';

export interface ReviewStepProps {
  team: Team;
  /** The players on the team right now. */
  players: readonly Player[];
  /** What the scan, pasted text or file produced. */
  found: RosterParseResult;
  /** The coach chose to throw the list away: go back to the previous step. */
  onDiscard: () => void;
}

/**
 * "Check the list": the coach reviews and fixes what was read, and only then
 * are the players added to the team.
 */
export function ReviewStep({ team, players, found, onDiscard }: ReviewStepProps) {
  const db = useDb();
  const router = useRouter();
  const { confirm, toast } = useDialogs();
  const [saving, setSaving] = useState(false);
  // The roster as it was when saving began. Without it every row would flip to
  // "already on the team" for the moment between saving and leaving the screen.
  const [rosterAtSave, setRosterAtSave] = useState<readonly Player[] | null>(null);
  const review = useReviewRows(found, rosterAtSave ?? players);
  /** The players are in the database: nothing is left to lose, and the screen is on its way out. */
  const [saved, setSaved] = useState(false);
  const asking = useRef(false);
  /** Set the moment saving starts (state only catches up a render later), so a second tap cannot save twice. */
  const saveStarted = useRef(false);

  const { drafts, needName } = review.summary;
  const count = drafts.length;
  const hasUnsavedRows = review.statuses.some((status) => !status.blank);

  const leave = async () => {
    // While the players are being saved, going back waits: the screen leaves by itself a moment later.
    if (saving || saveStarted.current || asking.current) return;
    if (hasUnsavedRows) {
      asking.current = true;
      const discard = await confirm({
        title: 'Discard this list?',
        message: 'These players have not been added to the team yet.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        destructive: true,
      });
      asking.current = false;
      if (!discard) return;
    }
    onDiscard();
  };

  // The Android back button, the iOS back swipe and the browser's back button
  // would all leave the screen without asking; this routes them through `leave`.
  // It stays on while saving. If the screen could be left in that moment, the step back that
  // follows a save would be taken from the team's own screen and drop the coach on the home screen.
  const allowLeaving = usePreventRemove(hasUnsavedRows && !saved, () => {
    void leave();
  });

  const save = async () => {
    if (saveStarted.current || count === 0) return;
    saveStarted.current = true;
    setSaving(true);
    setRosterAtSave(players);
    try {
      const added = await addPlayers(db, team.id, drafts);
      successFeedback();
      toast({
        message: `Added ${formatCount(added.length, 'player', 'players')}`,
        tone: 'success',
        icon: 'checkmark-circle',
      });
      // Both in this same step: the guard comes off, and stays off, before the screen is left.
      setSaved(true);
      allowLeaving();
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/team/[teamId]', params: { teamId: team.id } });
    } catch (e) {
      saveStarted.current = false;
      setSaving(false);
      setRosterAtSave(null);
      toast({ message: errorText(e, 'The players could not be added. Please try again.'), tone: 'danger' });
    }
  };

  return (
    <Screen
      title="Check the list"
      subtitle={`${formatCount(found.players.length, 'player', 'players')} found`}
      onBack={() => void leave()}
      scroll={false}
      padded={false}
      testID="import-review"
      footer={
        <View style={styles.footer}>
          {needName > 0 ? (
            <View style={styles.footnote} testID="review-need-name">
              <Icon name="alert-circle" size={18} color="danger" />
              <AppText variant="caption" color="textSecondary" style={styles.footnoteText}>
                {needName === 1 ? '1 row needs a name' : `${needName} rows need a name`} and will not be added.
              </AppText>
            </View>
          ) : null}
          <Button
            title={count > 0 ? `Add ${formatCount(count, 'player', 'players')}` : 'No players to add'}
            icon="checkmark"
            size="lg"
            fullWidth
            onPress={() => void save()}
            loading={saving}
            disabled={count === 0}
            testID="review-save"
          />
        </View>
      }>
      <ReviewList review={review} teamName={team.name} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  footer: { gap: Spacing.sm },
  footnote: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.xs },
  footnoteText: { flexShrink: 1 },
});
