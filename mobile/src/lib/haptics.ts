import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

let enabled = true;

/** Turn all vibration feedback on or off (driven by the user's setting). */
export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

function run(effect: () => Promise<void>): void {
  if (!enabled || Platform.OS === 'web') return;
  // Haptics are a nicety: never let a failure surface to the user.
  effect().catch(() => {});
}

/** A light tick: checking or unchecking a player. */
export function tapFeedback(): void {
  run(() => Haptics.selectionAsync());
}

/** A firm thump: a play was counted. */
export function countFeedback(): void {
  run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
}

/** Success pattern: saved, finished, everyone met the minimum. */
export function successFeedback(): void {
  run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

/** Warning pattern: undo, or something needs attention. */
export function warningFeedback(): void {
  run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}
