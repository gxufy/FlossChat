/*
 * JilTV cosmetics (jiltv.app — not JilChat, not 7TV): shared parsing, the
 * browser lookup and paint styling. The server proxy is
 * api/jiltv/cosmetics.ts; see lib/server/jiltvCosmetics.ts for the
 * upstream contract.
 *
 * Release gate: the overlay only asks for JilTV paints when the build has
 * NEXT_PUBLIC_GXUFY_JILTV_COSMETICS=1, and the server only answers when
 * GXUFY_JILTV_COSMETICS_ENABLED=1. Both are off unless the server setup turns
 * them on. JilTV emotes are not part of this and stay out of the codebase.
 */
import {
  JILCHAT_CLIENT_BURST,
  JILCHAT_CLIENT_FAILURE_TTL_MS,
  JILCHAT_CLIENT_MAX_CONCURRENT,
  JILCHAT_CLIENT_REFILL_MS,
} from './communityBadges';
import { retryAfterMs } from './perUserLookupGuard';
import {
  JILTV_LOOKUP_MAX_LOGINS,
  NO_JILTV_LOOK,
  YOUTUBE_CHANNEL_ID_RE,
  isRecord,
  jiltvAccount,
  parseJilTVLookAnswer,
  type JilTVBadgeView,
  type JilTVLook,
  type JilTVPaintView,
} from './jiltvCosmeticsContract';
import type { UnifiedBadge } from './types';

export * from './jiltvCosmeticsContract';

export const JILTV_COSMETICS_ENABLED = process.env.NEXT_PUBLIC_GXUFY_JILTV_COSMETICS === '1';

/** Shown as nothing, like NO_JILTV_LOOK, but JilTV did not say so: the
 *  lookup was skipped or failed. Told apart by reference. */
export const JILTV_LOOK_UNANSWERED: JilTVLook = Object.freeze({ ...NO_JILTV_LOOK });

/** A JilTV badge among a message's badges: `community:jiltv:<id>`, so the
 *  badge layouts order and hide it as they do the others. */
export function jiltvCommunityBadge(badge: JilTVBadgeView): UnifiedBadge {
  return { type: `community:jiltv:${badge.id}`, url: badge.url, title: /^jiltv\b/i.test(badge.name) ? badge.name : `JilTV ${badge.name}` };
}

export function isJilTVCommunityBadge(badge: Pick<UnifiedBadge, 'type'>): boolean {
  return badge.type.startsWith('community:jiltv:');
}

/** How long an answer (a paint, or none) is kept. */
export const JILTV_CLIENT_CACHE_TTL_MS = 5 * 60_000;
/** New chatters are gathered this long and asked about in one request. */
export const JILTV_CLIENT_BATCH_WINDOW_MS = 200;
/** Chatters waiting for a lookup at most; the rest are skipped for a while. */
export const JILTV_CLIENT_MAX_WAITING = 200;
const JILTV_CLIENT_THROTTLED_TTL_MS = 10_000;
const JILTV_CLIENT_REQUEST_TIMEOUT_MS = 6_000;
const JILTV_CLIENT_MAX_KEYS = 500;

type Waiter = (look: JilTVLook) => void;
/** `startedAt`: when its request went out (a change after that isn't in the answer). */
type Batch = { channel: string; logins: Map<string, Waiter[]>; startedAt?: number };

type RequestBatch = (
  logins: readonly string[],
  channel: string,
  onRateLimit: (retryAfter: string | null) => void,
) => Promise<Map<string, JilTVLook>>;

/** The room of YouTube chatters asked about without a channel, so that no
 *  request mixes them with Twitch ones. */
const YOUTUBE_WITHOUT_CHANNEL = 'youtube:';

/** Asks about Twitch chatters (`logins`), or YouTube ones (`youtube`) by channel id. */
async function requestJilTVLooks(
  logins: readonly string[],
  channel: string,
  onRateLimit: (retryAfter: string | null) => void,
): Promise<Map<string, JilTVLook>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JILTV_CLIENT_REQUEST_TIMEOUT_MS);
  try {
    const by = YOUTUBE_CHANNEL_ID_RE.test(logins[0] ?? '') ? 'youtube' : 'logins';
    const query = `${by}=${logins.join(',')}${channel && channel !== YOUTUBE_WITHOUT_CHANNEL ? `&channel=${channel}` : ''}`;
    const response = await fetch(`/api/jiltv/cosmetics?${query}`, { signal: controller.signal });
    if (response.status === 429) onRateLimit(response.headers.get('Retry-After'));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseJilTVLookAnswer(await response.json());
    if (!parsed) throw new Error('malformed JilTV cosmetics');
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Per-chatter JilTV looks (paint and badge), gathered into one request per channel for
 * every chatter seen within a short window (as JilTV asks chat clients to),
 * with the same budget shape as the JilChat guard, applied per request: a
 * token bucket (burst 16, one more each second), at most 6 requests at once,
 * a cooldown on 429, and an LRU cache of answers ("wears nothing" included).
 */
export function createJilTVLookups(request: RequestBatch = requestJilTVLooks) {
  let cache = new Map<string, { look: JilTVLook; expiresAt: number }>();
  let waiting = new Map<string, Map<string, Waiter[]>>();
  let windows = new Map<string, ReturnType<typeof setTimeout>>();
  let batches: Batch[] = [];
  let tokens = JILCHAT_CLIENT_BURST;
  let tokensUpdatedAt = Date.now();
  let active = 0;
  let cooldownUntil = 0;
  let drainTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  /** Chatters JilTV said changed what they wear, and when. */
  let changedAt = new Map<string, number>();
  let allChangedAt = -1;

  const remember = (key: string, look: JilTVLook, ttlMs: number) => {
    cache.delete(key);
    while (cache.size >= JILTV_CLIENT_MAX_KEYS) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
    cache.set(key, { look, expiresAt: Date.now() + ttlMs });
  };

  const waitingCount = () => {
    let count = 0;
    for (const logins of waiting.values()) count += logins.size;
    for (const batch of batches) count += batch.logins.size;
    return count;
  };

  const settle = (batch: Batch, looks: Map<string, JilTVLook> | null, ttlMs: number) => {
    for (const [login, waiters] of batch.logins) {
      const look = looks?.get(login) ?? JILTV_LOOK_UNANSWERED;
      /* Not kept when they changed while it was being asked (it may be the old look). */
      const startedAt = batch.startedAt ?? Infinity;
      if (allChangedAt < startedAt && (changedAt.get(login) ?? -1) < startedAt) {
        remember(`${batch.channel}|${login}`, look, looks?.has(login) ? JILTV_CLIENT_CACHE_TTL_MS : ttlMs);
      }
      for (const resolve of waiters) resolve(look);
    }
  };

  const pause = (retryAfter: string | null) => {
    cooldownUntil = Math.max(cooldownUntil, Date.now() + retryAfterMs(retryAfter));
    for (const batch of batches.splice(0)) settle(batch, null, JILTV_CLIENT_THROTTLED_TTL_MS);
  };

  const refill = (now: number) => {
    if (now < tokensUpdatedAt) tokensUpdatedAt = now;
    const earned = Math.floor((now - tokensUpdatedAt) / JILCHAT_CLIENT_REFILL_MS);
    if (earned > 0) {
      tokens = Math.min(JILCHAT_CLIENT_BURST, tokens + earned);
      tokensUpdatedAt += earned * JILCHAT_CLIENT_REFILL_MS;
    }
  };

  const run = async (batch: Batch, runGeneration: number) => {
    let rateLimited = false;
    batch.startedAt = Date.now();
    try {
      const looks = await request([...batch.logins.keys()], batch.channel, (retryAfter) => {
        rateLimited = true;
        if (runGeneration === generation) pause(retryAfter);
      });
      if (runGeneration === generation) settle(batch, looks, JILCHAT_CLIENT_FAILURE_TTL_MS);
    } catch {
      if (runGeneration === generation) {
        settle(batch, null, rateLimited ? JILTV_CLIENT_THROTTLED_TTL_MS : JILCHAT_CLIENT_FAILURE_TTL_MS);
      }
    }
  };

  function drain(): void {
    const now = Date.now();
    if (now < cooldownUntil) {
      for (const batch of batches.splice(0)) settle(batch, null, JILTV_CLIENT_THROTTLED_TTL_MS);
      return;
    }
    refill(now);
    while (active < JILCHAT_CLIENT_MAX_CONCURRENT && tokens > 0 && batches.length > 0) {
      const batch = batches.shift()!;
      tokens -= 1;
      active += 1;
      const runGeneration = generation;
      void run(batch, runGeneration).finally(() => {
        if (runGeneration !== generation) return;
        active -= 1;
        drain();
      });
    }
    if (batches.length > 0 && tokens === 0 && drainTimer === null) {
      drainTimer = setTimeout(() => {
        drainTimer = null;
        drain();
      }, Math.max(1, tokensUpdatedAt + JILCHAT_CLIENT_REFILL_MS - Date.now()));
    }
  }

  /* The channel's gathered chatters become requests of up to 50 each. */
  function close(channel: string): void {
    const timer = windows.get(channel);
    if (timer !== undefined) clearTimeout(timer);
    windows.delete(channel);
    const gathered = waiting.get(channel);
    waiting.delete(channel);
    if (!gathered?.size) return;
    let batch: Batch = { channel, logins: new Map() };
    for (const [login, waiters] of gathered) {
      if (batch.logins.size >= JILTV_LOOKUP_MAX_LOGINS) {
        batches.push(batch);
        batch = { channel, logins: new Map() };
      }
      batch.logins.set(login, waiters);
    }
    batches.push(batch);
    drain();
  }

  return {
    /**
     * What `login` wears on JilTV in `channel` (Twitch logins, or YouTube
     * channel ids; no channel for the chatter's own look): nothing when they wear none, or the lookup was
     * skipped or failed. Resolves once the gathered request has answered.
     */
    lookup(login: string, channel = ''): Promise<JilTVLook> {
      const user = jiltvAccount(login);
      if (!user) return Promise.resolve(NO_JILTV_LOOK);
      const room = channel.trim() ? jiltvAccount(channel) : YOUTUBE_CHANNEL_ID_RE.test(user) ? YOUTUBE_WITHOUT_CHANNEL : '';
      if (room === null) return Promise.resolve(NO_JILTV_LOOK);
      const key = `${room}|${user}`;
      const hit = cache.get(key);
      if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.look);
      if (hit) cache.delete(key);
      const queued = waiting.get(room)?.get(user)
        ?? batches.find((batch) => batch.channel === room && batch.logins.has(user))?.logins.get(user);
      if (queued) return new Promise((resolve) => queued.push(resolve));
      if (Date.now() < cooldownUntil || waitingCount() >= JILTV_CLIENT_MAX_WAITING) {
        remember(key, JILTV_LOOK_UNANSWERED, JILTV_CLIENT_THROTTLED_TTL_MS);
        return Promise.resolve(JILTV_LOOK_UNANSWERED);
      }
      return new Promise((resolve) => {
        const gathered = waiting.get(room) ?? new Map<string, Waiter[]>();
        waiting.set(room, gathered);
        gathered.set(user, [resolve]);
        if (gathered.size >= JILTV_LOOKUP_MAX_LOGINS) close(room);
        else if (!windows.has(room)) windows.set(room, setTimeout(() => close(room), JILTV_CLIENT_BATCH_WINDOW_MS));
      });
    },
    /**
     * JilTV says these chatters changed what they wear ('all': changes were
     * missed): their next message asks again.
     */
    forget(logins: readonly string[] | 'all'): void {
      const at = Date.now();
      if (logins === 'all') {
        cache = new Map();
        allChangedAt = at;
        return;
      }
      for (const raw of logins) {
        const user = jiltvAccount(raw);
        if (!user) continue;
        for (const key of [...cache.keys()]) if (key.endsWith(`|${user}`)) cache.delete(key);
        changedAt.delete(user);
        while (changedAt.size >= JILTV_CLIENT_MAX_KEYS) {
          const oldest = changedAt.keys().next();
          if (oldest.done) break;
          changedAt.delete(oldest.value);
        }
        changedAt.set(user, at);
      }
    },
    reset(): void {
      generation += 1;
      for (const timer of windows.values()) clearTimeout(timer);
      if (drainTimer !== null) clearTimeout(drainTimer);
      drainTimer = null;
      for (const gathered of waiting.values()) for (const waiters of gathered.values()) for (const resolve of waiters) resolve(NO_JILTV_LOOK);
      for (const batch of batches) for (const waiters of batch.logins.values()) for (const resolve of waiters) resolve(NO_JILTV_LOOK);
      cache = new Map();
      waiting = new Map();
      windows = new Map();
      batches = [];
      tokens = JILCHAT_CLIENT_BURST;
      tokensUpdatedAt = Date.now();
      active = 0;
      cooldownUntil = 0;
      changedAt = new Map();
      allChangedAt = -1;
    },
  };
}

const jiltvLooks = createJilTVLookups();

/**
 * What a Twitch chatter wears on JilTV in a channel, its paint and its badge:
 * nothing when the gate is off, we're not in a browser or they wear none, and
 * JILTV_LOOK_UNANSWERED when the lookup was skipped or failed. Waits for the
 * answer (the caller updates the already-shown message when it arrives).
 */
export async function lookupJilTVLook(
  login: string,
  channel = '',
  enabled: boolean = JILTV_COSMETICS_ENABLED,
): Promise<JilTVLook> {
  if (!enabled || typeof window === 'undefined') return NO_JILTV_LOOK;
  return jiltvLooks.lookup(login, channel);
}

/** What a YouTube chatter wears on JilTV, by channel id, in a YouTube channel (see lookupJilTVLook). */
export async function lookupJilTVYouTubeLook(chatterId: string, channelId = ''): Promise<JilTVLook> {
  if (!JILTV_COSMETICS_ENABLED || typeof window === 'undefined') return NO_JILTV_LOOK;
  return jiltvLooks.lookup(chatterId, channelId);
}

/** The JilTV paint a Twitch chatter wears in a channel (see lookupJilTVLook). */
export async function lookupJilTVPaint(
  login: string,
  channel = '',
  enabled: boolean = JILTV_COSMETICS_ENABLED,
): Promise<JilTVPaintView | null> {
  return (await lookupJilTVLook(login, channel, enabled)).paint;
}

/**
 * A change from JilTV's live feed, passed on by the server (event `jiltv` on
 * /api/overlay/live): `{t:'looks', logins}` names chatters who changed what
 * they wear, `{t:'reload'}` means changes were missed. Their cached looks are
 * forgotten, so their next message shows what they wear now.
 */
export function applyJilTVLiveUpdate(update: unknown): void {
  if (!isRecord(update)) return;
  if (update.t === 'reload') {
    jiltvLooks.forget('all');
    return;
  }
  if (update.t !== 'looks' || !Array.isArray(update.logins)) return;
  const logins = update.logins.slice(0, 500).filter((login): login is string => typeof login === 'string');
  if (!logins.length) return;
  jiltvLooks.forget(logins);
}

export function __resetJilTVCosmeticsClientForTests(): void {
  jiltvLooks.reset();
}
