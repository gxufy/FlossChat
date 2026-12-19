/*
 * Wydios badges. Wydios answers for one Twitch user at a time and publishes no
 * list of who wears which badge, so chatters are looked up here, in the
 * batches an overlay gathers, and each answer ("wears none" included) is kept
 * for every overlay. Wydios allows a caller 120 requests a minute; all
 * overlays share one budget well under that (at most 80 in any minute), and
 * a chatter it can't cover yet is answered as pending, to be asked again
 * later. Only the badge leaves here: the rest of Wydios' user answer
 * (account details) is dropped unread.
 */
import { validateCommunityBadgeAssetUrl } from './communityBadgeAsset';
import {
  FixedProviderAdmissionError,
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from './fixedProviderProxy';
import { isTwitchNumericUserId } from './vanityCommunityBadges';

export const WYDIOS_USER_URL = 'https://api.wydios.de/user/get';
export const WYDIOS_CACHE_TTL_MS = 30 * 60_000;
export const WYDIOS_CACHE_MAX_KEYS = 20_000;
/** Chatters one request may ask about. */
export const WYDIOS_LOOKUP_MAX_IDS = 50;
/** Upstream lookups one request may start; the rest wait for a later one. */
export const WYDIOS_LOOKUPS_PER_REQUEST = 8;
/** The shared upstream budget: 20 at once, then one more each second. */
export const WYDIOS_UPSTREAM_BURST = 20;
export const WYDIOS_UPSTREAM_REFILL_MS = 1_000;
/** A pause after Wydios fails, so an outage costs chat nothing. */
export const WYDIOS_FAILURE_PAUSE_MS = 15_000;
const WYDIOS_MAX_IN_FLIGHT = 16;
const WYDIOS_REQUEST_TIMEOUT_MS = 5_000;
const WYDIOS_RESPONSE_MAX_BYTES = 64 * 1024;
const BADGE_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type WydiosBadge = { id: string; title: string; url: string; fallbackUrl: string };
export type WydiosLookup = { badges: Map<string, WydiosBadge | null>; pending: string[] };

const cache = new Map<string, { badge: WydiosBadge | null; expiresAt: number }>();
const inFlight = new Map<string, Promise<WydiosBadge | null>>();
let tokens = WYDIOS_UPSTREAM_BURST;
let tokensUpdatedAt = Date.now();
let pausedUntil = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBadge(raw: Record<string, unknown>): WydiosBadge | null {
  const id = typeof raw.slug === 'string' ? raw.slug.trim().toLowerCase() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const urls = isRecord(raw.urls) ? raw.urls : {};
  const large = validateCommunityBadgeAssetUrl(urls['72'], 'wydios');
  const medium = validateCommunityBadgeAssetUrl(urls['36'], 'wydios');
  if (!BADGE_SLUG.test(id) || !name || name.length > 160 || !large || !medium) return null;
  return { id, title: name, url: large, fallbackUrl: medium };
}

/**
 * One user's answer: `{ badge }` (null when they wear none, have no Wydios
 * account, or the badge can't be shown), or null when it is not an answer.
 */
export function parseWydiosUser(value: unknown): { badge: WydiosBadge | null } | null {
  if (!isRecord(value) || !isRecord(value.data)) return null;
  if (value.error === true) return value.data.code === 'USER_NOT_FOUND' ? { badge: null } : null;
  const user = value.data.user;
  if (!isRecord(user)) return null;
  if (user.badge === null || user.badge === undefined) return { badge: null };
  return isRecord(user.badge) ? { badge: parseBadge(user.badge) } : null;
}

function cached(userId: string, now = Date.now()): WydiosBadge | null | undefined {
  const entry = cache.get(userId);
  if (!entry) return undefined;
  cache.delete(userId);
  if (entry.expiresAt <= now) return undefined;
  cache.set(userId, entry);
  return entry.badge;
}

function remember(userId: string, badge: WydiosBadge | null): void {
  cache.delete(userId);
  while (cache.size >= WYDIOS_CACHE_MAX_KEYS) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  cache.set(userId, { badge, expiresAt: Date.now() + WYDIOS_CACHE_TTL_MS });
}

function pause(ms: number): void {
  pausedUntil = Math.max(pausedUntil, Date.now() + Math.max(1_000, Math.min(120_000, ms)));
}

/** Seconds from Wydios' 429 (Retry-After, else when its minute resets). */
function retryAfterMs(headers: Headers): number {
  for (const name of ['retry-after', 'x-ratelimit-reset']) {
    const raw = headers.get(name)?.trim() ?? '';
    if (/^\d{1,6}$/.test(raw)) return Number(raw) * 1_000;
  }
  return 60_000;
}

function takeToken(now = Date.now()): boolean {
  if (now < tokensUpdatedAt) tokensUpdatedAt = now;
  const earned = Math.floor((now - tokensUpdatedAt) / WYDIOS_UPSTREAM_REFILL_MS);
  if (earned > 0) {
    tokens = Math.min(WYDIOS_UPSTREAM_BURST, tokens + earned);
    tokensUpdatedAt += earned * WYDIOS_UPSTREAM_REFILL_MS;
  }
  if (tokens <= 0) return false;
  tokens -= 1;
  return true;
}

async function requestWydiosUser(userId: string, signal: AbortSignal): Promise<WydiosBadge | null> {
  const url = `${WYDIOS_USER_URL}?platform=twitch&platform_id=${encodeURIComponent(userId)}`;
  try {
    const response = await fetch(url, { signal, redirect: 'error', headers: { Accept: 'application/json' } });
    if (response.status === 429) {
      pause(retryAfterMs(response.headers));
      await discardFixedProviderBody(response);
      throw new FixedProviderUpstreamError('badge provider is rate limiting');
    }
    /* A Twitch user without a Wydios account is a 404 with its own answer. */
    if (!response.ok && response.status !== 404) {
      await discardFixedProviderBody(response);
      throw new FixedProviderUpstreamError('badge provider request failed');
    }
    const parsed = parseWydiosUser(await readBoundedFixedProviderJson(response, WYDIOS_RESPONSE_MAX_BYTES));
    if (parsed === null) throw new FixedProviderUpstreamError('malformed badge provider response');
    return parsed.badge;
  } catch (error) {
    if (Date.now() >= pausedUntil) pause(WYDIOS_FAILURE_PAUSE_MS);
    throw error;
  }
}

function startLookup(userId: string, clientKey: string): Promise<WydiosBadge | null> {
  const work = runFixedProviderWork({
    key: `wydios-user:${userId}`,
    clientKey,
    run: () => withFixedProviderTimeout(WYDIOS_REQUEST_TIMEOUT_MS, (signal) => requestWydiosUser(userId, signal)),
  }).then((badge) => {
    remember(userId, badge);
    return badge;
  });
  inFlight.set(userId, work);
  const done = () => {
    if (inFlight.get(userId) === work) inFlight.delete(userId);
  };
  void work.then(done, done);
  return work;
}

/**
 * What the given chatters wear on Wydios: an answer for each one known or
 * looked up now, and the rest as pending. Throws the admission error when
 * this client may start no lookup at all right now.
 */
export async function lookupWydiosBadges(userIds: readonly string[], clientKey: string): Promise<WydiosLookup> {
  const badges = new Map<string, WydiosBadge | null>();
  const pending: string[] = [];
  const waits: Promise<void>[] = [];
  let started = 0;
  let refused: FixedProviderAdmissionError | null = null;

  for (const userId of new Set(userIds)) {
    if (!isTwitchNumericUserId(userId)) continue;
    const known = cached(userId);
    if (known !== undefined) {
      badges.set(userId, known);
      continue;
    }
    let work = inFlight.get(userId);
    if (
      !work
      && !refused
      && started < WYDIOS_LOOKUPS_PER_REQUEST
      && inFlight.size < WYDIOS_MAX_IN_FLIGHT
      && Date.now() >= pausedUntil
      && takeToken()
    ) {
      try {
        work = startLookup(userId, clientKey);
        started += 1;
      } catch (error) {
        tokens += 1;
        if (!(error instanceof FixedProviderAdmissionError)) throw error;
        refused = error;
      }
    }
    if (!work) {
      pending.push(userId);
      continue;
    }
    waits.push(work.then(
      (badge) => { badges.set(userId, badge); },
      () => { pending.push(userId); },
    ));
  }

  await Promise.all(waits);
  if (refused && badges.size === 0) throw refused;
  return { badges, pending };
}

export function resetWydiosBadgesForTests(): void {
  cache.clear();
  inFlight.clear();
  tokens = WYDIOS_UPSTREAM_BURST;
  tokensUpdatedAt = Date.now();
  pausedUntil = 0;
}
