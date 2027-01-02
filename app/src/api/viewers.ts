/* GET /api/viewers?twitch=x&youtube=y&tiktok=z&rumble=r&facebook=f&instagram=i&fresh=1
 *
 * Concurrent viewer counts fetched server-side. Kick remains browser-side
 * because its API blocks the deployment's server IPs.
 *
 * Per-platform response shape:
 *   { live: false, viewers: null }  confirmed offline
 *   { live: true, viewers: number } measured concurrent viewers
 *   { live: true, viewers: null }   live, but count not determinable
 * Failed lookups are omitted so clients can distinguish temporary failure
 * from a confirmed offline result. Twitch's answer also has the channel's `id`,
 * which the counter needs to listen to Twitch's own feed.
 *
 * `fresh=1` is for the first minutes of a stream: a shared Twitch or YouTube
 * answer that counts nobody yet is then only VIEWER_FRESH_TTL_MS old at most.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { fetchRoomInfo } from 'piratetok-live-js';
import { tiktokLiveCheck } from '../lib/server/tiktokLiveCheck';
import { tiktokHubViewerCount, watchTikTokViewerCount } from '../lib/tiktokHub';
import { facebookPageKey, facebookPageName } from '../lib/facebookPageName';
import { instagramName } from '../lib/instagramName';
import { rumbleTarget } from '../lib/rumbleStream';
import { facebookViewers } from '../lib/server/facebookHub';
import { instagramViewers } from '../lib/server/instagramViewers';
import { rumbleViewers } from '../lib/server/rumbleHub';
import {
  NonAbortableWorkGate,
  ViewerAdmissionError,
  ViewerWorkCoordinator,
  VIEWER_TIKTOK_MAX_CONCURRENCY,
  viewerClientKey,
  type ViewerLookup,
} from '../lib/server/viewerResourceControl';
import {
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  readBoundedFixedProviderText,
  withFixedProviderTimeout,
} from '../lib/server/fixedProviderProxy';
import {
  YOUTUBE_HTML_MAX_BYTES,
  YOUTUBE_MAX_REDIRECTS,
  validateYouTubePageUrl,
  youtubeLiveVideoId,
  youtubeWatching,
} from '../lib/server/youtubeUpstream';

/** Everyone asking about a channel within this long gets the same answer. */
export const VIEWER_CACHE_TTL_MS = 15_000;

/** YouTube's small answers are asked for again sooner: by every poll of a live
 * channel, by every other one of a channel that isn't live. */
export const VIEWER_YOUTUBE_LIVE_TTL_MS = 4_500;
export const VIEWER_YOUTUBE_OFFLINE_TTL_MS = 9_500;

/** How old an answer without viewers may be for a caller that asks for a fresh one. */
export const VIEWER_FRESH_TTL_MS = 4_000;

/**
 * A recently successful measurement can survive a temporary provider
 * failure, while still expiring after a bounded period.
 */
export const VIEWER_CACHE_STALE_IF_ERROR_MS =
  5 * 60_000;

/** More than the channels ever counted at once: one that is pushed out is asked for by every poll. */
export const VIEWER_CACHE_MAX_ENTRIES = 5_000;

/** Upstream timeouts, per provider. */
export const VIEWER_TWITCH_TIMEOUT_MS = 4_000;
export const VIEWER_YOUTUBE_TIMEOUT_MS = 6_000;
export const VIEWER_TIKTOK_TIMEOUT_MS = 6_000;
export const VIEWER_TWITCH_MAX_BYTES = 64 * 1024;
export const VIEWER_YOUTUBE_MAX_BYTES = YOUTUBE_HTML_MAX_BYTES;
export const VIEWER_YOUTUBE_MAX_REDIRECTS = YOUTUBE_MAX_REDIRECTS;

interface PlatformCount {
  live: boolean;
  viewers: number | null;
  /** Twitch only: the channel's own id. */
  id?: string;
}

type ServerPlatform = 'twitch' | 'youtube' | 'tiktok' | 'rumble' | 'facebook' | 'instagram';

const workCoordinator = new ViewerWorkCoordinator<PlatformCount>({
  cacheTtlMs: VIEWER_CACHE_TTL_MS,
  staleIfErrorMs: VIEWER_CACHE_STALE_IF_ERROR_MS,
  cacheMaxEntries: VIEWER_CACHE_MAX_ENTRIES,
});

const tiktokWorkGate = new NonAbortableWorkGate(VIEWER_TIKTOK_MAX_CONCURRENCY);

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const YOUTUBE_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Twitch anonymous GQL stream viewersCount is a concurrent-viewer metric. */
async function twitchViewers(login: string): Promise<PlatformCount> {
  return withFixedProviderTimeout(VIEWER_TWITCH_TIMEOUT_MS, async (signal) => {
    const response = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: {
        'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: 'query($login: String!) { user(login: $login) { id stream { viewersCount } } }',
        variables: { login },
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error('upstream');
    }

    const body = await readBoundedFixedProviderJson(response, VIEWER_TWITCH_MAX_BYTES);
    const user = (body as any)?.data?.user;
    const id = typeof user?.id === 'string' && /^\d{1,20}$/.test(user.id) ? { id: user.id as string } : {};
    if (!user?.stream) return { live: false, viewers: null, ...id };

    const count = user.stream.viewersCount;
    return {
      live: true,
      viewers: typeof count === 'number' && Number.isFinite(count) ? count : null,
      ...id,
    };
  });
}

async function fetchYouTubeViewerPage(rawUrl: string, signal: AbortSignal): Promise<Response> {
  let current = validateYouTubePageUrl(rawUrl);
  let redirects = 0;

  while (true) {
    const response = await fetch(current, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: 'SOCS=CAI; CONSENT=YES+cb',
      },
      redirect: 'manual',
      signal,
    });
    if (!YOUTUBE_REDIRECT_STATUSES.has(response.status)) return response;

    await discardFixedProviderBody(response);
    if (redirects >= VIEWER_YOUTUBE_MAX_REDIRECTS) throw new Error('upstream');
    const location = response.headers.get('location');
    if (!location) throw new Error('upstream');
    current = validateYouTubePageUrl(new URL(location, current).toString());
    redirects += 1;
  }
}

/** Answers read from a whole page, which is too much to ask for every few seconds. */
const youtubePageAnswers = new WeakSet<PlatformCount>();

/** YouTube's "watching now" is a concurrent-viewer metric. */
async function youtubeViewers(handle: string): Promise<PlatformCount> {
  const clean = handle.replace(/^@/, '');
  try {
    return await withFixedProviderTimeout(VIEWER_YOUTUBE_TIMEOUT_MS, async (signal) => {
      const videoId = await youtubeLiveVideoId(clean, signal);
      return videoId ? youtubeWatching(videoId, signal) : { live: false, viewers: null };
    });
  } catch {
    const count = await youtubePageViewers(clean);
    youtubePageAnswers.add(count);
    return count;
  }
}

async function youtubePageViewers(clean: string): Promise<PlatformCount> {
  return withFixedProviderTimeout(VIEWER_YOUTUBE_TIMEOUT_MS, async (signal) => {
    const response = await fetchYouTubeViewerPage(
      `https://www.youtube.com/@${clean}/live`,
      signal,
    );
    if (!response.ok) {
      await discardFixedProviderBody(response);
      /* Only "no such channel" is an answer. Anything else is YouTube failing
         for a moment, which must not take a live channel out of the count. */
      if (response.status !== 404) throw new Error('upstream');
      return { live: false, viewers: null };
    }

    const html = await readBoundedFixedProviderText(response, VIEWER_YOUTUBE_MAX_BYTES);
    /* A scheduled stream's waiting room has a watch page and a number too (the
       people waiting), but nobody is live there yet. */
    if (/"isUpcoming"\s*:\s*true/.test(html) && !/"isLiveNow"\s*:\s*true/.test(html)) {
      return { live: false, viewers: null };
    }
    const match =
      html.match(/"viewCount":\{"runs":\[\{"text":"([\d,.\s ]+)"/) ||
      html.match(/([\d,.]+)\s+watching now/);

    if (match) {
      const parsed = parseInt(match[1].replace(/[^\d]/g, ''), 10);
      return {
        live: true,
        viewers: Number.isFinite(parsed) ? parsed : null,
      };
    }

    const isLive =
      /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=/.test(html) ||
      /<meta property="og:url" content="https:\/\/www\.youtube\.com\/watch\?v=/.test(html) ||
      /"isLiveNow"\s*:\s*true/.test(html);

    return isLive
      ? { live: true, viewers: null }
      : { live: false, viewers: null };
  });
}

/** TikTok room info user_count is a concurrent-viewer metric. The live check
 * says whether the creator is live, which room, and its own viewer number; the
 * room's info has the count. TikTok won't give signed-out visitors the room's
 * info for an 18+ LIVE (or now and then refuses it); then the LIVE's chat
 * socket gives the number, and the live check's until it does. No signing, no
 * account. */
async function tiktokViewers(user: string): Promise<PlatformCount> {
  /* Each request ends itself by the deadline, so the gate's permit is back
   * within about the timeout even when the gate stops waiting first. */
  const deadline = Date.now() + VIEWER_TIKTOK_TIMEOUT_MS;
  const remaining = () => Math.max(1, deadline - Date.now());
  const username = user.replace(/^@/, '');
  const room = await tiktokWorkGate.run(async () => {
    const live = await tiktokLiveCheck(username, remaining());
    if (!live) return null;
    try {
      const info = await fetchRoomInfo(live.roomId, remaining());
      if (Number.isFinite(info.viewers)) return { viewers: info.viewers };
    } catch {
      /* 18+ LIVE or a refused room lookup: see below. */
    }
    /* The LIVE's chat socket reports its viewer number every few seconds
     * without room details. Keep it open while the counter keeps asking and
     * use its number once one has arrived; until then, the live check's. */
    const socketCount = tiktokHubViewerCount(username);
    watchTikTokViewerCount(username);
    return { viewers: socketCount ?? live.viewers };
  }, VIEWER_TIKTOK_TIMEOUT_MS);
  if (room === null) return { live: false, viewers: null };
  return { live: true, viewers: room.viewers };
}

function setPublicViewerHeaders(res: ApiResponse): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
}

function freshEnough(count: PlatformCount, ageMs: number): boolean {
  return ageMs < VIEWER_FRESH_TTL_MS || (count.viewers ?? 0) > 0;
}

function youtubeFreshEnough(count: PlatformCount, ageMs: number): boolean {
  if (youtubePageAnswers.has(count)) return true;
  return ageMs < (count.live ? VIEWER_YOUTUBE_LIVE_TTL_MS : VIEWER_YOUTUBE_OFFLINE_TTL_MS);
}

/** Rumble's, Facebook's and Instagram's counts are remembered where they are read;
 * here only long enough to share one, not to make it any older. */
const rememberedElsewhere = (_count: PlatformCount, ageMs: number): boolean => ageMs < VIEWER_FRESH_TTL_MS;

function normalizedQuery(req: ApiRequest, key: string): string {
  const raw = req.query[key];
  const value = (typeof raw === 'string' ? raw : '').trim();
  return /^@?[A-Za-z0-9._-]{1,50}$/.test(value) ? value : '';
}

export default async function handler(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  setPublicViewerHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const twitch = normalizedQuery(req, 'twitch');
  const youtube = normalizedQuery(req, 'youtube');
  const tiktok = normalizedQuery(req, 'tiktok');
  const rumble = rumbleTarget(req.query.rumble);
  const facebook = facebookPageName(req.query.facebook);
  const instagram = instagramName(req.query.instagram);
  const platforms: ServerPlatform[] = [];
  const lookups: Array<ViewerLookup<PlatformCount>> = [];
  const reuse = req.query.fresh === '1' ? freshEnough : undefined;

  if (twitch) {
    platforms.push('twitch');
    lookups.push({
      key: `tw:${twitch.toLowerCase()}`,
      run: () => twitchViewers(twitch.toLowerCase()),
      reuse,
    });
  }
  if (youtube) {
    platforms.push('youtube');
    lookups.push({
      key: `yt:${youtube.toLowerCase()}`,
      run: () => youtubeViewers(youtube),
      reuse: (count, ageMs) => youtubeFreshEnough(count, ageMs) && (reuse?.(count, ageMs) ?? true),
    });
  }
  if (tiktok) {
    platforms.push('tiktok');
    lookups.push({
      key: `tt:${tiktok.toLowerCase()}`,
      run: () => tiktokViewers(tiktok),
    });
  }
  if (rumble) {
    platforms.push('rumble');
    lookups.push({
      key: `rb:${rumble.toLowerCase()}`,
      run: () => rumbleViewers(rumble),
      reuse: rememberedElsewhere,
    });
  }
  if (facebook) {
    platforms.push('facebook');
    lookups.push({
      key: `fb:${facebookPageKey(facebook)}`,
      run: () => facebookViewers(facebook),
      reuse: rememberedElsewhere,
    });
  }
  if (instagram) {
    platforms.push('instagram');
    lookups.push({
      key: `ig:${instagram}`,
      run: () => instagramViewers(instagram),
      reuse: rememberedElsewhere,
    });
  }

  let counts: Array<PlatformCount | null>;
  try {
    counts = await workCoordinator.resolve(lookups, viewerClientKey(req));
  } catch (error) {
    if (error instanceof ViewerAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      res.status(error.statusCode).json({
        error: error.kind === 'rate'
          ? 'Too many viewer requests.'
          : 'Viewer data temporarily unavailable.',
      });
      return;
    }
    res.status(503).json({ error: 'Viewer data temporarily unavailable.' });
    return;
  }

  const data: Partial<Record<ServerPlatform, PlatformCount>> = {};
  for (let index = 0; index < platforms.length; index += 1) {
    const count = counts[index];
    if (count) data[platforms[index]] = count;
  }

  res.status(200).json(data);
}

export function viewerResourceStatsForTests() {
  return {
    ...workCoordinator.statsForTests(),
    activeTikTok: tiktokWorkGate.activeForTests(),
  };
}

export function resetViewerResourcesForTests(): void {
  workCoordinator.resetForTests();
  tiktokWorkGate.resetForTests();
}
