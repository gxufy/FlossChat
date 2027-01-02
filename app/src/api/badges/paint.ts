/* POST /api/badges/paint { source: 'auto' | '7tv' | 'jiltv' | 'solrino' | 'bttv' | 'chatterinoplus' | 'none' }
 *   -> { paint: { source } | null }
 *
 * Which paint the signed-in chatter's name shows in FlossChat overlays: the
 * one they wear on 7TV, JilTV, Solrino, BTTV or Chatterino+, or none; `auto` goes back to
 * the default (7TV's, else JilTV's, else Solrino's, else BTTV's, else Chatterino+'s). It changes
 * nothing on those sites or anywhere else. A `!flosschat paint` command typed in a channel still wins in
 * that channel. Signed-in chatters only, from our own pages only. Live
 * overlays get the change pushed within about a second (event `flosschat`,
 * lib/server/overlayLiveHub).
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { isPaintSource } from '@/lib/paintChoice';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { isSameOriginRequest, readSession } from '@/lib/server/session';
import { openSupporterStore, type StoredPaintChoice } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';

const paintLimit = createClientWindowLimit({ windowMs: 60_000, max: 30 });

export function __resetPaintLimitForTests(): void {
  paintLimit.reset();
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
  if (!paintLimit.admit(`${resolveNodeClientKey(req)}:${user.id}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Slow down a little.' });
  }
  const body = typeof req.body === 'object' && req.body !== null ? req.body as Record<string, unknown> : {};
  const source = body.source;
  if (source !== 'auto' && source !== 'none' && !isPaintSource(source)) {
    return res.status(400).json({ error: 'Pick 7TV, JilTV, Solrino, BTTV, Chatterino+, none or auto.' });
  }
  const choice: StoredPaintChoice | null = source === 'auto' ? null : { source };
  try {
    await store.setPaintChoice(user.id, choice);
  } catch {
    return res.status(503).json({ error: 'Could not save. Try again.' });
  }
  return res.status(200).json({ paint: choice });
}
