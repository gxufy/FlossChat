import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partsToHtml } from '@/lib/render/elementTree';
import { badgeParts } from '@/lib/renderCore';
import { BADGE_PROVIDER_HOMEPAGES } from '@/lib/badgeHomepages';
import { badgeListName } from '@/lib/badgesPage';
import type { UnifiedMessage } from '@/lib/types';
import {
  SEVEN_OVERLAY_BADGES_URL,
  __resetCommunityBadgeCache,
  parseSevenOverlay,
  resolveTwitchCommunityBadges,
} from '@/lib/communityBadges';

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 404,
    headers: { 'Content-Type': 'application/json' },
  });
}

const art = (id: string, format: string) =>
  `https://7overlay.com/api/public/badges/${id}/image.${format}?size=128&v=abc123`;

/* The shape of https://7overlay.com/api/public/badges/all (2026-12-11). */
const LIST = {
  api_version: 1,
  badges: [
    {
      id: 'badge_founder', name: 'Founder', display_name: 'Founder', description: 'Founder Badge',
      permanent: true, enabled: true, staff: false, rule: 'event',
      images: { png: art('badge_founder', 'png'), webp: art('badge_founder', 'webp'), avif: art('badge_founder', 'avif') },
      available_sizes: [32, 64, 128, 256, 512],
      users: ['204219574', '215431243'],
    },
    {
      id: 'badge_dev', display_name: '7Overlay Developer', enabled: true,
      images: { png: art('badge_dev', 'png'), webp: art('badge_dev', 'webp') },
      available_sizes: [128, 256],
      users: ['78221935'],
    },
    {
      id: 'shiny', display_name: 'Shiny', enabled: false,
      images: { png: art('shiny', 'png'), webp: art('shiny', 'webp') },
      available_sizes: [64], users: ['999'],
    },
    {
      id: 'elsewhere', display_name: 'Elsewhere', enabled: true,
      images: { webp: 'https://evil.example/a.webp' }, available_sizes: [64], users: ['888'],
    },
    { id: 'glass', display_name: 'Glass', enabled: true, images: { webp: art('glass', 'webp') }, available_sizes: [64], users: [] },
  ],
  users: {
    '204219574': 'badge_founder',
    '215431243': 'badge_founder',
    '78221935': 'badge_dev',
    '999': 'shiny',
    '888': 'elsewhere',
    '777': 'no_such_badge',
    'not-an-id': 'badge_dev',
  },
};

describe('7Overlay badge list', () => {
  it('shows each account’s picked badge, from 7Overlay’s own server only, at 64 px where it has that size', () => {
    const parsed = parseSevenOverlay(LIST);
    expect(parsed.map((badge) => badge.id)).toEqual(['badge_founder', 'badge_dev']);
    expect(parsed[0]).toMatchObject({
      provider: '7overlay',
      title: 'Founder',
      url: 'https://7overlay.com/api/public/badges/badge_founder/image.webp?size=64&v=abc123',
      fallbackUrl: 'https://7overlay.com/api/public/badges/badge_founder/image.png?size=64&v=abc123',
      userIds: ['204219574', '215431243'],
    });
    /* No 64 px art: the size 7Overlay gave. */
    expect(parsed[1]).toMatchObject({ url: art('badge_dev', 'webp'), userIds: ['78221935'] });
  });

  it('falls back to each badge’s own holders when there is no picks map', () => {
    const { users: _users, ...withoutPicks } = LIST;
    const parsed = parseSevenOverlay(withoutPicks);
    expect(parsed.map((badge) => [badge.id, badge.userIds])).toEqual([
      ['badge_founder', ['204219574', '215431243']],
      ['badge_dev', ['78221935']],
    ]);
  });

  it('reads nothing from a broken answer', () => {
    expect(parseSevenOverlay(null)).toEqual([]);
    expect(parseSevenOverlay({ badges: 'x', users: [] })).toEqual([]);
    expect(parseSevenOverlay({ badges: [{ id: 'a', enabled: true, images: { webp: 'http://7overlay.com/a.webp' }, users: ['1'] }] })).toEqual([]);
  });
});

describe('7Overlay badges in chat', () => {
  beforeEach(() => {
    __resetCommunityBadgeCache();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function serve(answer: () => Response, copy: () => Response = () => jsonResponse({}, false)) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/twitch/7overlay-badges') return copy();
      if (url === SEVEN_OVERLAY_BADGES_URL) return answer();
      if (url === 'https://api.chatterino.com/badges') {
        return jsonResponse({ badges: [{ id: 'c', tooltip: 'Chatterino Top Donator', image3: 'https://cdn.example/c.png', users: ['204219574'] }] });
      }
      return jsonResponse({}, false);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('shows the chatter’s 7Overlay badge with its name', async () => {
    const fetchMock = serve(() => jsonResponse(LIST));
    const badges = await resolveTwitchCommunityBadges({ userId: '204219574', login: 'gxufy' });
    expect(badges).toEqual(expect.arrayContaining([{
      type: 'community:7overlay:badge-founder',
      title: 'Founder',
      url: 'https://7overlay.com/api/public/badges/badge_founder/image.webp?size=64&v=abc123',
      fallbackUrl: 'https://7overlay.com/api/public/badges/badge_founder/image.png?size=64&v=abc123',
    }]));
    expect(fetchMock).toHaveBeenCalledWith(SEVEN_OVERLAY_BADGES_URL, expect.anything());
    const nobody = await resolveTwitchCommunityBadges({ userId: '999', login: 'shiny' });
    expect(nobody.some((badge) => badge.type.startsWith('community:7overlay:'))).toBe(false);
  });

  it('takes the list from our copy, without asking 7Overlay', async () => {
    const fetchMock = serve(() => jsonResponse({}, false), () => jsonResponse(LIST));
    const badges = await resolveTwitchCommunityBadges({ userId: '204219574', login: 'gxufy' });
    expect(badges.map((badge) => badge.type)).toContain('community:7overlay:badge-founder');
    expect(fetchMock).not.toHaveBeenCalledWith(SEVEN_OVERLAY_BADGES_URL, expect.anything());
  });

  it('keeps every other badge when 7Overlay is down', async () => {
    serve(() => { throw new TypeError('network'); });
    const badges = await resolveTwitchCommunityBadges({ userId: '204219574', login: 'gxufy' });
    expect(badges.map((badge) => badge.type)).toEqual(['community:chatterino:c']);
  });

  it('names the source on hover and in the badge list page, and links its homepage', () => {
    const message: UnifiedMessage = {
      platform: 'twitch', id: 'm', senderId: '1', username: 'x', color: '#fff', text: 'hi', emotes: [], timestamp: 1, kind: 'chat',
      badges: [{ type: 'community:7overlay:badge-founder', title: 'Founder', url: art('badge_founder', 'webp') }],
    };
    expect(partsToHtml(badgeParts(message, []))).toContain('7Overlay');
    expect(badgeListName('7overlay.com/api/public/badges/all')).toBe('7Overlay');
    expect(BADGE_PROVIDER_HOMEPAGES['7overlay']).toBe('https://7overlay.com');
  });
});
