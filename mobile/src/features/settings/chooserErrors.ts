/**
 * Telling apart the ways the phone's file chooser can fail, so that only a
 * real problem with a file is reported to the coach.
 */

/**
 * True when the phone refused to open its file chooser because one is already
 * on screen (iOS and Android only ever show one). That is the second tap of a
 * double tap, not a file that could not be read.
 */
export function chooserAlreadyOpen(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === 'ERR_PICKING_IN_PROGRESS') return true;
  return error instanceof Error && /picking in progress/i.test(error.message);
}
