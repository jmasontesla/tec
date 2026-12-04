/**
 * The message to show for a failure. Errors thrown by the app's own data layer
 * carry wording meant for the coach; anything else (a platform exception with a
 * technical message, a non-Error value) gets the friendly fallback instead.
 */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    // Our own messages are short sentences. Platform errors tend to be long, or name codes and classes.
    if (message.length > 0 && message.length <= 120 && /^[A-Z][^{}<>:]*[.!?]$/.test(message)) return message;
  }
  return fallback;
}
