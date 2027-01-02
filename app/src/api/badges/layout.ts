/* POST /api/badges/layout { order: kinds[], hidden: kinds[] } | { reset: true }
 *   -> { layout: { order, hidden } | null }
 * POST /api/badges/layout { badge: 'auto' | '7tv' | 'jiltv' | 'none' }
 *   -> { badge: { source } | null }
 *
 * The signed-in chatter's own badge order and visibility on FlossChat: which
 * kinds of badge (lib/viewerBadgeLayout FLOSSCHAT_BADGE_KINDS) show beside
 * their name in FlossChat overlays, and in what order. It changes nothing
 * anywhere else. Unknown kinds are dropped; a layout that changes nothing
 * (and `reset`) is cleared, so the overlay's own order applies again.
 * Signed-in chatters only, from our own pages only. Live overlays get the
 * change pushed within about a second (lib/server/overlayLiveHub, event
 * `flosschat`), or within 15 seconds when their live connection is down
 * (see /api/twitch/gxufy-badges-version).
 *
 * `badge` is the other half, saved on its own: which badge shows when they
 * wear both a 7TV and a JilTV badge (`auto`: the default, 7TV's, else
 * JilTV's; a source they don't wear falls back to the other one, as paints
 * do). Saving one half keeps the other.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { isSameOriginRequest, readSession } from '@/lib/server/session';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';
import { flosschatBadgeLayoutFrom } from '@/lib/viewerBadgeLayout';

const layoutLimit = createClientWindowLimit({ windowMs: 60_000, max: 30 });

export function __resetLayoutLimitForTests(): void {
  layoutLimit.reset();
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
  if (!layoutLimit.admit(`${resolveNodeClientKey(req)}:${user.id}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Slow down a little.' });
  }
  const body = typeof req.body === 'object' && req.body !== null ? req.body as Record<string, unknown> : {};
  if ('badge' in body) {
    const source = body.badge;
    if (source !== 'auto' && source !== '7tv' && source !== 'jiltv' && source !== 'none') {
      return res.status(400).json({ error: 'Pick 7TV, JilTV, none or auto.' });
    }
    const pick = source === 'auto' ? null : source;
    try {
      await store.setBadgePick(user.id, pick);
    } catch {
      return res.status(503).json({ error: 'Could not save. Try again.' });
    }
    return res.status(200).json({ badge: pick ? { source: pick } : null });
  }
  if (body.reset !== true && (!Array.isArray(body.order) || !Array.isArray(body.hidden))) {
    return res.status(400).json({ error: 'Send an order and a hidden list.' });
  }
  const layout = body.reset === true ? null : flosschatBadgeLayoutFrom(body.order, body.hidden);
  try {
    await store.setBadgeLayout(user.id, layout ? { order: [...layout.order], hidden: [...layout.hidden] } : null);
  } catch {
    return res.status(503).json({ error: 'Could not save. Try again.' });
  }
  return res.status(200).json({ layout: layout ? { order: layout.order, hidden: layout.hidden } : null });
}
