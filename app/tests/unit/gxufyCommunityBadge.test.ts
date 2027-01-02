import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  __resetCommunityBadgeCache,
  resolveTwitchCommunityBadges,
} from '@/lib/communityBadges';

function jsonResponse(
  body: unknown,
  ok = true,
): Response {
  return new Response(
    JSON.stringify(body),
    {
      status: ok ? 200 : 404,
      headers: {
        'Content-Type': 'application/json',
      },
    },
  );
}

describe('GXUFY community badge integration', () => {
  beforeEach(() => {
    __resetCommunityBadgeCache();
    vi.restoreAllMocks();
  });

  it('assigns the GXUFY supporter badge by Twitch numeric user ID', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL): Promise<Response> => {
        if (String(input) === '/api/twitch/gxufy-badges') {
          return jsonResponse([
            {
              id: 'supporter',
              title: 'Gxufy Supporter',
              url: '/badges/gxufy/supporter-hand.webp',
              userIds: ['204219574'],
            },
          ]);
        }

        return jsonResponse({}, false);
      },
    );

    vi.stubGlobal('fetch', fetchMock);

    const badges = await resolveTwitchCommunityBadges({
      userId: '204219574',
      login: 'gxufy',
      displayName: 'Gxufy',
    });

    expect(badges).toContainEqual({
      type: 'community:gxufy:supporter',
      title: 'Gxufy Supporter',
      url: '/badges/gxufy/supporter-hand.webp',
    });

    expect(
      fetchMock.mock.calls.filter(
        ([input]) => String(input) === '/api/twitch/gxufy-badges',
      ),
    ).toHaveLength(1);
  });

  it('does not assign the badge to other Twitch users', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL): Promise<Response> => {
        if (String(input) === '/api/twitch/gxufy-badges') {
          return jsonResponse([
            {
              id: 'supporter',
              title: 'Gxufy Supporter',
              url: '/badges/gxufy/supporter-hand.webp',
              userIds: ['204219574'],
            },
          ]);
        }

        return jsonResponse({}, false);
      },
    );

    vi.stubGlobal('fetch', fetchMock);

    const badges = await resolveTwitchCommunityBadges({
      userId: '123456789',
      login: 'someoneelse',
      displayName: 'SomeoneElse',
    });

    expect(
      badges.some(
        (badge) => badge.type === 'community:gxufy:supporter',
      ),
    ).toBe(false);
  });

  it('reuses one cached GXUFY dataset across repeated lookups', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL): Promise<Response> => {
        if (String(input) === '/api/twitch/gxufy-badges') {
          return jsonResponse([
            {
              id: 'supporter',
              title: 'Gxufy Supporter',
              url: '/badges/gxufy/supporter-hand.webp',
              userIds: ['204219574'],
            },
          ]);
        }

        return jsonResponse({}, false);
      },
    );

    vi.stubGlobal('fetch', fetchMock);

    const first = await resolveTwitchCommunityBadges({
      userId: '204219574',
      login: 'gxufy',
      displayName: 'Gxufy',
    });

    const second = await resolveTwitchCommunityBadges({
      userId: '204219574',
      login: 'GXUFY',
      displayName: 'GXUFY',
    });

    expect(first).toContainEqual({
      type: 'community:gxufy:supporter',
      title: 'Gxufy Supporter',
      url: '/badges/gxufy/supporter-hand.webp',
    });

    expect(second).toContainEqual({
      type: 'community:gxufy:supporter',
      title: 'Gxufy Supporter',
      url: '/badges/gxufy/supporter-hand.webp',
    });

    expect(
      fetchMock.mock.calls.filter(
        ([input]) => String(input) === '/api/twitch/gxufy-badges',
      ),
    ).toHaveLength(1);
  });
});
describe('GXUFY supporter badge sizes', () => {
  beforeEach(() => {
    __resetCommunityBadgeCache();
    vi.restoreAllMocks();
  });

  async function resolveAt(slotSizePx: number, displayScale: number, reducedMotion = false) {
    const files = ([18, 36, 54, 72] as const).flatMap((width, index) => [
      { name: `${index + 1}x.webp`, staticName: `${index + 1}x.png`, width, height: width, frameCount: 96, format: 'WEBP' },
      { name: `${index + 1}x.png`, width, height: width, frameCount: 1, format: 'PNG' },
    ]);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL): Promise<Response> => (
      String(input) === '/api/twitch/gxufy-badges'
        ? jsonResponse([{
          id: 'supporter',
          title: 'Gxufy Supporter',
          url: '/badges/gxufy/supporter-hand.webp',
          host: '/badges/gxufy/supporter',
          files,
          userIds: ['204219574'],
        }])
        : jsonResponse({}, false)
    )));
    const badges = await resolveTwitchCommunityBadges(
      { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
      { slotSizePx, displayScale, reducedMotion },
    );
    __resetCommunityBadgeCache();
    return badges.find((badge) => badge.type.startsWith('community:gxufy:'));
  }

  it('picks the largest file at every size, so the pixel art is never enlarged', async () => {
    for (const [slot, scale] of [[18, 1], [28, 1], [28, 2], [40, 1]] as const) {
      expect((await resolveAt(slot, scale))?.url).toBe('/badges/gxufy/supporter/4x.webp');
    }
    const still = await resolveAt(28, 1, true);
    expect(still?.url).toBe('/badges/gxufy/supporter/4x.png');
  });

  it('shows the top donor\'s badge under that name, with the picture they wear', async () => {
    const entry = (id: string, title: string, userIds: string[]) => ({
      id, title, userIds, url: '/badges/gxufy/suvy-hand.webp', host: '/badges/gxufy/suvy',
      files: [
        { name: '4x.webp', staticName: '4x.png', width: 72, height: 72, frameCount: 152, format: 'WEBP' },
        { name: '4x.png', width: 72, height: 72, frameCount: 1, format: 'PNG' },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL): Promise<Response> => (
      String(input) === '/api/twitch/gxufy-badges'
        ? jsonResponse([entry('top-donor', 'Top Donor', ['123']), entry('suvy', 'Suvy', ['777'])])
        : jsonResponse({}, false)
    )));
    const shown = async (userId: string) => (await resolveTwitchCommunityBadges({ userId, login: `viewer${userId}`, displayName: 'Viewer' }, { slotSizePx: 28, displayScale: 1 }))
      .filter((badge) => badge.type.startsWith('community:gxufy:')).map((badge) => [badge.title, badge.url]);
    expect(await shown('123')).toEqual([['Top Donor', '/badges/gxufy/suvy/4x.webp']]);
    expect(await shown('777')).toEqual([['Suvy', '/badges/gxufy/suvy/4x.webp']]);
  });

  it('ignores a sized set that is not on our own badge path', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL): Promise<Response> => (
      String(input) === '/api/twitch/gxufy-badges'
        ? jsonResponse([{
          id: 'supporter', title: 'Gxufy Supporter', url: '/badges/gxufy/supporter-hand.webp',
          host: 'https://evil.example/x', files: [{ name: '1x.png', width: 18, height: 18, frameCount: 1, format: 'PNG' }],
          userIds: ['204219574'],
        }])
        : jsonResponse({}, false)
    )));
    const badges = await resolveTwitchCommunityBadges({ userId: '204219574', login: 'gxufy', displayName: 'Gxufy' });
    expect(badges.find((badge) => badge.type.startsWith('community:gxufy:'))?.url).toBe('/badges/gxufy/supporter-hand.webp');
  });
});
