/*
 * League of Legends ranks from EloWard, looked up one Twitch login at a time
 * (see chatterBadgeLookup) from the answer its own extensions use. Only the
 * rank badge leaves here: the Riot name, region and points are dropped. EloWard
 * states no request limit, so the shared budget is small (at most 70 in any
 * minute), and it is spent only on streams playing League of Legends, the only
 * ones EloWard shows ranks on.
 */
import { createChatterBadgeLookup, type ChatterBadgeAnswer } from './chatterBadgeLookup';
import {
  discardFixedProviderBody,
  FixedProviderUpstreamError,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from './fixedProviderProxy';
import { isTwitchLogin } from './politaBadges';
import { getTwitchAppAuthorization, invalidateTwitchAppAccessToken } from './twitchAppAccessToken';

export const ELOWARD_RANK_URL = 'https://eloward-ranks.unleashai.workers.dev/api/ranks/lol/';
export const ELOWARD_ART_URL = 'https://eloward-cdn.unleashai.workers.dev/lol/';
export const ELOWARD_NO_RANK_TTL_MS = 60 * 60_000;
export const ELOWARD_UPSTREAM_BURST = 10;
const TIERS = new Set([
  'iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger',
]);
/** Tiers without divisions; Riot still gives them one ("I"). */
const TOP_TIERS = new Set(['master', 'grandmaster', 'challenger']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One login's rank (no badge when unranked or not linked), or null when it is not an answer. */
export function parseElowardRank(value: unknown): ChatterBadgeAnswer | null {
  if (!isRecord(value)) return null;
  if (value.error === 'User rank not found') return { badge: null, ttlMs: ELOWARD_NO_RANK_TTL_MS };
  if (typeof value.rank_tier !== 'string') return null;
  const tier = value.rank_tier.trim().toLowerCase();
  if (!TIERS.has(tier)) return { badge: null };
  const division = !TOP_TIERS.has(tier) && typeof value.rank_division === 'string' && /^(?:I|II|III|IV)$/.test(value.rank_division)
    ? ` ${value.rank_division}`
    : '';
  const badge = { id: tier, title: `${tier.charAt(0).toUpperCase()}${tier.slice(1)}${division}` };
  const still = `${ELOWARD_ART_URL}${tier}.png`;
  return {
    badge: value.animate_badge === true || value.animate_badge === 1
      ? { ...badge, url: `${ELOWARD_ART_URL}${tier}_premium.webp`, fallbackUrl: still }
      : { ...badge, url: still },
  };
}

const eloward = createChatterBadgeLookup({
  key: 'eloward-rank',
  accepts: isTwitchLogin,
  url: (login) => `${ELOWARD_RANK_URL}${encodeURIComponent(login)}`,
  parse: parseElowardRank,
  notFoundAnswers: true,
  cacheTtlMs: 30 * 60_000,
  burst: ELOWARD_UPSTREAM_BURST,
  refillMs: 1_000,
  maxInFlight: 8,
  maxBytes: 16 * 1024,
});

export const lookupElowardBadges = eloward.lookup;

/* ── Which streams play League of Legends ──────────────────────────────── */

const CHANNELS_URL = 'https://api.twitch.tv/helix/channels';
/** League of Legends among Twitch's categories. */
const LEAGUE_OF_LEGENDS_ID = '21779';
/** Twitch is asked about a channel at most this often. */
export const STREAM_CATEGORY_TTL_MS = 2 * 60_000;
const STREAM_CATEGORY_MAX_KEYS = 5_000;
const STREAM_CATEGORY_TIMEOUT_MS = 5_000;
const categories = new Map<string, { league: boolean; expiresAt: number }>();

async function askCategory(channelId: string, retryUnauthorized = true): Promise<boolean> {
  const authorization = await getTwitchAppAuthorization();
  const body = await withFixedProviderTimeout(STREAM_CATEGORY_TIMEOUT_MS, async (signal) => {
    const response = await fetch(`${CHANNELS_URL}?broadcaster_id=${channelId}`, {
      headers: { Authorization: `Bearer ${authorization.accessToken}`, 'Client-Id': authorization.clientId },
      redirect: 'error',
      signal,
    });
    if (response.ok) return readBoundedFixedProviderJson(response, 64 * 1024);
    await discardFixedProviderBody(response);
    if (response.status === 401) return null;
    throw new FixedProviderUpstreamError('Twitch channel request failed');
  });
  if (body === null && retryUnauthorized) {
    invalidateTwitchAppAccessToken(authorization.accessToken);
    return askCategory(channelId, false);
  }
  if (!isRecord(body) || !Array.isArray(body.data)) throw new FixedProviderUpstreamError('malformed Twitch channel response');
  return body.data.some((channel) => isRecord(channel) && channel.game_id === LEAGUE_OF_LEGENDS_ID);
}

/** Whether a Twitch channel's category is League of Legends. */
export async function playsLeagueOfLegends(channelId: string, clientKey: string): Promise<boolean> {
  const known = categories.get(channelId);
  if (known && known.expiresAt > Date.now()) return known.league;
  const league = await runFixedProviderWork({
    key: `twitch-category:${channelId}`,
    clientKey,
    run: () => askCategory(channelId),
  });
  categories.delete(channelId);
  while (categories.size >= STREAM_CATEGORY_MAX_KEYS) {
    const oldest = categories.keys().next();
    if (oldest.done) break;
    categories.delete(oldest.value);
  }
  categories.set(channelId, { league, expiresAt: Date.now() + STREAM_CATEGORY_TTL_MS });
  return league;
}

export function resetElowardBadgesForTests(): void {
  eloward.resetForTests();
  categories.clear();
}
