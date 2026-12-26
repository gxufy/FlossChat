import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import elowardHandler from '@/api/twitch/eloward-badges';
import { badgeHomepage } from '@/lib/badgeHomepages';
import { MULTICHAT_BADGE_PROVIDERS, badgeProviderFromType, normalizeBadgeLayout, parseBadgeLayout } from '@/lib/badgeLayout';
import { badgeListName } from '@/lib/badgesPage';
import {
  CHATTER_BADGES_RETRY_TTL_MS,
  TWIR_BADGES_URL,
  __resetCommunityBadgeCache,
  parseTwir,
  resolveTwitchCommunityBadges,
  resolveTwitchCommunityBadgesWithoutJilChat,
  resolveTwitchElowardBadgesLater,
} from '@/lib/communityBadges';
import { partsToHtml } from '@/lib/render/elementTree';
import { badgeParts } from '@/lib/renderCore';
import {
  ELOWARD_ART_URL,
  ELOWARD_NO_RANK_TTL_MS,
  ELOWARD_RANK_URL,
  ELOWARD_UPSTREAM_BURST,
  STREAM_CATEGORY_TTL_MS,
  lookupElowardBadges,
  parseElowardRank,
  resetElowardBadgesForTests,
} from '@/lib/server/elowardBadges';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';
import type { UnifiedMessage } from '@/lib/types';
import { viewerBadgeSlot } from '@/lib/viewerBadgeLayout';

vi.mock('@/lib/server/twitchAppAccessToken', () => ({
  getTwitchAppAuthorization: async () => ({ accessToken: 'app-token', clientId: 'client' }),
  invalidateTwitchAppAccessToken: vi.fn(),
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const twirArt = (id: string) => `https://s3.twir.app/badges/${id}.svg`;
/* The shape of https://twir.app/api/v1/public/badges (2026-12-24). */
const TWIR = [
  { id: 'aaa', name: 'Twir', url: twirArt('aaa'), users: ['1001'], ffzSlot: 256 },
  { id: 'bbb', name: 'Twir Team', url: twirArt('bbb'), users: ['1001', '1002', 'not-an-id', '0'], ffzSlot: 259 },
  { id: 'ccc', name: 'Twir Translator', url: twirArt('ccc'), users: [], ffzSlot: 258 },
  { id: 'ddd', name: 'Elsewhere', url: 'https://evil.example/ddd.svg', users: ['1003'] },
  { id: 'eee', name: 'Plain', url: 'http://s3.twir.app/badges/eee.svg', users: ['1003'] },
];

/* The shape of <ELOWARD_RANK_URL><login> (2026-12-24). */
function rank(fields: Record<string, unknown> = {}) {
  return {
    twitch_username: 'someone', riot_id: 'Some One#EUW', rank_tier: 'GOLD', rank_division: 'II', lp: 40,
    region: 'euw1', last_updated: 1, animate_badge: false, ...fields,
  };
}
const NO_RANK = { error: 'User rank not found' };
const GOLD = { id: 'gold', title: 'Gold II', url: `${ELOWARD_ART_URL}gold.png` };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetFixedProviderResourcesForTests();
  resetElowardBadgesForTests();
  __resetCommunityBadgeCache();
});

describe('Twir badges', () => {
  it('reads each held badge, from Twir’s own server only', () => {
    expect(parseTwir(TWIR).map(({ provider, id, title, url, userIds }) => ({ provider, id, title, url, userIds }))).toEqual([
      { provider: 'twir', id: 'aaa', title: 'Twir', url: twirArt('aaa'), userIds: ['1001'] },
      { provider: 'twir', id: 'bbb', title: 'Twir Team', url: twirArt('bbb'), userIds: ['1001', '1002'] },
    ]);
    for (const body of [null, {}, 'x', [null, 1, {}], [{ id: 'a', url: null, users: ['1'] }]]) expect(parseTwir(body)).toEqual([]);
  });

  it('shows one of them a chatter', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (String(input) === TWIR_BADGES_URL ? json(TWIR) : json({}, 404))));
    const shown = (userId: string) => resolveTwitchCommunityBadges({ userId, login: 'x', eloward: false });
    expect(await shown('1001')).toEqual([{ type: 'community:twir:aaa', title: 'Twir', url: twirArt('aaa') }]);
    expect(await shown('1002')).toEqual([{ type: 'community:twir:bbb', title: 'Twir Team', url: twirArt('bbb') }]);
    expect(await shown('1003')).toEqual([]);
    expect(badgeListName('twir.app/api/v1/public/badges')).toBe('Twir');
  });
});

describe('EloWard answers (server)', () => {
  it('reads the rank only, moving art first when the chatter has it', () => {
    expect(parseElowardRank(rank())).toEqual({ badge: GOLD });
    expect(parseElowardRank(rank({ rank_tier: 'CHALLENGER', rank_division: 'I', animate_badge: true }))).toEqual({
      badge: {
        id: 'challenger', title: 'Challenger', url: `${ELOWARD_ART_URL}challenger_premium.webp`, fallbackUrl: `${ELOWARD_ART_URL}challenger.png`,
      },
    });
    expect(parseElowardRank(rank({ rank_division: '<b>' }))).toEqual({ badge: { ...GOLD, title: 'Gold' } });
  });

  it('shows none for unranked and unlinked chatters, and refuses what is not an answer', () => {
    expect(parseElowardRank(rank({ rank_tier: 'UNRANKED' }))).toEqual({ badge: null });
    expect(parseElowardRank(rank({ rank_tier: '../admin' }))).toEqual({ badge: null });
    expect(parseElowardRank(NO_RANK)).toEqual({ badge: null, ttlMs: ELOWARD_NO_RANK_TTL_MS });
    for (const body of [null, 'x', [], {}, { error: 'Not found' }, rank({ rank_tier: null })]) expect(parseElowardRank(body)).toBeNull();
  });

  it('stays within its small shared budget', async () => {
    const fetchMock = vi.fn(async () => json(NO_RANK, 404));
    vi.stubGlobal('fetch', fetchMock);
    for (let client = 0; client < 5; client += 1) {
      await lookupElowardBadges(Array.from({ length: 8 }, (_, index) => `user_${client}_${index}`), `client-${client}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(ELOWARD_UPSTREAM_BURST);
  });
});

describe('EloWard route', () => {
  let category = '21779';
  let asked: string[] = [];

  beforeEach(() => {
    category = '21779';
    asked = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      if (url.startsWith('https://api.twitch.tv/')) return category ? json({ data: [{ game_id: category }] }) : json({}, 500);
      return url === `${ELOWARD_RANK_URL}someone` ? json(rank()) : json(NO_RANK, 404);
    }));
  });

  async function answer(logins: string | string[], method = 'GET') {
    const res = {
      statusCode: 0,
      body: undefined as unknown,
      headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name] = value; return this; },
      status(code: number) { this.statusCode = code; return this; },
      json(body: unknown) { this.body = body; return this; },
    };
    await elowardHandler({ method, query: { logins }, headers: {} } as never, res as never);
    return res;
  }

  it('looks chatters up in a League of Legends stream, asking Twitch once', async () => {
    const ok = await answer('77:Someone,77:nobody');
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['Cache-Control']).toBe('no-store');
    expect(ok.body).toEqual({ badges: { '77:someone': GOLD, '77:nobody': null }, pending: [] });
    await answer('77:other');
    expect(asked.filter((url) => url.startsWith('https://api.twitch.tv/'))).toEqual(['https://api.twitch.tv/helix/channels?broadcaster_id=77']);
  });

  it('looks nobody up in any other stream, until its category changes', async () => {
    vi.useFakeTimers();
    category = '509658';
    expect((await answer('77:someone')).body).toEqual({ badges: {}, pending: ['77:someone'], pauseSeconds: STREAM_CATEGORY_TTL_MS / 1_000 });
    category = '21779';
    expect((await answer('77:someone')).body).toMatchObject({ pauseSeconds: 120 });
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(STREAM_CATEGORY_TTL_MS + 1);
    expect((await answer('77:someone')).body).toEqual({ badges: { '77:someone': GOLD }, pending: [] });
  });

  it('answers without a stream, and fails quietly when Twitch does', async () => {
    expect((await answer('someone')).body).toEqual({ badges: { someone: GOLD }, pending: [] });
    category = '';
    expect((await answer('78:someone')).statusCode).toBe(502);
  });

  it('refuses bad logins, several streams at once and other methods', async () => {
    for (const logins of ['', 'a b', 'a,,b', '../admin', '0:a', ':a', '1:', '1:a,2:b', '1:a,b', 'x'.repeat(26), Array.from({ length: 51 }, (_, i) => `u${i}`).join(',')]) {
      expect((await answer(logins)).statusCode, logins).toBe(400);
    }
    expect((await answer(['a', 'b'])).statusCode).toBe(400);
    expect((await answer('a', 'POST')).statusCode).toBe(405);
    expect(asked).toEqual([]);
  });
});

describe('EloWard on the overlay', () => {
  let requests: string[] = [];
  let league = true;
  const BADGE = { type: 'community:eloward:gold', title: 'Gold II', url: GOLD.url };

  beforeEach(() => {
    requests = [];
    league = true;
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith('/api/twitch/eloward-badges?')) return json({}, 404);
      const chatters = new URL(url, 'https://flosschat.invalid').searchParams.get('logins')!.split(',');
      requests.push(chatters.join(','));
      if (!league) return json({ badges: {}, pending: chatters, pauseSeconds: 120 });
      return json({ badges: Object.fromEntries(chatters.map((chatter) => [chatter, chatter.endsWith('someone') ? GOLD : null])), pending: [] });
    }));
  });

  it('asks with the stream’s channel, and adds the rank once it is known', async () => {
    const identity = { userId: '7', login: 'Someone', streamId: '77' };
    const first = resolveTwitchCommunityBadges(identity);
    const later = resolveTwitchElowardBadgesLater('Someone', '77');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await first).toEqual([]);
    expect(await later).toEqual([BADGE]);
    const again = resolveTwitchCommunityBadges(identity);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await again).toEqual([BADGE]);
    expect(requests).toEqual(['77:someone']);
  });

  it('stops asking for two minutes when the stream plays something else', async () => {
    league = false;
    const chat = (login: string) => { void resolveTwitchCommunityBadges({ userId: '7', login, streamId: '77' }); };
    chat('someone');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toHaveLength(1);
    for (const login of ['one', 'two', 'three']) {
      chat(login);
      await vi.advanceTimersByTimeAsync(5_000);
    }
    expect(requests).toHaveLength(1);
    league = true;
    await vi.advanceTimersByTimeAsync(120_000);
    chat('someone');
    const later = resolveTwitchElowardBadgesLater('someone', '77');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await later).toEqual([BADGE]);
    expect(CHATTER_BADGES_RETRY_TTL_MS).toBeLessThan(120_000);
  });

  it('always shows it on one-off lookups such as the badges page, and never when hidden', async () => {
    const lookup = resolveTwitchCommunityBadgesWithoutJilChat({ userId: '7', login: 'someone', awaitLookups: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await lookup).toEqual([BADGE]);
    expect(requests).toEqual(['someone']);
    void resolveTwitchCommunityBadges({ userId: '8', login: 'other', eloward: false });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(requests).toHaveLength(1);
  });
});

describe('Twir and EloWard in badge layouts', () => {
  it('are their own groups with names, homepages and kinds', () => {
    const badges = [
      { type: 'community:twir:aaa', title: 'Twir Team', url: twirArt('aaa') },
      { type: 'community:eloward:gold', title: 'Gold II', url: GOLD.url },
    ];
    const message: UnifiedMessage = {
      platform: 'twitch', id: 'm', senderId: '1', username: 'x', color: '#fff', text: 'hi', emotes: [], timestamp: 1, kind: 'chat', badges,
    };
    const html = partsToHtml(badgeParts(message, []));
    expect(html).toContain('Twir Team');
    expect(html).toMatch(/EloWard\s+Gold II/);
    expect(badges.map((badge) => badgeProviderFromType(badge.type))).toEqual(['twir', 'eloward']);
    expect(badges.map((badge) => badgeHomepage(badge, 'twitch'))).toEqual(['https://twir.app', 'https://www.eloward.com']);
    expect(badges.map((badge) => viewerBadgeSlot(badge, 'flosschat'))).toEqual(['tw', 'ew']);
    expect(badges.map((badge) => viewerBadgeSlot(badge))).toEqual([null, null]);
  });

  it('keeps every layout link made before them exactly as it was', () => {
    const before = MULTICHAT_BADGE_PROVIDERS.filter((provider) => provider !== 'twir' && provider !== 'eloward');
    for (const link of [
      before.map((provider) => (provider === 'ffz' ? '!ffz' : provider)).join(','),
      ['7tv', ...before.filter((provider) => provider !== '7tv')].join(','),
      `!polita,${before.filter((provider) => provider !== 'polita').join(',')}`,
    ]) {
      expect(normalizeBadgeLayout(link)).toBe(link);
      expect(parseBadgeLayout(link).filter((entry) => entry.provider === 'twir' || entry.provider === 'eloward')).toEqual([
        { provider: 'twir', visible: true },
        { provider: 'eloward', visible: true },
      ]);
      expect(normalizeBadgeLayout(`${link},!eloward`)).toBe(`${link},!eloward`);
    }
  });
});
