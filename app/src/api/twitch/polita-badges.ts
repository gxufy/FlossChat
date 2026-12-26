import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { CHATTER_LOOKUP_MAX_IDS } from '../../lib/server/chatterBadgeLookup';
import {
  FixedProviderAdmissionError,
  fixedProviderClientKey,
} from '../../lib/server/fixedProviderProxy';
import { isTwitchLogin, lookupPolitaBadges } from '../../lib/server/politaBadges';

const GENERIC_ERROR = { error: 'Unable to load Polita badges.' };

/* The Polita badge of each chatter in `logins` (comma-separated Twitch logins):
   `badges` maps a login to its badge, or null for none; `pending` lists the
   logins not looked up yet, to be asked again later. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const raw = Array.isArray(req.query.logins) ? '' : (req.query.logins ?? '').trim().toLowerCase();
  const logins = [...new Set(raw.split(','))];
  if (!raw || logins.length > CHATTER_LOOKUP_MAX_IDS || !logins.every(isTwitchLogin)) {
    return res.status(400).json({ error: 'Invalid Twitch logins.' });
  }

  try {
    const { badges, pending } = await lookupPolitaBadges(logins, fixedProviderClientKey(req));
    /* Pending answers change within a minute: nothing here is kept by a cache. */
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ badges: Object.fromEntries(badges), pending });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
