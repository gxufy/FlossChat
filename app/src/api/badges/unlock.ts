/* POST /api/badges/unlock { badgeId } -> { unlocked: true }
 *
 * Unlocks a seasonal badge (lib/seasonalBadges) for the signed-in account
 * while it is open. For accounts with a paid badge only: bought for
 * themselves or paid for as a gift to them; a badge given for free doesn't
 * count. It stays theirs as long as that payment stands. From our own pages
 * only. What they wear doesn't change.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { isSameOriginRequest, readSession } from '@/lib/server/session';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';
import { openSeasonalBadges, releasedSeasonalBadges } from '@/lib/seasonalBadges';

const unlockLimit = createClientWindowLimit({ windowMs: 60_000, max: 10 });

export function __resetUnlockLimitForTests(): void {
  unlockLimit.reset();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const store = openSupporterStore();
  if (!signInReady() || !store) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'Forbidden.' });
  const user = readSession(req);
  if (!user) return res.status(401).json({ error: 'Sign in again.' });
  if (!unlockLimit.admit(`${resolveNodeClientKey(req)}:${user.id}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Slow down a little.' });
  }
  const badgeId = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>).badgeId : undefined;
  const badge = releasedSeasonalBadges().find((item) => item.id === badgeId);
  if (!badge) return res.status(400).json({ error: 'Unknown badge.' });
  if (!openSeasonalBadges().includes(badge)) return res.status(410).json({ error: `${badge.title} ended on ${badge.until}.` });
  try {
    const unlocked = await store.unlockSeasonal(user.id, badge.id);
    return unlocked ? res.status(200).json({ unlocked }) : res.status(403).json({ error: 'Buy any badge to claim it.' });
  } catch {
    return res.status(503).json({ error: 'Could not save. Try again.' });
  }
}
