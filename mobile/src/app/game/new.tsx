import { useLocalSearchParams } from 'expo-router';

import { NewGameScreen } from '@/features/game/NewGameScreen';

/** Start a game: opponent, date, minimum, attendance. Opened as `/game/new?teamId=...` (the team is optional). */
export default function NewGameRoute() {
  const { teamId } = useLocalSearchParams<{ teamId?: string | string[] }>();
  return <NewGameScreen teamId={(Array.isArray(teamId) ? teamId[0] : teamId) || undefined} />;
}
