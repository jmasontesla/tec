import { View } from 'react-native';

import { Badge, ListRow } from '@/components/ui';
import { formatCount } from '@/domain/stats';
import type { GameSummary } from '@/domain/types';
import { formatRelativeDate } from '@/lib/dates';

export interface GameRowProps {
  game: GameSummary;
  /** Show the team's name in the title (lists that mix several teams). */
  showTeam?: boolean;
  onPress?: () => void;
  divider?: boolean;
  testID?: string;
}

/** "vs Bears" / "Game" - how a game is named in lists and headers. */
export function gameTitle(game: { opponent: string }, teamName?: string): string {
  const opponent = game.opponent.trim();
  if (teamName) return opponent ? `${teamName} vs ${opponent}` : teamName;
  return opponent ? `vs ${opponent}` : 'Game';
}

/** One game in a list: who, when, and how many players met the minimum. Place inside <Card flush>. */
export function GameRow({ game, showTeam = false, onPress, divider, testID }: GameRowProps) {
  const live = game.status === 'live';
  const allMet = game.eligibleCount > 0 && game.metCount === game.eligibleCount;
  const counted = formatCount(game.totalPlays, game.unitSingular, game.unitPlural);
  const subtitle = `${formatRelativeDate(game.gameDate)} · ${counted}`;
  return (
    <ListRow
      title={gameTitle(game, showTeam ? game.teamName : undefined)}
      subtitle={subtitle}
      icon={live ? 'radio-button-on' : 'calendar-outline'}
      right={
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          {live ? <Badge label="In progress" tone="primary" solid /> : null}
          {game.eligibleCount > 0 ? (
            <Badge
              label={`${game.metCount}/${game.eligibleCount} met`}
              tone={allMet ? 'success' : live ? 'neutral' : 'danger'}
              icon={allMet ? 'checkmark-circle' : undefined}
            />
          ) : null}
        </View>
      }
      chevron
      onPress={onPress}
      divider={divider}
      accessibilityLabel={`${gameTitle(game, showTeam ? game.teamName : undefined)}, ${subtitle}, ${
        live ? 'in progress, ' : ''
      }${game.metCount} of ${game.eligibleCount} players met the minimum`}
      testID={testID}
    />
  );
}
