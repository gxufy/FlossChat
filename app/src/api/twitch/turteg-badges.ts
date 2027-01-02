import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { createBadgeListCopy } from '../../lib/server/badgeListCopy';
import { validateCommunityBadgeAssetUrl } from '../../lib/server/communityBadgeAsset';
import {
  FixedProviderAdmissionError,
  discardFixedProviderBody,
  fixedProviderClientKey,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from '../../lib/server/fixedProviderProxy';

const TURTEG_BADGES_URL = 'https://turteg-api.xslash.ovh/v1/ffz/badges';
const REQUEST_TIMEOUT_MS = 4_000;
export const TURTEG_BADGES_MAX_BYTES = 1024 * 1024;
const GENERIC_ERROR = { error: 'Unable to load Turteg badges.' };

type TurtegBadge = { id: string; title: string; image: string; users: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** The badges somebody wears, or null when this is no badge list. */
export function parseTurtegBadges(value: unknown): TurtegBadge[] | null {
  if (!isRecord(value) || !Array.isArray(value.badges)) return null;
  return value.badges.flatMap((raw: unknown): TurtegBadge[] => {
    if (!isRecord(raw)) return [];
    const id = text(raw.id);
    const urls = isRecord(raw.urls) ? raw.urls : {};
    const image = [raw.image, urls['4'], urls['3'], urls['2'], urls['1']]
      .map((url) => validateCommunityBadgeAssetUrl(url, 'turteg'))
      .find(Boolean);
    const users = Array.isArray(raw.users)
      ? raw.users.map(String).filter((user) => /^\d{1,25}$/.test(user))
      : [];
    return id && image && users.length ? [{ id, title: text(raw.title) || 'Turteg', image, users }] : [];
  });
}

const copy = createBadgeListCopy('turteg-badges', () =>
  withFixedProviderTimeout(REQUEST_TIMEOUT_MS, async (signal) => {
    const response = await fetch(TURTEG_BADGES_URL, {
      signal,
      redirect: 'error',
      headers: { Accept: 'application/json', 'User-Agent': 'FlossChat (+https://flosschat.app)' },
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error('Turteg badge lookup failed');
    }
    const badges = parseTurtegBadges(await readBoundedFixedProviderJson(response, TURTEG_BADGES_MAX_BYTES));
    if (!badges) throw new Error('Turteg badge list unreadable');
    return badges;
  }));

export const resetTurtegBadgesForTests = () => copy.resetForTests();

/* Turteg's badge list, in the shape Turteg gives it, from a copy that outlasts its outages. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const badges = await copy.get(fixedProviderClientKey(req));
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=300');
    return res.status(200).json({ badges });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
