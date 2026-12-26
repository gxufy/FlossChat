/* A connected Rumble channel: its owner's private link, checked with Rumble
 * (faked here) and kept sealed, and its overlay, which finds every new stream by
 * the channel's name. The store is a real file in a temp folder. */
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import channelHandler from '@/api/rumble/channel';
import connectHandler, { resetRumbleConnectLimitForTests } from '@/api/rumble/connect';
import { CANONICAL_ORIGIN } from '@/lib/domains.mjs';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { rumbleAccountOf, rumbleKeyFromLink } from '@/lib/server/rumbleApi';
import {
  resetRumbleHubForTests,
  RUMBLE_CHANNEL_OFFLINE_EVERY_MS,
  RUMBLE_REFUSED_EVERY_MS,
  rumbleViewers,
  subscribeRumble,
} from '@/lib/server/rumbleHub';
import { __closeSupporterStoresForTests } from '@/lib/server/supporterStore';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const KEY = 'gxufy-private-key_1';
const link = (key: string) => `https://rumble.com/-livestream-api/get-data?key=${key}`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let dir = '';
let storePath = '';

/* ---- A pretend Rumble ---- */

/** What each private link answers, by its key; missing: refused, as after a reset. */
let accounts: Record<string, Record<string, unknown> | 'down' | 'challenge'>;
/** The video ids that are live. */
let live: Set<string>;
let chats: Array<{ videoId: string; closed: boolean; say(id: string, text: string): void; end(): void }>;
let asked: string[];

const stream = (id: string, more: object = {}) =>
  ({ id, title: 't', is_live: true, created_on: '2026-12-22T19:00:00+00:00', stream_key: 'never-pass-this-on', watching_now: 9, ...more });
const account = (livestreams: unknown[] = [], more: object = {}) =>
  ({ type: 'user', user_id: 'abc12', channel_id: null, username: 'GxufyShow', livestreams, ...more });

async function fakeRumble(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (url.pathname === '/-livestream-api/get-data') {
    const key = url.searchParams.get('key') ?? '';
    asked.push(key);
    const answer = accounts[key];
    if (answer === 'down') return new Response('', { status: 503 });
    if (answer === 'challenge') return new Response('<title>Just a moment...</title>', { status: 403, headers: { 'content-type': 'text/html' } });
    return answer ? json(answer) : json({ errors: [{ code: '403', message: 'Forbidden' }] }, 403);
  }
  if (url.hostname === 'wn0.rumble.com') {
    return live.has(url.searchParams.get('video_id') ?? '')
      ? json({ data: { num_watching_now: 42, livestream_status: 2 } })
      : json({ errors: [{ code: '409', message: 'Live stream not found' }] });
  }
  if (url.hostname === 'web7.rumble.com') {
    if (!live.has(url.pathname.split('/')[4]!)) return new Response(null, { status: 204 });
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
    const chat = {
      videoId: url.pathname.split('/')[4]!,
      closed: false,
      say: (id: string, text: string) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({
        type: 'init',
        data: {
          messages: [{ id, user_id: '11', time: new Date(Date.now()).toISOString(), text, blocks: [{ type: 'text.1', data: { text } }] }],
          users: [{ id: '11', username: 'BigFan', color: '#f06a30' }],
          channels: [],
        },
      })}\n\n`)),
      end: () => controller.close(),
    };
    init?.signal?.addEventListener('abort', () => {
      chat.closed = true;
      try { controller.error(new Error('aborted')); } catch { /* already over */ }
    });
    chats.push(chat);
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }
  return new Response('', { status: 404 });
}

/* ---- Calling the routes ---- */

type Result = { status: number; body: any; headers: Record<string, unknown> };

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { method?: string; query?: Record<string, string>; body?: unknown; origin?: string } = {},
): Promise<Result> {
  const result: Result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
  } as unknown as ApiResponse;
  await handler({
    method: init.method ?? 'GET',
    query: init.query ?? {},
    body: init.body,
    headers: { host: 'localhost:3000', origin: init.origin ?? CANONICAL_ORIGIN },
    socket: { remoteAddress: '203.0.113.42' },
  } as unknown as ApiRequest, res);
  return result;
}
const connect = (key = KEY) => call(connectHandler, { method: 'POST', body: { link: link(key) } });
const lookUp = async (name: string) => (await call(channelHandler, { query: { name } })).body;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  dir = mkdtempSync(path.join(tmpdir(), 'rumble-'));
  storePath = path.join(dir, 'flosschat.db');
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', 'x'.repeat(40));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  accounts = { [KEY]: account() };
  live = new Set();
  chats = [];
  asked = [];
  vi.stubGlobal('fetch', vi.fn(fakeRumble));
  resetRumbleConnectLimitForTests();
});
afterEach(() => {
  resetRumbleHubForTests();
  __closeSupporterStoresForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('a private link', () => {
  it('is Rumble\'s own address with one key, and nothing else', () => {
    for (const good of [link(KEY), ` ${link(KEY)} `, link(KEY).replace('https://', ''), link(KEY).replace('rumble.com', 'www.rumble.com')]) {
      expect(rumbleKeyFromLink(good), good).toBe(KEY);
    }
    for (const bad of [
      '', KEY, link(''), link('short'), `${link(KEY)}&key=another-key-1`, link(KEY).replace('https:', 'http:'), link(KEY).replace('rumble.com', 'rumble.com.example.com'),
      link(KEY).replace('rumble.com', 'user:pass@rumble.com'), link(KEY).replace('rumble.com', 'rumble.com:8443'), link(KEY).replace('get-data', 'other'), `${link(KEY)}${'x'.repeat(1_100)}`, null, 7,
    ]) expect(rumbleKeyFromLink(bad), String(bad)).toBeNull();
  });

  it('says whose it is and which stream is live, by its number', async () => {
    accounts[KEY] = account([
      stream('7i5ctq', { created_on: '2026-12-22T18:00:00+00:00' }), stream('7i5ctz', { is_live: false }), stream('7i5cty', { visibility: 'private' }),
    ]);
    expect(await rumbleAccountOf(KEY)).toEqual({ id: 'uabc12', name: 'GxufyShow', username: 'GxufyShow', liveVideoId: '453746222' });
    /* A channel of an account has its own link; of two live streams, the newer. */
    accounts[KEY] = account([stream('7i5ctq', { created_on: '2026-12-22T18:00:00+00:00' }), stream('7i5ctr')], { type: 'channel', channel_id: 77, channel_name: 'The Gxufy Show' });
    expect(await rumbleAccountOf(KEY)).toEqual({ id: 'c77', name: 'The Gxufy Show', username: null, liveVideoId: '453746223' });
    accounts[KEY] = account([]);
    expect((await rumbleAccountOf(KEY)).liveVideoId).toBeNull();
  });
});

describe('connecting a channel', () => {
  it('keeps the link sealed and answers with the channel\'s name only', async () => {
    accounts[KEY] = account([stream('7i5ctq')], { type: 'channel', channel_id: 77, channel_name: 'The Gxufy Show!' });
    expect((await call(channelHandler)).body).toEqual({ ready: true });
    expect(await lookUp('TheGxufyShow-c77')).toEqual({ channel: null, name: null });

    const result = await connect();
    expect(result).toMatchObject({ status: 200, body: { channel: 'TheGxufyShow-c77', name: 'The Gxufy Show!' } });
    expect(Object.keys(result.body)).toEqual(['channel', 'name']);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(await lookUp('thegxufyshow-C77')).toEqual({ channel: 'TheGxufyShow-c77', name: 'The Gxufy Show!' });
    __closeSupporterStoresForTests();
    const stored = readFileSync(storePath, 'latin1');
    expect(stored).toContain('TheGxufyShow');
    expect(stored).not.toContain(KEY);
    expect(stored).not.toContain('never-pass-this-on');
  });

  it('gives no one a name another channel has, and keeps the name its links already use', async () => {
    await connect();
    accounts['someone-elses-key'] = account([], { user_id: 'zz9', username: 'gxufyshow' });
    expect((await connect('someone-elses-key')).body.channel).toBe('gxufyshow-uzz9');
    accounts['after-a-reset'] = account([], { username: 'NewName' });
    expect((await connect('after-a-reset')).body).toEqual({ channel: 'GxufyShow', name: 'NewName' });
    expect(await lookUp('GxufyShow')).toEqual({ channel: 'GxufyShow', name: 'NewName' });
    /* A name no link can carry, or that reads as a stream's number: the account's id. */
    accounts['digits-key'] = account([], { user_id: 'n1', username: '12345' });
    expect((await connect('digits-key')).body.channel).toBe('12345-un1');
  });

  it('lets no channel take a bare name with its title, which anyone can choose', async () => {
    accounts['copycat-key'] = account([], { type: 'channel', channel_id: 66, channel_name: 'GxufyShow!' });
    accounts['odd-name-key'] = account([], { user_id: 'odd1', username: 'Gxufy Show' });
    expect((await connect('copycat-key')).body.channel).toBe('GxufyShow-c66');
    expect((await connect('odd-name-key')).body.channel).toBe('GxufyShow-uodd1');
    expect((await connect()).body.channel).toBe('GxufyShow');
    /* Even a name made to look like another's spare one leaves both with their own. */
    accounts['look-alike-key'] = account([], { user_id: 'q1', username: 'gxufyshow-uzz9' });
    accounts['someone-elses-key'] = account([], { user_id: 'zz9', username: 'gxufyshow' });
    expect((await connect('look-alike-key')).body.channel).toBe('gxufyshow-uzz9');
    expect((await connect('someone-elses-key')).body.channel).toBe('gxufyshow-uzz9-2');
  });

  it('says what is wrong, without the link', async () => {
    accounts['down-key-1'] = 'down';
    accounts['challenge-key-1'] = 'challenge';
    const answers = [
      await call(connectHandler, { method: 'POST', body: { link: 'https://rumble.com/c/GxufyShow' } }),
      await connect('reset-key-1'), await connect('down-key-1'), await connect('challenge-key-1'),
    ];
    expect(answers.map(({ status }) => status)).toEqual([400, 400, 502, 502]);
    expect(answers[1]!.body.error).toMatch(/doesn’t accept that link/);
    expect(answers[3]!.body.error).toMatch(/didn’t answer/);
    expect(JSON.stringify(answers)).not.toContain('key-1');
  });

  it('only from our own pages, not too often, and only where links can be kept', async () => {
    expect((await call(connectHandler)).status).toBe(405);
    expect((await call(connectHandler, { method: 'POST', body: { link: link(KEY) }, origin: 'https://example.com' })).status).toBe(403);
    expect(asked).toEqual([]);
    for (let i = 0; i < 10; i += 1) expect((await connect()).status).toBe(200);
    expect((await connect()).status).toBe(429);
    vi.stubEnv('FLOSSCHAT_SESSION_SECRET', '');
    expect((await call(channelHandler)).body).toEqual({ ready: false });
    expect((await connect()).status).toBe(404);
  });
});

describe('a connected channel\'s overlay', () => {
  const listen = (name = 'GxufyShow') => {
    const got: Array<Record<string, unknown>> = [];
    return { got, stop: subscribeRumble(name, (data) => got.push(data)) };
  };
  const said = (got: Array<Record<string, unknown>>) => got.map((data) => data.text ?? data.detail ?? data.status ?? data.type);

  it('finds each new stream by itself, without a new link', async () => {
    await connect();
    asked = [];
    const { got } = listen();
    await vi.waitFor(() => expect(said(got)).toEqual(['connecting', 'Not live on Rumble']));
    expect(await rumbleViewers('GxufyShow')).toEqual({ live: false, viewers: null });

    /* Live: the chat opens within half a minute. */
    accounts[KEY] = account([stream('7i5ctq')]);
    live.add('453746222');
    await vi.advanceTimersByTimeAsync(RUMBLE_CHANNEL_OFFLINE_EVERY_MS + 100);
    await vi.waitFor(() => expect(chats.map(({ videoId }) => videoId)).toEqual(['453746222']));
    chats[0]!.say('1', 'first stream');
    await vi.waitFor(() => expect(said(got).at(-1)).toBe('first stream'));
    expect(await rumbleViewers('gxufyshow')).toEqual({ live: true, viewers: 42 });
    /* The overlay and the counter ask Rumble together. */
    expect(asked).toEqual([KEY, KEY]);

    /* Over, and the next one: another chat, the same overlay. */
    live.clear();
    accounts[KEY] = account([]);
    chats[0]!.end();
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(said(got).at(-1)).toBe('Not live on Rumble');
    });
    accounts[KEY] = account([stream('7i5ctr')]);
    live.add('453746223');
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(chats.map(({ videoId }) => videoId)).toEqual(['453746222', '453746223']);
    });
    chats[1]!.say('2', 'second stream');
    await vi.waitFor(() => expect(said(got).at(-1)).toBe('second stream'));
  });

  it('starts as soon as its owner connects it', async () => {
    accounts[KEY] = account([stream('7i5ctq')]);
    live.add('453746222');
    const { got } = listen('gxufyshow');
    await vi.waitFor(() => expect(said(got).at(-1)).toMatch(/"gxufyshow" is not connected/));
    expect(asked).toEqual([]);
    await connect();
    await vi.advanceTimersByTimeAsync(10);
    await vi.waitFor(() => expect(chats).toHaveLength(1));
  });

  it('asks to be connected again once Rumble refuses its link, and doesn\'t keep asking Rumble', async () => {
    await connect();
    delete accounts[KEY];
    asked = [];
    const { got } = listen();
    await vi.waitFor(() => expect(said(got).at(-1)).toMatch(/has to be connected to FlossChat again/));
    expect(await lookUp('GxufyShow')).toEqual({ channel: null, name: null });
    await expect(rumbleViewers('GxufyShow')).rejects.toThrow('refused');
    await vi.advanceTimersByTimeAsync(RUMBLE_REFUSED_EVERY_MS - 1_000);
    expect(asked).toEqual([KEY]);

    accounts['the-new-key'] = account([stream('7i5ctq')]);
    live.add('453746222');
    await connect('the-new-key');
    expect(await lookUp('GxufyShow')).toMatchObject({ channel: 'GxufyShow' });
    await vi.advanceTimersByTimeAsync(10);
    await vi.waitFor(() => expect(chats).toHaveLength(1));
  });
});
