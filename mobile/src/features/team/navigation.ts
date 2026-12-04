import { useRouter } from 'expo-router';
import { Platform } from 'react-native';

import type { ID } from '@/domain/types';

/**
 * "Back" for the team's own screens. Normally it simply goes back; when the
 * screen was opened directly (a link, or a page reload in the browser build)
 * there is nothing to go back to, so it opens the screen above it instead:
 * the team for a player / lineup / edit screen, the home screen for a team.
 *
 * Pass the result to <Screen onBack>, which also makes the back arrow show in
 * that case.
 */
export function useBackTo(teamId?: ID): () => void {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else if (teamId) router.replace({ pathname: '/team/[teamId]', params: { teamId } });
    else router.replace('/');
  };
}

/**
 * Wait for a dialog that has just been answered to leave the screen before
 * opening the next one.
 *
 * Why: the kit shows one dialog at a time and re-uses the open one when the
 * next question arrives in the same instant, which would carry the first
 * answer's text into the second question. iOS also refuses to present a new
 * modal while the previous one is still fading out.
 */
export function dialogHasClosed(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Platform.OS === 'ios' ? 400 : 60));
}
