import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { GameDetailsSheet } from '@/components/GameDetailsSheet';
import { gameTitle } from '@/components/GameRow';
import { AppText, Banner, Button, EmptyState, IconButton, Screen, useDialogs } from '@/components/ui';
import { MAX_CONTENT_WIDTH, Spacing } from '@/constants/theme';
import { formatCount, gameTotals } from '@/domain/stats';
import type { GameDetail, ID } from '@/domain/types';
import { formatRelativeDate } from '@/lib/dates';
import { successFeedback, tapFeedback } from '@/lib/haptics';
import { useSettings, useTheme } from '@/state/settings';

import { CountBar, FinishedBar } from './CountBar';
import type { GameSessionController } from './GameSessionController';
import { PlayerArea } from './PlayerArea';
import { PlayerSheet } from './PlayerSheet';
import { QuickRow, emptyFilterMessage } from './QuickRow';
import { SidePanel, useSidePanelLayout } from './SidePanel';
import { SortLayoutSheet } from './SortLayoutSheet';
import { StatusStrip } from './StatusStrip';
import { matchesFilter, orderPlayers, type PlayerFilter } from './gameView';
import { afterOverlayCloses } from './overlays';
import { useGameActions } from './useGameActions';
import { useGameSession } from './useGameSession';
import { useKeepScreenAwake } from './useKeepScreenAwake';
import { usePlayerSheet } from './usePlayerSheet';

type MenuAction = 'details' | 'sort' | 'lineup' | 'summary' | 'finish' | 'reopen';

/**
 * Players taken off the field while the "On the field" filter is showing stay
 * visible (unchecked) until the next play is counted. Otherwise a tile would
 * vanish under the coach's thumb and an accidental tap could not be undone.
 */
interface KeptVisible {
  /** The play count when these players were unchecked; the list expires when it changes. */
  atTotal: number;
  ids: readonly ID[];
}
const NOBODY_KEPT: KeptVisible = { atTotal: -1, ids: [] };

/** The game-day screen: check who is on the field, tap once per play, see who still needs plays. */
export function GameDayScreen({ gameId }: { gameId: ID }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { settings } = useSettings();
  const { detail, phase, error, controller } = useGameSession(gameId);

  useKeepScreenAwake(settings.keepAwake && detail?.game.status === 'live');

  if (!detail) {
    return (
      <Screen title="Game" testID="game-screen">
        {phase === 'loading' ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.textTertiary} />
          </View>
        ) : (
          <EmptyState
            icon="help-circle-outline"
            // When the game could not even be read, say what went wrong instead of guessing.
            title={error ? 'This game could not be opened' : 'This game is no longer here'}
            message={error ?? 'It may have been deleted, along with its team.'}
            actionLabel="Go to the home screen"
            actionIcon="home-outline"
            onAction={() => router.replace('/')}
            testID="game-missing"
          />
        )}
      </Screen>
    );
  }
  return <GameBoard detail={detail} error={error} controller={controller} />;
}

interface GameBoardProps {
  detail: GameDetail;
  error: string | null;
  controller: GameSessionController;
}

function GameBoard({ detail, error, controller }: GameBoardProps) {
  const { game, team, players, totalPlays } = detail;
  const { settings } = useSettings();
  const { choose, toast } = useDialogs();
  const actions = useGameActions(controller);
  // A phone held sideways: the controls go beside the players instead of above and below them.
  const sideways = useSidePanelLayout();
  const sheet = usePlayerSheet(controller);
  const [filter, setFilter] = useState<PlayerFilter>('all');
  const [kept, setKept] = useState<KeptVisible>(NOBODY_KEPT);
  const [panel, setPanel] = useState<'details' | 'sort' | null>(null);

  const live = game.status === 'live';
  const totals = gameTotals(players, game.minPlays);
  // With no minimum there is nothing to reach, so nothing to announce.
  const everyoneMet = totals.allMet && game.minPlays > 0;
  useEveryoneMetNotice(everyoneMet, live);

  const ordered = orderPlayers(players, settings.gameSort, game.minPlays);
  const keptIds = filter === 'field' && kept.atTotal === totalPlays ? kept.ids : [];
  // A finished game always shows everyone: its filter chips are gone.
  const shown = live
    ? ordered.filter((p) => matchesFilter(p, filter, game.minPlays) || keptIds.includes(p.playerId))
    : ordered;
  const sheetPlayer = sheet.playerId ? (players.find((p) => p.playerId === sheet.playerId) ?? null) : null;

  const changeFilter = (next: PlayerFilter) => {
    setFilter(next);
    setKept(NOBODY_KEPT);
  };

  const openPlayer = sheet.open;

  const changePeriod = (period: number) => {
    controller.setPeriod(period);
    // Going into the last period: say how many players still need to get in, while there is time.
    const short = totals.eligible - totals.met;
    if (live && game.minPlays > 0 && short > 0 && period === game.periodCount && period > game.currentPeriod) {
      toast({
        message: `${short} ${short === 1 ? 'player still needs' : 'players still need'} ${game.unitPlural}`,
        tone: 'warning',
        duration: 3000,
      });
    }
  };

  // Reads the game at the moment of the tap (not from this render), so the function stays the
  // same between renders and tiles that did not change are not drawn again.
  const togglePlayer = (playerId: ID) => {
    const current = controller.getSnapshot().detail;
    const player = current?.players.find((p) => p.playerId === playerId);
    if (!current || !player) return;
    if (player.status === 'absent') {
      // An absent player cannot go on the field; show the sheet where that can be changed.
      openPlayer(playerId);
      return;
    }
    if (player.onField) {
      const atTotal = current.totalPlays;
      setKept((prev) => ({ atTotal, ids: prev.atTotal === atTotal ? [...prev.ids, playerId] : [playerId] }));
    }
    controller.toggle(playerId);
    tapFeedback();
  };

  const openMenu = async () => {
    const action = await choose<MenuAction>({
      title: 'Game options',
      options: [
        { value: 'details', label: 'Game details', description: 'Opponent, date, minimum and notes', icon: 'create-outline' },
        { value: 'sort', label: 'Sort and layout', description: 'The order of players; grid or list', icon: 'options-outline' },
        {
          value: 'lineup',
          label: "Save who's on the field as a lineup",
          description: totals.onField > 0 ? 'Put the same players back on with one tap' : 'Check some players first',
          icon: 'people-outline',
          disabled: !live || totals.onField === 0,
        },
        { value: 'summary', label: 'View summary', description: 'The report for this game so far', icon: 'document-text-outline' },
        live
          ? { value: 'finish', label: 'Finish game', icon: 'flag-outline' }
          : { value: 'reopen', label: 'Reopen game', icon: 'lock-open-outline' },
      ],
    });
    if (!action) return;
    // Let the menu finish closing before anything else opens (see afterOverlayCloses).
    await afterOverlayCloses();
    if (action === 'details' || action === 'sort') setPanel(action);
    else if (action === 'lineup') void actions.saveFieldAsLineup();
    else if (action === 'summary') actions.viewSummary();
    else if (action === 'finish') void actions.finish();
    else void actions.reopen();
  };

  const opponent = game.opponent.trim();
  const minimum =
    game.minPlays > 0 ? `min ${formatCount(game.minPlays, game.unitSingular, game.unitPlural)}` : 'no minimum';

  const allMetBanner = everyoneMet ? (
    <Banner
      tone="success"
      icon="checkmark-circle"
      title="Everyone has reached the minimum"
      message={`${totals.met} of ${totals.eligible} players have ${formatCount(game.minPlays, game.unitSingular, game.unitPlural)} or more.`}
      style={styles.allMet}
      testID="game-all-met"
    />
  ) : null;

  return (
    <Screen
      title={opponent ? gameTitle(game) : team.name}
      // Without an opponent the title is already the team's name, so the date goes here instead.
      subtitle={`${opponent ? team.name : formatRelativeDate(game.gameDate)} · ${minimum}`}
      headerRight={
        <IconButton icon="ellipsis-horizontal" onPress={openMenu} accessibilityLabel="Game options" testID="game-menu" />
      }
      scroll={false}
      padded={false}
      // The player grid uses the whole width on tablets instead of the usual narrow column.
      contentStyle={styles.wide}
      // Sideways, the count button and its neighbours live in the side panel, which runs to the edge.
      bleedRight={sideways}
      footer={
        sideways ? undefined : live ? (
          <CountBar
            onField={totals.onField}
            fieldSize={game.fieldSize}
            unitSingular={game.unitSingular}
            canUndo={totalPlays > 0}
            onUndo={actions.undo}
            onCount={actions.count}
          />
        ) : (
          <FinishedBar onViewSummary={actions.viewSummary} onReopen={actions.reopen} reopening={actions.busy === 'reopen'} />
        )
      }
      testID="game-screen">
      {/* The same tree in both layouts, so turning the phone keeps the list where it was. */}
      <View style={sideways ? styles.sideways : styles.upright}>
        <View style={styles.board}>
          {sideways ? null : (
            <StatusStrip
              periodName={game.periodName}
              currentPeriod={game.currentPeriod}
              periodCount={game.periodCount}
              totalPlays={totalPlays}
              unitSingular={game.unitSingular}
              unitPlural={game.unitPlural}
              met={totals.met}
              eligible={totals.eligible}
              allMet={totals.allMet}
              locked={!live}
              onPeriodChange={changePeriod}
            />
          )}

          {error || !live ? (
            <View style={styles.notices}>
              {error ? (
                <Banner
                  tone="danger"
                  icon="alert-circle"
                  title="That did not save"
                  message={error}
                  actionLabel="Dismiss"
                  onAction={() => controller.clearError()}
                  testID="game-error"
                />
              ) : null}
              {live ? null : (
                <Banner
                  tone="neutral"
                  icon="lock-closed"
                  title="This game has ended"
                  message="Reopen it to keep counting or to fix a mistake."
                  testID="game-ended"
                />
              )}
            </View>
          ) : null}

          {live ? (
            <QuickRow
              lineups={detail.lineups}
              players={players}
              unitPlural={game.unitPlural}
              filter={filter}
              onFilterChange={changeFilter}
              onReplaceOnField={(playerIds) => controller.replaceOnField(playerIds)}
            />
          ) : null}

          <PlayerArea
            players={shown}
            layout={settings.gameLayout}
            minPlays={game.minPlays}
            unitSingular={game.unitSingular}
            unitPlural={game.unitPlural}
            locked={!live}
            onToggle={togglePlayer}
            onOpen={openPlayer}
            onRelease={sheet.released}
            emptyMessage={emptyFilterMessage(live ? filter : 'all', game.unitPlural)}
            onShowAll={live && filter !== 'all' ? () => changeFilter('all') : undefined}
            // With no bar pinned underneath, the list itself keeps clear of the home indicator.
            padBottom={sideways}
            // While the game is being played the notice goes UNDER the players: appearing above them it
            // would push every tile down at the very moment the coach is tapping. (The strip at the top
            // turns green and a message pops up, so the moment is not missed.)
            header={live ? null : allMetBanner}
            footer={
              live ? (
                <View style={styles.tail}>
                  {allMetBanner}
                  <AppText variant="caption" color="textSecondary" align="center">
                    Press and hold a player to mark them absent or fix a count.
                  </AppText>
                  <Button
                    title="Finish game"
                    icon="flag-outline"
                    variant="secondary"
                    onPress={actions.finish}
                    loading={actions.busy === 'finish'}
                    testID="game-finish"
                  />
                </View>
              ) : null
            }
          />
        </View>

        {sideways ? (
          <SidePanel
            periodName={game.periodName}
            currentPeriod={game.currentPeriod}
            periodCount={game.periodCount}
            totalPlays={totalPlays}
            unitSingular={game.unitSingular}
            unitPlural={game.unitPlural}
            met={totals.met}
            eligible={totals.eligible}
            allMet={totals.allMet}
            onField={totals.onField}
            fieldSize={game.fieldSize}
            live={live}
            canUndo={totalPlays > 0}
            reopening={actions.busy === 'reopen'}
            onPeriodChange={changePeriod}
            onUndo={actions.undo}
            onCount={actions.count}
            onViewSummary={actions.viewSummary}
            onReopen={actions.reopen}
          />
        ) : null}
      </View>

      <PlayerSheet
        visible={live && sheet.visible}
        player={sheetPlayer}
        game={game}
        periodCounts={sheetPlayer ? detail.byPeriod[sheetPlayer.playerId] : undefined}
        onClose={sheet.close}
        onAdjust={sheet.adjust}
        onStatusChange={sheet.changeStatus}
        onEditReason={sheet.editReason}
        onEditPlayer={sheet.editPlayer}
      />
      <SortLayoutSheet visible={panel === 'sort'} onClose={() => setPanel(null)} unitPlural={game.unitPlural} />
      <GameDetailsSheet
        visible={panel === 'details'}
        game={game}
        onClose={() => setPanel(null)}
        onSave={(patch) => controller.update(patch)}
      />
    </Screen>
  );
}

/** A buzz and a brief message at the moment the last player reaches the minimum. */
function useEveryoneMetNotice(allMet: boolean, live: boolean): void {
  const { toast } = useDialogs();
  // Null until the game has been seen once, so opening a game that is already complete stays quiet.
  const previous = useRef<boolean | null>(null);
  useEffect(() => {
    if (previous.current === false && allMet && live) {
      successFeedback();
      toast({ message: 'Everyone has reached the minimum', tone: 'success', icon: 'trophy', duration: 2500 });
    }
    previous.current = allMet;
  }, [allMet, live, toast]);
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xxxl * 2, alignItems: 'center' },
  wide: { maxWidth: '100%' },
  upright: { flex: 1 },
  sideways: { flex: 1, flexDirection: 'row' },
  // minWidth lets the column shrink beside the side panel instead of pushing it off the screen.
  board: { flex: 1, minWidth: 0 },
  notices: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm, gap: Spacing.sm },
  tail: { alignItems: 'center', gap: Spacing.lg, paddingTop: Spacing.sm, paddingBottom: Spacing.sm },
  // Full width on a phone, a readable width in the middle of a tablet.
  allMet: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
});
