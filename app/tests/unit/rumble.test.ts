/* Rumble with no key or sign-in (connected channels: rumbleConnect.test.ts): a stream's link, its viewer count, its emotes,
 * what its public chat stream says, and the shared reader of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUMBLE_USER_AGENT, rumbleEmotes, RumbleReadError, rumbleWatching, type RumbleEmote } from '@/lib/server/rumbleApi';
import { readRumbleBadgeArt, readRumbleChatEvent } from '@/lib/server/rumbleEvents';
import {
  resetRumbleHubForTests,
  RUMBLE_CHAT_SHORT_MS,
  RUMBLE_EMOTES_CACHE_MS,
  RUMBLE_HUB_LINGER_MS,
  RUMBLE_HUB_MAX_SUBSCRIBERS_PER_READER,
  RUMBLE_OFFLINE_EVERY_MS,
  RUMBLE_RECONNECT_MS,
  rumbleHubReaders,
  rumbleViewers,
  subscribeRumble,
} from '@/lib/server/rumbleHub';
import { buildMultichatQuery, MULTICHAT_WORKSPACE_DEFAULTS } from '@/lib/multichatConfig';
import { isRumblePrivateLink, rumbleChannel, rumbleStream, rumbleTarget } from '@/lib/rumbleStream';
import { SharedSseCapacityError } from '@/lib/server/sharedSseAdmission';
import { buildViewerCounterQuery, parseViewerCounterConfig } from '@/lib/viewerCounterConfig';

const NOW = Date.parse('2026-12-21T20:00:00Z');
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/* ---- A pretend Rumble ---- */

type FakeChat = { videoId: string; closed: boolean; push(event: object): void; end(): void };
/** By video id; missing: no live stream has it. 'error': Rumble doesn't answer. */
let watching: Record<string, unknown>;
/** Emote lists by video id; missing: Rumble answers 404. */
let emoteLists: Record<string, unknown>;
let chats: FakeChat[];
let requests: Array<{ url: string; headers: Record<string, string> }>;

const LIVE = (viewers: number) => ({ data: { num_watching_now: viewers, viewer_count: viewers, livestream_status: 2 } });
const ENDED = { user: { id: null, logged_in: false }, errors: [{ code: '409', message: 'Live stream not found', type: 'generic' }] };

async function fakeRumble(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  requests.push({ url: url.href, headers: { ...(init?.headers as Record<string, string>) } });
  if (url.hostname === 'rumble.com' && url.pathname === '/service.php') {
    const list = emoteLists[url.searchParams.get('chat_id') ?? ''];
    return list === undefined || url.searchParams.get('name') !== 'emote.list' ? new Response('', { status: 404 }) : json(list);
  }
  if (url.hostname === 'wn0.rumble.com') {
    const state = watching[url.searchParams.get('video_id') ?? ''] ?? ENDED;
    return state === 'error' ? new Response('', { status: 503 }) : json(state);
  }
  if (url.hostname === 'web7.rumble.com') {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const chat: FakeChat = {
      videoId: url.pathname.split('/')[4]!,
      closed: false,
      push: (event) => controller.enqueue(new TextEncoder().encode(`event: message\ndata: ${JSON.stringify(event)}\n\n`)),
      end: () => controller.close(),
    };
    const body = new ReadableStream<Uint8Array>({
      start: (c) => { controller = c; },
      cancel: () => { chat.closed = true; },
    });
    init?.signal?.addEventListener('abort', () => {
      chat.closed = true;
      try { controller.error(new Error('aborted')); } catch { /* already over */ }
    });
    chats.push(chat);
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }
  throw new Error(`unexpected request to ${url.href}`);
}

/* ---- What Rumble's chat stream sends ---- */

const USERS = [
  { id: '11', username: 'BigFan', link: '/user/BigFan', color: '#f06a30', badges: ['moderator', 'whale-blue'], 'image.1': 'https://hugh.cdn.rumble.cloud/a.jpg' },
  { id: '12', username: 'Quiet', link: '/user/Quiet', badges: [] },
];
const line = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  id, time: new Date(NOW).toISOString().replace('.000Z', '+00:00'), user_id: '11', text,
  blocks: [{ type: 'text.1', data: { text } }], type: 'regular', ...extra,
});
const event = (type: 'init' | 'messages', messages: unknown[], more: Record<string, unknown> = {}) =>
  ({ type, data: { messages, users: USERS, channels: [], ...more } });

/* ---- Rumble's emote list (rumble.com/service.php?name=emote.list) ---- */

const CDN = 'https://hugh.cdn.rumble.cloud/video/z12';
const EMOTE_LIST = {
  user: { id: null, logged_in: false },
  data: {
    items: [
      {
        id: 925648923, title: 'Gxufy Show Emotes', channel_id: 7891622, max_emotes: 50,
        emotes: [
          { name: 'SIP', is_subs_only: false, position: 0, file: `${CDN}/o/t/f/l/otfl3.baa.png` },
          { name: 'GOLD', is_subs_only: true, position: 1, file: `${CDN}/g/o/l/d/gold.baa.png` },
          { name: 'bad name', is_subs_only: false, position: 2, file: `${CDN}/x.png` },
          { name: 'Elsewhere', is_subs_only: false, position: 3, file: 'https://example.com/e.png' },
          { name: 'Plain', is_subs_only: false, position: 4, file: 'http://hugh.cdn.rumble.cloud/p.png' },
        ],
      },
      {
        id: 1881816, title: 'Rumble Emotes', channel_id: null, max_emotes: 50,
        emotes: [{ name: 'r+catjam', is_subs_only: false, position: 0, file: `${CDN}/c/a/t/j/catjam.baa.gif` }],
      },
    ],
  },
};
const EMOTES: ReadonlyMap<string, RumbleEmote> = new Map([
  [':SIP:', { url: `${CDN}/o/t/f/l/otfl3.baa.png`, subsOnly: false }],
  [':GOLD:', { url: `${CDN}/g/o/l/d/gold.baa.png`, subsOnly: true }],
  [':r+catjam:', { url: `${CDN}/c/a/t/j/catjam.baa.gif`, subsOnly: false }],
]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  watching = {};
  emoteLists = {};
  chats = [];
  requests = [];
  vi.stubGlobal('fetch', vi.fn(fakeRumble));
});

afterEach(() => {
  resetRumbleHubForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Rumble\'s chat stream', () => {
  it('gives each message with its sender\'s name, colour and badges', () => {
    expect(readRumbleChatEvent(event('init', [line('1', 'hello'), line('2', 'shh', { user_id: '12' })], { config: {} }))).toEqual([
      { type: 'chat', id: '1', senderId: '11', username: 'BigFan', color: '#f06a30', text: 'hello', badges: ['moderator', 'whale-blue'], timestamp: NOW },
      { type: 'chat', id: '2', senderId: '12', username: 'Quiet', color: '', text: 'shh', badges: [], timestamp: NOW },
    ]);
  });

  it('shows one sent as a channel under the channel\'s name', () => {
    const channels = [{ id: '77', username: 'FanChannel', link: '/c/FanChannel' }];
    expect(readRumbleChatEvent(event('messages', [line('3', 'hi', { channel_id: 77 })], { channels }))).toMatchObject([
      { type: 'chat', senderId: 'c77', username: 'FanChannel', text: 'hi' },
    ]);
  });

  it('turns rants and gifted subs into their own events, and reads what a moderator removed', () => {
    const rant = line('4', 'gg', { rant: { price_cents: 500, duration: 120, expires_on: '2026-12-21T20:02:00+00:00' } });
    const gift = line('5', '', { gift_purchase_notification: { total_gifts: 5, gift_type: 'rumble', purchased_by: 'Generous' } });
    expect(readRumbleChatEvent(event('messages', [rant, gift]))).toMatchObject([
      { type: 'rant', id: '4', username: 'BigFan', text: 'gg', cents: 500 },
      { type: 'gift', id: '5', username: 'Generous', count: 5 },
    ]);
    expect(readRumbleChatEvent({ type: 'delete_messages', data: { message_ids: ['4', 9] } }, NOW)).toEqual([
      { type: 'delete', id: '4', timestamp: NOW },
      { type: 'delete', id: '9', timestamp: NOW },
    ]);
    expect(readRumbleChatEvent({ type: 'delete_non_rant_messages', data: { message_ids: ['1'] } })).toMatchObject([{ type: 'delete', id: '1' }]);
  });

  it('gives each badge the picture and label the channel\'s chat sets, from Rumble\'s hosts only', () => {
    const config = {
      badges: {
        recurring_subscription: { icons: { 48: '/i/badges/locals_48.png', 96: '/i/badges/locals_96.png' }, label: { en: 'Sub' } },
        moderator: { icons: { 48: '/i/badges/moderator_48.png' }, label: { en: 'Moderator' } },
        'whale-blue': { icons: { 48: 'https://hugh.cdn.rumble.cloud/badges/whale.png' }, label: { en: 'Supporter++' } },
        elsewhere: { icons: { 48: 'https://example.com/x.png' }, label: { en: 'X' } },
        'bad name!': { icons: { 48: '/i/badges/x.png' } },
      },
    };
    const art = readRumbleBadgeArt(event('init', [], { config }));
    expect([...art!]).toEqual([
      ['recurring_subscription', { url: 'https://rumble.com/i/badges/locals_96.png', title: 'Sub' }],
      ['moderator', { url: 'https://rumble.com/i/badges/moderator_48.png', title: 'Moderator' }],
      ['whale-blue', { url: 'https://hugh.cdn.rumble.cloud/badges/whale.png', title: 'Supporter++' }],
    ]);
    expect(readRumbleBadgeArt(event('messages', []))).toBeNull();

    const subscriber = { id: '14', username: 'Subbed', badges: ['recurring_subscription', 'verified'] };
    /* An init brings its own; later messages use what it set. */
    expect(readRumbleChatEvent(event('init', [line('1', 'hi', { user_id: '14' })], { users: [subscriber], config }))).toMatchObject([
      { id: '1', badges: ['recurring_subscription', 'verified'], badgeArt: [{ name: 'recurring_subscription', url: 'https://rumble.com/i/badges/locals_96.png', title: 'Sub' }] },
    ]);
    expect(readRumbleChatEvent(event('messages', [line('2', 'yo')]), NOW, undefined, art!)).toMatchObject([
      { id: '2', badgeArt: [{ name: 'moderator', title: 'Moderator' }, { name: 'whale-blue', title: 'Supporter++' }] },
    ]);
    expect(readRumbleChatEvent(event('messages', [line('3', 'plain', { user_id: '12' })]), NOW, undefined, art!)[0]).not.toHaveProperty('badgeArt');
  });

  it('sends the emotes a message uses with their pictures, as Rumble draws them', () => {
    const subscriber = { id: '14', username: 'Subbed', badges: ['recurring_subscription'] };
    const users = [...USERS, subscriber];
    const messages = [
      line('10', ':r+catjam: :SIP::SIP: :sip: :nope: :GOLD:'),
      line('11', 'gold for me :GOLD:', { user_id: '14' }),
      line('12', 'no emotes here'),
    ];
    expect(readRumbleChatEvent(event('messages', messages, { users }), NOW, EMOTES)).toMatchObject([
      /* Each code once; one not on the list, or in another case, stays text; a
         subscribers-only one is drawn only for a subscriber. */
      { id: '10', emotes: [{ code: ':r+catjam:', url: `${CDN}/c/a/t/j/catjam.baa.gif` }, { code: ':SIP:', url: `${CDN}/o/t/f/l/otfl3.baa.png` }] },
      { id: '11', emotes: [{ code: ':GOLD:', url: `${CDN}/g/o/l/d/gold.baa.png` }] },
      { id: '12' },
    ]);
    expect(readRumbleChatEvent(event('messages', [messages[2]!]), NOW, EMOTES)[0]).not.toHaveProperty('emotes');
    /* With no list read, nothing changes. */
    expect(readRumbleChatEvent(event('messages', [messages[0]!]))[0]).not.toHaveProperty('emotes');
  });

  it('skips what it can\'t show', () => {
    expect(readRumbleChatEvent({ type: 'pin_message', data: { message: line('6', 'pinned') } })).toEqual([]);
    expect(readRumbleChatEvent(event('messages', [line('', 'no id'), line('7', '  '), line('8', 'who?', { user_id: '99' })]))).toEqual([]);
    expect(readRumbleChatEvent(null)).toEqual([]);
    expect(readRumbleChatEvent(event('messages', [line('9', 'x', { user_id: '13' })], { users: [{ id: '13', username: 'Odd', color: 'red; x' }] })))
      .toMatchObject([{ color: '' }]);
  });
});

describe('a stream\'s link', () => {
  it('is the chat in its own window, the player\'s embed link, or the number itself', () => {
    for (const link of [
      'https://rumble.com/chat/popup/453746222', 'rumble.com/chat/popup/453746222/', 'http://www.rumble.com/chat/popup/453746222?x=1#y',
      'https://rumble.com/embed/v7i5ctq/', 'https://rumble.com/embed/v7i5ctq/?pub=4', 'https://rumble.com/embed/u4.v7i5ctq/', ' 453746222 ',
    ]) expect(rumbleStream(link), link).toEqual({ id: '453746222', sure: true });
    /* An old stream that never ends, whose page is numbered differently. */
    expect(rumbleTarget('https://rumble.com/embed/v33aw1a/')).toBe('186945454');
  });

  it('is a guess from the stream\'s page', () => {
    expect(rumbleStream('https://rumble.com/v7kbpr8-here-comes-the-storm.html?e9s=src')).toEqual({ id: '453746222', sure: false });
    expect(rumbleStream('rumble.com/v7eh2s2-alex-jones-live-8-21-26.html')).toEqual({ id: '443918684', sure: false });
  });

  it('is not a channel, whose name or page link is read as its name', () => {
    for (const typed of ['GxufyShow', '@GxufyShow', ' GxufyShow ', 'https://rumble.com/c/GxufyShow', 'rumble.com/user/GxufyShow/live?x=1']) {
      expect(rumbleStream(typed), typed).toBeNull();
      expect(rumbleChannel(typed), typed).toBe('GxufyShow');
      expect(rumbleTarget(typed), typed).toBe('GxufyShow');
    }
    expect(rumbleTarget('c-123')).toBe('c-123');
  });

  it('is never a streamer\'s private link', () => {
    for (const link of ['https://rumble.com/-livestream-api/get-data?key=abcdefgh1234', 'rumble.com/-livestream-api/get-data?key=abcdefgh1234']) {
      expect(isRumblePrivateLink(link)).toBe(true);
      expect(rumbleTarget(link)).toBe('');
    }
    expect(isRumblePrivateLink('https://rumble.com/chat/popup/453746222')).toBe(false);
  });

  it('is nothing else', () => {
    for (const other of [
      '', '  ', 'g', 'two words', 'Gxufy.Show', 'x'.repeat(51), '0', '0123', '1234567890123456', 'https://rumble.com', 'https://rumble.com/c/',
      'https://rumble.com/videos', 'https://rumble.com/chat/popup/', 'https://rumble.com/chat/popup/12x', 'https://rumble.com/v1-too-old.html',
      'https://example.com/chat/popup/453746222', 'https://rumble.com.example.com/chat/popup/453746222', 'https://rumble.com/embed/', null, undefined, 453746222,
    ]) expect(rumbleTarget(other), String(other)).toBe('');
  });

  it('gives the overlay and counter links the stream\'s number, or the channel\'s name', () => {
    const channels = { kick: '', twitch: '', youtube: '', tiktok: '', rumble: 'https://rumble.com/chat/popup/453746222' };
    const chat = new URLSearchParams(buildMultichatQuery(channels, MULTICHAT_WORKSPACE_DEFAULTS));
    expect(chat.get('rumble')).toBe('453746222');
    expect(chat.has('kick')).toBe(false);
    expect(new URLSearchParams(buildViewerCounterQuery(channels, {})).get('rumble')).toBe('453746222');
    expect(parseViewerCounterConfig({ rumble: '453746222' }).channels).toEqual({ rumble: '453746222' });

    expect(new URLSearchParams(buildMultichatQuery({ ...channels, rumble: 'GxufyShow' }, MULTICHAT_WORKSPACE_DEFAULTS)).get('rumble')).toBe('GxufyShow');
    expect(new URLSearchParams(buildViewerCounterQuery({ rumble: 'GxufyShow' }, {})).get('rumble')).toBe('GxufyShow');
    expect(parseViewerCounterConfig({ rumble: 'GxufyShow' }).channels).toEqual({ rumble: 'GxufyShow' });
  });
});

describe('what Rumble says about a stream', () => {
  it('reads a stream\'s emotes, the channel\'s and Rumble\'s, keeping only pictures on Rumble\'s hosts', async () => {
    emoteLists['555'] = EMOTE_LIST;
    expect(await rumbleEmotes('555')).toEqual(EMOTES);
    expect(requests.at(-1)!.url).toBe('https://rumble.com/service.php?name=emote.list&chat_id=555');
    expect(requests.at(-1)!.headers['User-Agent']).toBe(RUMBLE_USER_AGENT);
    expect(Object.keys(requests.at(-1)!.headers).map((name) => name.toLowerCase())).not.toContain('cookie');
    emoteLists['556'] = { user: {}, errors: [{ message: 'nope' }] };
    expect(await rumbleEmotes('556')).toEqual(new Map());
    await expect(rumbleEmotes('557')).rejects.toBeInstanceOf(RumbleReadError);
  });

  it('knows live from upcoming and ended, with the viewer count only while live', async () => {
    watching['1'] = LIVE(6720);
    watching['2'] = { data: { num_watching_now: 4, livestream_status: 1 } };
    expect(await rumbleWatching('1')).toEqual({ live: true, upcoming: false, viewers: 6720 });
    expect(await rumbleWatching('2')).toEqual({ live: false, upcoming: true, viewers: null });
    expect(await rumbleWatching('3')).toEqual({ live: false, upcoming: false, viewers: null });
    /* Any other error is no answer: a live chat must not close for it. */
    watching['4'] = { errors: [{ code: '500', message: 'Something went wrong' }] };
    await expect(rumbleWatching('4')).rejects.toBeInstanceOf(RumbleReadError);
  });

  it('gives up on an answer that starts and never ends', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"data":'));
        init.signal!.addEventListener('abort', () => controller.error(new Error('aborted')));
      },
    }))));
    const asked = expect(rumbleWatching('1')).rejects.toBeInstanceOf(RumbleReadError);
    await vi.advanceTimersByTimeAsync(60_000);
    await asked;
  });
});

describe('the shared reader', () => {
  const listen = (stream = '555') => {
    const got: Array<Record<string, unknown>> = [];
    return { got, stop: subscribeRumble(stream, (data) => got.push(data)) };
  };
  const live = (id = '555', viewers = 42) => {
    watching[id] = LIVE(viewers);
  };
  const said = (got: Array<Record<string, unknown>>) => got.map((data) => data.text ?? data.status ?? data.type);

  it('keeps one Rumble chat open for every overlay of a stream', async () => {
    live();
    const first = listen();
    const second = listen('https://rumble.com/chat/popup/555');
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    chats[0]!.push(event('init', [line('1', 'one')]));
    await vi.waitFor(() => expect(said(first.got)).toEqual(['connecting', 'connected', 'one']));
    expect(second.got).toEqual(first.got);
    expect(rumbleHubReaders()).toEqual([{ target: '555', subscribers: 2 }]);

    /* Each message once, however often Rumble repeats it. */
    chats[0]!.push(event('messages', [line('1', 'one'), line('2', 'two')]));
    await vi.waitFor(() => expect(said(first.got)).toEqual(['connecting', 'connected', 'one', 'two']));

    /* The counter reads the same lookups. */
    expect(await rumbleViewers('555')).toEqual({ live: true, viewers: 42 });
    expect(requests.filter((request) => request.url.startsWith('https://wn0.'))).toHaveLength(1);
    /* Its normal pages are for people: only the chat's own addresses are asked, as FlossChat, with no cookie or key. */
    for (const { url, headers } of requests) {
      expect(url).toMatch(/^https:\/\/(?:wn0\.rumble\.com\/service\.php|web7\.rumble\.com\/chat\/api\/|rumble\.com\/service\.php)/);
      expect(headers['User-Agent']).toBe(RUMBLE_USER_AGENT);
      expect(Object.keys(headers).map((name) => name.toLowerCase())).not.toContain('cookie');
    }

    /* One that joins later gets what is on screen, without what a moderator removed. */
    chats[0]!.push({ type: 'delete_messages', data: { message_ids: ['1'] } });
    await vi.waitFor(() => expect(first.got.at(-1)).toMatchObject({ type: 'delete', id: '1' }));
    const late = listen();
    expect(said(late.got)).toEqual(['connected', 'two']);

    first.stop();
    second.stop();
    late.stop();
    expect(chats[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(RUMBLE_HUB_LINGER_MS + 100);
    expect(chats[0]!.closed).toBe(true);
    expect(rumbleHubReaders()).toEqual([]);
  });

  it('reads the stream\'s emotes before its chat, once for every overlay, and again after ten minutes', async () => {
    live();
    emoteLists['555'] = EMOTE_LIST;
    const first = listen();
    const second = listen();
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    const lists = () => requests.filter((request) => request.url.includes('emote.list'));
    expect(lists()).toHaveLength(1);
    /* The last 50 that come on opening have theirs already. */
    chats[0]!.push(event('init', [line('1', 'hi :r+catjam:')]));
    await vi.waitFor(() => expect(first.got.at(-1)).toMatchObject({ id: '1', emotes: [{ code: ':r+catjam:' }] }));
    expect(second.got.at(-1)).toEqual(first.got.at(-1));

    /* A streamer adds one mid-stream. */
    emoteLists['555'] = {
      data: { items: [...EMOTE_LIST.data.items, { emotes: [{ name: 'NEW', is_subs_only: false, file: `${CDN}/n/e/w.png` }] }] },
    };
    chats[0]!.push(event('messages', [line('2', ':NEW:')]));
    await vi.waitFor(() => expect(first.got.at(-1)).toMatchObject({ id: '2' }));
    expect(first.got.at(-1)).not.toHaveProperty('emotes');
    /* Ten minutes of chat later (one message a minute keeps it from looking stalled). */
    for (let minute = 0; minute <= RUMBLE_EMOTES_CACHE_MS / 60_000; minute += 1) {
      chats[0]!.push(event('messages', []));
      await vi.advanceTimersByTimeAsync(60_000);
    }
    await vi.waitFor(() => expect(lists()).toHaveLength(2));
    chats[0]!.push(event('messages', [line('3', ':NEW:')]));
    await vi.waitFor(() => expect(first.got.at(-1)).toMatchObject({ id: '3', emotes: [{ code: ':NEW:', url: `${CDN}/n/e/w.png` }] }));
    expect(chats).toHaveLength(1);
  });

  it('keeps the badge pictures the chat sent on opening for the messages after', async () => {
    live();
    const { got } = listen();
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    const config = { badges: { moderator: { icons: { 48: '/i/badges/moderator_48.png' }, label: { en: 'Mod' } } } };
    chats[0]!.push(event('init', [], { config }));
    chats[0]!.push(event('messages', [line('1', 'later')]));
    await vi.waitFor(() => expect(got.at(-1)).toMatchObject({ id: '1', badgeArt: [{ name: 'moderator', title: 'Mod' }] }));
  });

  it('opens the chat even when Rumble doesn\'t answer for its emotes', async () => {
    live();
    const { got } = listen();
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    chats[0]!.push(event('init', [line('1', 'hi :r+catjam:')]));
    await vi.waitFor(() => expect(got.at(-1)).toMatchObject({ id: '1', text: 'hi :r+catjam:' }));
    expect(got.at(-1)).not.toHaveProperty('emotes');
  });

  it('opens the chat again when it drops, without repeating its last 50', async () => {
    live();
    const { got } = listen();
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    chats[0]!.push(event('init', [line('1', 'one'), line('2', 'two')]));
    await vi.waitFor(() => expect(said(got)).toContain('two'));
    await vi.advanceTimersByTimeAsync(RUMBLE_CHAT_SHORT_MS);
    chats[0]!.end();
    await vi.advanceTimersByTimeAsync(RUMBLE_RECONNECT_MS + 100);
    await vi.waitFor(() => expect(chats).toHaveLength(2));
    chats[1]!.push(event('init', [line('1', 'one'), line('2', 'two'), line('3', 'three')]));
    await vi.waitFor(() => expect(said(got)).toEqual(['connecting', 'connected', 'one', 'two', 'three']));
  });

  it('asks less and less often for a chat that closes right after it opens', async () => {
    live();
    listen();
    for (let second = 0, ended = 0; second < 120; second += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (; ended < chats.length; ended += 1) {
        chats[ended]!.push(event('init', []));
        chats[ended]!.end();
      }
    }
    expect(chats.length).toBeGreaterThan(3);
    expect(chats.length).toBeLessThan(9);
  });

  it('while not live, opens no chat and looks again every two minutes', async () => {
    const { got } = listen('777');
    await vi.waitFor(() => expect(got).toHaveLength(2));
    expect(got[1]).toEqual({ type: 'status', status: 'offline', detail: 'This Rumble stream is not live' });
    expect(chats).toHaveLength(0);
    expect(await rumbleViewers('777')).toEqual({ live: false, viewers: null });

    watching['777'] = LIVE(5);
    await vi.advanceTimersByTimeAsync(RUMBLE_OFFLINE_EVERY_MS - 1_000);
    expect(chats).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    await vi.waitFor(() => expect(chats.map((chat) => chat.videoId)).toEqual(['777']));
    expect(got.at(-1)).toEqual({ type: 'status', status: 'connecting' });
  });

  it('waits in the chat of a stream that hasn\'t started, and leaves one that ended', async () => {
    watching['888'] = { data: { num_watching_now: 4, livestream_status: 1 } };
    const { got } = listen('888');
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    expect(got.at(-1)).toEqual({ type: 'status', status: 'offline', detail: 'Not live on Rumble yet' });
    chats[0]!.push(event('init', [line('1', 'early')]));
    await vi.waitFor(() => expect(said(got)).toEqual(['connecting', 'offline', 'early']));

    delete watching['888'];
    chats[0]!.end();
    await vi.advanceTimersByTimeAsync(RUMBLE_OFFLINE_EVERY_MS);
    expect(got.at(-1)).toEqual({ type: 'status', status: 'offline', detail: 'This Rumble stream is not live' });
    const opened = chats.length;
    await vi.advanceTimersByTimeAsync(RUMBLE_OFFLINE_EVERY_MS * 3);
    expect(chats).toHaveLength(opened);
  });

  it('one missed answer is no notice; the next good one carries on', async () => {
    watching['555'] = 'error';
    const { got } = listen();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(said(got)).toEqual(['connecting']);
    await vi.advanceTimersByTimeAsync(2 * RUMBLE_RECONNECT_MS + 100);
    await vi.waitFor(() => expect(got.at(-1)).toMatchObject({ status: 'error', detail: 'Rumble connection failed' }));
    live();
    await vi.advanceTimersByTimeAsync(4 * RUMBLE_RECONNECT_MS + 100);
    await vi.waitFor(() => expect(chats).toHaveLength(1));
    expect(got.at(-1)).toMatchObject({ status: 'connecting' });
  });

  it('refuses more overlays than it can serve, and what is no channel or stream', () => {
    live();
    for (let i = 0; i < RUMBLE_HUB_MAX_SUBSCRIBERS_PER_READER; i += 1) listen();
    expect(() => listen()).toThrow(SharedSseCapacityError);
    expect(() => listen('two words')).toThrow('invalid Rumble channel');
  });
});
