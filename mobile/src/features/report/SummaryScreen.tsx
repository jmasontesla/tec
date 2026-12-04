import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { GameDetailsSheet } from '@/components/GameDetailsSheet';
import { AppText, Badge, Card, EmptyState, IconButton, Screen, Section, TeamBadge, useDialogs } from '@/components/ui';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { getGameDetail, updateGame, type GamePatch } from '@/db/repos/games';
import { buildGameReport } from '@/domain/report';
import { periodLabel } from '@/domain/stats';
import type { GameDetail } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { LiveGameNotice } from './LiveGameNotice';
import { PlayerBreakdownSheet } from './PlayerBreakdownSheet';
import { messageOf } from './shareErrors';
import { SummaryActions } from './SummaryActions';
import { SummaryHeadline } from './SummaryHeadline';
import { SummaryPlayerList } from './SummaryPlayerList';
import { groupRows, metListTitle } from './summaryModel';

/** What the coach looks at after the game and hands to the league. */
export function SummaryScreen({ gameId }: { gameId: string }) {
  const router = useRouter();
  const { colors } = useTheme();
  const query = useLiveQuery((db) => getGameDetail(db, gameId), [gameId], ['games', 'players', 'teams']);
  // True from the moment "Delete game" is confirmed, so the screen does not flash "not found" on the way out.
  const [leaving, setLeaving] = useState(false);

  // Passing a handler keeps the back arrow on screen when this is the only screen open (a link, or a
  // page reload in the browser build); there it leads home instead of nowhere.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  // Returns to the home screen that is already open underneath when there is one, rather than
  // stacking a second copy of it on top.
  const goHome = () => router.dismissTo('/');

  if (query.data) return <Summary detail={query.data} onLeaving={setLeaving} />;

  if (query.loading || leaving) {
    return (
      <Screen title="Game summary" onBack={goBack} testID="summary-screen">
        <View style={styles.loading} testID="summary-loading">
          <ActivityIndicator size="large" color={colors.primary} />
          <AppText color="textSecondary">{leaving ? 'Deleting the game...' : 'Loading the game...'}</AppText>
        </View>
      </Screen>
    );
  }

  if (query.error) {
    return (
      <Screen title="Game summary" onBack={goBack} testID="summary-screen">
        <EmptyState
          icon="alert-circle-outline"
          title="This game could not be opened"
          message="Something went wrong while reading the game from this phone. Your data has not been changed."
          actionLabel="Try again"
          actionIcon="refresh"
          onAction={query.reload}
          secondaryLabel="Back to home"
          onSecondary={goHome}
          testID="summary-error"
        />
      </Screen>
    );
  }

  return (
    <Screen title="Game summary" onBack={goBack} testID="summary-screen">
      <EmptyState
        icon="search-outline"
        title="This game is not here any more"
        message="It may have been deleted, or its team may have been removed."
        actionLabel="Back to home"
        actionIcon="home-outline"
        onAction={goHome}
        testID="summary-not-found"
      />
    </Screen>
  );
}

function Summary({ detail, onLeaving }: { detail: GameDetail; onLeaving: (leaving: boolean) => void }) {
  const db = useDb();
  const router = useRouter();
  const { toast } = useDialogs();
  const [editing, setEditing] = useState(false);
  // The id stays set while the sheet fades out, so its content does not vanish mid-animation.
  const [player, setPlayer] = useState<{ id: string; open: boolean }>({ id: '', open: false });

  const { game, team } = detail;
  const report = buildGameReport(detail);
  const groups = groupRows(report);
  const selected = report.rows.find((row) => row.playerId === player.id) ?? null;
  // The "tap a player" hint is shown once, under whichever list comes last.
  const lastList = groups.notCounted.length ? 'notCounted' : groups.met.length ? 'met' : groups.short.length ? 'short' : null;
  const tapHint = `Tap a player to see where their ${game.unitPlural} came from.`;

  const saveDetails = async (patch: GamePatch) => {
    try {
      await updateGame(db, game.id, patch);
      toast({ message: 'Game details saved', tone: 'success', icon: 'checkmark-circle' });
      return true;
    } catch (error) {
      toast({ message: messageOf(error, 'The game details could not be saved.'), tone: 'danger', icon: 'alert-circle' });
      return false;
    }
  };

  const backToGame = () => {
    // Returns to the game screen if this summary was opened from it, otherwise swaps this screen for it.
    router.dismissTo({ pathname: '/game/[gameId]', params: { gameId: game.id } });
  };

  // Keeps the back arrow on screen when the summary is the only screen open (a link, or a page
  // reload in the browser build): a finished game's summary would otherwise have no way out.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/team/[teamId]', params: { teamId: game.teamId } });
  };

  const openPlayer = (id: string) => setPlayer({ id, open: true });

  return (
    <Screen
      title="Game summary"
      subtitle={`${report.title} · ${report.dateLabel}`}
      onBack={goBack}
      headerRight={
        <IconButton
          icon="create-outline"
          onPress={() => setEditing(true)}
          accessibilityLabel="Edit game details"
          style={styles.headerButton}
          testID="summary-edit"
        />
      }
      testID="summary-screen">
      {/* The header's one-line subtitle is cut short on small phones, so the full names are repeated
          here, on as many lines as they need. The status sits under them, beside the date, so that it
          does not take width away from the names. */}
      <View style={styles.identity} testID="summary-game">
        <TeamBadge name={team.name} color={team.color} size={48} />
        <View style={styles.identityText}>
          <AppText variant="heading">{report.title}</AppText>
          <View style={styles.identityMeta}>
            <AppText variant="label" color="textSecondary">
              {report.dateLabel}
            </AppText>
            <Badge
              label={report.isFinal ? 'Final' : 'In progress'}
              tone={report.isFinal ? 'neutral' : 'primary'}
              solid={!report.isFinal}
              style={styles.center}
              testID="summary-status"
            />
          </View>
        </View>
      </View>

      {report.isFinal ? null : (
        <LiveGameNotice
          message={`${periodLabel(game.periodName, game.currentPeriod, game.periodCount)} - these numbers can still change.`}
          onBack={backToGame}
        />
      )}

      <SummaryHeadline report={report} units={game} />

      <SummaryPlayerList
        title="Below the minimum"
        idPrefix="summary-short"
        rows={groups.short}
        report={report}
        units={game}
        footnote={lastList === 'short' ? tapHint : undefined}
        onSelect={openPlayer}
      />
      <SummaryPlayerList
        title={metListTitle(report)}
        idPrefix="summary-met"
        rows={groups.met}
        report={report}
        units={game}
        footnote={lastList === 'met' ? tapHint : undefined}
        onSelect={openPlayer}
      />
      <SummaryPlayerList
        title="Not counted"
        idPrefix="summary-notcounted"
        rows={groups.notCounted}
        report={report}
        units={game}
        footnote={`Absent and excused players do not count toward the minimum. ${tapHint}`}
        onSelect={openPlayer}
      />
      {lastList === null ? (
        <Section>
          <Card testID="summary-no-players">
            <AppText color="textSecondary">
              This game has no players. Players are copied from the team when a game is started.
            </AppText>
          </Card>
        </Section>
      ) : null}

      {report.notes ? (
        <Section title="Game notes">
          <Card testID="summary-notes">
            <AppText selectable>{report.notes}</AppText>
          </Card>
        </Section>
      ) : null}

      <SummaryActions detail={detail} report={report} onLeaving={onLeaving} />

      <GameDetailsSheet visible={editing} game={game} onClose={() => setEditing(false)} onSave={saveDetails} />
      <PlayerBreakdownSheet
        visible={player.open}
        row={selected}
        report={report}
        game={game}
        onClose={() => setPlayer((current) => ({ ...current, open: false }))}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.xxxl * 2,
  },
  // The kit's icon button is 44pt; here it gets the full 48pt the app asks of every tap target.
  headerButton: { width: MIN_TOUCH, height: MIN_TOUCH },
  identity: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xs,
    paddingBottom: Spacing.lg,
  },
  identityText: { flex: 1, gap: Spacing.xs },
  identityMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.sm },
  center: { alignSelf: 'center' },
});
