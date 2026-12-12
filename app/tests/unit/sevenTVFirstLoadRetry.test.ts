/* 7TV failing to answer as an overlay starts: the overlay keeps the list it
 * kept from the last full load, asks 7TV again (5 s, 15 s, 30 s, …) and, once
 * 7TV answers, shows the channel's emotes and follows its emote set. A 404
 * (no 7TV account) is an answer and is not asked again.
 * Real runtime and connectors; only the network is faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedMessage } from '@/lib/kick';
import { loadSevenTVChannelEmotes } from '@/lib/kick';
import { clearDrawn, drawParts } from '../fixtures/drawParts';

afterEach(clearDrawn);

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 0;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener() {}
  removeEventListener() {}
  close() {
    this.closed = true;
  }
}

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send() {}
  close() {}
  line(text: string) {
    this.onmessage?.({ data: `${text}\r\n` });
  }
}

const SET = '01JARCBBR212K4T1G3B86KZ7JV';
const EMOTE = '01GB2S4GQ80002X1ZQYDVSDS8W';
const emoteImage = `https://cdn.7tv.app/emote/${EMOTE}/4x.webp`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sevenTVUser = (platform: string, id: string) => ({
  id,
  platform: platform.toUpperCase(),
  emote_set_id: SET,
  user: { id: '01FAKEUSER0000000000000000' },
  emote_set: {
    id: SET,
    emotes: [{
      id: EMOTE,
      name: 'catJam',
      flags: 0,
      data: {
        id: EMOTE,
        flags: 0,
        host: { url: `//cdn.7tv.app/emote/${EMOTE}`, files: [{ name: '4x.webp', format: 'WEBP', width: 112, height: 112 }] },
      },
    }],
  },
});

/** 7TV's answer for a channel: 'down' (503), 'missing' (404) or the set. */
let sevenTV: 'down' | 'missing' | 'up';
let fetchMock: ReturnType<typeof vi.fn>;
const channelAsks = (platform: string) =>
  fetchMock.mock.calls.filter(([input]) => String(input).startsWith(`https://7tv.io/v3/users/${platform}/`)).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeSocket.all = [];
  FakeEventSource.all = [];
  window.localStorage.clear();
  sevenTV = 'down';
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('WebSocket', FakeSocket);
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const user = url.match(/^https:\/\/7tv\.io\/v3\/users\/(twitch|kick|google)\/(\d+)$/);
    if (user) {
      if (sevenTV === 'down') return json({}, 503);
      if (sevenTV === 'missing') return json({ error: 'not found' }, 404);
      return json(sevenTVUser(user[1], user[2]));
    }
    if (url === 'https://7tv.io/v3/emote-sets/global') return sevenTV === 'down' ? json({}, 503) : json({ id: 'global', emotes: [] });
    if (url.startsWith('/api/twitch/emote-resources?channelId=')) return json({});
    if (url === 'https://kick.com/api/v2/channels/streamer') {
      return json({ id: 77, user_id: 88, slug: 'streamer', chatroom: { id: 99 }, user: { id: 88, username: 'streamer' }, subscriber_badges: [] });
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function twitchOverlay(query: Record<string, string> = {}) {
  const { startMultichatRuntime } = await import('@/lib/multichatRuntime');
  let shown: ParsedMessage[] = [];
  const stop = startMultichatRuntime(
    { twitch: 'streamer', animation: 'none', ...query },
    {
      onConfig: () => undefined,
      onLoaderPhase: () => undefined,
      onMessages: (messages) => { shown = messages; },
      onFadingIds: () => undefined,
      onSharedChat: () => undefined,
      onError: () => undefined,
    },
  )!;
  await vi.advanceTimersByTimeAsync(50);
  const socket = FakeSocket.all.filter((s) => s.url.includes('twitch')).at(-1)!;
  socket.onopen?.();
  socket.line('@room-id=1234 :tmi.twitch.tv ROOMSTATE #streamer');
  await vi.advanceTimersByTimeAsync(500);
  let n = 0;
  /** Sends a chat line saying catJam; gives the emote images it was drawn with. */
  const say = async () => {
    n += 1;
    socket.line(`@badges=;display-name=Viewer;id=m${n};user-id=99 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #streamer :catJam`);
    await vi.advanceTimersByTimeAsync(2_000);
    const message = shown.find((row) => row.id.includes(`m${n}`))!;
    const { container } = drawParts(message.message);
    return [...container.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '');
  };
  return { stop, say };
}

describe("a channel's 7TV emotes when 7TV fails to answer at start", () => {
  it('are asked for again and show once 7TV answers, with the event feed moved to the set', async () => {
    const { stop, say } = await twitchOverlay();
    expect(channelAsks('twitch')).toBe(1);
    expect(await say()).toEqual([]);
    expect(FakeEventSource.all.some((es) => es.url.includes(SET))).toBe(false);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(channelAsks('twitch')).toBe(2);
    expect(await say()).toEqual([]);

    sevenTV = 'up';
    await vi.advanceTimersByTimeAsync(15_000);
    expect(channelAsks('twitch')).toBe(3);
    expect(await say()).toEqual([emoteImage]);
    const feeds = FakeEventSource.all.filter((es) => es.url.includes('7tv'));
    expect(feeds.at(-1)!.url).toContain(SET);
    expect(feeds.slice(0, -1).every((es) => es.closed)).toBe(true);

    /* Answered: no more asks. */
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(channelAsks('twitch')).toBe(3);
    stop();
  });

  it('keep the list kept from the last full load while 7TV is down', async () => {
    sevenTV = 'up';
    const first = await twitchOverlay();
    expect(await first.say()).toEqual([emoteImage]);
    first.stop();

    vi.resetModules();
    sevenTV = 'down';
    const { stop, say } = await twitchOverlay();
    expect(await say()).toEqual([emoteImage]);
    stop();
  });

  it('are not asked for again when 7TV says the channel has no account', async () => {
    sevenTV = 'missing';
    const { stop } = await twitchOverlay();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(channelAsks('twitch')).toBe(1);
    stop();
  });

  it('stop being asked for when the overlay closes', async () => {
    const { stop } = await twitchOverlay();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(channelAsks('twitch')).toBe(2);
    stop();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(channelAsks('twitch')).toBe(2);
  });

  it('keep being asked for, every 5 minutes after the first few tries', async () => {
    const { stop } = await twitchOverlay();
    /* 5 s, 15 s, 30 s, 1 min, 2 min: five more asks within 4 min 50 s. */
    await vi.advanceTimersByTimeAsync(5_000 + 15_000 + 30_000 + 60_000 + 120_000);
    expect(channelAsks('twitch')).toBe(6);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(channelAsks('twitch')).toBe(7);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(channelAsks('twitch')).toBe(8);
    stop();
  });

  it('are asked for again on Kick too, and the event feed follows the set', async () => {
    const { startMultichatRuntime } = await import('@/lib/multichatRuntime');
    const stop = startMultichatRuntime(
      { kick: 'streamer', animation: 'none' },
      {
        onConfig: () => undefined,
        onLoaderPhase: () => undefined,
        onMessages: () => undefined,
        onFadingIds: () => undefined,
        onSharedChat: () => undefined,
        onError: () => undefined,
      },
    )!;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(channelAsks('kick')).toBe(1);
    sevenTV = 'up';
    await vi.advanceTimersByTimeAsync(5_000);
    expect(channelAsks('kick')).toBe(2);
    const feeds = FakeEventSource.all.filter((es) => es.url.includes('7tv'));
    expect(feeds.at(-1)!.url).toContain(SET);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(channelAsks('kick')).toBe(2);
    stop();
  });
});

describe('loadSevenTVChannelEmotes', () => {
  it('tells a failed answer from a channel without 7TV', async () => {
    sevenTV = 'down';
    expect(await loadSevenTVChannelEmotes('1234', 'twitch')).toEqual({ emotes: [], setId: null, stvUserId: null, failed: true });
    sevenTV = 'missing';
    expect(await loadSevenTVChannelEmotes('1234', 'twitch')).toEqual({ emotes: [], setId: null, stvUserId: null, failed: false });
    sevenTV = 'up';
    const answer = await loadSevenTVChannelEmotes('1234', 'twitch');
    expect(answer.failed).toBe(false);
    expect(answer.setId).toBe(SET);
    expect(answer.emotes.map((emote) => emote.name)).toEqual(['catJam']);
    fetchMock.mockImplementationOnce(async () => { throw new TypeError('network'); });
    expect((await loadSevenTVChannelEmotes('1234', 'twitch')).failed).toBe(true);
  });

  it('counts a set that fails to load as a failed answer', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/users/twitch/1234')) return json({ user: { id: 'u' }, emote_set_id: SET, emote_set: null });
      return json({}, 503);
    });
    expect((await loadSevenTVChannelEmotes('1234', 'twitch')).failed).toBe(true);
  });
});
