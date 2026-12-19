import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MULTICHAT_BADGE_PROVIDERS,
  badgeProviderFromType,
  normalizeBadgeLayout,
  parseBadgeLayout,
} from '@/lib/badgeLayout';
import { badgeHomepage } from '@/lib/badgeHomepages';
import {
  WYDIOS_CLIENT_MIN_INTERVAL_MS,
  WYDIOS_CLIENT_RETRY_TTL_MS,
  __resetCommunityBadgeCache,
  parsePearsAnswer,
  resolveTwitchCommunityBadges,
  resolveTwitchCommunityBadgesWithoutJilChat,
  resolveTwitchWydiosBadgesLater,
} from '@/lib/communityBadges';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';
import {
  PEARS_SUPPORTERS_URL,
  loadPearsBadges,
  parsePearsSupporters,
  resetPearsBadgeCacheForTests,
} from '@/lib/server/pearsBadges';
import {
  WYDIOS_LOOKUPS_PER_REQUEST,
  WYDIOS_UPSTREAM_BURST,
  lookupWydiosBadges,
  parseWydiosUser,
  resetWydiosBadgesForTests,
} from '@/lib/server/wydiosBadges';
import wydiosHandler from '@/api/twitch/wydios-badges';
import { viewerBadgeSlot } from '@/lib/viewerBadgeLayout';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const PEARS_FEED = {
  badges: [
    { id: 'owner', title: 'pearsbott owner', url: 'https://pears.fyi/badges/role-owner.svg' },
    { id: 'admin', title: 'pearsbott admin', url: 'https://pears.fyi/badges/role-admin.svg' },
    { id: 'supporter', title: 'pears.fyi supporter', url: 'https://pears.fyi/badges/supporter.svg' },
    { id: 'pink', title: 'pears.fyi pink supporter', url: 'https://pears.fyi/badges/supporter-pink.svg' },
    { id: 'founder', title: 'pears.fyi founder', url: 'https://pears.fyi/badges/founder.svg' },
    /* Art from anywhere else is never shown. */
    { id: 'elsewhere', title: 'Elsewhere', url: 'https://example.com/badge.svg' },
    { id: 'Bad Id', title: 'Bad', url: 'https://pears.fyi/badges/bad.svg' },
  ],
  show: {
    /* Their order, kept; a repeat and an unknown badge left out. */
    '100': ['pink', 'supporter', 'pink', 'nope', 'founder'],
    /* Hid Pears' badges altogether. */
    '200': ['supporter'],
    /* Hid one of them. */
    '300': ['supporter', 'founder'],
    'not-a-user': ['supporter'],
    '400': ['elsewhere'],
    '500': 'supporter',
  },
  roles: { '9000': { '100': 'admin', '600': 'admin', '700': 'unknown-role' }, 'chan': { '100': 'admin' } },
  prefs: {
    '200': { order: ['ps', 'c'], hidden: ['ps'] },
    '300': { hidden: ['founder'] },
    '100': { order: ['c', 'ps'], namePaint: 'jiltv', font: 'Comic' },
  },
  /* Everything else in the answer is not read. */
  tiers: [{ title: 'x', url: 'https://pears.fyi/x.svg', users: ['999'] }],
};

const WYDIOS_OWNER = {
  error: false,
  data: {
    user: {
      id: 1,
      login: 'someone',
      email_verified: true,
      connections: [{ platform: 'twitch', id: '798723114' }],
      roles: ['owner'],
      badge: {
        id: 1,
        slug: 'owner',
        name: 'Owner',
        description: 'The creator and owner of Wydios.',
        urls: {
          '18': 'https://api.wydios.de/cdn/badges/owner/18.gif',
          '36': 'https://api.wydios.de/cdn/badges/owner/36.gif',
          '72': 'https://api.wydios.de/cdn/badges/owner/72.gif',
        },
      },
    },
  },
};
const WYDIOS_NOT_FOUND = { error: true, data: { code: 'USER_NOT_FOUND', reason: 'User not found.' } };
const OWNER_BADGE = {
  id: 'owner',
  title: 'Owner',
  url: 'https://api.wydios.de/cdn/badges/owner/72.gif',
  fallbackUrl: 'https://api.wydios.de/cdn/badges/owner/36.gif',
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetFixedProviderResourcesForTests();
  resetPearsBadgeCacheForTests();
  resetWydiosBadgesForTests();
  __resetCommunityBadgeCache();
});

describe('Pears badge list (server)', () => {
  it('keeps what each person shows, in their order, with roles by channel', () => {
    expect(parsePearsSupporters(PEARS_FEED)).toEqual({
      badges: {
        owner: { title: 'pearsbott owner', url: 'https://pears.fyi/badges/role-owner.svg' },
        admin: { title: 'pearsbott admin', url: 'https://pears.fyi/badges/role-admin.svg' },
        supporter: { title: 'pears.fyi supporter', url: 'https://pears.fyi/badges/supporter.svg' },
        pink: { title: 'pears.fyi pink supporter', url: 'https://pears.fyi/badges/supporter-pink.svg' },
        founder: { title: 'pears.fyi founder', url: 'https://pears.fyi/badges/founder.svg' },
      },
      show: { '100': ['pink', 'supporter', 'founder'], '300': ['supporter'] },
      roles: { '9000': { '100': 'admin', '600': 'admin' } },
    });
  });

  it('refuses an answer that is not the list', () => {
    expect(parsePearsSupporters(null)).toBeNull();
    expect(parsePearsSupporters([])).toBeNull();
    expect(parsePearsSupporters({ badges: [] })).toBeNull();
    expect(parsePearsSupporters({ badges: {}, show: {} })).toBeNull();
    expect(parsePearsSupporters({ badges: [], show: {} })).toEqual({ badges: {}, show: {}, roles: {} });
  });

  it('asks Pears once while the list is fresh, and fails a malformed answer', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => json(PEARS_FEED));
    vi.stubGlobal('fetch', fetchMock);
    await loadPearsBadges('client');
    await loadPearsBadges('client');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(PEARS_SUPPORTERS_URL);

    resetPearsBadgeCacheForTests();
    vi.stubGlobal('fetch', vi.fn(async () => json({ nope: true })));
    await expect(loadPearsBadges('client')).rejects.toThrow('malformed');
  });
});

describe('Wydios lookups (server)', () => {
  it('reads only the badge, at its two largest sizes', () => {
    expect(parseWydiosUser(WYDIOS_OWNER)).toEqual({ badge: OWNER_BADGE });
    expect(parseWydiosUser(WYDIOS_NOT_FOUND)).toEqual({ badge: null });
    expect(parseWydiosUser({ error: false, data: { user: { badge: null } } })).toEqual({ badge: null });
    expect(parseWydiosUser({ error: false, data: { user: {} } })).toEqual({ badge: null });
    /* Art from another host, or a broken badge: shown as none. */
    const elsewhere = structuredClone(WYDIOS_OWNER);
    elsewhere.data.user.badge.urls['72'] = 'https://example.com/72.gif';
    expect(parseWydiosUser(elsewhere)).toEqual({ badge: null });
    /* Not an answer. */
    expect(parseWydiosUser({ error: true, data: { code: 'SERVER_ERROR' } })).toBeNull();
    expect(parseWydiosUser({ error: false, data: { user: { badge: 'owner' } } })).toBeNull();
    expect(parseWydiosUser({ error: false, data: {} })).toBeNull();
    expect(parseWydiosUser('nope')).toBeNull();
  });

  it('answers each chatter once, "none" included, and shares lookups under way', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe('https://api.wydios.de/user/get');
      expect(url.searchParams.get('platform')).toBe('twitch');
      return url.searchParams.get('platform_id') === '798723114' ? json(WYDIOS_OWNER) : json(WYDIOS_NOT_FOUND, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const [first, second] = await Promise.all([
      lookupWydiosBadges(['798723114', '5', '5'], 'a'),
      lookupWydiosBadges(['798723114'], 'b'),
    ]);
    expect(first).toEqual({ badges: new Map([['798723114', OWNER_BADGE], ['5', null]]), pending: [] });
    expect(second.badges.get('798723114')).toEqual(OWNER_BADGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    /* Known now: no request. */
    await lookupWydiosBadges(['798723114', '5'], 'a');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('starts a few lookups per request within a shared budget; the rest are pending', async () => {
    const fetchMock = vi.fn(async () => json(WYDIOS_NOT_FOUND, 404));
    vi.stubGlobal('fetch', fetchMock);
    const ids = Array.from({ length: 20 }, (_, index) => String(1000 + index));
    const first = await lookupWydiosBadges(ids, 'a');
    expect(first.badges.size).toBe(WYDIOS_LOOKUPS_PER_REQUEST);
    expect(first.pending).toEqual(ids.slice(WYDIOS_LOOKUPS_PER_REQUEST));

    /* The budget is shared by every overlay: spent, everyone waits. */
    const more = Array.from({ length: 40 }, (_, index) => String(2000 + index));
    for (let start = 0; start < more.length; start += WYDIOS_LOOKUPS_PER_REQUEST) {
      await lookupWydiosBadges(more.slice(start, start + WYDIOS_LOOKUPS_PER_REQUEST), `client-${start}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(WYDIOS_UPSTREAM_BURST);
    const spent = await lookupWydiosBadges(['3000'], 'c');
    expect(spent).toEqual({ badges: new Map(), pending: ['3000'] });
  });

  it('pauses on a 429, an outage or a malformed answer, and answers pending meanwhile', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 429, { 'x-ratelimit-reset': '30' })));
    expect(await lookupWydiosBadges(['1'], 'a')).toEqual({ badges: new Map(), pending: ['1'] });
    const fetchMock = vi.fn(async () => json(WYDIOS_OWNER));
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupWydiosBadges(['1'], 'a')).toEqual({ badges: new Map(), pending: ['1'] });
    expect(fetchMock).not.toHaveBeenCalled();

    resetWydiosBadgesForTests();
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: false, data: { user: { badge: 7 } } })));
    expect((await lookupWydiosBadges(['2'], 'a')).pending).toEqual(['2']);
    vi.stubGlobal('fetch', fetchMock);
    expect((await lookupWydiosBadges(['2'], 'a')).pending).toEqual(['2']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives up on a lookup that takes too long', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    const lookup = lookupWydiosBadges(['1'], 'a');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await lookup).toEqual({ badges: new Map(), pending: ['1'] });
  });

  it('answers the overlay with badges and pending ids, and refuses bad ids', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(WYDIOS_OWNER)));
    const answer = (query: Record<string, string | string[]>) => {
      const res = {
        statusCode: 0,
        body: undefined as unknown,
        headers: {} as Record<string, string>,
        setHeader(name: string, value: string) { this.headers[name] = value; return this; },
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; },
      };
      return wydiosHandler({ method: 'GET', query, headers: {} } as never, res as never).then(() => res);
    };
    const ok = await answer({ ids: '798723114' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['Cache-Control']).toBe('no-store');
    expect(ok.body).toEqual({ badges: { '798723114': OWNER_BADGE }, pending: [] });
    expect(JSON.stringify(ok.body)).not.toMatch(/email|connections|roles/);
    for (const ids of ['', 'abc', '1,abc', Array.from({ length: 51 }, (_, i) => i + 1).join(',')]) {
      expect((await answer({ ids })).statusCode).toBe(400);
    }
    expect((await answer({ ids: ['1', '2'] })).statusCode).toBe(400);
  });
});

describe('Pears and Wydios on the overlay', () => {
  const feed = () => parsePearsSupporters(PEARS_FEED);
  let wydiosRequests: string[] = [];

  beforeEach(() => {
    wydiosRequests = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/twitch/pears-badges') return json(feed());
      if (url.startsWith('/api/twitch/wydios-badges?')) {
        const ids = new URL(url, 'https://flosschat.invalid').searchParams.get('ids')!.split(',');
        wydiosRequests.push(ids.join(','));
        return json({
          badges: Object.fromEntries(ids.filter((id) => id !== '42').map((id) => [id, id === '798723114' ? OWNER_BADGE : null])),
          pending: ids.filter((id) => id === '42'),
        });
      }
      return json({}, 404);
    }));
  });

  it('turns the list into badges per chatter, a channel role first', () => {
    const badges = parsePearsAnswer(feed());
    expect(badges.filter((badge) => badge.userIds.includes('100')).map((badge) => [badge.id, badge.channelId])).toEqual([
      ['admin', '9000'],
      ['pink', undefined],
      ['supporter', undefined],
      ['founder', undefined],
    ]);
    expect(parsePearsAnswer({ badges: [], show: {} })).toEqual([]);
    expect(parsePearsAnswer('nope')).toEqual([]);
  });

  it("shows a chatter's Pears badges in their order, and a role only in its channel", async () => {
    const types = async (channelId?: string) => (await resolveTwitchCommunityBadges({
      userId: '100', login: 'pear', wydios: false, ...(channelId ? { channelId } : {}),
    })).map((badge) => badge.type);
    expect(await types('9000')).toEqual([
      'community:pears:admin',
      'community:pears:pink',
      'community:pears:supporter',
      'community:pears:founder',
    ]);
    expect(await types('1')).toEqual(['community:pears:pink', 'community:pears:supporter', 'community:pears:founder']);
    expect(await types()).toEqual(['community:pears:pink', 'community:pears:supporter', 'community:pears:founder']);
    const [first] = await resolveTwitchCommunityBadges({ userId: '100', login: 'pear', wydios: false });
    expect(first).toEqual({
      type: 'community:pears:pink',
      title: 'pears.fyi pink supporter',
      url: 'https://pears.fyi/badges/supporter-pink.svg',
    });
  });

  it('never holds a message for Wydios: its badge comes once looked up, then right away', async () => {
    vi.useFakeTimers();
    const answered = vi.fn();
    let release = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const stub = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).startsWith('/api/twitch/wydios-badges?')) await slow;
      return stub(input);
    });
    const identity = { userId: '798723114', login: 'wydios' };
    const first = resolveTwitchCommunityBadges(identity).then(answered);
    const later = resolveTwitchWydiosBadgesLater('798723114');
    expect(later).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    /* The other badges did not wait for Wydios. */
    expect(answered).toHaveBeenCalledWith([]);
    await first;

    release();
    expect(await later).toEqual([{
      type: 'community:wydios:owner',
      title: 'Owner',
      url: OWNER_BADGE.url,
      fallbackUrl: OWNER_BADGE.fallbackUrl,
    }]);
    expect(wydiosRequests).toEqual(['798723114']);

    const again = resolveTwitchCommunityBadges(identity);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await again).toContainEqual({
      type: 'community:wydios:owner',
      title: 'Owner',
      url: OWNER_BADGE.url,
      fallbackUrl: OWNER_BADGE.fallbackUrl,
    });
    expect(resolveTwitchWydiosBadgesLater('798723114')).toBeNull();
    expect(wydiosRequests).toHaveLength(1);
  });

  it("waits for the Wydios answer on one-off lookups such as the badges page", async () => {
    vi.useFakeTimers();
    const lookup = resolveTwitchCommunityBadgesWithoutJilChat({ userId: '798723114', login: 'wydios', awaitWydios: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await lookup).toContainEqual({
      type: 'community:wydios:owner',
      title: 'Owner',
      url: OWNER_BADGE.url,
      fallbackUrl: OWNER_BADGE.fallbackUrl,
    });
    expect(wydiosRequests).toEqual(['798723114']);
  });

  it('gathers chatters into one request, paced, and asks a pending one again later', async () => {
    vi.useFakeTimers();
    for (const userId of ['1', '2', '42']) void resolveTwitchCommunityBadges({ userId });
    await vi.advanceTimersByTimeAsync(200);
    expect(wydiosRequests).toEqual(['1,2,42']);
    void resolveTwitchCommunityBadges({ userId: '3' });
    await vi.advanceTimersByTimeAsync(200);
    expect(wydiosRequests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(WYDIOS_CLIENT_MIN_INTERVAL_MS);
    expect(wydiosRequests).toEqual(['1,2,42', '3']);

    /* Known ones are not asked again; the pending one is, after a while. */
    for (const userId of ['1', '42']) void resolveTwitchCommunityBadges({ userId });
    await vi.advanceTimersByTimeAsync(WYDIOS_CLIENT_MIN_INTERVAL_MS);
    expect(wydiosRequests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(WYDIOS_CLIENT_RETRY_TTL_MS);
    void resolveTwitchCommunityBadges({ userId: '42' });
    await vi.advanceTimersByTimeAsync(WYDIOS_CLIENT_MIN_INTERVAL_MS);
    expect(wydiosRequests.at(-1)).toBe('42');
  });

  it('makes no Wydios request when the overlay hides Wydios badges', async () => {
    vi.useFakeTimers();
    void resolveTwitchCommunityBadges({ userId: '798723114', wydios: false });
    expect(resolveTwitchWydiosBadgesLater('798723114')).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(wydiosRequests).toEqual([]);
  });
});

describe('Pears and Wydios in badge layouts', () => {
  it('are their own groups, shown before 7TV by default', () => {
    expect(MULTICHAT_BADGE_PROVIDERS.slice(-4)).toEqual(['jilchat', 'pears', 'wydios', '7tv']);
    expect(badgeProviderFromType('community:pears:pink')).toBe('pears');
    expect(badgeProviderFromType('community:wydios:owner')).toBe('wydios');
    expect(badgeHomepage({ type: 'community:pears:pink' }, 'twitch')).toBe('https://pears.fyi');
    expect(badgeHomepage({ type: 'community:wydios:owner' }, 'twitch')).toBe('https://wydios.de');
  });

  it('keeps every layout link made before them exactly as it was', () => {
    const before = MULTICHAT_BADGE_PROVIDERS.filter((provider) => provider !== 'pears' && provider !== 'wydios');
    const custom = ['7tv', '!ffz', ...before.filter((provider) => provider !== '7tv' && provider !== 'ffz')].join(',');
    expect(normalizeBadgeLayout(custom)).toBe(custom);
    expect(normalizeBadgeLayout('7tv,!ffz,platform')).toBe(normalizeBadgeLayout(normalizeBadgeLayout('7tv,!ffz,platform')));
    /* Such a layout shows them last. */
    expect(parseBadgeLayout(custom).slice(-2)).toEqual([
      { provider: 'pears', visible: true },
      { provider: 'wydios', visible: true },
    ]);
    /* Hidden or moved, they are written. */
    expect(normalizeBadgeLayout(`${custom},!pears`)).toBe(`${custom},!pears`);
    expect(normalizeBadgeLayout(`${custom},wydios,pears`)).toBe(`${custom},wydios`);
    expect(normalizeBadgeLayout(`wydios,${custom}`)).toBe(`wydios,${custom}`);
    expect(normalizeBadgeLayout(MULTICHAT_BADGE_PROVIDERS.join(','))).toBe('');
  });

  it('have kinds in chatters\' own layouts', () => {
    expect(viewerBadgeSlot({ type: 'community:wydios:owner' })).toBe('wy');
    expect(viewerBadgeSlot({ type: 'community:pears:pink' })).toBeNull();
    expect(viewerBadgeSlot({ type: 'community:wydios:owner' }, 'flosschat')).toBe('wy');
    expect(viewerBadgeSlot({ type: 'community:pears:pink' }, 'flosschat')).toBe('ps');
  });
});
