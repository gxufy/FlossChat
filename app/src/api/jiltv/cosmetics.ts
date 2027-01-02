/* GET /api/jiltv/cosmetics?logins=<a,b,…>&channel=<login>
 * GET /api/jiltv/cosmetics?youtube=<UC…,UC…>&channel=<UC…>
 *
 * (Below, a YouTube chatter's channel id stands where a Twitch login does.)
 *
 * The JilTV paint and badge each Twitch chatter wears in a channel, ready to
 * render: `{ paints: { login: paint | null }, badges: { login: badge | null } }`,
 * null for one wearing no JilTV paint (badge) there. Up to 50 logins at once; `channel` is the login of the channel shown
 * (empty for the chatter's own, global look). Off (404) unless
 * GXUFY_JILTV_COSMETICS_ENABLED=1.
 *
 * Asks JilTV's chat-client lookup for the logins it hasn't answered about in
 * the last minute (JilTV caches its answers for as long), in one request, and
 * draws the paints and badges from the cached catalog. Runs through the shared
 * fixed-provider limiter like every other provider proxy. When JilTV says
 * we're asking too often (429), nobody is looked up until its Retry-After has
 * passed, and browsers are told to wait the same; a catalog that fails to load
 * is not asked for again for a minute.
 *
 * JilTV's live feed (lib/server/jiltvLive) says when a chatter changes what
 * they wear: their cached looks are forgotten, the next lookup passes the
 * change's event id as `t` (JilTV then skips its own one-minute cache), and an
 * answer to a lookup that started before the change is not kept.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import {
  FixedProviderAdmissionError,
  discardFixedProviderBody,
  fixedProviderClientKey,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from '../../lib/server/fixedProviderProxy';
import {
  JILTV_CATALOG_MAX_BYTES,
  JILTV_CATALOG_URL,
  JILTV_LOOKS_MAX_BYTES,
  JILTV_LOOKS_URL,
  JILTV_LOOKUP_MAX_LOGINS,
  JILTV_YOUTUBE_LOOKS_URL,
  TWITCH_LOGIN_RE,
  YOUTUBE_CHANNEL_ID_RE,
  jiltvAccount,
  jiltvCosmeticsServerEnabled,
  parseJilTVCatalog,
  parseJilTVLooks,
  type JilTVBadgeView,
  type JilTVCatalog,
  type JilTVLook,
  type JilTVPaintView,
} from '../../lib/server/jiltvCosmetics';
import { retryAfterMs } from '../../lib/perUserLookupGuard';

const REQUEST_TIMEOUT_MS = 5_000;
/** As long as JilTV caches its own answers. */
export const JILTV_LOOK_TTL_MS = 60_000;
export const JILTV_LOOK_CACHE_MAX_KEYS = 4_000;
export const JILTV_CATALOG_TTL_MS = 10 * 60_000;
/** A paint we don't know yet may refresh the catalog, but not more than this often. */
export const JILTV_CATALOG_MIN_REFRESH_MS = 60_000;
/** Chatters remembered as changed (their next lookup skips JilTV's cache). */
export const JILTV_CHANGED_MAX_LOGINS = 2_000;
const EVENT_ID_RE = /^\d{1,16}-\d{1,9}$/;
const GENERIC_ERROR = { error: 'Unable to load JilTV cosmetics.' };
const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=60';

type CacheEntry = JilTVLook & { expiresAt: number };
/** Keyed `${channel}|${login}`: a look can differ per channel. */
const lookCache = new Map<string, CacheEntry>();
let catalogState: { catalog: JilTVCatalog; etag: string; fetchedAt: number } | null = null;
/** No catalog request before this time (after one failed). */
let catalogRetryAt = 0;
/** No lookups before this time (after JilTV answered 429). */
let upstreamCooldownUntil = 0;
/** Chatters JilTV's live feed said changed: login → that change's event id and when it came. */
const changedLooks = new Map<string, { id: string; at: number }>();
/** When every look was last forgotten (JilTV's feed lost events). */
let allForgottenAt = 0;

class JilTVRateLimitedError extends Error {}

export function __resetJilTVCosmeticsForTests(): void {
  lookCache.clear();
  catalogState = null;
  catalogRetryAt = 0;
  upstreamCooldownUntil = 0;
  changedLooks.clear();
  allForgottenAt = 0;
}

/**
 * JilTV's live feed says these chatters changed what they wear (or, with
 * 'all', that changes were missed): forget their cached looks in every
 * channel, and ask JilTV afresh next time.
 */
export function forgetJilTVLooks(logins: readonly string[] | 'all', eventId: string): void {
  const at = Date.now();
  if (logins === 'all') {
    lookCache.clear();
    allForgottenAt = at;
    return;
  }
  const id = EVENT_ID_RE.test(eventId) ? eventId : '';
  for (const raw of logins) {
    const login = jiltvAccount(raw);
    if (!login) continue;
    for (const key of [...lookCache.keys()]) if (key.endsWith(`|${login}`)) lookCache.delete(key);
    changedLooks.delete(login);
    while (changedLooks.size >= JILTV_CHANGED_MAX_LOGINS) {
      const oldest = changedLooks.keys().next();
      if (oldest.done) break;
      changedLooks.delete(oldest.value);
    }
    changedLooks.set(login, { id, at });
  }
}

/**
 * The newest change id among these chatters ('' when none changed in the
 * last minute). JilTV keeps answers a minute, in every channel, so for that
 * long each lookup of a changed chatter carries it.
 */
function newestChangeId(logins: readonly string[]): string {
  const since = Date.now() - JILTV_LOOK_TTL_MS;
  let newest = '';
  for (const login of logins) {
    const change = changedLooks.get(login);
    if (!change?.id || change.at < since) continue;
    const id = change.id;
    const [ms, seq] = id.split('-').map(Number);
    const [newestMs, newestSeq] = newest ? newest.split('-').map(Number) : [-1, -1];
    if (ms > newestMs || (ms === newestMs && seq > newestSeq)) newest = id;
  }
  return newest;
}

/** Whether a look asked for at `startedAt` may be kept: not if it changed since. */
function stillCurrent(login: string, startedAt: number): boolean {
  return allForgottenAt < startedAt && (changedLooks.get(login)?.at ?? -1) < startedAt;
}

function remember(key: string, look: JilTVLook, ttlMs: number): void {
  lookCache.delete(key);
  while (lookCache.size >= JILTV_LOOK_CACHE_MAX_KEYS) {
    const oldest = lookCache.keys().next();
    if (oldest.done) break;
    lookCache.delete(oldest.value);
  }
  lookCache.set(key, { paint: look.paint, badge: look.badge, expiresAt: Date.now() + ttlMs });
}

function cachedLook(key: string): CacheEntry | null {
  const entry = lookCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    lookCache.delete(key);
    return null;
  }
  return entry;
}

async function loadCatalog(signal: AbortSignal, force: boolean): Promise<JilTVCatalog | null> {
  const now = Date.now();
  if (catalogState) {
    const age = now - catalogState.fetchedAt;
    if (age < JILTV_CATALOG_TTL_MS && (!force || age < JILTV_CATALOG_MIN_REFRESH_MS)) {
      return catalogState.catalog;
    }
  }
  if (now < catalogRetryAt) return catalogState?.catalog ?? null;
  const response = await fetch(JILTV_CATALOG_URL, {
    signal,
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      ...(catalogState?.etag ? { 'If-None-Match': catalogState.etag } : {}),
    },
  });
  if (response.status === 304 && catalogState) {
    await discardFixedProviderBody(response);
    catalogState = { ...catalogState, fetchedAt: now };
    return catalogState.catalog;
  }
  if (!response.ok) {
    await discardFixedProviderBody(response);
    /* Keep serving the last good catalog through an upstream hiccup. */
    catalogRetryAt = now + JILTV_CATALOG_MIN_REFRESH_MS;
    return catalogState?.catalog ?? null;
  }
  const catalog = parseJilTVCatalog(await readBoundedFixedProviderJson(response, JILTV_CATALOG_MAX_BYTES));
  if (!catalog) {
    catalogRetryAt = now + JILTV_CATALOG_MIN_REFRESH_MS;
    return catalogState?.catalog ?? null;
  }
  catalogRetryAt = 0;
  catalogState = { catalog, etag: response.headers.get('etag') ?? '', fetchedAt: now };
  return catalog;
}

/** One account of the platform asked about, as JilTV names it, or null. */
function account(raw: string, youtube: boolean): string | null {
  const value = youtube ? raw.trim() : raw.trim().toLowerCase();
  return (youtube ? YOUTUBE_CHANNEL_ID_RE : TWITCH_LOGIN_RE).test(value) ? value : null;
}

/** The chatters asked about, deduplicated, or null when any is invalid. */
function requestedLogins(raw: ApiRequest['query'][string], youtube: boolean): string[] | null {
  if (typeof raw !== 'string') return null;
  const logins = [...new Set(raw.split(',').map((login) => account(login, youtube)))];
  if (!logins.length || logins.length > JILTV_LOOKUP_MAX_LOGINS) return null;
  return logins.every((login) => login !== null) ? logins : null;
}

function requestedChannel(raw: ApiRequest['query'][string], youtube: boolean): string | null {
  if (raw === undefined) return '';
  if (typeof raw !== 'string') return null;
  return raw.trim() === '' ? '' : account(raw, youtube);
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!jiltvCosmeticsServerEnabled()) {
    return res.status(404).json({ error: 'Not found.' });
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const youtube = req.query.youtube !== undefined;
  const logins = requestedLogins(youtube ? req.query.youtube : req.query.logins, youtube);
  if (!logins) return res.status(400).json({ error: youtube ? 'Invalid YouTube channel ids.' : 'Invalid Twitch logins.' });
  const channel = requestedChannel(req.query.channel, youtube);
  if (channel === null) return res.status(400).json({ error: `Invalid ${youtube ? 'YouTube' : 'Twitch'} channel.` });

  /* Paints and badges answered apart, so a page from before badges reads
     the paints as it always has. */
  const paints: Record<string, JilTVPaintView | null> = {};
  const badges: Record<string, JilTVBadgeView | null> = {};
  const missing: string[] = [];
  for (const login of logins) {
    const cached = cachedLook(`${channel}|${login}`);
    if (cached) {
      paints[login] = cached.paint;
      badges[login] = cached.badge;
    } else missing.push(login);
  }
  if (!missing.length) {
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return res.status(200).json({ paints, badges });
  }
  const coolingFor = upstreamCooldownUntil - Date.now();
  if (coolingFor > 0) {
    res.setHeader('Retry-After', String(Math.ceil(coolingFor / 1_000)));
    return res.status(429).json(GENERIC_ERROR);
  }

  const startedAt = Date.now();
  const changeId = newestChangeId(missing);
  try {
    const { found, ttlMs } = await runFixedProviderWork({
      key: `jiltv-cosmetics:${channel}:${missing.join(',')}:${changeId}`,
      clientKey: fixedProviderClientKey(req),
      run: () => withFixedProviderTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
        /* Logins, ids and channel are letters, digits, _ and - only, so they go in as they are,
           commas included, as JilTV's docs show them. */
        const url = `${youtube ? `${JILTV_YOUTUBE_LOOKS_URL}?ids=` : `${JILTV_LOOKS_URL}?logins=`}${missing.join(',')}${channel ? `&channel=${channel}` : ''}${changeId ? `&t=${changeId}` : ''}`;
        const response = await fetch(url, {
          signal,
          redirect: 'error',
          headers: { Accept: 'application/json' },
        });
        if (response.status === 429) {
          upstreamCooldownUntil = Math.max(
            upstreamCooldownUntil,
            Date.now() + retryAfterMs(response.headers.get('Retry-After')),
          );
          await discardFixedProviderBody(response);
          throw new JilTVRateLimitedError('JilTV asked us to slow down');
        }
        if (!response.ok) {
          await discardFixedProviderBody(response);
          throw new Error('JilTV lookup failed');
        }
        const looks = parseJilTVLooks(await readBoundedFixedProviderJson(response, JILTV_LOOKS_MAX_BYTES));
        if (!looks) throw new Error('malformed JilTV lookup');
        const worn = missing.flatMap((login) => {
          const look = looks.get(login);
          return look ? [look] : [];
        });
        let catalog: JilTVCatalog | null = null;
        if (worn.length) {
          catalog = await loadCatalog(signal, false);
          const unknown = (current: JilTVCatalog) => worn.some((look) =>
            (look.paint && !current.paints.has(look.paint)) || (look.badge && !current.badges.has(look.badge)));
          if (catalog && unknown(catalog)) catalog = await loadCatalog(signal, true);
        }
        const result = new Map<string, JilTVLook>();
        for (const login of missing) {
          const look = looks.get(login);
          result.set(login, {
            paint: look?.paint ? catalog?.paints.get(look.paint) ?? null : null,
            badge: look?.badge ? catalog?.badges.get(look.badge) ?? null : null,
          });
        }
        /* Looks we couldn't draw (no catalog yet) are asked about again soon. */
        return { found: result, ttlMs: worn.length && !catalog ? 15_000 : JILTV_LOOK_TTL_MS };
      }),
    });
    for (const [login, look] of found) {
      /* A change that came while JilTV was answering may not be in it. */
      if (stillCurrent(login, startedAt)) remember(`${channel}|${login}`, look, ttlMs);
      paints[login] = look.paint;
      badges[login] = look.badge;
    }
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return res.status(200).json({ paints, badges });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    if (error instanceof JilTVRateLimitedError) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((upstreamCooldownUntil - Date.now()) / 1_000))));
      return res.status(429).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
