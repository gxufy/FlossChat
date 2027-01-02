import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '@/api/twitch/betterino-badges';
import { badgeHomepage } from '@/lib/badgeHomepages';
import { MULTICHAT_BADGE_PROVIDERS, badgeProviderFromType, normalizeBadgeLayout } from '@/lib/badgeLayout';
import { badgeListName } from '@/lib/badgesPage';
import { __resetCommunityBadgeCache, resolveTwitchCommunityBadges } from '@/lib/communityBadges';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import {
  BETTERINO_BADGES_URL,
  parseBetterinoBadges,
  resetBetterinoBadgeCacheForTests,
} from '@/lib/server/betterinoBadges';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';

const art = (path: string) => `https://cdn.ddrx.at/badges/${path}.webp`;
const worn = (name: string, variant: string, url: string) => ({
  betterino_id: 'BT1', twitch_login: 'someone',
  selected_badge: { selected_type: 'user_badge', name, badge_slug: 'better-plus', variant_slug: variant, url, animated_image_url: null, frame: null },
});
/* The shape of BETTERINO_BADGES_URL (2026-12-27). */
const LIST = {
  success: true,
  count: 6,
  users: {
    1001: worn('Betterino+ Month 6', 'bb-month6', art('month6/T4')),
    1002: worn('Founders Badge: You can get this by beeing one of the first subscribers.', 'founders', art('events/T0')),
    1003: worn('Founders Badge: You can get this by beeing one of the first subscribers.', 'founders', art('events/T0')),
    1004: { betterino_id: 'BT4', twitch_login: 'nothing', selected_badge: null },
    1005: worn('Elsewhere', 'elsewhere', 'https://evil.example/badge.webp'),
    'not-an-id': worn('Betterino+ Month 6', 'bb-month6', art('month6/T4')),
  },
};
const BADGES = [
  { id: 'bb-month6', title: 'Betterino+ Month 6', url: art('month6/T4'), users: ['1001'] },
  { id: 'founders', title: 'Betterino Founders Badge', url: art('events/T0'), users: ['1002', '1003'] },
];

async function ask(method = 'GET') {
  const headers: Record<string, string> = {};
  const res = {
    code: 200, body: undefined as unknown, headers,
    setHeader(name: string, value: string) { headers[name] = value; return this; },
    status(code: number) { this.code = code; return this; },
    json(value: unknown) { this.body = value; return this; },
  };
  await handler({ method, query: {}, headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as ApiRequest, res as unknown as ApiResponse);
  return res;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  resetBetterinoBadgeCacheForTests();
  resetFixedProviderResourcesForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  __resetCommunityBadgeCache();
});

describe('Betterino badges', () => {
  it('reads the badge each account wears, from Betterino’s own art server only', () => {
    expect(parseBetterinoBadges(LIST)).toEqual(BADGES);
    expect(parseBetterinoBadges({ success: true, users: [] })).toEqual([]);
    for (const body of [null, [], 'x', {}, { users: 1 }]) expect(parseBetterinoBadges(body)).toBeNull();
  });

  it('asks Betterino once for everyone, and says so when it cannot', async () => {
    const upstream = vi.fn(async () => json(LIST));
    vi.stubGlobal('fetch', upstream);
    expect((await ask()).body).toEqual(BADGES);
    expect((await ask()).body).toEqual(BADGES);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(upstream).toHaveBeenCalledWith(BETTERINO_BADGES_URL, expect.objectContaining({ redirect: 'error' }));
    expect((await ask('POST')).code).toBe(405);

    resetBetterinoBadgeCacheForTests();
    vi.stubGlobal('fetch', vi.fn(async () => json({ success: false, error: 'down' }, 500)));
    expect((await ask()).code).toBe(502);
    vi.stubGlobal('fetch', vi.fn(async () => json({ success: false, error: 'down' })));
    expect((await ask()).code).toBe(502);
  });

  it('shows it beside its wearer’s name', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      (String(input) === '/api/twitch/betterino-badges' ? json(BADGES) : json({}, 404))));
    const shown = (userId: string) => resolveTwitchCommunityBadges({ userId, login: 'x', eloward: false });
    expect(await shown('1003')).toEqual([{ type: 'community:betterino:founders', title: 'Betterino Founders Badge', url: art('events/T0') }]);
    expect(await shown('1004')).toEqual([]);
  });

  it('is its own group, and leaves every link made before it as it was', () => {
    expect(badgeProviderFromType('community:betterino:founders')).toBe('betterino');
    expect(badgeHomepage({ type: 'community:betterino:founders' }, 'twitch')).toBe('https://betterino.ddrx.at/badges');
    expect(badgeListName('/api/twitch/betterino-badges')).toBe('Betterino');
    const before = ['7tv', '!ffz', ...MULTICHAT_BADGE_PROVIDERS.filter((provider) => !['7tv', 'ffz', 'betterino'].includes(provider))].join(',');
    expect(normalizeBadgeLayout(before)).toBe(before);
  });
});
