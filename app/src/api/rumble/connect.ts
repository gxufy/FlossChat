/* POST /api/rumble/connect { link } -> { channel, name }
 *
 * Connects a Rumble channel, once. `link` is its owner's private Live Stream API
 * link (rumble.com/account/livestream-api): whoever has it owns the channel.
 * Rumble is asked with it right here; if it answers, the link's key is kept
 * sealed (lib/server/rumbleAccounts), and overlay links name the channel
 * (`rumble=<channel>`). The link is never sent back or logged. From our own
 * pages only.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { rumbleConnectReady, saveRumbleAccount } from '@/lib/server/rumbleAccounts';
import { rumbleAccountOf, rumbleKeyFromLink, RumbleReadError } from '@/lib/server/rumbleApi';
import { rumbleConnected } from '@/lib/server/rumbleHub';
import { isSameOriginRequest } from '@/lib/server/session';

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } };

const connectLimit = createClientWindowLimit({ windowMs: 10 * 60_000, max: 10 });

export function resetRumbleConnectLimitForTests(): void {
  connectLimit.reset();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!rumbleConnectReady()) return res.status(404).json({ error: 'Not found.' });
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'Forbidden.' });
  if (!connectLimit.admit(resolveNodeClientKey(req))) {
    res.setHeader('Retry-After', '600');
    return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  }
  const key = rumbleKeyFromLink((req.body as { link?: unknown } | null)?.link);
  if (!key) return res.status(400).json({ error: 'That’s not the whole private link. Copy it again from Rumble.' });
  try {
    const account = await rumbleAccountOf(key);
    const channel = await saveRumbleAccount(account, key);
    rumbleConnected(channel);
    return res.status(200).json({ channel, name: account.name });
  } catch (error) {
    if (!(error instanceof RumbleReadError)) return res.status(503).json({ error: 'Could not save it. Try again.' });
    return error.kind === 'refused'
      ? res.status(400).json({ error: 'Rumble doesn’t accept that link. Copy it again: an old one stops working after a reset.' })
      : res.status(502).json({ error: 'Rumble didn’t answer. Try again in a moment.' });
  }
}
