import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { EmptyState, IconButton, Screen, useDialogs } from '@/components/ui';
import { APP_NAME } from '@/constants/app';
import { MIN_TOUCH } from '@/constants/theme';
import type { Topic } from '@/db/database';
import { useDb, useLiveQuery } from '@/db/provider';
import { listGames } from '@/db/repos/games';
import { listTeams } from '@/db/repos/teams';

import { createSampleTeam } from './sampleTeam';
import { TeamsOverview } from './TeamsOverview';
import { useOpenScreen } from './useOpenScreen';
import { Welcome } from './Welcome';

/** How many finished games the home screen lists. */
const RECENT_GAMES = 5;

const GAME_TOPICS: readonly Topic[] = ['games', 'teams'];
const NO_TOPICS: readonly Topic[] = [];

/** The first screen: a welcome for new coaches, otherwise games in progress, teams and recent games. */
export default function HomeScreen() {
  const db = useDb();
  const router = useRouter();
  const open = useOpenScreen();
  const { toast } = useDialogs();

  const teams = useLiveQuery((d) => listTeams(d), [], ['teams', 'players', 'games']);
  const live = useLiveQuery((d) => listGames(d, { status: 'live' }), [], GAME_TOPICS);
  // This screen stays alive underneath the game screen, where every counted play is a database
  // write. Adding up every finished game again after each play would hold the next save back, so
  // the list of finished games only follows changes while this screen is the one being looked at
  // (it is read afresh on the way back). The two reads above are tiny and always stay current.
  const focused = useIsFocused();
  const finished = useLiveQuery((d) => listGames(d, { status: 'final' }), [], focused ? GAME_TOPICS : NO_TOPICS);

  const [creatingSample, setCreatingSample] = useState(false);
  // State only updates on the next render; the ref also stops a second tap that lands before it.
  const sampleInFlight = useRef(false);

  // "Making the sample team" ends when this screen is left, not the moment the team is ready.
  // Otherwise the welcome would turn into the team list while the team screen slides in over it.
  useFocusEffect(
    useCallback(() => {
      return () => {
        sampleInFlight.current = false;
        setCreatingSample(false);
      };
    }, [])
  );

  const trySample = async () => {
    if (sampleInFlight.current) return;
    sampleInFlight.current = true;
    setCreatingSample(true);
    try {
      const { team } = await createSampleTeam(db);
      // The coach went somewhere else (Settings) while the team was being made: the flag was
      // cleared on the way out. Leave them where they are; the team is on this screen when they return.
      if (!sampleInFlight.current) return;
      // Straight to the router: this is not a tap, so the double-tap guard in `open` has no say.
      router.push({ pathname: '/team/[teamId]', params: { teamId: team.id } });
    } catch (e) {
      sampleInFlight.current = false;
      setCreatingSample(false);
      toast({
        message: e instanceof Error && e.message ? e.message : 'The sample team could not be made. Please try again.',
        tone: 'danger',
        icon: 'alert-circle',
      });
    }
  };

  const reloadAll = () => {
    teams.reload();
    live.reload();
    finished.reload();
  };

  let body = null;
  let welcome = false;
  if (teams.loading || live.loading || finished.loading) {
    // The first read takes a few milliseconds. Showing nothing for that moment is calmer than
    // flashing the welcome screen at a coach who already has teams.
    body = null;
  } else if (!teams.data || !live.data || !finished.data) {
    body = (
      <EmptyState
        icon="alert-circle-outline"
        title="Couldn’t load your teams"
        message="Your teams are still saved. Try again, or close the app completely and open it again."
        actionLabel="Try again"
        actionIcon="refresh"
        onAction={reloadAll}
        testID="home-error"
      />
    );
  } else if (teams.data.length === 0 || creatingSample) {
    // Stay on the welcome screen while the sample team is being made: the team appears in the
    // list a moment before its players and game do, and the coach should not see it half-built.
    welcome = true;
    body = (
      <Welcome
        creatingSample={creatingSample}
        onCreateTeam={() => open('/team/new')}
        onTrySample={trySample}
        onScanCode={() => open('/scan-qr')}
      />
    );
  } else {
    body = (
      <TeamsOverview
        teams={teams.data}
        liveGames={live.data}
        recentGames={finished.data.slice(0, RECENT_GAMES)}
        hasOlderGames={finished.data.length > RECENT_GAMES}
        onOpen={open}
      />
    );
  }

  return (
    <Screen
      title={APP_NAME}
      back={false}
      testID="home-screen"
      // The welcome sits in the middle of a tall or wide screen instead of clinging to the top.
      contentStyle={welcome ? styles.centered : undefined}
      headerRight={
        <IconButton
          icon="settings-outline"
          accessibilityLabel="Settings"
          onPress={() => open('/settings')}
          style={styles.settings}
          testID="home-settings"
        />
      }>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centered: { flexGrow: 1, justifyContent: 'center' },
  // The kit's icon buttons are 44pt; this one is the only way into Settings, so it gets the full-size target.
  settings: { width: MIN_TOUCH, height: MIN_TOUCH },
});
