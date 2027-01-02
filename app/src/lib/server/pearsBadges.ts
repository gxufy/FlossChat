/*
 * Pears (pears.fyi) badges. One public list answers for every chatter: the
 * badge catalogue, the badges each Twitch user shows (in their order), and the
 * pearsbott role a channel gave someone, which shows in that channel only.
 * Only badge data is read from it; names, fonts and paints are left alone.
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

export const PEARS_SUPPORTERS_URL = 'https://pears.fyi/api/badges/supporters';
export const PEARS_CACHE_TTL_MS = 10 * 60_000;
export const PEARS_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const PEARS_REQUEST_TIMEOUT_MS = 5_000;
const MAX_CATALOG = 200;
const MAX_USERS = 50_000;
const MAX_BADGES_PER_USER = 16;
const MAX_ROLES = 50_000;
/* Pears' own key for its badges in a person's badge settings. */
const PEARS_KIND = 'ps';
const BADGE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export type PearsCatalogBadge = { title: string; url: string };

/** The list as FlossChat uses it, every id and image checked. */
export type PearsBadges = {
  badges: Record<string, PearsCatalogBadge>;
  /** Twitch user id → the badge ids they show, in their order. */
  show: Record<string, string[]>;
  /** Twitch channel id → Twitch user id → the role badge id they have there. */
  roles: Record<string, Record<string, string>>;
};

let pearsCache: { value: PearsBadges; expiresAt: number } | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function badgeId(value: unknown): string {
  return typeof value === 'string' && BADGE_ID.test(value) ? value : '';
}

function title(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= 160 ? text : fallback;
}

/** What a person hid: all of Pears' badges (its kind), or single badge ids. */
function hiddenIds(prefs: unknown): Set<string> | 'all' {
  const hidden = isRecord(prefs) && Array.isArray(prefs.hidden) ? prefs.hidden.slice(0, 64) : [];
  const ids = new Set(hidden.filter((value): value is string => typeof value === 'string').map((value) => value.trim().toLowerCase()));
  return ids.has(PEARS_KIND) ? 'all' : ids;
}

/** Pears' answer as FlossChat uses it, or null when it is not that list. */
export function parsePearsSupporters(value: unknown): PearsBadges | null {
  if (!isRecord(value) || !Array.isArray(value.badges) || !isRecord(value.show)) return null;

  const badges: Record<string, PearsCatalogBadge> = {};
  for (const raw of value.badges.slice(0, MAX_CATALOG)) {
    if (!isRecord(raw)) continue;
    const id = badgeId(raw.id);
    const url = validateCommunityBadgeAssetUrl(raw.url, 'pears');
    if (!id || !url || Object.hasOwn(badges, id)) continue;
    badges[id] = { title: title(raw.title, 'Pears'), url };
  }

  const prefs = isRecord(value.prefs) ? value.prefs : {};
  const show: Record<string, string[]> = {};
  let users = 0;
  for (const [userId, raw] of Object.entries(value.show)) {
    if (users >= MAX_USERS) break;
    if (!isTwitchNumericUserId(userId) || !Array.isArray(raw)) continue;
    const hidden = hiddenIds(prefs[userId]);
    if (hidden === 'all') continue;
    const ids: string[] = [];
    for (const entry of raw.slice(0, MAX_BADGES_PER_USER * 2)) {
      const id = badgeId(entry);
      if (!id || !Object.hasOwn(badges, id) || hidden.has(id) || ids.includes(id)) continue;
      ids.push(id);
      if (ids.length >= MAX_BADGES_PER_USER) break;
    }
    if (!ids.length) continue;
    show[userId] = ids;
    users += 1;
  }

  const roles: Record<string, Record<string, string>> = {};
  let roleCount = 0;
  for (const [channelId, raw] of Object.entries(isRecord(value.roles) ? value.roles : {})) {
    if (!isTwitchNumericUserId(channelId) || !isRecord(raw)) continue;
    for (const [userId, role] of Object.entries(raw)) {
      if (roleCount >= MAX_ROLES) break;
      const id = badgeId(role);
      if (!isTwitchNumericUserId(userId) || !id || !Object.hasOwn(badges, id)) continue;
      if (hiddenIds(prefs[userId]) === 'all') continue;
      (roles[channelId] ??= {})[userId] = id;
      roleCount += 1;
    }
  }

  return { badges, show, roles };
}

export async function loadPearsBadges(clientKey: string): Promise<PearsBadges> {
  const cached = () => (pearsCache && pearsCache.expiresAt > Date.now() ? pearsCache.value : null);
  const current = cached();
  if (current) return current;
  return runFixedProviderWork({
    key: 'pears-supporters',
    clientKey,
    run: () => withFixedProviderTimeout(PEARS_REQUEST_TIMEOUT_MS, async (signal) => {
      const afterAdmission = cached();
      if (afterAdmission) return afterAdmission;
      const response = await fetch(PEARS_SUPPORTERS_URL, {
        signal,
        redirect: 'error',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        await discardFixedProviderBody(response);
        throw new FixedProviderUpstreamError('badge provider request failed');
      }
      const parsed = parsePearsSupporters(await readBoundedFixedProviderJson(response, PEARS_RESPONSE_MAX_BYTES));
      if (parsed === null) throw new FixedProviderUpstreamError('malformed badge provider response');
      pearsCache = { value: parsed, expiresAt: Date.now() + PEARS_CACHE_TTL_MS };
      return parsed;
    }),
  });
}

export function resetPearsBadgeCacheForTests(): void {
  pearsCache = null;
}
