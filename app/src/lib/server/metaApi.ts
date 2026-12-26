/* Requests to Meta's APIs (facebookGraph, instagramApi) and what went wrong with one. */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * What went wrong, by kind: `token` (Meta no longer accepts the token: the
 * streamer removed FlossChat, changed their password, or lost the account) or
 * `unavailable` (no answer, or one that can't be read).
 */
export class MetaApiError extends Error {
  constructor(readonly kind: 'token' | 'unavailable', readonly status = 0, detail = '') {
    super(`${kind}${status ? ` (HTTP ${status})` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'MetaApiError';
  }
}

/** Meta's own error text (never a token), cleaned for a log line. */
function metaMessage(body: unknown): string {
  const { error, error_message: plain } = (body ?? {}) as { error?: { message?: unknown }; error_message?: unknown };
  const message = error?.message ?? plain;
  return typeof message === 'string' ? message.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 120) : '';
}

/* Codes Meta uses for a token it no longer accepts (190 expired or removed,
   102 session, 10/200-299 permission withdrawn). */
function isTokenError(body: unknown): boolean {
  const code = Number((body as { error?: { code?: unknown } } | null)?.error?.code);
  return code === 190 || code === 102 || code === 10 || (code >= 200 && code <= 299);
}

/** The error an unsuccessful answer stands for. */
export async function metaError(response: Response): Promise<MetaApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch { /* not JSON */ }
  return new MetaApiError(isTokenError(body) ? 'token' : 'unavailable', response.status, metaMessage(body));
}

/** The answer's JSON object. `form` makes it a POST. */
export async function metaRequest(url: URL, form?: URLSearchParams): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...(form ? { method: 'POST', body: form } : {}),
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new MetaApiError('unavailable');
  }
  if (!response.ok) throw await metaError(response);
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new MetaApiError('unavailable', response.status, 'not readable');
  return body as Record<string, unknown>;
}
