import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { createBadgeListCopy } from '../../lib/server/badgeListCopy';
import {
  FixedProviderAdmissionError,
  discardFixedProviderBody,
  fixedProviderClientKey,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from '../../lib/server/fixedProviderProxy';

const SEVEN_OVERLAY_BADGES_URL = 'https://7overlay.com/api/public/badges/all';
/* After a quiet spell 7Overlay takes over five seconds to answer. */
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BYTES = 2 * 1024 * 1024;
const GENERIC_ERROR = { error: 'Unable to load 7Overlay badges.' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const copy = createBadgeListCopy('7overlay-badges', () =>
  withFixedProviderTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
    const response = await fetch(SEVEN_OVERLAY_BADGES_URL, {
      signal,
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error('7Overlay badge lookup failed');
    }
    const body = await readBoundedFixedProviderJson(response, MAX_BYTES);
    if (!isRecord(body) || !Array.isArray(body.badges)) throw new Error('7Overlay badge list unreadable');
    return { badges: body.badges, ...(isRecord(body.users) ? { users: body.users } : {}) };
  }));

export const resetSevenOverlayBadgesForTests = () => copy.resetForTests();

/* 7Overlay's badge list, in the shape 7Overlay gives it (parseSevenOverlay
   checks it), from a copy, so that nobody waits for a slow answer. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const list = await copy.get(fixedProviderClientKey(req));
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=300');
    return res.status(200).json(list);
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
