/**
 * Telling "the coach changed their mind" apart from a real failure when a
 * share sheet or print dialog closes.
 */

/**
 * True when an error from sharing or printing only means that the user closed
 * the dialog. iOS reports a cancelled print as "Printing did not complete";
 * browsers reject a dismissed share sheet with an AbortError.
 */
export function isCancellation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown };
  if (name === 'AbortError') return true;
  if (typeof code === 'string' && /INCOMPLETE|CANCEL/i.test(code)) return true;
  return typeof message === 'string' && /did not complete|cancel|dismiss|abort/i.test(message);
}

/** The message of a thrown value when it has one (repository errors are written for users), else `fallback`. */
export function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}
