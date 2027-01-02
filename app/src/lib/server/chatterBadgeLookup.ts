/*
 * Badges from services that answer for one chatter at a time and publish no
 * list of who wears what (Polita, EloWard). Chatters are looked up here, in the
 * batches an overlay gathers, and each answer ("wears none" included) is kept
 * for every overlay. All overlays share one budget per service, and a chatter
 * it can't cover yet is answered as pending, to be asked again later.
 */
import {
  FixedProviderAdmissionError,
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from './fixedProviderProxy';

export type ChatterBadge = { id: string; title: string; url: string; fallbackUrl?: string };
/** One chatter's answer; `ttlMs` when it is kept for longer or shorter than usual. */
export type ChatterBadgeAnswer = { badge: ChatterBadge | null; ttlMs?: number };
export type ChatterBadgeLookup = { badges: Map<string, ChatterBadge | null>; pending: string[] };

/** Chatters one request may ask about. */
export const CHATTER_LOOKUP_MAX_IDS = 50;
/** Upstream lookups one request may start; the rest wait for a later one. */
export const CHATTER_LOOKUPS_PER_REQUEST = 8;
export const CHATTER_LOOKUP_CACHE_MAX_KEYS = 20_000;
/** A pause after a service fails, so an outage costs chat nothing. */
export const CHATTER_LOOKUP_FAILURE_PAUSE_MS = 15_000;
const CHATTER_LOOKUP_TIMEOUT_MS = 5_000;

type ChatterBadgeService = {
  /** Names this service's work among the other providers'. */
  key: string;
  /** Whether a value is a chatter this service can be asked about. */
  accepts: (chatter: string) => boolean;
  url: (chatter: string) => string;
  /** The answer in a response body, or null when it is not one. */
  parse: (body: unknown) => ChatterBadgeAnswer | null;
  /** A 404 carries an answer (no such account) instead of a failure. */
  notFoundAnswers?: boolean;
  cacheTtlMs: number;
  /** The shared upstream budget: `burst` at once, then one more each `refillMs`. */
  burst: number;
  refillMs: number;
  /** Lookups under way at once, out of the slots all providers share. */
  maxInFlight: number;
  maxBytes: number;
};

/** How long a 429 asks to wait (Retry-After, else when its window resets). */
function retryAfterMs(headers: Headers): number {
  for (const name of ['retry-after', 'x-ratelimit-reset']) {
    const raw = headers.get(name)?.trim() ?? '';
    if (/^\d{1,6}$/.test(raw)) return Number(raw) * 1_000;
  }
  return 60_000;
}

export function createChatterBadgeLookup(service: ChatterBadgeService) {
  const cache = new Map<string, { badge: ChatterBadge | null; expiresAt: number }>();
  const inFlight = new Map<string, Promise<ChatterBadge | null>>();
  let tokens = service.burst;
  let tokensUpdatedAt = Date.now();
  let pausedUntil = 0;

  function cached(chatter: string, now = Date.now()): ChatterBadge | null | undefined {
    const entry = cache.get(chatter);
    if (!entry) return undefined;
    cache.delete(chatter);
    if (entry.expiresAt <= now) return undefined;
    cache.set(chatter, entry);
    return entry.badge;
  }

  function remember(chatter: string, answer: ChatterBadgeAnswer): void {
    cache.delete(chatter);
    while (cache.size >= CHATTER_LOOKUP_CACHE_MAX_KEYS) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
    cache.set(chatter, { badge: answer.badge, expiresAt: Date.now() + (answer.ttlMs ?? service.cacheTtlMs) });
  }

  function pause(ms: number): void {
    pausedUntil = Math.max(pausedUntil, Date.now() + Math.max(1_000, Math.min(120_000, ms)));
  }

  function takeToken(now = Date.now()): boolean {
    if (now < tokensUpdatedAt) tokensUpdatedAt = now;
    const earned = Math.floor((now - tokensUpdatedAt) / service.refillMs);
    if (earned > 0) {
      tokens = Math.min(service.burst, tokens + earned);
      tokensUpdatedAt += earned * service.refillMs;
    }
    if (tokens <= 0) return false;
    tokens -= 1;
    return true;
  }

  async function request(chatter: string, signal: AbortSignal): Promise<ChatterBadgeAnswer> {
    try {
      const response = await fetch(service.url(chatter), {
        signal,
        redirect: 'error',
        headers: { Accept: 'application/json' },
      });
      if (response.status === 429) {
        pause(retryAfterMs(response.headers));
        await discardFixedProviderBody(response);
        throw new FixedProviderUpstreamError('badge provider is rate limiting');
      }
      if (!response.ok && !(service.notFoundAnswers && response.status === 404)) {
        await discardFixedProviderBody(response);
        throw new FixedProviderUpstreamError('badge provider request failed');
      }
      const answer = service.parse(await readBoundedFixedProviderJson(response, service.maxBytes));
      if (answer === null) throw new FixedProviderUpstreamError('malformed badge provider response');
      return answer;
    } catch (error) {
      if (Date.now() >= pausedUntil) pause(CHATTER_LOOKUP_FAILURE_PAUSE_MS);
      throw error;
    }
  }

  function start(chatter: string, clientKey: string): Promise<ChatterBadge | null> {
    const work = runFixedProviderWork({
      key: `${service.key}:${chatter}`,
      clientKey,
      run: () => withFixedProviderTimeout(CHATTER_LOOKUP_TIMEOUT_MS, (signal) => request(chatter, signal)),
    }).then((answer) => {
      remember(chatter, answer);
      return answer.badge;
    });
    inFlight.set(chatter, work);
    const done = () => {
      if (inFlight.get(chatter) === work) inFlight.delete(chatter);
    };
    void work.then(done, done);
    return work;
  }

  /**
   * What the given chatters wear: an answer for each one known or looked up
   * now, and the rest as pending. Throws the admission error when this client
   * may start no lookup at all right now.
   */
  async function lookup(chatters: readonly string[], clientKey: string): Promise<ChatterBadgeLookup> {
    const badges = new Map<string, ChatterBadge | null>();
    const pending: string[] = [];
    const waits: Promise<void>[] = [];
    let started = 0;
    let refused: FixedProviderAdmissionError | null = null;

    for (const chatter of new Set(chatters)) {
      if (!service.accepts(chatter)) continue;
      const known = cached(chatter);
      if (known !== undefined) {
        badges.set(chatter, known);
        continue;
      }
      let work = inFlight.get(chatter);
      if (
        !work
        && !refused
        && started < CHATTER_LOOKUPS_PER_REQUEST
        && inFlight.size < service.maxInFlight
        && Date.now() >= pausedUntil
        && takeToken()
      ) {
        try {
          work = start(chatter, clientKey);
          started += 1;
        } catch (error) {
          tokens += 1;
          if (!(error instanceof FixedProviderAdmissionError)) throw error;
          refused = error;
        }
      }
      if (!work) {
        pending.push(chatter);
        continue;
      }
      waits.push(work.then(
        (badge) => { badges.set(chatter, badge); },
        () => { pending.push(chatter); },
      ));
    }

    await Promise.all(waits);
    if (refused && badges.size === 0) throw refused;
    return { badges, pending };
  }

  function resetForTests(): void {
    cache.clear();
    inFlight.clear();
    tokens = service.burst;
    tokensUpdatedAt = Date.now();
    pausedUntil = 0;
  }

  return { lookup, resetForTests };
}
