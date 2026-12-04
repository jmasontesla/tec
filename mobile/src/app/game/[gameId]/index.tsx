import { useLocalSearchParams } from 'expo-router';

import { GameDayScreen } from '@/features/game/GameDayScreen';

/** Game day: check who is on the field, count plays, undo. */
export default function GameRoute() {
  const params = useLocalSearchParams<{ gameId: string }>();
  const gameId = (Array.isArray(params.gameId) ? params.gameId[0] : params.gameId) ?? '';
  // Keyed by game, so opening a different game always starts with fresh screen state.
  return <GameDayScreen key={gameId} gameId={gameId} />;
}
