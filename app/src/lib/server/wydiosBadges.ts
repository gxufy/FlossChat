/*
 * Wydios badges: one list of its badges with the Twitch ids of the people
 * wearing each, held here for every overlay (see badgeListCopy). Wydios
 * allows a caller 60 requests a minute; this asks twice an hour.
 */
import { BADGE_LIST_RETRY_MS, createBadgeListCopy } from './badgeListCopy';
import type { ChatterBadge, ChatterBadgeLookup } from './chatterBadgeLookup';
import { validateCommunityBadgeAssetUrl } from './communityBadgeAsset';
import {
  FixedProviderAdmissionError,
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from './fixedProviderProxy';
import { isTwitchNumericUserId } from './vanityCommunityBadges';

export const WYDIOS_BADGES_URL = 'https://api.wydios.de/badges?platform=twitch';
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_BYTES = 2 * 1024 * 1024;
const BADGE_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBadge(raw: Record<string, unknown>): ChatterBadge | null {
  const id = typeof raw.slug === 'string' ? raw.slug.trim().toLowerCase() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const urls = isRecord(raw.urls) ? raw.urls : {};
  const large = validateCommunityBadgeAssetUrl(urls['72'], 'wydios');
  const medium = validateCommunityBadgeAssetUrl(urls['36'], 'wydios');
  if (!BADGE_SLUG.test(id) || !name || name.length > 160 || !large || !medium) return null;
  return { id, title: name, url: large, fallbackUrl: medium };
}

/** The badge each person wears, by Twitch id, or null when this is no such
 *  list (without anybody's id it is only the catalogue). */
export function parseWydiosBadges(value: unknown): Map<string, ChatterBadge> | null {
  if (!isRecord(value) || value.error === true || !isRecord(value.data) || !Array.isArray(value.data.badges)) return null;
  const worn = new Map<string, ChatterBadge>();
  let named = false;
  for (const raw of value.data.badges) {
    /* A badge nobody wears has no `users`. */
    if (!isRecord(raw) || !Array.isArray(raw.users)) continue;
    named = true;
    const badge = parseBadge(raw);
    if (!badge) continue;
    for (const user of raw.users) {
      const userId = String(user);
      if (isTwitchNumericUserId(userId) && !worn.has(userId)) worn.set(userId, badge);
    }
  }
  return named ? worn : null;
}

const copy = createBadgeListCopy('wydios-badges', () =>
  withFixedProviderTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
    const response = await fetch(WYDIOS_BADGES_URL, {
      signal,
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new FixedProviderUpstreamError('badge provider request failed');
    }
    const worn = parseWydiosBadges(await readBoundedFixedProviderJson(response, MAX_BYTES));
    if (!worn) throw new FixedProviderUpstreamError('malformed badge provider response');
    return worn;
  }));

/* With no list to give, Wydios is asked once a minute, not for every chatter. */
let askAgainAt = 0;

/** What the given chatters wear (null: none), or all of them as pending while there is no list. */
export async function lookupWydiosBadges(userIds: readonly string[], clientKey: string): Promise<ChatterBadgeLookup> {
  const pending = { badges: new Map<string, ChatterBadge | null>(), pending: [...userIds] };
  if (Date.now() < askAgainAt) return pending;
  try {
    const worn = await copy.get(clientKey);
    return { badges: new Map(userIds.map((userId) => [userId, worn.get(userId) ?? null])), pending: [] };
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) throw error;
    askAgainAt = Date.now() + BADGE_LIST_RETRY_MS;
    return pending;
  }
}

export function resetWydiosBadgesForTests(): void {
  copy.resetForTests();
  askAgainAt = 0;
}
