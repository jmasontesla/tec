import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

const TAG = 'game';

/**
 * Stop the phone from dimming and locking while the game screen is open, so a
 * coach never has to unlock it between plays. Best effort: some browsers and
 * battery-saver modes refuse, and that must never get in the way of counting.
 */
export function useKeepScreenAwake(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let activation: Promise<void>;
    try {
      activation = activateKeepAwakeAsync(TAG).catch(() => {});
    } catch {
      activation = Promise.resolve();
    }
    return () => {
      // Release only after the request has finished: releasing a lock that is
      // still being acquired would leave the screen awake for good.
      void activation.then(() => deactivateKeepAwake(TAG)).catch(() => {});
    };
  }, [enabled]);
}
