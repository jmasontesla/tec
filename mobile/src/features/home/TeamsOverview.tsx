import type { Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { GameRow } from '@/components/GameRow';
import { Banner, Button, Card, ListRow, Section, TeamBadge } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { GameSummary, TeamSummary } from '@/domain/types';
import { useTheme } from '@/state/settings';

import { liveGameMessage, teamSpokenLabel, teamSubtitle } from './homeText';

export interface TeamsOverviewProps {
  teams: readonly TeamSummary[];
  /** Unfinished games, newest first. */
  liveGames: readonly GameSummary[];
  /** The newest finished games (already cut down to what should be shown). */
  recentGames: readonly GameSummary[];
  /** True when there are older finished games than the ones in `recentGames`. */
  hasOlderGames: boolean;
  /** Go to another screen. */
  onOpen: (href: Href) => void;
}

/** The home screen once there is at least one team: games in progress, teams, recent games. */
export function TeamsOverview({ teams, liveGames, recentGames, hasOlderGames, onOpen }: TeamsOverviewProps) {
  const { colors } = useTheme();

  return (
    <>
      {liveGames.length > 0 ? (
        <View style={styles.banners}>
          {liveGames.map((game, index) => (
            <Banner
              key={game.id}
              tone="primary"
              icon="radio-button-on"
              title="Game in progress"
              message={liveGameMessage(game)}
              onPress={() => onOpen({ pathname: '/game/[gameId]', params: { gameId: game.id } })}
              // An outline and extra height, so the way back into the game is the first thing the eye lands on.
              style={[styles.banner, { borderColor: colors.primary }]}
              testID={index === 0 ? 'home-resume-game' : `home-resume-game-${index}`}
            />
          ))}
        </View>
      ) : null}

      <Section title="Your teams" style={liveGames.length === 0 ? styles.firstSection : undefined}>
        <Card flush>
          {teams.map((team, index) => (
            <ListRow
              key={team.id}
              title={team.name}
              subtitle={teamSubtitle(team)}
              left={<TeamBadge name={team.name} color={team.color} />}
              chevron
              divider={index < teams.length - 1}
              onPress={() => onOpen({ pathname: '/team/[teamId]', params: { teamId: team.id } })}
              accessibilityLabel={teamSpokenLabel(team)}
              testID={`team-row-${index}`}
            />
          ))}
        </Card>
        <View style={styles.actions}>
          <Button
            title="New team"
            variant="secondary"
            icon="add"
            style={styles.action}
            onPress={() => onOpen('/team/new')}
            testID="home-new-team"
          />
          <Button
            title="I have a team code"
            variant="secondary"
            icon="qr-code-outline"
            style={styles.action}
            onPress={() => onOpen('/scan-qr')}
            accessibilityHint="Copies a team from another coach’s phone."
            testID="home-scan-code"
          />
        </View>
      </Section>

      {recentGames.length > 0 ? (
        <Section
          title="Recent games"
          footnote={hasOlderGames ? 'Older games are listed on each team’s Games tab.' : undefined}>
          <Card flush>
            {recentGames.map((game, index) => (
              <GameRow
                key={game.id}
                game={game}
                showTeam
                divider={index < recentGames.length - 1}
                onPress={() => onOpen({ pathname: '/game/[gameId]/summary', params: { gameId: game.id } })}
                testID={`recent-game-${index}`}
              />
            ))}
          </Card>
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  banners: { gap: Spacing.sm },
  banner: { borderWidth: 2, paddingVertical: Spacing.lg },
  // The first block on the screen sits closer to the header than later sections do.
  firstSection: { marginTop: Spacing.sm },
  // Side by side when there is room, stacked on narrow phones or with large text.
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginTop: Spacing.xs },
  action: { flexGrow: 1 },
});
