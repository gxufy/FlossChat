/*
 * Betterino badges. One public list answers for every chatter: the badge each
 * Twitch user picked to wear, its picture already the one to show.
 */
import { validateCommunityBadgeAssetUrl } from './communityBadgeAsset';
import {
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from './fixedProviderProxy';
import { isTwitchNumericUserId } from './vanityCommunityBadges';

export const BETTERINO_BADGES_URL = 'https://api.ddrx.at/v1/badges/all';
export const BETTERINO_CACHE_TTL_MS = 5 * 60_000;
export const BETTERINO_RESPONSE_MAX_BYTES = 8 * 1024 * 1024;
const BETTERINO_REQUEST_TIMEOUT_MS = 5_000;
const MAX_USERS = 50_000;

/** A badge, and the Twitch ids of the accounts wearing it. */
export type BetterinoBadge = { id: string; title: string; url: string; users: string[] };

let betterinoCache: { value: BetterinoBadge[]; expiresAt: number } | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The name alone (some carry how to get the badge after a colon), saying whose it is. */
export function betterinoBadgeTitle(value: unknown): string {
  const name = (typeof value === 'string' ? value : '').split(':')[0]!.trim().slice(0, 80);
  return /betterino/i.test(name) ? name : `Betterino ${name}`.trim();
}

function badgeId(badge: Record<string, unknown>): string {
  const slug = [badge.variant_slug, badge.badge_slug].find((value) => typeof value === 'string' && value);
  return String(slug ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 48) || 'badge';
}

/** Betterino's answer as FlossChat uses it, or null when it is not that list. */
export function parseBetterinoBadges(value: unknown): BetterinoBadge[] | null {
  /* With nobody in it, the list of users is `[]`. */
  if (!isRecord(value) || !(isRecord(value.users) || Array.isArray(value.users))) return null;
  const byPicture = new Map<string, BetterinoBadge>();
  for (const [userId, user] of Object.entries(value.users).slice(0, MAX_USERS)) {
    const badge = isRecord(user) ? user.selected_badge : null;
    if (!isTwitchNumericUserId(userId) || !isRecord(badge)) continue;
    const url = validateCommunityBadgeAssetUrl(badge.url, 'betterino');
    if (!url) continue;
    const known = byPicture.get(url);
    if (known) known.users.push(userId);
    else byPicture.set(url, { id: badgeId(badge), title: betterinoBadgeTitle(badge.name), url, users: [userId] });
  }
  return [...byPicture.values()];
}

export async function loadBetterinoBadges(clientKey: string): Promise<BetterinoBadge[]> {
  const cached = () => (betterinoCache && betterinoCache.expiresAt > Date.now() ? betterinoCache.value : null);
  const current = cached();
  if (current) return current;
  return runFixedProviderWork({
    key: 'betterino-badges',
    clientKey,
    run: () => withFixedProviderTimeout(BETTERINO_REQUEST_TIMEOUT_MS, async (signal) => {
      const afterAdmission = cached();
      if (afterAdmission) return afterAdmission;
      const response = await fetch(BETTERINO_BADGES_URL, {
        signal,
        redirect: 'error',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        await discardFixedProviderBody(response);
        throw new FixedProviderUpstreamError('badge provider request failed');
      }
      const parsed = parseBetterinoBadges(await readBoundedFixedProviderJson(response, BETTERINO_RESPONSE_MAX_BYTES));
      if (parsed === null) throw new FixedProviderUpstreamError('malformed badge provider response');
      betterinoCache = { value: parsed, expiresAt: Date.now() + BETTERINO_CACHE_TTL_MS };
      return parsed;
    }),
  });
}

export function resetBetterinoBadgeCacheForTests(): void {
  betterinoCache = null;
}
