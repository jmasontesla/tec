import { Platform } from 'react-native';

/**
 * How long iOS takes to finish closing a sheet or dialog. While one is still
 * closing, iOS silently refuses to open the next one (it simply never appears),
 * so flows that go from one panel straight into another wait this long first.
 */
const IOS_CLOSE_MS = 450;

/** Await this between closing one sheet / dialog and opening the next. Instant on Android and web. */
export function afterOverlayCloses(): Promise<void> {
  if (Platform.OS !== 'ios') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, IOS_CLOSE_MS));
}

/** The user-readable message carried by an error from the data layer. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
