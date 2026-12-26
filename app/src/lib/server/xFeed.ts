/* What X's two chat feeds share: one JSON message per line, with blank lines to keep it open. */

export const X_USER_AGENT = 'FlossChat (+https://flosschat.app)';
export const X_LIMITED_MIN_MS = 2 * 60_000;
export const X_LIMITED_MAX_MS = 15 * 60_000;
const LINE_MAX_LENGTH = 256 * 1024;

/** How long X asks to be left alone for. */
export function xLimitedFor(response: Response): number {
  const until = Number(response.headers.get('x-rate-limit-reset')) * 1000 - Date.now();
  return Math.min(Math.max(Number.isFinite(until) ? until : 0, X_LIMITED_MIN_MS), X_LIMITED_MAX_MS);
}

/** Hands on each message until the feed closes. `heard` runs whenever anything arrives. Throws when it breaks off. */
export async function readXFeed(body: ReadableStream<Uint8Array>, heard: () => void, message: (raw: unknown) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    heard();
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      try {
        message(JSON.parse(line));
      } catch { /* not one of the feed's messages */ }
    }
    if (buffer.length > LINE_MAX_LENGTH) {
      void reader.cancel().catch(() => undefined);
      throw new Error('X sent a line that never ends');
    }
  }
}
