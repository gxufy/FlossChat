/* A connected X account: X's sign-in (faked here), what is kept of it, and its
 * overlay, which gets the chat of whichever stream is live. The store is a real
 * file in a temp folder. */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import accountHandler from '@/api/x/account';
import callbackHandler from '@/api/x/callback';
import connectHandler from '@/api/x/connect';
import { createXConnector } from '@/lib/connectors/x';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import {
  readXActivity,
  resetXAccountHubForTests,
  subscribeXAccount,
  X_ACCOUNT_CHECK_EVERY_MS,
  X_ACCOUNT_REFUSED_EVERY_MS,
  X_FEED_IDLE_MS,
  X_FEED_LINGER_MS,
} from '@/lib/server/xAccountHub';
import { saveXAccount } from '@/lib/server/xAccounts';
import { xConnect } from '@/lib/server/xConnect';
import { xAccountName, xTarget } from '@/lib/xBroadcast';
import type { UnifiedMessage } from '@/lib/types';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const APP = { X_CLIENT_ID: 'client-id', X_CLIENT_SECRET: 'client-secret', X_BEARER_TOKEN: 'app-bearer' };
const USER_TOKEN = 'the-owners-token';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let dir = '';
let storePath = '';

/* ---- A pretend X ---- */

type Feed = { closed: boolean; send(event: object | string): void; end(): void };
let me: { id: string; username: string };
let subscriptions: Array<{ event_type: string; filter: { user_id: string } }>;
let challenge: string;
let feeds: Feed[];
let feedAnswer: (() => Response) | null;
let requests: Array<{ method: string; path: string; authorization: string; body: string }>;
let refuse: Record<string, () => Response>;

async function fakeX(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const headers = init?.headers as Record<string, string>;
  const method = init?.method ?? 'GET';
  const route = `${method} ${url.pathname}`;
  requests.push({ method, path: url.pathname + url.search, authorization: headers.Authorization ?? '', body: String(init?.body ?? '') });
  if (url.origin !== 'https://api.x.com') throw new Error(`unexpected request to ${url.href}`);
  if (refuse[route]) return refuse[route]!();
  if (route === 'POST /2/oauth2/token') {
    const form = new URLSearchParams(String(init?.body));
    const proven = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === challenge;
    return form.get('code') === 'good-code' && proven && form.get('redirect_uri') === 'http://localhost:3000/api/x/callback'
      ? json({ token_type: 'bearer', access_token: USER_TOKEN, refresh_token: 'the-refresh-token', expires_in: 7200 })
      : json({ error: 'invalid_request' }, 400);
  }
  if (route === 'GET /2/users/me') return json({ data: { ...me, name: 'Gxufy' } });
  if (route === 'GET /2/activity/subscriptions') {
    const data = subscriptions.filter((one) => one.filter.user_id === url.searchParams.get('user_id'));
    return json(data.length ? { data, meta: {} } : { meta: { total_subscriptions: 0 } });
  }
  if (route === 'POST /2/activity/subscriptions') {
    subscriptions.push(JSON.parse(String(init?.body)));
    return json({ data: {} }, 201);
  }
  if (route === 'GET /2/activity/stream') {
    if (feedAnswer) return feedAnswer();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
    const feed: Feed = {
      closed: false,
      send: (event) => controller.enqueue(new TextEncoder().encode(typeof event === 'string' ? event : `${JSON.stringify(event)}\r\n`)),
      end: () => controller.close(),
    };
    init?.signal?.addEventListener('abort', () => {
      feed.closed = true;
      try { controller.error(new Error('aborted')); } catch { /* already over */ }
    });
    feeds.push(feed);
    return new Response(body);
  }
  return new Response('', { status: 404 });
}

/* What X's docs show for a message, with what an overlay uses. */
const said = (id: string, text: string, { to = '77', by = '501', ...payload }: Record<string, unknown> = {}) => ({
  data: {
    event_uuid: `e${id}`, created_at: new Date(Date.now()).toISOString(), filter: { user_id: to }, event_type: 'broadcast.chat',
    payload: {
      broadcast_id: '1mGPaZaAdNqJN', message_id: id, message: text, is_subscriber: false, is_moderator: false,
      author: { data: { id: by, username: `User${by}`, name: `Name ${by}`, verified: false } }, ...payload,
    },
  },
});
const removed = (id: string, to = '77') =>
  ({ data: { created_at: new Date(Date.now()).toISOString(), filter: { user_id: to }, event_type: 'broadcast.chat.remove', payload: { broadcast_id: '1mGPaZaAdNqJN', message_id: id } } });

/* ---- Calling the routes ---- */

type Result = { status: number; body: any; headers: Record<string, unknown>; location: string };

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { method?: string; query?: Record<string, string>; cookie?: string } = {},
): Promise<Result> {
  const result: Result = { status: 200, body: undefined, headers: {}, location: '' };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    redirect(code: number, url: string) { result.status = code; result.location = url; return this; },
  } as unknown as ApiResponse;
  await handler({
    method: init.method ?? 'GET', query: init.query ?? {},
    headers: { host: 'localhost:3000', ...(init.cookie ? { cookie: init.cookie } : {}) },
    socket: { remoteAddress: '203.0.113.42' },
  } as unknown as ApiRequest, res);
  return result;
}

/** Press Connect X, agree on X's page, and come back. */
async function signIn(code = 'good-code') {
  const start = await call(connectHandler, { query: { popup: '1' } });
  const asked = new URL(start.location);
  challenge = asked.searchParams.get('code_challenge')!;
  const cookie = [start.headers['set-cookie']].flat().map((one) => String(one).split(';')[0]).join('; ');
  const back = await call(callbackHandler, { query: { code, state: asked.searchParams.get('state')! }, cookie });
  return { asked, back };
}
const lookUp = async (name: string) => (await call(accountHandler, { query: { name } })).body;
const pagesOf = (location: string) => JSON.parse(new URLSearchParams(location.split('#')[1]).get('pages') ?? 'null');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  dir = mkdtempSync(path.join(tmpdir(), 'x-'));
  storePath = path.join(dir, 'flosschat.db');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', 'x'.repeat(40));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  for (const [name, value] of Object.entries(APP)) vi.stubEnv(name, value);
  me = { id: '77', username: 'Gxufy' };
  subscriptions = [];
  feeds = [];
  feedAnswer = null;
  requests = [];
  refuse = {};
  vi.stubGlobal('fetch', vi.fn(fakeX));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  xConnect.resetLimitsForTests();
});
afterEach(() => {
  resetXAccountHubForTests();
  __closeSupporterStoresForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe('an X username', () => {
  it('is typed or read from a link, and is never taken for a stream', () => {
    for (const typed of ['Gxufy', '@gxufy', ' gxufy ', 'https://x.com/Gxufy', 'x.com/gxufy/status/123?s=20', 'https://twitter.com/@gxufy/']) {
      expect(xAccountName(typed), typed).toBe('gxufy');
      expect(xTarget(typed), typed).toBe('gxufy');
    }
    for (const other of ['', 'two words', 'x'.repeat(16), 'https://x.com', 'https://x.com/i/spaces/1abc', 'https://example.com/gxufy', null, 7]) {
      expect(xTarget(other), String(other)).toBe('');
    }
    /* A stream's id stays one; a username that looks like one keeps its @. */
    expect(xTarget('1mGPaZaAdNqJN')).toBe('1mGPaZaAdNqJN');
    expect(xAccountName('1mGPaZaAdNqJN')).toBe('');
    expect(xTarget('@1CoolStreamer')).toBe('@1coolstreamer');
    expect(xTarget('@1coolstreamer')).toBe('@1coolstreamer');
  });
});

describe('Connect X', () => {
  it('asks only to read, and keeps whose account it is but no token', async () => {
    expect((await call(accountHandler)).body).toEqual({ ready: true });
    expect(await lookUp('gxufy')).toEqual({ name: null });

    const { asked, back } = await signIn();
    expect(asked.origin + asked.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(asked.searchParams.get('scope')).toBe('broadcast.read tweet.read users.read offline.access');
    expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
    expect(back.location).toMatch(/^\/x\/connected\?popup=1#pages=/);
    expect(pagesOf(back.location)).toEqual([{ page: 'gxufy', name: '@gxufy' }]);

    /* With the owner's own token, both of their chat's events. */
    const subscribed = requests.filter(({ method, path: to }) => method === 'POST' && to === '/2/activity/subscriptions');
    expect(subscribed.map(({ body }) => JSON.parse(body))).toEqual([
      { event_type: 'broadcast.chat', filter: { user_id: '77' } },
      { event_type: 'broadcast.chat.remove', filter: { user_id: '77' } },
    ]);
    expect(new Set(subscribed.map(({ authorization }) => authorization))).toEqual(new Set([`Bearer ${USER_TOKEN}`]));

    expect(await lookUp('@GXUFY')).toEqual({ name: '@gxufy' });
    __closeSupporterStoresForTests();
    const stored = readFileSync(storePath, 'latin1');
    for (const secret of [USER_TOKEN, 'the-refresh-token', ...Object.values(APP)]) {
      expect(stored).not.toContain(secret);
      expect(JSON.stringify([asked.href, back]).replace('client_id=client-id', '')).not.toContain(secret);
    }
  });

  it('connecting again asks X only for what is missing', async () => {
    await signIn();
    subscriptions.pop();
    requests = [];
    await signIn();
    expect(requests.filter(({ method, path: to }) => method === 'POST' && to === '/2/activity/subscriptions').map(({ body }) => JSON.parse(body).event_type))
      .toEqual(['broadcast.chat.remove']);
  });

  it('says it failed, with X\'s reason in the log and no token in it', async () => {
    refuse['GET /2/users/me'] = () => json({ type: 'https://api.x.com/2/problems/credits-depleted', title: 'CreditsDepleted' }, 402);
    expect((await signIn()).back.location).toBe('/x/connected?popup=1#error=failed');
    expect(vi.mocked(console.warn).mock.lastCall?.[0]).toBe('[x connect] failed: X answered 402 (credits-depleted) for the account');
    refuse = { 'POST /2/activity/subscriptions': () => json({ type: 'https://api.x.com/2/problems/client-forbidden' }, 403) };
    expect((await signIn()).back.location).toBe('/x/connected?popup=1#error=failed');
    expect(await lookUp('gxufy')).toEqual({ name: null });
    refuse = {};
    expect((await signIn('wrong-code')).back.location).toBe('/x/connected?popup=1#error=failed');
    /* Another browser's sign-in, or none at all. */
    expect((await call(callbackHandler, { query: { code: 'good-code', state: 'made-up' } })).location).toBe('/x/connected#error=failed');
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(new RegExp(`${USER_TOKEN}|good-code|client-secret|app-bearer`));
  });

  it('is off without all three keys', async () => {
    vi.stubEnv('X_BEARER_TOKEN', '');
    expect((await call(accountHandler)).body).toEqual({ ready: false });
    expect((await call(connectHandler)).status).toBe(404);
    expect((await call(callbackHandler)).status).toBe(404);
  });
});

describe('what X sends', () => {
  it('is read with its author, their part in the chat, and its time', () => {
    vi.setSystemTime(NOW);
    expect(readXActivity(said('1', ' hi\nthere ', { is_moderator: true, is_subscriber: true, reply_to: '9' }))).toEqual({
      userId: '77', replyTo: '9',
      event: { type: 'chat', id: '1', senderId: '501', handle: 'User501', username: 'Name 501', text: 'hi there', timestamp: NOW, role: 'moderator', subscriber: true },
    });
    /* The streamer, whom X doesn't mark. */
    expect(readXActivity(said('2', 'mine', { by: '77' }))).toMatchObject({ event: { role: 'broadcaster' } });
    expect(readXActivity(removed('1'))).toEqual({ userId: '77', removed: '1' });
    for (const other of [null, 'x', {}, { data: { ...said('1', 'x').data, event_type: 'broadcast.edit' } }, said('not-a-number', 'x'), said('1', '  '), said('1', 'x', { author: {} })]) {
      expect(readXActivity(other)).toBeNull();
    }
  });

  it('shows in chat with those badges', () => {
    const sources: Array<{ onmessage: ((event: { data: string }) => void) | null }> = [];
    vi.stubGlobal('EventSource', class { onmessage = null; constructor(readonly url: string) { sources.push(this); } close() {} addEventListener() {} });
    const messages: UnifiedMessage[] = [];
    const connector = createXConnector({ channel: 'gxufy', onMessage: (m) => messages.push(m), onDelete: () => {}, onStatus: () => {} });
    connector.start();
    const activity = readXActivity(said('1', 'hi', { is_moderator: true, is_subscriber: true })) as { event: object };
    sources[0]!.onmessage!({ data: JSON.stringify({ ...activity.event, verified: true }) });
    connector.stop();
    expect(messages[0]!.badges.map(({ type }) => type)).toEqual(['moderator', 'subscriber', 'verified']);
  });
});

describe('a connected account\'s overlay', () => {
  const listen = (name = 'gxufy') => {
    const got: Array<Record<string, unknown>> = [];
    return { got, stop: subscribeXAccount(name, (data) => got.push(data)) };
  };
  const seen = (got: Array<Record<string, unknown>>) => got.map((data) => data.text ?? data.detail ?? data.status ?? `${String(data.type)} ${String(data.id)}`);
  const last = (got: Array<Record<string, unknown>>) => seen(got).at(-1);
  const connected = async () => {
    await saveXAccount({ userId: '77', username: 'gxufy' });
    subscriptions = ['broadcast.chat', 'broadcast.chat.remove'].map((event_type) => ({ event_type, filter: { user_id: '77' } }));
  };

  it('gets its own chat from the one feed all accounts share', async () => {
    await connected();
    await saveXAccount({ userId: '88', username: 'other' });
    subscriptions.push({ event_type: 'broadcast.chat', filter: { user_id: '88' } });
    const mine = listen();
    const other = listen('@Other');
    await vi.waitFor(() => expect([last(mine.got), last(other.got)]).toEqual(['connected', 'connected']));
    expect(feeds).toHaveLength(1);
    expect(requests.at(-1)!.authorization).toBe('Bearer app-bearer');
    /* Each overlay is told whose chat this is, for 7TV. */
    expect([mine.got.at(-1)!.account, other.got.at(-1)!.account]).toEqual(['77', '88']);

    feeds[0]!.send(said('1', 'to gxufy'));
    feeds[0]!.send(said('2', 'to other', { to: '88' }));
    /* The next stream: nothing to change. */
    feeds[0]!.send(said('3', 'next stream', { broadcast_id: '1nextStream99', reply_to: '1' }));
    feeds[0]!.send(said('3', 'next stream'));
    feeds[0]!.send(removed('1'));
    await vi.waitFor(() => expect(last(mine.got)).toBe('delete 1'));
    expect(seen(mine.got)).toEqual(['connecting', 'connected', 'to gxufy', 'next stream', 'delete 1']);
    expect(seen(other.got)).toEqual(['connecting', 'connected', 'to other']);
    expect(mine.got[3]!.reply).toEqual({ id: '1', senderId: '501', handle: 'User501', username: 'Name 501', text: 'to gxufy' });

    /* One that joins later gets the last messages, without what was removed. */
    const late = listen();
    await vi.waitFor(() => expect(seen(late.got)).toEqual(['connected', 'next stream']));
  });

  it('starts as soon as its owner connects it', async () => {
    const { got } = listen();
    await vi.waitFor(() => expect(last(got)).toBe('X account "@gxufy" is not connected to FlossChat'));
    expect(feeds).toEqual([]);
    await signIn();
    await vi.advanceTimersByTimeAsync(10);
    await vi.waitFor(() => expect(last(got)).toBe('connected'));
  });

  it('asks to be connected again once its owner takes that back on x.com', async () => {
    await connected();
    const { got } = listen();
    await vi.waitFor(() => expect(last(got)).toBe('connected'));
    subscriptions = [];
    await vi.advanceTimersByTimeAsync(X_ACCOUNT_CHECK_EVERY_MS + 100);
    await vi.waitFor(() => expect(seen(got)).toContain('X account "@gxufy" has to be connected to FlossChat again'));
    expect(await lookUp('gxufy')).toEqual({ name: null });
    await signIn();
    await vi.advanceTimersByTimeAsync(X_ACCOUNT_REFUSED_EVERY_MS);
    await vi.waitFor(() => expect(last(got)).toBe('connected'));
    expect(await lookUp('gxufy')).toEqual({ name: '@gxufy' });
  });

  it('opens a silent or dropped feed again, says so only once X keeps failing, and never hurries it', async () => {
    await connected();
    const { got } = listen();
    await vi.waitFor(() => expect(feeds).toHaveLength(1));
    /* X's blank lines keep it open. */
    for (let i = 0; i < 5; i += 1) {
      feeds[0]!.send('\r\n');
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(feeds[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(X_FEED_IDLE_MS);
    expect(feeds[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(feeds).toHaveLength(2));
    expect(seen(got)).toEqual(['connecting', 'connected']);

    /* Taken and closed at once, over and over: less and less often. */
    feedAnswer = () => new Response('');
    feeds[1]!.end();
    requests = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests.filter(({ path: to }) => to === '/2/activity/stream').length).toBeLessThan(10);

    feedAnswer = () => new Response('{}', { status: 503 });
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(last(got)).toBe('X connection failed'));
    feedAnswer = null;
    await vi.advanceTimersByTimeAsync(320_000);
    await vi.waitFor(() => expect(last(got)).toBe('connected'));
  });

  it('closes the feed a little after the last overlay leaves', async () => {
    await connected();
    const first = listen();
    await vi.waitFor(() => expect(last(first.got)).toBe('connected'));
    first.stop();
    await vi.advanceTimersByTimeAsync(X_FEED_LINGER_MS - 5_000);
    const second = listen();
    await vi.waitFor(() => expect(last(second.got)).toBe('connected'));
    expect(feeds).toHaveLength(1);
    second.stop();
    await vi.advanceTimersByTimeAsync(X_FEED_LINGER_MS + 100);
    expect(feeds[0]!.closed).toBe(true);
    expect(feeds).toHaveLength(1);
    /* X was asked about the account once for all of that. */
    expect(requests.filter(({ path: to }) => to.startsWith('/2/activity/subscriptions'))).toHaveLength(1);
  });

  it('leaves a feed that dropped closed once nobody is there for it', async () => {
    await connected();
    const { got, stop } = listen();
    await vi.waitFor(() => expect(last(got)).toBe('connected'));
    feeds[0]!.end();
    await vi.advanceTimersByTimeAsync(10);
    stop();
    await vi.advanceTimersByTimeAsync(X_FEED_LINGER_MS - 1_000);
    expect(feeds).toHaveLength(1);
    const again = listen();
    await vi.waitFor(() => expect(last(again.got)).toBe('connected'));
    expect(feeds).toHaveLength(2);
  });

  it('refuses what is no username', () => {
    expect(() => listen('two words')).toThrow('invalid X username');
  });
});
