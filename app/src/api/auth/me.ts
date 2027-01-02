/* GET /api/auth/me -> { signInReady, user, badges, standing, layout, paint, badge, seasonal? }
 *
 * The signed-in account (from the signed cookie), the FlossChat badges it
 * holds (WOO, Founder, its tier and the tiers below) and which one it wears (one at a time),
 * what each tier costs it from here, and the badge order and visibility, the
 * paint and the badge pick it set for FlossChat (null: the default). `seasonal`:
 * badges open to unlock that it doesn't hold, and whether it can (left out when
 * there are none). Never cached: it is per visitor.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { getGxufyBadges, heldBadgeIds, ownBadge, supporterStanding, wornBadgeId } from '@/lib/server/gxufyBadges';
import { isOwner } from '@/lib/server/owner';
import { openSeasonalBadges } from '@/lib/seasonalBadges';
import { readSession } from '@/lib/server/session';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';
import { flosschatBadgeLayoutFrom } from '@/lib/viewerBadgeLayout';

export type MeBadge = { id: string; title: string; url: string; owned: boolean; worn: boolean };

/** A seasonal badge this account could still unlock. */
export type MeSeasonal = { id: string; title: string; url: string; until: string; canUnlock: boolean };

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!signInReady()) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const user = readSession(req);
  if (!user) return res.status(200).json({ signInReady: true, user: null, badges: [] });
  const store = openSupporterStore();
  const standing = await supporterStanding(user.id, store);
  const wearing = await wornBadgeId(user.id, store);
  /* WOO, Founder, their tier and the tiers below it. */
  const held = new Set<string>(heldBadgeIds(standing));
  const all = await getGxufyBadges(store);
  const badges: MeBadge[] = all
    .filter((badge) => held.has(badge.id))
    .map((badge) => ({ ...ownBadge(badge, standing.founderNumber), owned: true, worn: badge.id === wearing }));
  let saved = null;
  let paint = null;
  try {
    saved = store ? await store.badgeLayout(user.id) : null;
    paint = store ? await store.paintChoice(user.id) : null;
  } catch {
    saved = null;
    paint = null;
  }
  const offers = openSeasonalBadges().filter((badge) => !held.has(badge.id));
  let seasonal: MeSeasonal[] = [];
  if (offers.length) {
    const canUnlock = store ? await store.hasPaidBadge(user.id).catch(() => false) : false;
    seasonal = offers.flatMap(({ id, title, until }) => {
      const url = all.find((badge) => badge.id === id)?.url;
      return url ? [{ id, title, url, until, canUnlock }] : [];
    });
  }
  const layout = saved ? flosschatBadgeLayoutFrom(saved.order, saved.hidden) : null;
  return res.status(200).json({
    signInReady: true,
    user,
    badges,
    standing,
    layout: layout ? { order: layout.order, hidden: layout.hidden } : null,
    paint: paint ? { source: paint.source } : null,
    badge: saved?.badge ? { source: saved.badge } : null,
    ...(seasonal.length ? { seasonal } : {}),
    ...(isOwner(user.id) ? { owner: true } : {}),
  });
}
