import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import politaHandler from '@/api/twitch/polita-badges';
import { badgeHomepage } from '@/lib/badgeHomepages';
import { badgeProviderFromType, normalizeBadgeLayout } from '@/lib/badgeLayout';
import {
  __resetCommunityBadgeCache,
  resolveTwitchCommunityBadges,
  resolveTwitchCommunityBadgesWithoutJilChat,
  resolveTwitchPolitaBadgesLater,
} from '@/lib/communityBadges';
import { partsToHtml } from '@/lib/render/elementTree';
import { badgeParts } from '@/lib/renderCore';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';
import {
  POLITA_NO_ACCOUNT_TTL_MS,
  POLITA_UPSTREAM_BURST,
  POLITA_USER_URL,
  lookupPolitaBadges,
  parsePolitaUser,
  resetPolitaBadgesForTests,
} from '@/lib/server/politaBadges';
import type { UnifiedMessage } from '@/lib/types';
import { viewerBadgeSlot } from '@/lib/viewerBadgeLayout';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const ART = 'https://polita.bot/badge-api/badges';
const TWITCH_PICTURE = 'https://static-cdn.jtvnw.net/jtv_user_pictures/x-profile_image-300x300.png';

/* The shape of https://polita.bot/badge-api/api/hub/user/<login> (2026-12-21). */
function account(profile: Record<string, unknown> = {}, selected: Record<string, unknown> | null = {}) {
  return {
    ok: true,
    service: 'polita-badge-hub-user-bridge',
    read_only: true,
    profile: {
      player_id: 7, username: 'someone', twitch_login: 'someone', display_name: 'Someone',
      profile_image_url: TWITCH_PICTURE, login_platform: 'twitch', platform_username: 'someone', ...profile,
    },
    polita_plus: { active: true, stripe_status: 'manual', subscription_months: 4 },
    subscriber_badge: { unlocked: true, image_url: '/badge-api/badges/subscriber_someone.png' },
    selected_badge: selected && {
      badge_id: 1, badge_key: 'uploaded_level_15_coin', external_badge_id: 'level_15_coin', badge_name: 'Level 15 Coin',
      badges_enabled: true, image_url: '/badge-api/badges/level_15_coin.png', media_type: 'image', ...selected,
    },
    owned_badges: [{ badge_name: 'Something else' }],
  };
}
const NO_ACCOUNT = account({ player_id: null, login_platform: null, profile_image_url: '/badge-api/favicon.png' }, null);
const COIN = {
  id: 'level_15_coin',
  title: 'Level 15 Coin',
  url: `${ART}/_thumbs/level_15_coin.webp`,
  fallbackUrl: `${ART}/level_15_coin.png`,
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetFixedProviderResourcesForTests();
  resetPolitaBadgesForTests();
  __resetCommunityBadgeCache();
});

describe('Polita answers (server)', () => {
  it('reads the selected badge, small art first', () => {
    expect(parsePolitaUser(account())).toEqual({ badge: COIN });
    /* The small copy of an animated badge is a still, so the GIF stays. */
    expect(parsePolitaUser(account({}, { external_badge_id: 'mystery_1', badge_name: 'Cassette', image_url: '/badge-api/badges/mystery_1.gif' }))).toEqual({
      badge: { id: 'mystery_1', title: 'Cassette', url: `${ART}/mystery_1.gif`, fallbackUrl: `${ART}/_thumbs/mystery_1.webp` },
    });
    /* A badge drawn for one subscriber has no small copy. */
    expect(parsePolitaUser(account({}, { external_badge_id: null, badge_key: 'sub_someone', image_url: '/badge-api/badges/subscriber_someone.png?v=2' }))).toEqual({
      badge: { id: 'sub_someone', title: 'Level 15 Coin', url: `${ART}/subscriber_someone.png?v=2` },
    });
  });

  it('shows none without a selected badge, with badges turned off, or with art it can not use', () => {
    expect(parsePolitaUser(account({}, null))).toEqual({ badge: null });
    expect(parsePolitaUser(account({}, { badges_enabled: false }))).toEqual({ badge: null });
    for (const image_url of ['https://evil.example/badge-api/badges/a.png', '//evil.example/a.png', '/badge-api/admin/a.png', '/badge-api/badges/a.svg', 'javascript:alert(1)', '', null]) {
      expect(parsePolitaUser(account({}, { image_url }))).toEqual({ badge: null });
    }
    expect(parsePolitaUser(NO_ACCOUNT)).toEqual({ badge: null, ttlMs: POLITA_NO_ACCOUNT_TTL_MS });
  });

  it('never gives a Twitch chatter the badge of a Kick or YouTube account with their name', () => {
    for (const login_platform of ['kick', 'youtube']) {
      expect(parsePolitaUser(account({ login_platform }))).toEqual({ badge: COIN });
      for (const profile_image_url of ['https://files.kick.com/images/user/1/profile_image/x.webp', '/badge-api/favicon.png', null]) {
        expect(parsePolitaUser(account({ login_platform, profile_image_url }))).toEqual({ badge: null });
      }
    }
    /* Accounts from Polita's Twitch bot name no platform. */
    expect(parsePolitaUser(account({ login_platform: null, profile_image_url: '/badge-api/favicon.png' }))).toEqual({ badge: COIN });
  });

  it('refuses what is not an answer', () => {
    for (const body of [null, 'x', [], {}, { ok: true }, { ...account(), ok: false }, { ...account(), selected_badge: 'coin' }]) {
      expect(parsePolitaUser(body)).toBeNull();
    }
  });
});

describe('Polita lookups (server)', () => {
  it('asks by login, once, and keeps a chatter without an account for longer', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => json(String(input).endsWith('/someone') ? account() : NO_ACCOUNT));
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupPolitaBadges(['someone', 'nobody', 'nobody', 'Not A Login'], 'a')).toEqual({
      badges: new Map([['someone', COIN], ['nobody', null]]), pending: [],
    });
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([`${POLITA_USER_URL}someone`, `${POLITA_USER_URL}nobody`]);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    await lookupPolitaBadges(['someone', 'nobody'], 'a');
    expect(fetchMock.mock.calls.slice(2).map(([input]) => String(input))).toEqual([`${POLITA_USER_URL}someone`]);
    await vi.advanceTimersByTimeAsync(POLITA_NO_ACCOUNT_TTL_MS);
    await lookupPolitaBadges(['nobody'], 'a');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('stays within its small shared budget, and pauses when Polita fails', async () => {
    const fetchMock = vi.fn(async () => json(NO_ACCOUNT));
    vi.stubGlobal('fetch', fetchMock);
    for (let client = 0; client < 5; client += 1) {
      await lookupPolitaBadges(Array.from({ length: 8 }, (_, index) => `user_${client}_${index}`), `client-${client}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(POLITA_UPSTREAM_BURST);

    resetPolitaBadgesForTests();
    const failing = vi.fn(async () => new Response('<h1>401</h1>', { status: 401 }));
    vi.stubGlobal('fetch', failing);
    expect(await lookupPolitaBadges(['one'], 'b')).toEqual({ badges: new Map(), pending: ['one'] });
    expect(await lookupPolitaBadges(['one', 'two'], 'b')).toEqual({ badges: new Map(), pending: ['one', 'two'] });
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it('leaves the other providers room when Polita is slow', async () => {
    const waiting: (() => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { waiting.push(() => resolve(json(NO_ACCOUNT))); })));
    const lookups = [1, 2, 3].map((client) => (
      lookupPolitaBadges(Array.from({ length: 5 }, (_, index) => `slow_${client}_${index}`), `client-${client}`)
    ));
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(waiting).toHaveLength(8);
    waiting.forEach((answer) => answer());
    const answers = await Promise.all(lookups);
    expect(answers.reduce((sum, { badges }) => sum + badges.size, 0)).toBe(8);
    expect(answers.reduce((sum, { pending }) => sum + pending.length, 0)).toBe(7);
  });

  it('answers the overlay with the badge only, and refuses bad logins', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(account())));
    const answer = async (query: Record<string, string | string[]>) => {
      const res = {
        statusCode: 0,
        body: undefined as unknown,
        headers: {} as Record<string, string>,
        setHeader(name: string, value: string) { this.headers[name] = value; return this; },
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; },
      };
      await politaHandler({ method: 'GET', query, headers: {} } as never, res as never);
      return res;
    };
    const ok = await answer({ logins: 'Someone' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['Cache-Control']).toBe('no-store');
    expect(ok.body).toEqual({ badges: { someone: COIN }, pending: [] });
    for (const logins of ['', 'a b', 'a,,b', '../admin', 'x'.repeat(26), Array.from({ length: 51 }, (_, i) => `u${i}`).join(',')]) {
      expect((await answer({ logins })).statusCode).toBe(400);
    }
    expect((await answer({ logins: ['a', 'b'] })).statusCode).toBe(400);
  });
});

describe('Polita on the overlay', () => {
  let requests: string[] = [];
  const BADGE = { type: 'community:polita:level-15-coin', title: COIN.title, url: COIN.url, fallbackUrl: COIN.fallbackUrl };

  beforeEach(() => {
    requests = [];
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith('/api/twitch/polita-badges?')) return json({}, 404);
      const logins = new URL(url, 'https://flosschat.invalid').searchParams.get('logins')!.split(',');
      requests.push(logins.join(','));
      return json({ badges: Object.fromEntries(logins.map((login) => [login, login === 'someone' ? COIN : null])), pending: [] });
    }));
  });

  it('never holds a message: the badge comes once looked up, then right away', async () => {
    const identity = { userId: '7', login: 'Someone' };
    const first = resolveTwitchCommunityBadges(identity);
    const later = resolveTwitchPolitaBadgesLater('Someone');
    void resolveTwitchCommunityBadges({ userId: '8', login: 'nobody' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await first).toEqual([]);
    expect(await later).toEqual([BADGE]);
    expect(requests).toEqual(['someone,nobody']);

    const again = resolveTwitchCommunityBadges(identity);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await again).toEqual([BADGE]);
    expect(resolveTwitchPolitaBadgesLater('someone')).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it('waits for the answer on one-off lookups such as the badges page', async () => {
    const lookup = resolveTwitchCommunityBadgesWithoutJilChat({ userId: '7', login: 'someone', awaitLookups: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await lookup).toEqual([BADGE]);
  });

  it('makes no request when the overlay hides Polita badges or the login is unknown', async () => {
    void resolveTwitchCommunityBadges({ userId: '7', login: 'someone', polita: false });
    void resolveTwitchCommunityBadges({ userId: '7' });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(requests).toEqual([]);
  });
});

describe('Polita in badge layouts', () => {
  it('is its own group with a name, a homepage and a kind', () => {
    const badge = { type: 'community:polita:vanta', title: 'Vanta', url: `${ART}/_thumbs/vanta.webp` };
    const message: UnifiedMessage = {
      platform: 'twitch', id: 'm', senderId: '1', username: 'x', color: '#fff', text: 'hi', emotes: [], timestamp: 1, kind: 'chat', badges: [badge],
    };
    expect(partsToHtml(badgeParts(message, []))).toMatch(/Polita\s+Vanta/);
    expect(badgeProviderFromType(badge.type)).toBe('polita');
    expect(badgeHomepage(badge, 'twitch')).toBe('https://polita.bot');
    expect(viewerBadgeSlot(badge, 'flosschat')).toBe('po');
    expect(viewerBadgeSlot(badge)).toBeNull();
    expect(normalizeBadgeLayout('7tv,platform,!polita')).toMatch(/^7tv,platform,!polita,/);
  });
});
