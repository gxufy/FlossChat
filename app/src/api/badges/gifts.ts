/* Badges given to the signed-in account from Owner tools that it has not
 * opened yet (web: badges/gift/GiftWatch).
 *
 * GET  /api/badges/gifts          -> { signedIn, gifts: [{ id, title, url, worn }] }
 * POST /api/badges/gifts { open } -> { opened }   that badge's gift was opened, so it isn't shown again
 *
 * The badge itself is on the account from the moment it is given; opening
 * only ends the notice. Asked every few seconds by open pages, so the usual
 * answer (none) reads three rows by key.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { isExtraBadgeId } from '@/lib/extraBadges';
import { getGxufyBadges, ownBadge, supporterStanding, wornBadgeId } from '@/lib/server/gxufyBadges';
import { isSameOriginRequest, readSession } from '@/lib/server/session';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';
import { isSupporterTierId } from '@/lib/supporterTiers';

const openLimit = createClientWindowLimit({ windowMs: 60_000, max: 30 });

export function __resetGiftLimitForTests(): void {
  openLimit.reset();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const store = openSupporterStore();
  if (!signInReady() || !store) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const user = readSession(req);

  if (req.method === 'GET') {
    if (!user) return res.status(200).json({ signedIn: false, gifts: [] });
    try {
      const waiting: readonly string[] = await store.unopenedGifts(user.id);
      if (!waiting.length) return res.status(200).json({ signedIn: true, gifts: [] });
      const wearing = await wornBadgeId(user.id, store);
      const badges = await getGxufyBadges(store);
      const { founderNumber } = await supporterStanding(user.id, store);
      const gifts = waiting.flatMap((id) => {
        const badge = badges.find((item) => item.id === id);
        return badge ? [{ ...ownBadge(badge, founderNumber), worn: id === wearing }] : [];
      });
      return res.status(200).json({ signedIn: true, gifts });
    } catch {
      return res.status(503).json({ error: 'Not available right now.' });
    }
  }

  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'Forbidden.' });
  if (!user) return res.status(401).json({ error: 'Sign in again.' });
  if (!openLimit.admit(`${resolveNodeClientKey(req)}:${user.id}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Slow down a little.' });
  }
  const open = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>).open : undefined;
  if (open !== 'founder' && !isSupporterTierId(open) && !isExtraBadgeId(open)) return res.status(400).json({ error: 'Unknown badge.' });
  try {
    return res.status(200).json({ opened: await store.openGift(user.id, open) });
  } catch {
    return res.status(503).json({ error: 'Could not save. Try again.' });
  }
}
