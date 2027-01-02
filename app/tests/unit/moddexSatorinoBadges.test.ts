import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MULTICHAT_BADGE_PROVIDERS, badgeProviderFromType, normalizeBadgeLayout, parseBadgeLayout } from '@/lib/badgeLayout';
import { BADGE_PROVIDER_HOMEPAGES } from '@/lib/badgeHomepages';
import { badgeListName } from '@/lib/badgesPage';
import {
  MODDEX_BADGES_URL,
  SATORINO_BADGES_URL,
  __resetCommunityBadgeCache,
  parseModdex,
  parseSatorino,
  resolveTwitchCommunityBadges,
} from '@/lib/communityBadges';
import { partsToHtml } from '@/lib/render/elementTree';
import { badgeParts } from '@/lib/renderCore';
import type { UnifiedMessage } from '@/lib/types';
import { viewerBadgeSlot } from '@/lib/viewerBadgeLayout';

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 404,
    headers: { 'Content-Type': 'application/json' },
  });
}

const moddexArt = (slug: string, scale: 1 | 2 | 4) => `https://moddex.tv/badges/${slug}/${scale}x.webp`;
const moddexImages = (slug: string) => ({ 1: moddexArt(slug, 1), 2: moddexArt(slug, 2), 4: moddexArt(slug, 4) });

/* The shape of https://api.moddex.tv/v1/chat-badges (2026-12-21). */
const MODDEX = [
  { slug: 'admin', name: 'moddex admin', animated: false, images: moddexImages('admin'), users: ['1001'] },
  { slug: 'translator', name: 'moddex translator', animated: false, images: moddexImages('translator'), users: [] },
  { slug: 'verified', name: 'moddex verified', animated: false, images: { 1: moddexArt('verified', 1), 2: moddexArt('verified', 2) }, users: ['1002', 'not-an-id', '0'] },
  { slug: 'elsewhere', name: 'elsewhere', animated: false, images: { 4: 'https://evil.example/4x.webp' }, users: ['1003'] },
  { slug: 'plain', name: 'plain', animated: false, images: { 4: 'http://moddex.tv/badges/plain/4x.webp' }, users: ['1003'] },
];

const satorinoArt = (id: string) => `https://satorino.satos.cc/badges/${id}.webp`;
const satorinoBadge = (id: string, name: string) => ({
  name, pickerName: `${name} · Black full`, image1x: satorinoArt(id), image2x: satorinoArt(id), image3x: satorinoArt(id),
});

/* The shape of https://satorino.satos.cc/api/badges/v2 (2026-12-21). */
const SATORINO = {
  version: 2,
  generatedAt: '2026-12-21T00:00:00.000Z',
  badges: {
    founder: satorinoBadge('founder', 'founder'),
    'tier5-v4': satorinoBadge('tier5-v4', 'supporter'),
    'custom-blue': satorinoBadge('custom-blue', 'Blue'),
    elsewhere: { name: 'elsewhere', image3x: 'https://evil.example/a.webp' },
  },
  users: {
    '1001': ['tier5-v4', 'custom-blue', 'founder'],
    '1002': ['founder'],
    '1003': ['elsewhere', 'no-such-badge', 'constructor'],
    'not-an-id': ['founder'],
  },
};

describe('Moddex badge list', () => {
  it('reads each worn badge with its largest art, from Moddex’s own server only', () => {
    expect(parseModdex(MODDEX).map(({ provider, id, title, url, userIds }) => ({ provider, id, title, url, userIds }))).toEqual([
      { provider: 'moddex', id: 'admin', title: 'moddex admin', url: moddexArt('admin', 4), userIds: ['1001'] },
      { provider: 'moddex', id: 'verified', title: 'moddex verified', url: moddexArt('verified', 2), userIds: ['1002'] },
    ]);
  });

  it('reads nothing from a broken answer', () => {
    for (const body of [null, {}, 'x', [null, 1, {}], [{ slug: 'admin', images: null, users: ['1'] }]]) {
      expect(parseModdex(body)).toEqual([]);
    }
  });
});

describe('Satorino badge list', () => {
  it('reads each account’s equipped badges in their order, from Satorino’s own server only', () => {
    expect(parseSatorino(SATORINO).map((badge) => [badge.userIds[0], badge.id, badge.title, badge.url])).toEqual([
      ['1001', 'tier5-v4', 'supporter', satorinoArt('tier5-v4')],
      ['1001', 'custom-blue', 'Blue', satorinoArt('custom-blue')],
      ['1001', 'founder', 'founder', satorinoArt('founder')],
      ['1002', 'founder', 'founder', satorinoArt('founder')],
    ]);
  });

  it('reads nothing from a broken answer', () => {
    for (const body of [null, [], { badges: 'x', users: {} }, { badges: SATORINO.badges }, { badges: SATORINO.badges, users: { '1': 'founder' } }]) {
      expect(parseSatorino(body)).toEqual([]);
    }
  });
});

describe('Moddex and Satorino badges in chat', () => {
  beforeEach(() => {
    __resetCommunityBadgeCache();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function serve(moddex: () => Response, satorino: () => Response) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === MODDEX_BADGES_URL) return moddex();
      if (url === SATORINO_BADGES_URL) return satorino();
      return jsonResponse({}, false);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('shows the worn Moddex badge and the first equipped Satorino badge, asking for each list once', async () => {
    const fetchMock = serve(() => jsonResponse(MODDEX), () => jsonResponse(SATORINO));
    expect(await resolveTwitchCommunityBadges({ userId: '1001', login: 'one' })).toEqual([
      { type: 'community:moddex:admin', title: 'moddex admin', url: moddexArt('admin', 4) },
      /* One badge per service: the first of the three this chatter equipped. */
      { type: 'community:satorino:tier5-v4', title: 'supporter', url: satorinoArt('tier5-v4') },
    ]);
    expect(await resolveTwitchCommunityBadges({ userId: '1003', login: 'three' })).toEqual([]);
    const asked = fetchMock.mock.calls.map(([input]) => String(input));
    expect(asked.filter((url) => url === MODDEX_BADGES_URL)).toHaveLength(1);
    expect(asked.filter((url) => url === SATORINO_BADGES_URL)).toHaveLength(1);
  });

  it('keeps one source’s badges when the other is down', async () => {
    serve(() => { throw new TypeError('network'); }, () => jsonResponse(SATORINO));
    expect((await resolveTwitchCommunityBadges({ userId: '1002', login: 'two' })).map((badge) => badge.type)).toEqual(['community:satorino:founder']);
    __resetCommunityBadgeCache();
    serve(() => jsonResponse(MODDEX), () => jsonResponse({}, false));
    expect((await resolveTwitchCommunityBadges({ userId: '1002', login: 'two' })).map((badge) => badge.type)).toEqual(['community:moddex:verified']);
  });

  it('names the source on hover and in the badge list page, and links its homepage', () => {
    const message: UnifiedMessage = {
      platform: 'twitch', id: 'm', senderId: '1', username: 'x', color: '#fff', text: 'hi', emotes: [], timestamp: 1, kind: 'chat',
      badges: [
        { type: 'community:moddex:admin', title: 'moddex admin', url: moddexArt('admin', 4) },
        { type: 'community:satorino:founder', title: 'founder', url: satorinoArt('founder') },
      ],
    };
    const html = partsToHtml(badgeParts(message, []));
    expect(html).toContain('moddex admin');
    expect(html).toMatch(/Satorino\s+founder/);
    expect(badgeListName('api.moddex.tv/v1/chat-badges')).toBe('Moddex');
    expect(badgeListName('satorino.satos.cc/api/badges/v2')).toBe('Satorino');
    expect(BADGE_PROVIDER_HOMEPAGES.moddex).toBe('https://moddex.tv');
    expect(BADGE_PROVIDER_HOMEPAGES.satorino).toBe('https://satorino.satos.cc');
  });
});

describe('Moddex and Satorino in badge layouts', () => {
  it('are their own groups, with kinds in FlossChat layouts only', () => {
    expect(badgeProviderFromType('community:moddex:admin')).toBe('moddex');
    expect(badgeProviderFromType('community:satorino:founder')).toBe('satorino');
    expect(viewerBadgeSlot({ type: 'community:moddex:admin' }, 'flosschat')).toBe('mx');
    expect(viewerBadgeSlot({ type: 'community:satorino:founder' }, 'flosschat')).toBe('sa');
    expect(viewerBadgeSlot({ type: 'community:moddex:admin' })).toBeNull();
    expect(viewerBadgeSlot({ type: 'community:satorino:founder' })).toBeNull();
  });

  it('keeps every layout link made before them exactly as it was', () => {
    const before = MULTICHAT_BADGE_PROVIDERS.filter((provider) => !['moddex', 'satorino', 'polita', 'twir', 'eloward', 'cyex', 'betterino', 'chatterinoplus'].includes(provider));
    const olderStill = before.filter((provider) => provider !== 'pears' && provider !== 'wydios');
    const links = [
      before.map((provider) => (provider === 'ffz' ? '!ffz' : provider)).join(','),
      olderStill.map((provider) => (provider === 'ffz' ? '!ffz' : provider)).join(','),
      ['7tv', ...olderStill.filter((provider) => provider !== '7tv')].join(','),
      `${olderStill.join(',')},!pears`,
      `${olderStill.join(',')},!wydios`,
      `${olderStill.join(',')},wydios`,
      `wydios,${olderStill.join(',')}`,
    ];
    for (const link of links) {
      expect(normalizeBadgeLayout(link)).toBe(link);
      expect(parseBadgeLayout(link).filter((entry) => entry.provider === 'moddex' || entry.provider === 'satorino')).toEqual([
        { provider: 'moddex', visible: true },
        { provider: 'satorino', visible: true },
      ]);
    }
    expect(normalizeBadgeLayout(`${links[2]},!moddex`)).toBe(`${links[2]},!moddex`);
    expect(normalizeBadgeLayout(`${links[2]},satorino,moddex`)).toBe(`${links[2]},satorino,moddex`);
    expect(normalizeBadgeLayout(MULTICHAT_BADGE_PROVIDERS.join(','))).toBe('');
  });
});
