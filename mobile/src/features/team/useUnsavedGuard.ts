import { usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';

import { useDialogs } from '@/components/ui';

/**
 * Ask "Discard your changes?" before a form with unsaved work is closed by the
 * header back button, the Android back button, a swipe back or the browser's
 * back button.
 *
 * Returns `release()`: call it right before navigating away on purpose (after
 * a save or a delete) so the question is not asked then.
 */
export function useUnsavedGuard(hasUnsavedWork: boolean): () => void {
  const { confirm } = useDialogs();
  const [released, setReleased] = useState(false);
  // True while the question is on screen, so a second "back" does not stack a second dialog.
  const asking = useRef(false);

  const disable = usePreventRemove(hasUnsavedWork && !released, ({ repeat }) => {
    if (asking.current) return;
    asking.current = true;
    confirm({
      title: 'Discard your changes?',
      message: 'You have changes that are not saved yet.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      destructive: true,
    }).then((discard) => {
      asking.current = false;
      if (!discard) return;
      // Keep the flag and the navigator in step, then let the blocked "back" through.
      setReleased(true);
      repeat();
    });
  });

  return () => {
    setReleased(true);
    disable();
  };
}
