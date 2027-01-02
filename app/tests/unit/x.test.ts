/* X live chat: the stream's link, the feed's lines, the shared reader and the
 * connector. X's feed is faked here. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeChatChannel } from '@/lib/channelValidation';
import { createXConnector } from '@/lib/connectors/x';
import { buildMultichatQuery, MULTICHAT_GENERATOR_DEFAULTS, MULTICHAT_GENERATOR_DEFAULT_CHANNELS } from '@/lib/multichatConfig';
import {
  readXChatMessage,
  readXRemovedTime,
  resetXHubForTests,
  subscribeX,
  X_CHAT_IDLE_MS,
  X_CHAT_SHORT_MS,
  X_HUB_LINGER_MS,
  X_OFFLINE_FIRST_MS,
  X_RECONNECT_MS,
} from '@/lib/server/xHub';
import type { UnifiedMessage } from '@/lib/types';
import { xBroadcastId } from '@/lib/xBroadcast';

const ID = '2nQbmRqQMBpqQZ';
const NOW = Date.UTC(2026, 11, 21, 12);
const ns = (ms: number) => `${ms}000000`;

const line = (over: Record<string, unknown> = {}) => ({
  ts: ns(NOW - 1_000),
  chatType: 1,
  userId: '1878649325292838912',
  message: 'hello chat',
  userInfo: { displayName: 'Greg 🥵', username: 'Greg391', profileImageUrl: 'https://pbs.twimg.com/a.png' },
  ...over,
});

describe('a live stream on X', () => {
  it.each([
    [`https://x.com/i/broadcasts/${ID}`, ID],
    [`  https://x.com/i/broadcasts/${ID}?s=20 `, ID],
    [`https://twitter.com/i/broadcasts/${ID}/`, ID],
    [`x.com/i/broadcasts/${ID}#chat`, ID],
    [`https://www.x.com/i/broadcasts/1yNGaQLWpejGj`, '1yNGaQLWpejGj'],
    [ID, ID],
  ])('reads the id from %s', (typed, id) => {
    expect(xBroadcastId(typed)).toBe(id);
    expect(normalizeChatChannel('x', typed)).toBe(id);
  });

  it.each([
    '', '@BrianRoemmele', 'BrianRoemmele', 'https://x.com/BrianRoemmele', '2135231622920262108',
    'https://x.com/GoHeels/status/2135231622920262108', `https://evil.example/i/broadcasts/${ID}`,
    `https://x.com.evil.example/i/broadcasts/${ID}`, `${ID}&since=1`, 'https://x.com/i/broadcasts/', null, 7,
  ])('is not in %s', (typed) => {
    expect(xBroadcastId(typed)).toBe('');
  });

  it('goes into the overlay link by its id, and a username by its name', () => {
    const link = (x: string) => new URLSearchParams(buildMultichatQuery({ ...MULTICHAT_GENERATOR_DEFAULT_CHANNELS, x }, MULTICHAT_GENERATOR_DEFAULTS));
    expect(link(`https://x.com/i/broadcasts/${ID}`).get('x')).toBe(ID);
    expect(link(`https://x.com/i/broadcasts/${ID}`).has('kick')).toBe(false);
    expect(link('@Someone').get('x')).toBe('someone');
    expect(link('two words').has('x')).toBe(false);
    expect(link('two words').get('kick')).toBe('yourchannel');
  });
});

describe("the feed's lines", () => {
  it('gives a message its author, time and check mark', () => {
    expect(readXChatMessage(line({ userInfo: { displayName: 'Greg 🥵', username: 'Greg391', isBlueVerified: true }, message: 'two\nlines ' }), NOW)).toEqual({
      type: 'chat', id: `${ns(NOW - 1_000)}-1878649325292838912`, senderId: '1878649325292838912',
      handle: 'Greg391', username: 'Greg 🥵', text: 'two lines', timestamp: NOW - 1_000, verified: true,
    });
  });

  it('gives a reply the message it answers', () => {
    const parent = line({ ts: ns(NOW - 9_000), userId: '42', message: 'GTSY', userInfo: { displayName: 'Joe', username: 'AJP' } });
    expect(readXChatMessage(line({ reply: parent }), NOW)?.reply).toEqual({
      id: `${ns(NOW - 9_000)}-42`, senderId: '42', handle: 'AJP', username: 'Joe', text: 'GTSY',
    });
  });

  it('falls back to the handle, then to a plain name', () => {
    expect(readXChatMessage(line({ userInfo: { username: 'Greg391' } }), NOW)).toMatchObject({ username: 'Greg391', handle: 'Greg391' });
    expect(readXChatMessage(line({ userInfo: undefined }), NOW)).toMatchObject({ username: 'X user', handle: '' });
  });

  it('never dates a message after now', () => {
    expect(readXChatMessage(line({ ts: ns(NOW + 60_000) }), NOW)?.timestamp).toBe(NOW);
  });

  it.each([
    ['a repost notice', line({ chatType: 13, message: 'AJP reposted the stream!' })],
    ['no text', line({ message: '  ' })],
    ['no time', line({ ts: 'soon' })],
    ['no author', line({ userId: '' })],
    ['nothing', null],
  ])('passes over %s', (_name, raw) => {
    expect(readXChatMessage(raw, NOW)).toBeNull();
  });

  it('knows which message a moderator removed', () => {
    expect(readXRemovedTime({ chatType: 39, message: ns(NOW) })).toBe(ns(NOW));
    expect(readXRemovedTime(line({ message: ns(NOW) }))).toBe('');
    expect(readXRemovedTime(null)).toBe('');
  });
});

/* ---- A pretend X ---- */

type Feed = { url: URL; headers: Record<string, string>; closed: boolean; push(raw: unknown): void; end(): void };
let feeds: Feed[];
let answer: () => Response | null;

function fakeX(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const feed: Feed = {
    url: new URL(String(input)),
    headers: init?.headers as Record<string, string>,
    closed: false,
    push: (raw) => controller.enqueue(new TextEncoder().encode(raw === '' ? '\n' : `${JSON.stringify(raw)}\n`)),
    end: () => controller.close(),
  };
  feeds.push(feed);
  const refused = answer();
  if (refused) return Promise.resolve(refused);
  const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
  init?.signal?.addEventListener('abort', () => {
    feed.closed = true;
    try { controller.error(new Error('aborted')); } catch { /* already over */ }
  });
  return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson' } }));
}

const settle = () => vi.advanceTimersByTimeAsync(0);
function join() {
  const events: any[] = [];
  const leave = subscribeX(ID, (data) => events.push(data));
  return { events, leave, chat: () => events.filter((e) => e.type === 'chat').map((e) => e.text), status: () => events.filter((e) => e.type === 'status').at(-1) };
}

describe('the shared reader', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    feeds = [];
    answer = () => null;
    vi.stubGlobal('fetch', vi.fn(fakeX));
  });
  afterEach(() => {
    resetXHubForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens one signed-out feed for every overlay, and gives a late one the last messages', async () => {
    const first = join();
    await settle();
    expect(feeds).toHaveLength(1);
    expect(feeds[0]!.url.href).toBe(`https://api.x.com/live-chat?broadcastId=${ID}`);
    expect(Object.keys(feeds[0]!.headers).sort()).toEqual(['Accept', 'User-Agent']);
    expect(first.status()).toEqual({ type: 'status', status: 'connected' });
    feeds[0]!.push('');
    feeds[0]!.push(line());
    feeds[0]!.push(line({ chatType: 13, message: 'x reposted the stream!' }));
    await settle();
    const second = join();
    expect(feeds).toHaveLength(1);
    expect(first.chat()).toEqual(['hello chat']);
    expect(second.chat()).toEqual(['hello chat']);
    expect(second.status()).toEqual({ type: 'status', status: 'connected' });
  });

  it('opens a dropped feed again without repeating what it already gave', async () => {
    const overlay = join();
    await settle();
    feeds[0]!.push(line());
    await vi.advanceTimersByTimeAsync(X_CHAT_SHORT_MS);
    feeds[0]!.end();
    await vi.advanceTimersByTimeAsync(X_RECONNECT_MS);
    expect(feeds).toHaveLength(2);
    feeds[1]!.push(line({ isBackfill: true }));
    feeds[1]!.push(line({ ts: ns(NOW), message: 'new one' }));
    await settle();
    expect(overlay.chat()).toEqual(['hello chat', 'new one']);
  });

  it('leaves a quiet chat open, and opens it again only after a long silence', async () => {
    const overlay = join();
    await settle();
    await vi.advanceTimersByTimeAsync(X_CHAT_IDLE_MS - 1_000);
    expect(feeds).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000 + X_RECONNECT_MS);
    expect(feeds.map((feed) => feed.closed)).toEqual([true, false]);
    expect(overlay.status()).toEqual({ type: 'status', status: 'connected' });
  });

  it('says a stream is not live, asks less and less often, and joins once it is', async () => {
    answer = () => new Response('', { status: 403 });
    const overlay = join();
    await settle();
    expect(overlay.status()).toEqual({ type: 'status', status: 'offline', detail: 'This X stream is not live' });
    await vi.advanceTimersByTimeAsync(X_OFFLINE_FIRST_MS);
    expect(feeds).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(X_OFFLINE_FIRST_MS);
    expect(feeds).toHaveLength(2);
    answer = () => null;
    await vi.advanceTimersByTimeAsync(X_OFFLINE_FIRST_MS);
    expect(feeds).toHaveLength(3);
    expect(overlay.status()).toEqual({ type: 'status', status: 'connected' });
  });

  it('waits as long as X asks when it is asked too often', async () => {
    answer = () => new Response('', { status: 429, headers: { 'x-rate-limit-reset': String(NOW / 1000 + 600) } });
    join();
    await vi.advanceTimersByTimeAsync(599_000);
    expect(feeds).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(feeds).toHaveLength(2);
  });

  it('gives a notice only once X keeps failing', async () => {
    answer = () => new Response('', { status: 503 });
    const overlay = join();
    await settle();
    expect(overlay.status()).toEqual({ type: 'status', status: 'connecting' });
    await vi.advanceTimersByTimeAsync(X_RECONNECT_MS * 2);
    expect(overlay.status()).toEqual({ type: 'status', status: 'error', detail: 'X connection failed' });
  });

  it('takes back a removed message, for overlays that come later too', async () => {
    const overlay = join();
    await settle();
    feeds[0]!.push(line());
    feeds[0]!.push({ chatType: 39, userId: '1', message: ns(NOW - 1_000), ts: ns(NOW) });
    await settle();
    expect(overlay.events.at(-1)).toEqual({ type: 'delete', id: `${ns(NOW - 1_000)}-1878649325292838912` });
    expect(join().chat()).toEqual([]);
  });

  it('closes the feed a little after the last overlay leaves', async () => {
    const overlay = join();
    await settle();
    overlay.leave();
    await vi.advanceTimersByTimeAsync(X_HUB_LINGER_MS - 1);
    expect(feeds[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(feeds[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(feeds).toHaveLength(1);
  });

  it('refuses what is not a stream', () => {
    expect(() => subscribeX('someone', () => {})).toThrow('invalid X stream');
    expect(feeds).toHaveLength(0);
  });
});

describe('the connector', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns the feed into chat messages with the check mark and the reply', () => {
    const sources: Array<{ url: string; onmessage?: (e: { data: string }) => void; close(): void }> = [];
    vi.stubGlobal('EventSource', class {
      onmessage?: (e: { data: string }) => void;
      constructor(public url: string) { sources.push(this); }
      close() {}
    });
    const messages: UnifiedMessage[] = [];
    const removed: object[] = [];
    const accounts: string[] = [];
    const connector = createXConnector({ channel: ID, onMessage: (m) => messages.push(m), onDelete: (o) => removed.push(o), onStatus: () => {}, onAccount: (id) => accounts.push(id) });
    connector.start();
    expect(sources[0]!.url).toContain(`/api/x/chat?channel=${ID}&since=`);
    const send = (data: object) => sources[0]!.onmessage!({ data: JSON.stringify(data) });
    const timestamp = Date.now() + 5;
    send({ type: 'chat', id: 'a', senderId: '7', handle: 'Greg391', username: 'Greg', text: 'hi', timestamp, verified: true, reply: { id: 'p', senderId: '8', handle: 'AJP', username: 'Joe', text: 'yo' } });
    send({ type: 'chat', id: 'b', senderId: '9', handle: '', username: 'X user', text: 'plain', timestamp });
    send({ type: 'delete', id: 'a' });
    /* A stream's own feed doesn't say whose it is; a connected account's does. */
    send({ type: 'status', status: 'connected' });
    expect(accounts).toEqual([]);
    send({ type: 'status', status: 'connected', account: '77' });
    expect(accounts).toEqual(['77']);
    connector.stop();
    expect(messages).toEqual([
      expect.objectContaining({
        platform: 'x', senderId: '7', senderUsername: 'Greg391', username: 'Greg', text: 'hi',
        badges: [{ type: 'verified', title: 'Verified', url: '/badges/x-verified.svg' }],
        reply: { messageId: 'p', senderId: '8', username: 'Joe', login: 'AJP', text: 'yo' },
      }),
      expect.objectContaining({ username: 'X user', badges: [] }),
    ]);
    expect(messages[1]).not.toHaveProperty('reply');
    expect(removed).toEqual([{ id: 'a' }]);
  });
});
