import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { CHATTER_LOOKUP_MAX_IDS } from '../../lib/server/chatterBadgeLookup';
import {
  FixedProviderAdmissionError,
  fixedProviderClientKey,
} from '../../lib/server/fixedProviderProxy';
import { isTwitchNumericUserId } from '../../lib/server/vanityCommunityBadges';
import { lookupWydiosBadges } from '../../lib/server/wydiosBadges';

const GENERIC_ERROR = { error: 'Unable to load Wydios badges.' };

/* The Wydios badge of each chatter in `ids` (comma-separated Twitch user ids):
   `badges` maps an id to its badge, or null for none; `pending` lists the ids
   not looked up yet, to be asked again later. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const raw = Array.isArray(req.query.ids) ? '' : (req.query.ids ?? '').trim();
  const ids = [...new Set(raw.split(','))];
  if (!raw || ids.length > CHATTER_LOOKUP_MAX_IDS || !ids.every(isTwitchNumericUserId)) {
    return res.status(400).json({ error: 'Invalid Twitch user IDs.' });
  }

  try {
    const { badges, pending } = await lookupWydiosBadges(ids, fixedProviderClientKey(req));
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
