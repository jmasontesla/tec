import { useNavigation, useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Button, Card, ListRow, Section, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb } from '@/db/provider';
import { deleteGame, reopenGame } from '@/db/repos/games';
import { reportFileName, reportHtml, reportText, type GameReport } from '@/domain/report';
import type { GameDetail } from '@/domain/types';
import { printHtml, sharePdf, shareText } from '@/lib/files';

import { isCancellation, messageOf } from './shareErrors';

type Busy = 'pdf' | 'text' | 'print' | 'reopen' | 'delete';

/** The navigator's name for the game-day screen (src/app/game/[gameId]/index.tsx). */
const GAME_ROUTE = 'game/[gameId]/index';

interface Props {
  detail: GameDetail;
  report: GameReport;
  /**
   * Told when a delete starts (true) and if it fails (false), so the screen can
   * avoid flashing "game not found" in the moment between deleting and leaving.
   */
  onLeaving: (leaving: boolean) => void;
}

/** The "Share" and "Manage" blocks at the bottom of the game summary. */
export function SummaryActions({ detail, report, onLeaving }: Props) {
  const db = useDb();
  const router = useRouter();
  const navigation = useNavigation();
  const { confirm, toast } = useDialogs();
  // One action at a time: the system only allows a single share / print dialog, and
  // a second tap while the first is opening would otherwise surface as an error.
  const [busy, setBusy] = useState<Busy | null>(null);
  const { game } = detail;
  const isWeb = Platform.OS === 'web';

  /** Run a share / print action; closing the dialog is not a failure. */
  const share = async (kind: Busy, action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(kind);
    try {
      await action();
    } catch (error) {
      if (!isCancellation(error)) toast({ message: failure, tone: 'danger', icon: 'alert-circle' });
    }
    setBusy(null);
  };

  const sharePdfReport = () =>
    share(
      'pdf',
      () => sharePdf(reportHtml(detail, { createdAt: Date.now() }), reportFileName(detail), report.title),
      'The PDF report could not be created. Please try again.'
    );

  const shareAsText = () =>
    share(
      'text',
      async () => {
        const result = await shareText(reportText(detail), report.title);
        // Without a share sheet the text goes to the clipboard instead, so say so.
        if (result === 'copied') {
          toast({ message: 'Copied. Paste it into a message or an email.', tone: 'success', icon: 'copy-outline' });
        }
      },
      isWeb ? 'The report could not be copied. Try Print instead.' : 'The report could not be shared. Please try again.'
    );

  const print = () =>
    share('print', () => printHtml(reportHtml(detail, { createdAt: Date.now() })), 'The report could not be printed. Please try again.');

  const reopen = async () => {
    if (busy) return;
    const ok = await confirm({
      title: 'Reopen this game?',
      message: 'The game will be unlocked so you can keep counting or fix a mistake. End the game again when you are done.',
      confirmLabel: 'Reopen game',
    });
    if (!ok) return;
    setBusy('reopen');
    try {
      await reopenGame(db, game.id);
      // Goes back to the game screen if it is still open underneath, otherwise swaps this screen for it.
      router.dismissTo({ pathname: '/game/[gameId]', params: { gameId: game.id } });
    } catch (error) {
      toast({ message: messageOf(error, 'The game could not be reopened.'), tone: 'danger', icon: 'alert-circle' });
      setBusy(null);
    }
  };

  /** After a delete: go to the team, leaving no screen of the deleted game behind in the history. */
  const leaveDeletedGame = () => {
    // The summary of a game in progress is opened from the game screen, which is then still open
    // underneath and now shows a game that no longer exists. Close it too; otherwise "back" from
    // the team would land on it.
    const state = navigation.getState();
    const below = state ? state.routes[state.index - 1] : undefined;
    const belowParams = below?.params as { gameId?: unknown } | undefined;
    if (below?.name === GAME_ROUTE && belowParams?.gameId === game.id) router.dismiss();
    // Returns to the team screen if it is open underneath, otherwise swaps this screen for it.
    router.dismissTo({ pathname: '/team/[teamId]', params: { teamId: game.teamId } });
  };

  const remove = async () => {
    if (busy) return;
    const ok = await confirm({
      title: 'Delete this game?',
      message: `This game and every player's ${game.unitPlural} in it will be deleted. The counts cannot be recovered.`,
      confirmLabel: 'Delete game',
      destructive: true,
    });
    if (!ok) return;
    setBusy('delete');
    onLeaving(true);
    try {
      await deleteGame(db, game.id);
      toast({ message: 'Game deleted', icon: 'trash-outline' });
      leaveDeletedGame();
    } catch (error) {
      onLeaving(false);
      toast({ message: messageOf(error, 'The game could not be deleted.'), tone: 'danger', icon: 'alert-circle' });
      setBusy(null);
    }
  };

  return (
    <>
      <Section
        title="Share"
        footnote={
          isWeb
            ? 'In a web browser the PDF opens in the print window - choose "Save as PDF" there.'
            : 'The PDF is a one-page sheet with every player’s count and a place to sign.'
        }>
        <Button
          title="Share PDF report"
          icon="document-text-outline"
          size="lg"
          fullWidth
          onPress={sharePdfReport}
          loading={busy === 'pdf'}
          disabled={busy !== null}
          accessibilityHint="Creates a one-page PDF you can send to the league"
          testID="summary-share-pdf"
        />
        <View style={styles.pair}>
          <Button
            title="Share as text"
            icon="chatbubble-ellipses-outline"
            variant="secondary"
            onPress={shareAsText}
            loading={busy === 'text'}
            disabled={busy !== null}
            style={styles.pairButton}
            accessibilityHint="Sends the result as a text message or email"
            testID="summary-share-text"
          />
          <Button
            title="Print"
            icon="print-outline"
            variant="secondary"
            onPress={print}
            loading={busy === 'print'}
            disabled={busy !== null}
            style={styles.pairButton}
            testID="summary-print"
          />
        </View>
      </Section>

      <Section title="Manage">
        <Card flush>
          {report.isFinal ? (
            <ListRow
              title="Reopen game"
              subtitle="Unlock it to keep counting or to fix a mistake"
              icon="lock-open-outline"
              onPress={reopen}
              disabled={busy !== null}
              divider
              testID="summary-reopen"
            />
          ) : null}
          <ListRow
            title="Delete game"
            subtitle="Removes this game and its counts for good"
            icon="trash-outline"
            destructive
            chevron={false}
            onPress={remove}
            disabled={busy !== null}
            testID="summary-delete"
          />
        </Card>
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  // Side by side where there is room, one under the other on a narrow phone.
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  pairButton: { flexGrow: 1, flexBasis: 150 },
});
