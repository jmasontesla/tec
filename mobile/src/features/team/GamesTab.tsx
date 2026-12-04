import { GameRow } from '@/components/GameRow';
import { Card, EmptyState } from '@/components/ui';
import type { GameSummary } from '@/domain/types';

import { liveFirst } from './roster';

export interface GamesTabProps {
  games: readonly GameSummary[];
  onOpenGame: (game: GameSummary) => void;
}

/** The team's games: the one in progress first, then newest first. */
export function GamesTab({ games, onOpenGame }: GamesTabProps) {
  if (games.length === 0) {
    return (
      <EmptyState
        icon="calendar-outline"
        title="No games yet"
        message="Start a game when you are at the field. Finished games and their reports are kept here."
        testID="games-empty"
      />
    );
  }
  const ordered = liveFirst(games);
  return (
    <Card flush testID="games-list">
      {ordered.map((game, index) => (
        <GameRow
          key={game.id}
          game={game}
          onPress={() => onOpenGame(game)}
          divider={index < ordered.length - 1}
          testID={`game-row-${index}`}
        />
      ))}
    </Card>
  );
}
