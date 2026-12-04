import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useRef } from 'react';

/** Two taps closer together than this open one screen, not two. */
const DOUBLE_TAP_MS = 600;

/**
 * `router.push` that ignores an accidental second tap.
 *
 * A hurried double tap on a row would otherwise open the same screen twice,
 * and the back button then seems to do nothing the first time it is pressed.
 */
export function useOpenScreen(): (href: Href) => void {
  const router = useRouter();
  const lastOpenedAt = useRef(0);

  // Coming back to this screen clears the guard, so the very next tap always works.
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
