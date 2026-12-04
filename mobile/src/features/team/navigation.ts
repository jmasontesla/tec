import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useRef } from 'react';
import { Platform } from 'react-native';

import type { ID } from '@/domain/types';

/** Two taps closer together than this open one screen, not two. */
const DOUBLE_TAP_MS = 600;

/**
 * `router.push` that ignores an accidental second tap.
 *
 * Why: a hurried double tap on "Add player" (or a roster row, or the edit
 * button) would otherwise open the same screen twice. After saving, the coach
 * would land on a second, empty copy of the form instead of the team.
 */
export function useOpenScreen(): (href: Href) => void {
  const router = useRouter();
  const lastOpenedAt = useRef(0);

  // Coming back to the screen clears the guard, so the very next tap always works.
  // (useFocusEffect needs a callback with a stable identity.)
  useFocusEffect(
    useCallback(() => {
      lastOpenedAt.current = 0;
    }, [])
  );

  return (href) => {
    const now = Date.now();
    if (now - lastOpenedAt.current < DOUBLE_TAP_MS) return;
    lastOpenedAt.current = now;
    router.push(href);
  };
}

/**
 * "Back" for the team's own screens. Normally it simply goes back; when the
 * screen was opened directly (a link, or a page reload in the browser build)
 * there is nothing to go back to, so it opens the screen above it instead:
 * the team for a player / lineup / edit screen, the home screen for a team.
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
 * Why: iOS refuses to present a new modal while the previous one is still
 * fading out - the second question would never appear and, because the kit
 * shows one dialog at a time, no later dialog would either. Elsewhere a short
 * pause is enough to let the first dialog close cleanly.
 */
export function dialogHasClosed(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Platform.OS === 'ios' ? 500 : 60));
}
