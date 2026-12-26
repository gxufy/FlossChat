/* The paint a chatter picked on FlossChat's /badges, in the overlay: reading
 * it with the badge layouts, which paint wins (a channel command, then the
 * pick, then the default), and the name as drawn: the 7TV paint they wear,
 * JilTV's, or none. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetCommunityBadgeCache,
  flosschatBadgeLayoutFor,
  flosschatBadgePickFor,
  flosschatPaintFor,
  parseFlossChatLayouts,
  parseFlossChatLooks,
} from '@/lib/communityBadges';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import type { MessageCosmetics } from '@/lib/messageCosmetics';
import { shownBadgeSourceFor, shownPaintSourceFor } from '@/lib/paintChoice';
import { flosschatBadgeLayoutFrom } from '@/lib/viewerBadgeLayout';
import { partsToHtml } from '@/lib/render/elementTree';
import { previewHoverIndex } from '@/lib/badgeHomepages';
import type { UnifiedMessage } from '@/lib/types';

const ANSWER = {
  users: {
    '42': { o: ['7'], h: [], p: { s: '7tv' } },
    '43': { o: [], h: [], p: { s: 'none' } },
    '44': { o: [], h: [], p: { s: 'jiltv' } },
    '45': { o: [], h: [], b: { s: 'jiltv' } },
    '46': { o: [], h: [], p: { s: 'rainbow' }, b: { s: 'rainbow' } },
    nope: { o: ['7'], h: [], p: { s: 'none' } },
  },
};

describe('reading the picks', () => {
  it('reads each pick and keeps the layouts as before', () => {
    const looks = parseFlossChatLooks(ANSWER);
    expect(looks.paints.get('42')).toEqual({ source: '7tv' });
    expect(looks.paints.get('43')).toEqual({ source: 'none' });
    expect(looks.paints.get('44')).toEqual({ source: 'jiltv' });
    expect(looks.paints.has('46')).toBe(false);
    expect(looks.paints.has('nope')).toBe(false);
    expect([...looks.layouts.keys()]).toEqual(['42']);
    expect([...looks.badges]).toEqual([['45', { source: 'jiltv' }]]);
    expect([...parseFlossChatLayouts(ANSWER).keys()]).toEqual(['42']);
    /* An older answer without picks still reads. */
    expect(parseFlossChatLooks({ users: { '42': { o: ['7'], h: [] } } }).paints.size).toBe(0);
    expect(() => parseFlossChatLooks({})).toThrow();
  });
});

describe('the overlay asks once for layouts and picks', () => {
  let requests: string[] = [];
  beforeEach(() => {
    __resetCommunityBadgeCache();
    requests = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url.startsWith('/api/twitch/flosschat-layouts')) {
        return new Response(JSON.stringify(ANSWER), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/twitch/gxufy-badges-version') return new Response('{"v":"v1","live":true}', { status: 200 });
      return new Response('{}', { status: 404 });
    }));
  });
  afterEach(() => {
    __resetCommunityBadgeCache();
    vi.unstubAllGlobals();
  });

  it('serves both from one request', async () => {
    expect(await flosschatPaintFor('42')).toEqual({ source: '7tv' });
    expect(await flosschatBadgeLayoutFor('42')).toMatchObject({ order: ['7'] });
    expect(await flosschatPaintFor('999')).toBeNull();
    expect(await flosschatPaintFor('x')).toBeNull();
    expect(await flosschatBadgePickFor('45')).toEqual({ source: 'jiltv' });
    expect(await flosschatBadgePickFor('42')).toBeNull();
    expect(requests.filter((url) => url.startsWith('/api/twitch/flosschat-layouts'))).toHaveLength(1);
  });
});

describe('which paint shows', () => {
  it('a channel command first, then the pick, then the default', () => {
    const both = (command?: '7tv' | 'jiltv', pick?: Parameters<typeof shownPaintSourceFor>[2]) =>
      shownPaintSourceFor({ '7tv': true, jiltv: true }, command, pick);
    expect(both()).toBe('7tv');
    expect(both(undefined, { source: 'jiltv' })).toBe('jiltv');
    expect(both(undefined, { source: 'none' })).toBeNull();
    expect(both('7tv', { source: 'jiltv' })).toBe('7tv');
    expect(both('jiltv', { source: 'none' })).toBe('jiltv');
    /* A source they don't wear falls back to the other. */
    expect(shownPaintSourceFor({ '7tv': true }, undefined, { source: 'jiltv' })).toBe('7tv');
    expect(shownPaintSourceFor({ jiltv: true }, undefined, { source: '7tv' })).toBe('jiltv');
    expect(shownPaintSourceFor({}, undefined, { source: '7tv' })).toBeNull();
  });
});

describe('the drawn name', () => {
  const WORN = {
    id: 'worn',
    name: 'TwitchCon',
    func: 'LINEAR_GRADIENT',
    angle: 0,
    repeat: false,
    shadows: [],
    stops: [{ color: 0x9146ffff, at: 0 }, { color: 0x00e5ffff, at: 1 }],
  };
  const JILTV = {
    id: 'j1',
    name: 'Molten Gold',
    texture: 'https://cdn.jiltv.app/paints/gold.webp',
    fallback: '#e7be6cff',
    shadows: [],
  };
  const message = (extra: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
    platform: 'twitch', id: 'm1', senderId: '42', username: 'Gxufy', color: '#ffffff', badges: [],
    text: 'hey', emotes: [], timestamp: 1, kind: 'chat', ...extra,
  });
  const cfg = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, showCommunityBadges: true, paintShadows: true, jiltvCosmeticsEnabled: true };
  const wearing = { ...NO_COSMETICS, paints: [WORN], entitlements: { 'twitch:42': { paint: 'worn' } } };
  const draw = (um: UnifiedMessage, cosmetics: MessageCosmetics = wearing, sources?: Map<string, '7tv' | 'jiltv'>) =>
    buildParsedMessage(um, cfg, { ...cosmetics, ...(sources ? { paintSources: sources } : {}) }, { enabled: false, colors: new Map() }, 1).identity.background;

  it('7TV draws the 7TV paint they wear, and nothing when they wear none', () => {
    expect(draw(message())).toContain('rgba(145, 70, 255');
    expect(draw(message({ flosschatPaint: { source: '7tv' } }))).toContain('rgba(145, 70, 255');
    expect(draw(message({ flosschatPaint: { source: '7tv' } }), NO_COSMETICS)).toBe('');
  });

  it('none shows no paint; JilTV shows JilTV’s; a channel command still wins', () => {
    expect(draw(message({ flosschatPaint: { source: 'none' } }))).toBe('');
    const jil = message({ jiltvPaint: JILTV, flosschatPaint: { source: 'jiltv' } });
    expect(draw(jil)).toContain('cdn.jiltv.app/paints/gold.webp');
    expect(draw(jil, wearing, new Map([['twitch:42', '7tv']]))).toContain('rgba(145, 70, 255');
    expect(draw(message({ flosschatPaint: { source: 'none' } }), wearing, new Map([['twitch:42', '7tv']]))).toContain('rgba(145, 70, 255');
  });

  it('only for Twitch chatters', () => {
    const kick = message({ platform: 'kick', flosschatPaint: { source: 'none' } });
    const kickWearing = { ...NO_COSMETICS, paints: [WORN], entitlements: { 'kick:42': { paint: 'worn' } } };
    expect(draw(kick, kickWearing)).toContain('rgba(145, 70, 255');
  });

  it('the preview’s hover hint names the paint drawn', () => {
    expect(previewHoverIndex([message({ flosschatPaint: { source: '7tv' } })], wearing).paints.get('gxufy')?.name).toBe('TwitchCon paint');
    expect(previewHoverIndex([message({ flosschatPaint: { source: 'none' } })], wearing).paints.has('gxufy')).toBe(false);
  });
});

describe('the Twitch connector', () => {
  async function connectorUpdate(search: string): Promise<UnifiedMessage | undefined> {
    vi.resetModules();
    window.history.replaceState(null, '', `/multichat${search}`);
    const sockets: { onmessage: ((event: { data: string }) => void) | null; onopen: (() => void) | null }[] = [];
    class FakeSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { sockets.push(this); }
      send() {}
      close() {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/twitch/flosschat-layouts')) {
        return new Response(JSON.stringify({ users: { '99': { o: [], h: ['tv'], p: { s: 'none' } } } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
    const { createTwitchConnector } = await import('@/lib/connectors/twitch');
    const updates: UnifiedMessage[] = [];
    const connector = createTwitchConnector({
      channel: 'streamer',
      onMessage: () => undefined,
      onMessageUpdate: (message: UnifiedMessage) => { updates.push(message); },
      onDelete: () => undefined,
      onStatus: () => undefined,
    } as never);
    connector.start();
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = sockets[0]!;
    socket.onopen?.();
    socket.onmessage?.({ data: '@room-id=1 :tmi.twitch.tv ROOMSTATE #streamer\r\n' });
    socket.onmessage?.({ data: '@badges=;display-name=Viewer;id=m1;user-id=99 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #streamer :hi\r\n' });
    try {
      await vi.waitFor(() => expect(updates.some((update) => update.flosschatPaint)).toBe(true), { timeout: 4000 });
    } finally {
      connector.stop();
      vi.unstubAllGlobals();
      window.history.replaceState(null, '', '/');
    }
    return updates.find((update) => update.flosschatPaint);
  }

  it('puts the chatter’s pick on their message', async () => {
    const update = await connectorUpdate('');
    expect(update?.flosschatPaint).toEqual({ source: 'none' });
  });

  it('also when the overlay hides community badges (the pick is about the name)', async () => {
    const update = await connectorUpdate('?showCommunityBadges=false');
    expect(update?.flosschatPaint?.source).toBe('none');
    expect(update?.badges.some((badge) => badge.type.startsWith('community:'))).toBe(false);
  });

  it('also when Twitch lines show no badges or only subscriber badges, with no community lookups', async () => {
    /* The full lookup also brings the chatter's badge layout; the paint-only one does not. */
    expect((await connectorUpdate(''))?.viewerBadgeLayout).toBeDefined();
    for (const query of ['?twitchBadges=subs', '?twitchBadges=none']) {
      const update = await connectorUpdate(query);
      expect(update?.flosschatPaint?.source, query).toBe('none');
      expect(update?.viewerBadgeLayout, query).toBeUndefined();
    }
  });
});

describe('which badge shows: 7TV\u2019s or JilTV\u2019s', () => {
  const JILTV_BADGE = { type: 'community:jiltv:01M9V4RP5TFFGB7ZA2YAY1ZVGH', url: 'https://cdn.jiltv.app/badges/abcdef0123456789-128.webp', title: 'JilTV Doppler' };
  const STAR = 'https://cdn.7tv.app/star.png';
  const message = (extra: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
    platform: 'twitch', id: 'm1', senderId: '42', username: 'Gxufy', color: '#ffffff', badges: [JILTV_BADGE],
    text: 'hey', emotes: [], timestamp: 1, kind: 'chat', ...extra,
  });
  const cfg = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, showCommunityBadges: true, paintShadows: true, jiltvCosmeticsEnabled: true };
  const wearing: MessageCosmetics = { ...NO_COSMETICS, badges: [{ id: 'star', image: STAR }] as MessageCosmetics['badges'], entitlements: { 'twitch:42': { badge: 'star' } } };
  const shown = (um: UnifiedMessage, cosmetics: MessageCosmetics = wearing, extra: Record<string, unknown> = {}) => {
    const html = partsToHtml(buildParsedMessage(um, { ...cfg, ...extra }, cosmetics, { enabled: false, colors: new Map() }, 1).identity.badges);
    return [html.includes(STAR) && '7tv', html.includes('cdn.jiltv.app/badges/') && 'jiltv'].filter(Boolean);
  };

  it('follows the paint rule: their pick, else 7TV\u2019s; a source they don\u2019t wear falls back', () => {
    expect(shownBadgeSourceFor(true, true, null)).toBe('7tv');
    expect(shownBadgeSourceFor(true, true, { source: 'jiltv' })).toBe('jiltv');
    expect(shownBadgeSourceFor(true, true, { source: 'none' })).toBeNull();
    expect(shownBadgeSourceFor(false, true, { source: '7tv' })).toBe('jiltv');
    expect(shownBadgeSourceFor(true, false, { source: 'jiltv' })).toBe('7tv');
  });

  it('draws one of the two, by their pick', () => {
    expect(shown(message())).toEqual(['7tv']);
    expect(shown(message(), NO_COSMETICS)).toEqual(['jiltv']);
    expect(shown(message({ flosschatBadge: { source: 'jiltv' } }))).toEqual(['jiltv']);
    expect(shown(message({ flosschatBadge: { source: '7tv' } }), NO_COSMETICS)).toEqual(['jiltv']);
    expect(shown(message({ flosschatBadge: { source: 'none' } }))).toEqual([]);
    expect(shown(message({ flosschatBadge: { source: 'none' } }), NO_COSMETICS)).toEqual([]);
  });

  it('picks among what the streamer and the chatter still show', () => {
    /* The streamer hides 7TV badges, or JilTV cosmetics are off. */
    expect(shown(message(), wearing, { badgeLayout: '!7tv' })).toEqual(['jiltv']);
    expect(shown(message({ flosschatBadge: { source: 'jiltv' } }), wearing, { jiltvCosmeticsEnabled: false })).toEqual(['7tv']);
    /* The chatter hid one of them in Badge order & visibility. */
    const hiding = (kind: string, pick?: '7tv' | 'jiltv') => message({
      viewerBadgeLayout: flosschatBadgeLayoutFrom([], [kind])!,
      ...(pick ? { flosschatBadge: { source: pick } } : {}),
    });
    expect(shown(hiding('7'))).toEqual(['jiltv']);
    expect(shown(hiding('jt', 'jiltv'))).toEqual(['7tv']);
  });

  it('leaves other platforms\u2019 lines alone', () => {
    const kick = message({ platform: 'kick', badges: [], flosschatBadge: { source: 'none' } });
    expect(shown(kick, { ...wearing, entitlements: { 'kick:42': { badge: 'star' } } })).toEqual(['7tv']);
  });
});
