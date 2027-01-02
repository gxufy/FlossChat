/*
 * The badge services a signed-in viewer has no badge from yet, for the list
 * on /badges: each service's name, the site where its badges are given out,
 * and a few of its badges to preview. FlossChat's own
 * badge is left out (the FlossChat badges card offers it), and so are
 * Twitch's and the kinds a chatter turns on themselves. Browser-safe.
 */
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { BADGE_PROVIDER_HOMEPAGES } from '@/lib/badgeHomepages';
import { layoutBadges } from '@/lib/badgeLayoutPage';
import { BADGE_PREVIEWS, type BadgePreview } from '@/lib/badgePreviews';
import { previewsBadgeAssetForMonths, previewsBadgeTitle } from '@/lib/previewsBadges';
import { isRetiredProvider } from '@/lib/retiredBadges';
import {
  FLOSSCHAT_BADGE_KIND_LABEL,
  FLOSSCHAT_PROVIDER_KIND,
  OFF_UNTIL_SHOWN_KINDS,
  type FlossChatBadgeKind,
} from '@/lib/viewerBadgeLayout';

export type BadgeService = {
  name: string;
  /** Where its badges are got. */
  url: string;
  /** That address as shown: host and path, without `https://www.`. */
  site: string;
  /** Its kinds of badge: having any one of them counts. */
  kinds: FlossChatBadgeKind[];
  /** Its provider keys (`community:<key>:`), for its badges to preview. */
  providers: string[];
};

export const BADGE_PREVIEW_MAX = 5;

/* Previews' subscriber tiers, from FlossChat's own copies of its art. */
const PREVIEWS_TIERS: readonly BadgePreview[] = [1, 6, 12, 24, 48].map((months) => ({
  title: previewsBadgeTitle(months),
  url: previewsBadgeAssetForMonths(months)!,
}));

/** Where a service's badges are got, when that isn't the page its badges
 *  already link to (7TV's link to 7database, which only lists them). */
const GET_IT_AT: Readonly<Record<string, string>> = {
  '7tv': 'https://7tv.app',
};

function siteOf(url: string): string {
  const { hostname, pathname } = new URL(url);
  return `${hostname.replace(/^www\./, '')}${pathname.replace(/\/$/, '')}`;
}

/** Every service, A to Z; services sharing a site (Homies and its custom
 *  badges) are one. */
export const BADGE_SERVICES: readonly BadgeService[] = (() => {
  const byUrl = new Map<string, BadgeService>();
  for (const [provider, kind] of Object.entries(FLOSSCHAT_PROVIDER_KIND)) {
    if (provider === 'gxufy' || OFF_UNTIL_SHOWN_KINDS.has(kind)) continue;
    const url = GET_IT_AT[provider] ?? BADGE_PROVIDER_HOMEPAGES[provider];
    if (!url?.startsWith('https://')) continue;
    const known = byUrl.get(url);
    if (known) {
      known.kinds.push(kind);
      known.providers.push(provider);
    } else {
      byUrl.set(url, { name: FLOSSCHAT_BADGE_KIND_LABEL[kind], url, site: siteOf(url), kinds: [kind], providers: [provider] });
    }
  }
  return [...byUrl.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
})();

/** The services the viewer has no badge from, A to Z. One that has not said
 *  so (`unchecked`: its provider keys, see lib/ownBadges) is left out, and
 *  so is one with badges switched off for now (lib/retiredBadges). */
export function missingBadgeServices(
  identity: PreviewIdentityResponse | null,
  unchecked: ReadonlySet<string> = new Set(),
): BadgeService[] {
  const have = new Set(layoutBadges(identity, null).map((badge) => badge.kind));
  return BADGE_SERVICES.filter((service) =>
    !service.kinds.some((kind) => have.has(kind)) && !service.providers.some((provider) => unchecked.has(provider) || isRetiredProvider(provider)));
}

/** Badges by provider key, as /api/badges/newest gives them. */
export type NewestBadges = Readonly<Record<string, readonly BadgePreview[]>>;

/** Up to five of a service's badges to preview: its newest (from
 *  /api/badges/newest) when known, else the page's own picks
 *  (lib/badgePreviews). */
export function serviceBadgePreview(service: BadgeService, newest: NewestBadges = {}): BadgePreview[] {
  const badges = service.providers.flatMap((provider) => {
    if (provider === 'previews') return PREVIEWS_TIERS;
    return newest[provider]?.length ? newest[provider] : BADGE_PREVIEWS[provider] ?? [];
  });
  return badges.slice(0, BADGE_PREVIEW_MAX);
}

/** The answer of /api/badges/newest, checked: https pictures only. */
export function parseNewestBadges(value: unknown): NewestBadges {
  const services = value && typeof value === 'object' ? (value as { services?: unknown }).services : null;
  if (!services || typeof services !== 'object') return {};
  const out: Record<string, BadgePreview[]> = {};
  for (const [provider, list] of Object.entries(services)) {
    if (!Array.isArray(list)) continue;
    const badges = list.flatMap((item: unknown) => {
      const { title, url } = (item ?? {}) as { title?: unknown; url?: unknown };
      return typeof title === 'string' && title && typeof url === 'string' && url.startsWith('https://') ? [{ title, url }] : [];
    });
    if (badges.length) out[provider] = badges.slice(0, BADGE_PREVIEW_MAX);
  }
  return out;
}
