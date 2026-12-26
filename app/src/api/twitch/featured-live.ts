/*
 * GET /api/twitch/featured-live → { live: ["kaicenat", …] }
 *
 * Which of the generator's featured streamers are live on Twitch right now.
 * The list of channels is fixed, so every visitor gets the same answer from one
 * Twitch request a minute.
 */
import type { ApiHandler } from '@/lib/server/apiTypes';
import { FEATURED_STREAMERS } from '@/features/usedBy';
import {
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from '@/lib/server/fixedProviderProxy';
import {
  getTwitchAppAuthorization,
  invalidateTwitchAppAccessToken,
} from '@/lib/server/twitchAppAccessToken';

const STREAMS_URL = 'https://api.twitch.tv/helix/streams';
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 128 * 1024;
/** Twitch is asked again after this long, also when it didn't answer. */
export const FEATURED_LIVE_REFRESH_MS = 60_000;
/** The last answer stands in for a failing Twitch this long, then nothing does. */
export const FEATURED_LIVE_STALE_MS = 5 * 60_000;
const ERROR = 'Unable to check who is live.';

let latest: { at: number; live: string[] } | null = null;
let askedAt = Number.NEGATIVE_INFINITY;
let pending: Promise<void> | null = null;

async function askTwitch(retryUnauthorized = true): Promise<string[]> {
  const authorization = await getTwitchAppAuthorization();
  const url = new URL(STREAMS_URL);
  for (const { id } of FEATURED_STREAMERS) url.searchParams.append('user_id', id);
  url.searchParams.set('first', String(FEATURED_STREAMERS.length));

  const body = await withFixedProviderTimeout(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${authorization.accessToken}`,
        'Client-Id': authorization.clientId,
      },
      redirect: 'error',
      signal,
    });
    if (response.ok) return readBoundedFixedProviderJson(response, MAX_BYTES);
    await discardFixedProviderBody(response);
    if (response.status === 401) return null;
    throw new Error(ERROR);
  });
  if (body === null && retryUnauthorized) {
    invalidateTwitchAppAccessToken(authorization.accessToken);
    return askTwitch(false);
  }

  const streams = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(streams)) throw new Error(ERROR);
  const ids = new Set(streams.map((stream) => (stream?.type === 'live' ? stream.user_id : undefined)));
  return FEATURED_STREAMERS.filter(({ id }) => ids.has(id)).map(({ login }) => login);
}

async function featuredLive(): Promise<string[] | null> {
  if (Date.now() - askedAt >= FEATURED_LIVE_REFRESH_MS) {
    askedAt = Date.now();
    pending = askTwitch()
      .then((live) => { latest = { at: Date.now(), live }; })
      .catch(() => undefined);
  }
  await pending;
  return latest && Date.now() - latest.at < FEATURED_LIVE_STALE_MS ? latest.live : null;
}

const handler: ApiHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const live = await featuredLive();
  return live ? res.status(200).json({ live }) : res.status(502).json({ error: ERROR });
};

export function __resetFeaturedLiveForTests(): void {
  latest = null;
  askedAt = Number.NEGATIVE_INFINITY;
  pending = null;
}

export default handler;
