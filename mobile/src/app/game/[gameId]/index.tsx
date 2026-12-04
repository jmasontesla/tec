import { useLocalSearchParams } from 'expo-router';

import { GameDayScreen } from '@/features/game/GameDayScreen';

/** Game day: check who is on the field, count plays, undo. */
export default function GameRoute() {
  const { gameId } = useLocalSearchParams<{ gameId: string }>();
  // Keyed by game, so opening a different game always starts with fresh screen state.
  return <GameDayScreen key={gameId} gameId={gameId} />;
}
