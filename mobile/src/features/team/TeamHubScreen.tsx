import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { gameTitle } from '@/components/GameRow';
import { AppText, Button, IconButton, Screen, SegmentedControl } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { Topic } from '@/db/database';
import { useLiveQuery } from '@/db/provider';
import { listGames } from '@/db/repos/games';
import { listLineups } from '@/db/repos/lineups';
import { listPlayers } from '@/db/repos/players';
import { getTeam } from '@/db/repos/teams';
import type { GameSummary, Team } from '@/domain/types';

import { GamesTab } from './GamesTab';
import { LineupsTab } from './LineupsTab';
import { useBackTo, useOpenScreen } from './navigation';
import { RosterTab } from './RosterTab';
import { LoadFailedScreen, LoadingScreen, TeamNotFoundScreen } from './States';
import { teamSubtitle } from './teamDraft';

type TeamTab = 'roster' | 'games' | 'lineups';

/** Header width taken by the back button, the two buttons on the right and the gaps around them. */
const HEADER_BUTTONS_WIDTH = 160;
/** Average width of one character of the header's small print at normal text size, rounded up. */
const SUBTITLE_CHARACTER_WIDTH = 6.6;
/** The kit's text stops growing with the phone's text-size setting at this point. */
const MAX_TEXT_SCALE = 1.4;

const GAME_TOPICS: readonly Topic[] = ['games'];
const NO_TOPICS: readonly Topic[] = [];

/** "/team/[teamId]" - a team's roster, games and lineups, and the way into a game. */
export function TeamHubScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const team = useLiveQuery((db) => getTeam(db, teamId), [teamId], ['teams']);

  if (team.loading) return <LoadingScreen />;
  if (!team.data) return team.error ? <LoadFailedScreen onRetry={team.reload} /> : <TeamNotFoundScreen />;
  return <TeamHub team={team.data} />;
}

function TeamHub({ team }: { team: Team }) {
  // Every way out of the hub goes through this, so a double tap never opens a screen twice.
  const open = useOpenScreen();
  const goBack = useBackTo();
  const teamId = team.id;
  const [tab, setTab] = useState<TeamTab>('roster');
  const players = useLiveQuery((db) => listPlayers(db, teamId), [teamId], ['players']);
  // This screen stays alive underneath the game screen, where every counted play is a write.
  // Adding up all of the team's games again after each play would hold the next save back, so
  // the list only follows changes while this screen is the one being looked at (it is read
  // afresh on the way back).
  const focused = useIsFocused();
  const games = useLiveQuery((db) => listGames(db, { teamId }), [teamId], focused ? GAME_TOPICS : NO_TOPICS);
  // Removing a player also takes them out of lineups, so lineups listen to roster changes too.
  const lineups = useLiveQuery((db) => listLineups(db, teamId), [teamId], ['lineups', 'players']);

  const roster = players.data ?? [];
  const gameList = games.data ?? [];
  const lineupList = lineups.data ?? [];
  const liveGame = gameList.find((game) => game.status === 'live');

  // The header cuts its one-line subtitle short on narrow phones and with large text.
  // Knowing roughly how much fits lets the minimum stay in the part that is shown.
  const { width, fontScale } = useWindowDimensions();
  const textScale = Math.min(Math.max(fontScale, 1), MAX_TEXT_SCALE);
  const subtitleRoom = Math.floor((width - HEADER_BUTTONS_WIDTH) / (SUBTITLE_CHARACTER_WIDTH * textScale));

  const openGame = (game: GameSummary) =>
    open(
      game.status === 'live'
        ? { pathname: '/game/[gameId]', params: { gameId: game.id } }
        : { pathname: '/game/[gameId]/summary', params: { gameId: game.id } }
    );

  return (
    <Screen
      title={team.name}
      subtitle={teamSubtitle(team, subtitleRoom)}
      onBack={goBack}
      headerRight={
        <>
          <IconButton
            icon="share-outline"
            accessibilityLabel="Share this roster"
            onPress={() => open({ pathname: '/team/[teamId]/share', params: { teamId } })}
            testID="team-share"
          />
          <IconButton
            icon="create-outline"
            accessibilityLabel="Edit team"
            onPress={() => open({ pathname: '/team/[teamId]/edit', params: { teamId } })}
            testID="team-edit"
          />
        </>
      }
      footer={
        <HubFooter
          liveGame={liveGame}
          // Until the roster has loaded we cannot say it is empty, so no hint yet.
          rosterEmpty={players.data !== undefined && roster.length === 0}
          ready={players.data !== undefined && games.data !== undefined}
          onResume={openGame}
          onStart={() => open({ pathname: '/game/new', params: { teamId } })}
        />
      }
      testID="team-screen">
      <SegmentedControl
        options={[
          { value: 'roster', label: 'Roster', count: players.data?.length },
          { value: 'games', label: 'Games', count: games.data?.length },
          { value: 'lineups', label: 'Lineups', count: lineups.data?.length },
        ]}
        value={tab}
        onChange={setTab}
        style={styles.tabs}
        testID="team-tabs"
      />

      {tab === 'roster' && players.data !== undefined ? (
        <RosterTab
          players={roster}
          onAddPlayer={() =>
            open({ pathname: '/team/[teamId]/player/[playerId]', params: { teamId, playerId: 'new' } })
          }
          onImport={() => open({ pathname: '/team/[teamId]/import', params: { teamId } })}
          onOpenPlayer={(player) =>
            open({ pathname: '/team/[teamId]/player/[playerId]', params: { teamId, playerId: player.id } })
          }
        />
      ) : null}

      {tab === 'games' && games.data !== undefined ? <GamesTab games={gameList} onOpenGame={openGame} /> : null}

      {tab === 'lineups' && lineups.data !== undefined ? (
        <LineupsTab
          lineups={lineupList}
          onOpenLineup={(lineup) =>
            open({ pathname: '/team/[teamId]/lineup/[lineupId]', params: { teamId, lineupId: lineup.id } })
          }
          onNewLineup={() =>
            open({ pathname: '/team/[teamId]/lineup/[lineupId]', params: { teamId, lineupId: 'new' } })
          }
        />
      ) : null}
    </Screen>
  );
}

interface HubFooterProps {
  liveGame: GameSummary | undefined;
  rosterEmpty: boolean;
  ready: boolean;
  onResume: (game: GameSummary) => void;
  onStart: () => void;
}

/** The always-visible way into a game: resume the one in progress, or start a new one. */
function HubFooter({ liveGame, rosterEmpty, ready, onResume, onStart }: HubFooterProps) {
  if (liveGame) {
    return (
      <View style={styles.footer}>
        <AppText variant="caption" color="textSecondary" align="center" numberOfLines={1} testID="team-live-hint">
          {`Game in progress: ${gameTitle(liveGame)}`}
        </AppText>
        <Button
          title="Resume game"
          icon="play"
          size="lg"
          fullWidth
          onPress={() => onResume(liveGame)}
          testID="team-resume-game"
        />
      </View>
    );
  }
  return (
    <View style={styles.footer}>
      {rosterEmpty ? (
        <AppText variant="caption" color="textSecondary" align="center" testID="team-start-hint">
          Add your players first, then you can start a game.
        </AppText>
      ) : null}
      <Button
        title="Start a game"
        icon="play"
        size="lg"
        fullWidth
        disabled={!ready || rosterEmpty}
        onPress={onStart}
        accessibilityHint={rosterEmpty ? 'Add players to the roster first' : undefined}
        testID="team-start-game"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { marginTop: Spacing.xs, marginBottom: Spacing.lg },
  footer: { gap: Spacing.sm },
});
