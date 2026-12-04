import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { DateField } from '@/components/DateField';
import { gameTitle } from '@/components/GameRow';
import { PlayerRow } from '@/components/PlayerRow';
import {
  AppText,
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  EmptyState,
  Icon,
  NumberStepper,
  Screen,
  Section,
  TextField,
  useDialogs,
} from '@/components/ui';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { createGame, finishGame, listGames } from '@/db/repos/games';
import { listPlayers } from '@/db/repos/players';
import { getTeam } from '@/db/repos/teams';
import { formatCount } from '@/domain/stats';
import type { ID, Player } from '@/domain/types';
import { formatRelativeDate, todayISO } from '@/lib/dates';
import { tapFeedback } from '@/lib/haptics';
import { useTheme } from '@/state/settings';

import { errorMessage } from './overlays';

export interface NewGameFormProps {
  teamId: ID;
  /** Overrides the header's back button (used to return to the team list). */
  onBack?: () => void;
}

/** The "start a game" form for one team: opponent, date, this game's minimum and attendance. */
export function NewGameForm({ teamId, onBack }: NewGameFormProps) {
  const db = useDb();
  const router = useRouter();
  const { colors } = useTheme();
  const { confirm, toast } = useDialogs();

  const query = useLiveQuery(
    async (d) => ({
      team: await getTeam(d, teamId),
      players: await listPlayers(d, teamId),
      liveGames: await listGames(d, { teamId, status: 'live' }),
    }),
    [teamId],
    ['teams', 'players', 'games']
  );

  const [opponent, setOpponent] = useState('');
  const [gameDate, setGameDate] = useState(() => todayISO());
  // Null until the coach changes it, so the team's own minimum shows through (even if it is edited meanwhile).
  const [minOverride, setMinOverride] = useState<number | null>(null);
  const [absentIds, setAbsentIds] = useState<readonly ID[]>([]);
  const [starting, setStarting] = useState(false);

  const data = query.data;
  if (!data) {
    return (
      <Screen title="New game" onBack={onBack} testID="new-game-screen">
        {query.loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.textTertiary} />
          </View>
        ) : (
          <EmptyState
            icon="alert-circle-outline"
            title="Something went wrong"
            message={query.error?.message ?? 'The team could not be opened.'}
            actionLabel="Try again"
            actionIcon="refresh"
            onAction={query.reload}
          />
        )}
      </Screen>
    );
  }

  const { team, players, liveGames } = data;
  if (!team) {
    return (
      <Screen title="New game" onBack={onBack} testID="new-game-screen">
        <EmptyState
          icon="help-circle-outline"
          title="This team is no longer here"
          message="It may have been deleted. Choose another team from the home screen."
          actionLabel="Go to the home screen"
          actionIcon="home-outline"
          onAction={() => router.replace('/')}
          testID="new-game-no-team"
        />
      </Screen>
    );
  }
  if (players.length === 0) {
    return (
      <Screen title="New game" subtitle={team.name} onBack={onBack} testID="new-game-screen">
        <EmptyState
          icon="people-outline"
          title="Add players first"
          message={`${team.name} has no players yet. Add your roster, then come back to start the game.`}
          actionLabel="Add players"
          actionIcon="person-add-outline"
          // Goes back to the team screen if we came from it; otherwise it takes this screen's place.
          onAction={() => router.dismissTo({ pathname: '/team/[teamId]', params: { teamId } })}
          testID="new-game-no-players"
        />
      </Screen>
    );
  }

  const liveGame = liveGames[0];
  const minPlays = minOverride ?? team.minPlays;
  const absent = new Set(absentIds);
  const hereCount = players.filter((p) => !absent.has(p.id)).length;

  const toggleAttendance = (playerId: ID) => {
    tapFeedback();
    setAbsentIds((ids) => (ids.includes(playerId) ? ids.filter((id) => id !== playerId) : [...ids, playerId]));
  };

  const resume = () => {
    if (liveGame) router.replace({ pathname: '/game/[gameId]', params: { gameId: liveGame.id } });
  };

  const start = async () => {
    if (starting) return;
    if (hereCount === 0) {
      toast({ message: 'Everyone is marked absent. Tap the players who are here, then start.', tone: 'warning', icon: 'alert-circle' });
      return;
    }
    if (liveGame) {
      const go = await confirm({
        title: 'Finish the game in progress?',
        message: `${team.name} ${gameTitle(liveGame)} (${formatRelativeDate(liveGame.gameDate)}) is still going. Starting a new game finishes it and keeps its report.`,
        confirmLabel: 'Finish it and start',
      });
      if (!go) return;
    }
    setStarting(true);
    try {
      for (const game of liveGames) await finishGame(db, game.id);
      const game = await createGame(db, {
        teamId,
        opponent,
        gameDate,
        minPlays,
        absentPlayerIds: absentIds,
      });
      // Replace, so "back" from the game returns to the team rather than to this form.
      router.replace({ pathname: '/game/[gameId]', params: { gameId: game.id } });
    } catch (error) {
      setStarting(false);
      toast({ message: errorMessage(error), tone: 'danger', icon: 'alert-circle' });
    }
  };

  return (
    <Screen
      title="New game"
      subtitle={team.name}
      onBack={onBack}
      footer={<Button title="Start game" icon="play" size="lg" fullWidth onPress={start} loading={starting} testID="game-start" />}
      testID="new-game-screen">
      {liveGame ? (
        <Banner
          tone="warning"
          icon="alert-circle"
          title="A game is already in progress"
          message={`${gameTitle(liveGame)} · ${formatRelativeDate(liveGame.gameDate)} · ${formatCount(
            liveGame.totalPlays,
            liveGame.unitSingular,
            liveGame.unitPlural
          )} so far`}
          actionLabel="Resume"
          onAction={resume}
          // The whole banner is tappable too: a bigger target, and it carries the testID.
          onPress={resume}
          style={styles.banner}
          testID="game-resume-existing"
        />
      ) : null}

      <View style={styles.form}>
        <TextField
          label="Opponent"
          value={opponent}
          onChangeText={setOpponent}
          placeholder="Who are you playing?"
          help="Optional"
          maxLength={60}
          autoCapitalize="words"
          autoCorrect={false}
          returnKeyType="done"
          testID="game-opponent"
        />
        <DateField value={gameDate} onChange={setGameDate} testID="game-date" />
        <Card style={styles.minimum}>
          <View style={styles.minimumRow}>
            <AppText variant="bodyStrong" style={styles.minimumTitle}>
              Minimum per player
            </AppText>
            <NumberStepper
              value={minPlays}
              onChange={setMinOverride}
              min={0}
              max={99}
              suffix={team.unitPlural}
              accessibilityLabel={`Minimum ${team.unitPlural} per player`}
              testID="game-min"
            />
          </View>
          <AppText variant="caption" color="textSecondary">
            {`Just for this game - the team's usual minimum is ${team.minPlays}`}
          </AppText>
        </Card>
      </View>

      <Section
        title={`Who's here? · ${hereCount} of ${players.length} here`}
        footnote="You can also mark someone absent or excused during the game.">
        <View style={styles.attendanceTop}>
          <AppText variant="caption" color="textSecondary" style={styles.attendanceHint}>
            Tap anyone who is not at the game.
          </AppText>
          <Chip
            label="Everyone's here"
            icon="checkmark-done"
            onPress={() => setAbsentIds([])}
            accessibilityLabel="Mark everyone as here"
            testID="attendance-all"
          />
        </View>
        <Card flush>
          {players.map((player, index) => (
            <AttendanceRow
              key={player.id}
              index={index}
              player={player}
              here={!absent.has(player.id)}
              divider={index < players.length - 1}
              onToggle={toggleAttendance}
            />
          ))}
        </Card>
      </Section>
    </Screen>
  );
}

interface AttendanceRowProps {
  index: number;
  player: Player;
  here: boolean;
  divider: boolean;
  onToggle: (playerId: ID) => void;
}

/** One player in the attendance list: a row that works as a check box for "is here today". */
function AttendanceRow({ index, player, here, divider, onToggle }: AttendanceRowProps) {
  const name = player.name || 'Unnamed player';
  const spoken = player.number ? `Number ${player.number}, ${name}` : name;
  return (
    // An absent row is dimmed as a whole, but stays tappable so it can be switched back.
    <View style={here ? undefined : styles.absentRow}>
      <PlayerRow
        number={player.number}
        name={player.name}
        active={here}
        right={
          here ? <Icon name="checkmark-circle" size={30} color="primary" /> : <Badge label="Absent" solid style={styles.absentBadge} />
        }
        onPress={() => onToggle(player.id)}
        divider={divider}
        // Screen readers add "checked" / "not checked" themselves; the words say what that means here.
        checked={here}
        accessibilityLabel={`${spoken}, ${here ? 'here' : 'absent'}`}
        testID={`attendance-${index}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xxxl * 2, alignItems: 'center' },
  banner: { marginBottom: Spacing.lg },
  form: { gap: Spacing.lg },
  minimum: { gap: Spacing.sm },
  // On a narrow phone the stepper drops under the label instead of squeezing it into three lines.
  minimumRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.md },
  minimumTitle: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 150 },
  // Tall enough that the chip's whole 48pt touch area lies inside the row.
  attendanceTop: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingLeft: Spacing.xs },
  attendanceHint: { flex: 1 },
  absentRow: { opacity: 0.55 },
  absentBadge: { alignSelf: 'center' },
});
