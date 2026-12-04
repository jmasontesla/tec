import { useLocalSearchParams } from 'expo-router';

import { SummaryScreen } from '@/features/report/SummaryScreen';

/** Route: /game/[gameId]/summary - the result of one game, with the report to share. */
export default function GameSummaryRoute() {
  const params = useLocalSearchParams<{ gameId: string }>();
  const gameId = (Array.isArray(params.gameId) ? params.gameId[0] : params.gameId) ?? '';
  // Keyed by game so that moving from one summary to another starts from a clean screen.
  return <SummaryScreen key={gameId} gameId={gameId} />;
}
