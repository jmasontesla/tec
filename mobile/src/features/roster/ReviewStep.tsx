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
  const asking = useRef(false);

  const { drafts, needName } = review.summary;
  const count = drafts.length;
  const hasUnsavedRows = review.statuses.some((status) => !status.blank);

  const leave = async () => {
    if (saving || asking.current) return;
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
  const allowLeaving = usePreventRemove(hasUnsavedRows && rosterAtSave === null, () => {
    void leave();
  });

  const save = async () => {
    if (saving || count === 0) return;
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
      allowLeaving();
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: '/team/[teamId]', params: { teamId: team.id } });
    } catch (e) {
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
