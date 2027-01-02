import { afterEach, describe, expect, it, vi } from 'vitest';
import { badgeHomepage } from '@/lib/badgeHomepages';
import { MULTICHAT_BADGE_PROVIDERS, badgeProviderFromType, normalizeBadgeLayout } from '@/lib/badgeLayout';
import { badgeListName } from '@/lib/badgesPage';
import {
  CYEX_BADGES_URL,
  CYEX_USERS_URL,
  __resetCommunityBadgeCache,
  parseCyex,
  resolveTwitchCommunityBadges,
} from '@/lib/communityBadges';

const art = (path: string) => `https://api.cyex.app/badges/v1/img/${path}`;
const sizes = (id: string, type: string) => ({ '1x': art(`${id}/1x.${type}`), '2x': art(`${id}/2x.${type}`), '4x': art(`${id}/4x.${type}`) });
/* The shapes of CYEX_BADGES_URL and CYEX_USERS_URL (2026-12-25). */
const CATALOG = {
  badges: [
    { id: 'founder', title: 'cyex founder', animated: true, images: sizes('founder', 'png'), animatedUrls: sizes('founder', 'webp') },
    { id: 'supporter', title: 'Prism Badge', animated: false, images: sizes('supporter', 'png') },
    { id: 'cyex-tester', title: 'Beta Tester', animated: false, images: { '1x': art('cyex-tester/1x.png') } },
    { id: 'elsewhere', title: 'Elsewhere', images: { '4x': 'https://evil.example/4x.png' } },
    { id: 'custom', title: 'cyex Plus', animated: false, images: null },
  ],
};
const own = { '1x': 'https://api.cyex.app/u/1.png', '2x': 'https://api.cyex.app/u/2.png' };
const HELD = {
  updated: '2026-12-23T12:03:11Z',
  users: {
    1001: [{ id: 'custom', images: own }, { id: 'cyex-tester' }, { id: 'supporter' }, { id: 'founder', number: 5 }],
    1002: [{ id: 'cyex-tester' }, { id: 'supporter' }],
    1003: [{ id: 'custom', images: own }],
    1004: [{ id: 'custom' }, { id: 'elsewhere' }, { id: 'not-in-the-list' }, null],
    'not-an-id': [{ id: 'founder' }],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  __resetCommunityBadgeCache();
});

describe('Cyex badges', () => {
  it('reads who holds what, moving art first, from Cyex’s own server only', () => {
    expect(parseCyex(CATALOG, HELD).map(({ id, title, url, userIds }) => [userIds[0], id, title, url])).toEqual([
      ['1001', 'founder', 'cyex founder #5', art('founder/4x.webp')],
      ['1001', 'supporter', 'cyex Prism Badge', art('supporter/4x.png')],
      ['1001', 'cyex-tester', 'cyex Beta Tester', art('cyex-tester/1x.png')],
      ['1001', 'custom', 'cyex Plus', own['2x']],
      ['1002', 'supporter', 'cyex Prism Badge', art('supporter/4x.png')],
      ['1002', 'cyex-tester', 'cyex Beta Tester', art('cyex-tester/1x.png')],
      ['1003', 'custom', 'cyex Plus', own['2x']],
    ]);
    for (const body of [null, {}, 'x', { badges: 1, users: 1 }, { users: { 1: 'x' } }]) {
      expect(parseCyex(body, HELD)).toEqual([]);
      expect(parseCyex(CATALOG, body)).toEqual([]);
    }
  });

  it('shows one of them a chatter', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const body = { [CYEX_BADGES_URL]: CATALOG, [CYEX_USERS_URL]: HELD }[String(input)];
      return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
    }));
    const shown = (userId: string) => resolveTwitchCommunityBadges({ userId, login: 'x', eloward: false });
    expect(await shown('1001')).toEqual([{ type: 'community:cyex:founder', title: 'cyex founder #5', url: art('founder/4x.webp') }]);
    expect(await shown('1003')).toEqual([{ type: 'community:cyex:custom', title: 'cyex Plus', url: own['2x'] }]);
    expect(await shown('1004')).toEqual([]);
  });

  it('is its own group, and leaves every link made before it as it was', () => {
    expect(badgeProviderFromType('community:cyex:founder')).toBe('cyex');
    expect(badgeHomepage({ type: 'community:cyex:founder' }, 'twitch')).toBe('https://cyex.app');
    expect(badgeListName('api.cyex.app/badges/v1/users')).toBe('Cyex');
    const before = ['7tv', '!ffz', ...MULTICHAT_BADGE_PROVIDERS.filter((provider) => !['7tv', 'ffz', 'cyex'].includes(provider))].join(',');
    expect(normalizeBadgeLayout(before)).toBe(before);
  });
});
