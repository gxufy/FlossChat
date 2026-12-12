/* GET /api/badges/seventv-account -> { sevenTVId }
 *
 * The 7TV account linked to the signed-in chatter's Twitch account (null:
 * none), so /badges can link to their own cosmetics page on 7tv.app. Only
 * their own account, so this is never a lookup service for anyone else's.
 * 7TV's answer is kept a while (lib/server/sevenTVAccount) and goes through
 * the shared per-client limit for outside lookups.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import {
  FixedProviderAdmissionError,
  fixedProviderClientKey,
  runFixedProviderWork,
} from '@/lib/server/fixedProviderProxy';
import { readSession } from '@/lib/server/session';
import { sevenTVAccountId } from '@/lib/server/sevenTVAccount';
import { signInReady } from '@/lib/server/twitchOAuth';

const accountLimit = createClientWindowLimit({ windowMs: 60_000, max: 20 });

export function __resetSevenTVAccountLimitForTests(): void {
  accountLimit.reset();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!signInReady()) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const user = readSession(req);
  if (!user) return res.status(401).json({ error: 'Sign in again.' });
  if (!accountLimit.admit(`${resolveNodeClientKey(req)}:${user.id}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Slow down a little.' });
  }
  try {
    const sevenTVId = await runFixedProviderWork({
      key: `seventv-account:${user.id}`,
      clientKey: fixedProviderClientKey(req),
      cost: 1,
      run: () => sevenTVAccountId(user.id),
    });
    return res.status(200).json({ sevenTVId });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json({ error: 'Slow down a little.' });
    }
    return res.status(502).json({ error: '7TV did not answer. Try again in a moment.' });
  }
}
