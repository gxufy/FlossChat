/* 7TV in X chat: the emotes come from the 7TV account behind the overlay's
 * other channels (a stream's link doesn't say whose stream it is), or from the
 * connected account's own; chatters' paints and badges from their X ids.
 * Real runtime; the network, Twitch's socket and X's connector are stand-ins. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorCallbacks, UnifiedMessage } from '@/lib/types';
import type { ParsedMessage } from '@/lib/kick';
import { clearDrawn, drawParts } from '../fixtures/drawParts';

afterEach(clearDrawn);

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 0;
  closed = false;
  listeners = new Map<string, (event: { data: string }) => void>();
  constructor(readonly url: string) { FakeEventSource.all.push(this); }
  addEventListener(name: string, listener: (event: { data: string }) => void) { this.listeners.set(name, listener); }
  removeEventListener() {}
  close() { this.closed = true; }
  dispatch(body: unknown) { this.listeners.get('dispatch')?.({ data: JSON.stringify(body) }); }
}

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send() {}
  close() {}
}

type XOptions = ConnectorCallbacks & { channel: string; onAccount?(accountId: string): void };
let x: XOptions;
vi.mock('@/lib/connectors/x', () => ({
  createXConnector: (options: XOptions) => {
    x = options;
    return { start: () => options.onStatus('connected'), stop: () => undefined };
  },
}));

const emote = (name: string) => ({
  id: `id-${name}`,
  name,
  flags: 0,
  data: { flags: 0, host: { url: `//cdn.7tv.app/emote/${name}`, files: [{ name: '4x.webp', format: 'WEBP', width: 112, height: 112 }] } },
});
const image = (name: string) => `https://cdn.7tv.app/emote/${name}/4x.webp`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** 7TV's channels: `${platform}/${id}`, each with its set's emotes and the set its owner has on X. */
let channels: Record<string, { emotes: string[]; onX?: string }>;
let sets: Record<string, string[]>;
let fetchMock: ReturnType<typeof vi.fn>;
const styleQueries = () => fetchMock.mock.calls
  .filter(([input]) => String(input) === 'https://api.7tv.app/v4/gql')
  .map(([, init]) => String(JSON.parse(String((init as RequestInit).body)).query));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeSocket.all = [];
  FakeEventSource.all = [];
  window.localStorage.clear();
  channels = { 'twitch/1234': { emotes: ['catJam', 'fromTwitch'] } };
  sets = {};
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('WebSocket', FakeSocket);
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://7tv.io/v3/emote-sets/global') return json({ id: 'global', emotes: [emote('EZ'), emote('catJam')] });
    const set = url.match(/^https:\/\/7tv\.io\/v3\/emote-sets\/(\w+)$/)?.[1];
    if (set) return sets[set] ? json({ id: set, emotes: sets[set]!.map(emote) }) : json({}, 404);
    const key = url.match(/^https:\/\/7tv\.io\/v3\/users\/(\w+\/\d+)$/)?.[1];
    if (key) {
      const channel = channels[key];
      if (!channel) return json({ error: 'user not found' }, 404);
      const [platform, id] = key.split('/');
      return json({
        id,
        platform: platform!.toUpperCase(),
        emote_set_id: `set-${platform}`,
        emote_set: { id: `set-${platform}`, emotes: channel.emotes.map(emote) },
        user: { id: '01STREAMER', connections: channel.onX ? [{ platform: 'X', id: '555', emote_set_id: channel.onX }] : [] },
      });
    }
    if (url === 'https://api.7tv.app/v4/gql') {
      const query = String(JSON.parse(String(init?.body)).query);
      const asked = [...query.matchAll(/(u\d+): userByConnection\(platform: (\w+), platformId: "(\d+)"\)/g)];
      return json({ data: { users: Object.fromEntries(asked.map(([, alias, platform]) => [alias, platform === 'X'
        ? { style: { activePaint: null, activeBadge: { id: 'badge-1', images: [{ url: 'https://cdn.7tv.app/badge/badge-1/4x.webp', mime: 'image/webp', scale: 4, frameCount: 1 }] } } }
        : null])) } });
    }
    if (url.startsWith('/api/twitch/emote-resources?channelId=')) return json({});
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function overlay(query: Record<string, string>) {
  const { startMultichatRuntime } = await import('@/lib/multichatRuntime');
  let shown: ParsedMessage[] = [];
  const stop = startMultichatRuntime({ x: '2nQbmRqQMBpqQZ', animation: 'none', ...query }, {
    onConfig: () => undefined,
    onLoaderPhase: () => undefined,
    onMessages: (messages) => { shown = messages; },
    onFadingIds: () => undefined,
    onSharedChat: () => undefined,
    onError: () => undefined,
  })!;
  await vi.advanceTimersByTimeAsync(50);
  if (query.twitch) {
    const socket = FakeSocket.all.filter((s) => s.url.includes('twitch')).at(-1)!;
    socket.onopen?.();
    socket.onmessage?.({ data: '@room-id=1234 :tmi.twitch.tv ROOMSTATE #streamer\r\n' });
    await vi.advanceTimersByTimeAsync(500);
  }
  let n = 0;
  const row = (id: string) => shown.find((message) => message.id === `x:${id}`)!;
  const images = (parts: Parameters<typeof drawParts>[0]) =>
    [...drawParts(parts).container.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '');
  const say = async (text: string, senderId = '99') => {
    n += 1;
    const id = `m${n}`;
    x.onMessage({ platform: 'x', id, senderId, username: 'Viewer', color: '', badges: [], text, emotes: [], timestamp: Date.now(), kind: 'chat' } as UnifiedMessage);
    await vi.advanceTimersByTimeAsync(2_000);
    return id;
  };
  return {
    stop,
    say,
    emotesOf: (id: string) => images(row(id).message),
    badgesOf: (id: string) => images(row(id).identity!.badges),
  };
}

describe('7TV emotes in X chat', () => {
  it("are 7TV's global ones when the overlay shows only a stream on X", async () => {
    const { stop, say, emotesOf } = await overlay({});
    expect(emotesOf(await say('EZ fromTwitch'))).toEqual([image('EZ')]);
    stop();
  });

  it("are the streamer's own from the overlay's Twitch channel, on messages already shown too", async () => {
    const { stop, say, emotesOf } = await overlay({ twitch: 'streamer' });
    const first = await say('EZ catJam fromTwitch');
    expect(emotesOf(first)).toEqual([image('EZ'), image('catJam'), image('fromTwitch')]);

    /* An emote added on 7TV shows without a reload. */
    channels['twitch/1234']!.emotes.push('added');
    const later = await say('added');
    expect(emotesOf(later)).toEqual([]);
    FakeEventSource.all.find((es) => es.url.includes('platform=TWITCH'))!
      .dispatch({ type: 'emote_set.update', body: { id: 'set-twitch', pushed: [{ key: 'emotes', value: emote('added') }] } });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(emotesOf(later)).toEqual([image('added')]);
    stop();
  });

  it('are the set the streamer uses on X when their X account is linked at 7TV', async () => {
    channels['twitch/1234']!.onX = 'setOnX';
    sets.setOnX = ['onlyOnX'];
    const { stop, say, emotesOf } = await overlay({ twitch: 'streamer' });
    expect(emotesOf(await say('EZ onlyOnX fromTwitch'))).toEqual([image('EZ'), image('onlyOnX')]);
    stop();
  });

  it("are the connected account's own, looked up and followed by its id", async () => {
    channels['x/555'] = { emotes: ['mine'] };
    const { stop, say, emotesOf } = await overlay({ x: 'streamer', twitch: 'streamer' });
    x.onAccount?.('555');
    x.onAccount?.('555');
    await vi.advanceTimersByTimeAsync(100);
    expect(emotesOf(await say('mine fromTwitch'))).toEqual([image('mine')]);
    const feeds = FakeEventSource.all.filter((es) => es.url.includes('platform=X;id=555'));
    expect(feeds).toHaveLength(1);

    /* A chatter's personal emotes come over that feed. */
    feeds[0]!.dispatch({ type: 'emote_set.create', body: { id: 'personal', object: { id: 'personal', emotes: [emote('myOwn')] } } });
    feeds[0]!.dispatch({ type: 'entitlement.create', body: { object: { kind: 'EMOTE_SET', ref_id: 'personal', user: { connections: [{ platform: 'X', id: '99' }] } } } });
    expect(emotesOf(await say('myOwn'))).toEqual([image('myOwn')]);
    expect(emotesOf(await say('myOwn', '100'))).toEqual([]);
    stop();
  });

  it('stay off with 7TV emotes off', async () => {
    const { stop, say, emotesOf } = await overlay({ twitch: 'streamer', sevenTVEmotesEnabled: 'false' });
    expect(emotesOf(await say('EZ catJam'))).toEqual([]);
    stop();
  });
});

describe('7TV badges and paints in X chat', () => {
  it('are looked up by X id, apart from the other chats', async () => {
    const { stop, say, badgesOf } = await overlay({ twitch: 'streamer' });
    FakeSocket.all.at(-1)!.onmessage?.({ data: '@badges=;display-name=Tv;id=t1;user-id=77 :tv!tv@tv.tmi.twitch.tv PRIVMSG #streamer :hi\r\n' });
    const id = await say('hello');
    expect(badgesOf(id)).toEqual(['https://cdn.7tv.app/badge/badge-1/4x.webp']);
    const queries = styleQueries();
    expect(queries.filter((query) => query.includes('platform: X, platformId: "99"'))).toHaveLength(1);
    expect(queries.some((query) => query.includes('platform: X') && query.includes('platform: TWITCH'))).toBe(false);
    stop();
  });

  it('come back with the messages an overlay restores', async () => {
    const first = await overlay({ restoreOnReload: 'true' });
    const id = await first.say('hello');
    first.stop();
    const again = await overlay({ restoreOnReload: 'true' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(again.badgesOf(id)).toEqual(['https://cdn.7tv.app/badge/badge-1/4x.webp']);
    expect(styleQueries()).toHaveLength(2);
    again.stop();
  });

  it('are not asked for a sender X gives no id for, nor with every paint off', async () => {
    const first = await overlay({});
    await first.say('hello', 'somehandle');
    first.stop();
    const second = await overlay({
      sevenTVCosmeticsEnabled: 'false', solrinoPaintsEnabled: 'false', jiltvCosmeticsEnabled: 'false', bttvPaintsEnabled: 'false', chatterinoPlusPaintsEnabled: 'false',
    });
    await second.say('hello');
    second.stop();
    expect(styleQueries()).toEqual([]);
  });
});
