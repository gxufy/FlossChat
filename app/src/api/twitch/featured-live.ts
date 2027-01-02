/*
 * GET /api/twitch/featured-live → { live: ["kaicenat", …], unknown?: ["sneako"] }
 *
 * Which of the generator's featured streamers are live right now, on Twitch or
 * on Kick. The list of channels is fixed, so every visitor gets the same answer
 * from one Twitch request a minute and one for each Kick channel. `unknown`
 * names those whose Kick channel couldn't be checked.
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
const KICK_CHANNEL_URL = 'https://kick.com/api/v2/channels/';
const KICK_MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 128 * 1024;
/** Twitch is asked again after this long, also when it didn't answer. */
export const FEATURED_LIVE_REFRESH_MS = 60_000;
/** The last answer stands in for a failing Twitch this long, then nothing does. */
export const FEATURED_LIVE_STALE_MS = 5 * 60_000;
const ERROR = 'Unable to check who is live.';

const TWITCH_STREAMERS = FEATURED_STREAMERS.flatMap((streamer) => (streamer.platform === 'kick' ? [] : [streamer]));
const KICK_LOGINS = FEATURED_STREAMERS.flatMap(({ platform, login }) => (platform === 'kick' ? [login] : []));

let latest: { at: number; live: string[] } | null = null;
const latestKick = new Map<string, { at: number; live: boolean }>();
let askedAt = Number.NEGATIVE_INFINITY;
let pending: Promise<void> | null = null;

async function askTwitch(retryUnauthorized = true): Promise<string[]> {
  const authorization = await getTwitchAppAuthorization();
  const url = new URL(STREAMS_URL);
  for (const { id } of TWITCH_STREAMERS) url.searchParams.append('user_id', id);
  url.searchParams.set('first', String(TWITCH_STREAMERS.length));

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
  return TWITCH_STREAMERS.filter(({ id }) => ids.has(id)).map(({ login }) => login);
}

async function askKick(login: string): Promise<boolean> {
  return withFixedProviderTimeout(TIMEOUT_MS, async (signal) => {
    const response = await fetch(`${KICK_CHANNEL_URL}${login}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error(ERROR);
    }
    const channel = await readBoundedFixedProviderJson(response, KICK_MAX_BYTES) as { livestream?: unknown } | null;
    if (!channel || !('livestream' in channel)) throw new Error(ERROR);
    const stream = channel.livestream as { is_live?: unknown } | null;
    return Boolean(stream) && stream!.is_live !== false;
  });
}

const fresh = (answer: { at: number } | null | undefined) =>
  Boolean(answer) && Date.now() - answer!.at < FEATURED_LIVE_STALE_MS;

async function featuredLive(): Promise<{ live: string[]; unknown?: string[] } | null> {
  if (Date.now() - askedAt >= FEATURED_LIVE_REFRESH_MS) {
    askedAt = Date.now();
    pending = Promise.all([
      askTwitch().then((live) => { latest = { at: Date.now(), live }; }).catch(() => undefined),
      ...KICK_LOGINS.map((login) => askKick(login)
        .then((live) => { latestKick.set(login, { at: Date.now(), live }); })
        .catch(() => undefined)),
    ]).then(() => undefined);
  }
  await pending;
  if (!latest || !fresh(latest)) return null;
  const unknown = KICK_LOGINS.filter((login) => !fresh(latestKick.get(login)));
  const kick = KICK_LOGINS.filter((login) => !unknown.includes(login) && latestKick.get(login)!.live);
  return { live: [...latest.live, ...kick], ...(unknown.length ? { unknown } : {}) };
}

const handler: ApiHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const live = await featuredLive();
  return live ? res.status(200).json(live) : res.status(502).json({ error: ERROR });
};

export function __resetFeaturedLiveForTests(): void {
  latest = null;
  latestKick.clear();
  askedAt = Number.NEGATIVE_INFINITY;
  pending = null;
}

export default handler;
