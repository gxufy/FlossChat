import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import {
  FixedProviderAdmissionError,
  fixedProviderClientKey,
} from '../../lib/server/fixedProviderProxy';
import { loadPearsBadges } from '../../lib/server/pearsBadges';

const GENERIC_ERROR = { error: 'Unable to load Pears badges.' };

/* Pears' badge list, checked: the catalogue, who shows which badges in their
   order, and the role badges channels gave. One answer serves every chatter. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const badges = await loadPearsBadges(fixedProviderClientKey(req));
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=300');
    return res.status(200).json(badges);
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
