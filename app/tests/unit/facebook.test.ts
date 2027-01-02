/* Facebook Pages: Connect Facebook (Meta's sign-in, faked here), the sealed
 * Page tokens in the store, and the shared reader of a live video's comments.
 * The store is a real file in a temp folder. */
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import connectHandler from '@/api/facebook/connect';
import callbackHandler from '@/api/facebook/callback';
import pageHandler from '@/api/facebook/page';
import viewersHandler, { resetViewerResourcesForTests, VIEWER_CACHE_STALE_IF_ERROR_MS, VIEWER_CACHE_TTL_MS, VIEWER_FRESH_TTL_MS } from '@/api/viewers';
import { createFacebookConnector } from '@/lib/connectors/facebook';
import { multichatAccessLevel } from '@/lib/multichatCommandRuntimeCore';
import type { UnifiedMessage } from '@/lib/types';
import { FACEBOOK_VIEWERS_CACHE_MS, facebookViewers, readFacebookComment, resetFacebookHubForTests, subscribeFacebook } from '@/lib/server/facebookHub';
import { facebookConnect } from '@/lib/server/facebookConnect';
import { facebookPage, saveFacebookPages } from '@/lib/server/facebookPages';
import { sealToken, unsealToken } from '@/lib/server/sealedToken';
import { facebookPageName } from '@/lib/facebookPageName';
import { buildMultichatQuery, MULTICHAT_GENERATOR_DEFAULT_CHANNELS, MULTICHAT_GENERATOR_DEFAULTS } from '@/lib/multichatConfig';
import { __closeSupporterStoresForTests } from '@/lib/server/supporterStore';

const SECRET = 'x'.repeat(40);
const APP_SECRET = 'meta-app-secret';
let dir = '';
let storePath = '';

type Result = { status: number; body: any; headers: Record<string, unknown>; location?: string };

function makeRes() {
  const result: Result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    end() { return this; },
    redirect(code: number, url: string) { result.status = code; result.location = url; return this; },
  } as unknown as ApiResponse;
  return { res, result };
}

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { query?: Record<string, string>; cookie?: string } = {},
) {
  const { res, result } = makeRes();
  const req = {
    method: 'GET',
    query: init.query ?? {},
    headers: { host: 'localhost:3000', ...(init.cookie ? { cookie: init.cookie } : {}) },
    socket: { remoteAddress: '203.0.113.41' },
  } as unknown as ApiRequest;
  await handler(req, res);
  return result;
}

/** The cookie a browser would send back. */
function cookieOf(result: Result): string {
  const value = result.headers['set-cookie'];
  return (Array.isArray(value) ? value : [value]).map((c) => String(c).split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/* ---- A pretend Meta ---- */

type FakeComments = { liveId: string; token: string; closed: boolean; push(comment: object): void; end(): void };
let accounts: unknown[];
/* Pages a business owns: /me/accounts leaves them out. */
let chosen: { ids: unknown[] | null; pages: Record<string, unknown> };
let live: Record<string, unknown>;
let comments: FakeComments[];
let requests: URL[];

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  requests.push(url);
  const { pathname: p, searchParams: q } = url;
  if (url.hostname === 'graph.facebook.com' && p === '/v27.0/oauth/access_token') {
    if (q.get('client_secret') !== APP_SECRET) return json({ error: { message: 'bad secret', code: 1 } }, 400);
    if (q.get('code')) return q.get('code') === 'good-code' ? json({ access_token: 'short-user-token' }) : json({ error: { message: 'bad code', code: 100 } }, 400);
    if (q.get('grant_type') === 'fb_exchange_token' && q.get('fb_exchange_token') === 'short-user-token') return json({ access_token: 'long-user-token' });
  }
  if (url.hostname === 'graph.facebook.com' && p === '/v27.0/me/accounts' && q.get('access_token') === 'long-user-token') {
    return json({ data: accounts });
  }
  if (url.hostname === 'graph.facebook.com' && p === '/v27.0/debug_token') {
    if (q.get('input_token') !== 'long-user-token' || q.get('access_token') !== `1234567890|${APP_SECRET}`) return json({ error: { code: 190 } }, 400);
    return json({ data: { granular_scopes: [{ scope: 'pages_show_list', ...(chosen.ids ? { target_ids: chosen.ids } : {}) }, { scope: 'other', target_ids: ['77'] }] } });
  }
  const onePage = /^\/v27\.0\/(\d+)$/.exec(p);
  if (url.hostname === 'graph.facebook.com' && onePage && q.get('access_token') === 'long-user-token') {
    const page = chosen.pages[onePage[1]!];
    return page ? json(page) : json({ error: { message: 'Unsupported get request', code: 100 } }, 400);
  }
  const pageLive = /^\/v27\.0\/(\d+)\/live_videos$/.exec(p);
  if (url.hostname === 'graph.facebook.com' && pageLive) {
    const answer = live[pageLive[1]!];
    if (answer === 'token') return json({ error: { message: 'Error validating access token', code: 190 } }, 400);
    return json({ data: answer ? [answer] : [] });
  }
  if (url.hostname === 'streaming-graph.facebook.com') {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream: FakeComments = {
      liveId: p.split('/')[1]!,
      token: q.get('access_token') ?? '',
      closed: false,
      push: (comment) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(comment)}\n\n`)),
      end: () => controller.close(),
    };
    const body = new ReadableStream<Uint8Array>({
      start: (c) => { controller = c; },
      cancel: () => { stream.closed = true; },
    });
    init?.signal?.addEventListener('abort', () => {
      stream.closed = true;
      try { controller.error(new Error('aborted')); } catch { /* already over */ }
    });
    comments.push(stream);
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }
  throw new Error(`unexpected request to ${url.href}`);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-facebook-'));
  storePath = path.join(dir, 'supporters.db');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('FACEBOOK_APP_ID', '1234567890');
  vi.stubEnv('FACEBOOK_APP_SECRET', APP_SECRET);
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', SECRET);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  facebookConnect.resetLimitsForTests();
  accounts = [{ id: '1001', name: 'Gxufy Streams', username: 'Gxufy.Streams', link: 'https://www.facebook.com/Gxufy.Streams', access_token: 'page-token-1001' }];
  chosen = { ids: null, pages: {} };
  live = {};
  comments = [];
  requests = [];
  vi.stubGlobal('fetch', vi.fn(fakeMeta));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  resetFacebookHubForTests();
  resetViewerResourcesForTests();
  __closeSupporterStoresForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

async function connectOnce(code = 'good-code', query: Record<string, string> = {}): Promise<Result> {
  const started = await call(connectHandler, { query });
  const state = new URL(started.location!).searchParams.get('state')!;
  return call(callbackHandler, { query: { code, state }, cookie: cookieOf(started) });
}

const pagesOf = (location: string) => JSON.parse(decodeURIComponent(location.split('#pages=')[1]!)) as Array<{ page: string; name: string }>;

describe('a Page\'s name', () => {
  it('is read from what is typed or from the Page\'s link', () => {
    for (const [typed, name] of [
      ['gxufy', 'gxufy'], [' @Gxufy.Streams ', 'gxufy.streams'], ['100012345678901', '100012345678901'],
      ['https://www.facebook.com/Gxufy.Streams/', 'gxufy.streams'], ['facebook.com/gxufy/live_videos?ref=x', 'gxufy'], ['m.facebook.com/gxufy#top', 'gxufy'], ['fb.com/gxufy', 'gxufy'],
      ['https://www.facebook.com/profile.php?id=61555000111222&sk=about', '61555000111222'],
      ['https://www.facebook.com/p/Gxufy-Streams-61555000111222/', '61555000111222'], ['https://www.facebook.com/people/Gxufy-Streams/61555000111222/', '61555000111222'],
      ['https://www.facebook.com/Gxufy-Streams-100012345678901/', '100012345678901'],
    ] as const) expect(facebookPageName(typed), typed).toBe(name);
    for (const typed of ['', 'Gxufy Streams', '..', 'facebook.com', 'https://www.facebook.com/', 'https://www.facebook.com/groups/gxufy', 'https://www.facebook.com/watch/?v=123', 'facebook.com/profile.php', 'https://example.com/gxufy', 'gxufy&x=1', null, 7]) {
      expect(facebookPageName(typed), String(typed)).toBe('');
    }
  });

  it('goes into the overlay link only once it is one', () => {
    const link = (facebook: string) => buildMultichatQuery({ ...MULTICHAT_GENERATOR_DEFAULT_CHANNELS, twitch: 'a', facebook }, MULTICHAT_GENERATOR_DEFAULTS);
    expect(link('https://www.facebook.com/Gxufy.Streams')).toContain('facebook=gxufy.streams&');
    expect(link('Gxufy Streams')).toBe(link(''));
  });
});

describe('Connect Facebook', () => {
  it('is off without the Meta app\'s keys', async () => {
    vi.stubEnv('FACEBOOK_APP_SECRET', '');
    expect((await call(connectHandler)).status).toBe(404);
    expect((await call(pageHandler)).body).toEqual({ ready: false });
  });

  it('sends the streamer to Meta\'s sign-in for read-only Page access', async () => {
    const started = await call(connectHandler);
    expect(started.status).toBe(302);
    const url = new URL(started.location!);
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('1234567890');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/facebook/callback');
    expect(url.searchParams.get('scope')).toBe('pages_show_list,pages_read_engagement,pages_read_user_content');
    expect(url.searchParams.get('state')).toMatch(/^[\w-]{20,}$/);
    expect(cookieOf(started)).toMatch(/^fc_oauth=/);
    expect((await call(pageHandler)).body).toEqual({ ready: true });
  });

  it('keeps the Pages they chose with their tokens sealed, and hands back only names', async () => {
    /* Without a username, its link ends in an id. */
    accounts.push({ id: '1002', name: 'Second Page', link: 'https://www.facebook.com/61555000111222', access_token: 'page-token-1002' }, { id: 'bad', name: 'x', access_token: 't' });
    const done = await connectOnce();
    expect(done.location).toMatch(/^\/facebook\/connected#pages=/);
    expect(done.location).not.toContain('token');
    const pages = pagesOf(done.location!);
    expect(pages).toEqual([{ page: 'gxufy.streams', name: 'Gxufy Streams' }, { page: '61555000111222', name: 'Second Page' }]);

    /* Every Graph call with a token proves the app secret. */
    const mine = requests.find((url) => url.pathname === '/v27.0/me/accounts')!;
    expect(mine.searchParams.get('appsecret_proof')).toMatch(/^[0-9a-f]{64}$/);

    /* By its username, with or without the dots, or by its id. */
    for (const name of ['gxufy.streams', 'GxufyStreams', '1001']) {
      expect(await facebookPage(name)).toMatchObject({ pageId: '1001', name: 'Gxufy Streams', token: 'page-token-1001' });
    }
    expect(await facebookPage('Gxufy Streams')).toBeNull();
    __closeSupporterStoresForTests();
    const file = readFileSync(storePath);
    expect(file.includes('page-token-1001')).toBe(false);

    /* Connecting again replaces the token. */
    accounts[0] = { id: '1001', name: 'Gxufy Live', username: 'gxufylive', access_token: 'page-token-new' };
    expect(pagesOf((await connectOnce()).location!)[0]).toEqual({ page: 'gxufylive', name: 'Gxufy Live' });
    expect((await facebookPage('gxufylive'))?.token).toBe('page-token-new');
    expect(await facebookPage('gxufy.streams')).toBeNull();

    expect((await call(pageHandler, { query: { name: '61555000111222' } })).body).toEqual({ name: 'Second Page' });
    expect((await call(pageHandler, { query: { name: 'nobody' } })).body).toEqual({ name: null });
    expect((await call(pageHandler, { query: { name: 'not a name' } })).body).toEqual({ name: null });
  });

  it('gives a username to the Page that has it now', async () => {
    await saveFacebookPages([{ pageId: '1001', handle: 'gxufy', name: 'Old Page', token: 'a' }]);
    await saveFacebookPages([{ pageId: '1002', handle: 'g.xufy', name: 'New Page', token: 'b' }]);
    expect((await facebookPage('gxufy'))?.name).toBe('New Page');
    expect((await facebookPage('1001'))?.name).toBe('Old Page');
  });

  it('finds the Pages a business owns, which Meta leaves out of the list', async () => {
    chosen = {
      ids: ['1001', '2001', 2002, 'bad'],
      pages: { 2001: { id: '2001', name: 'Business Page', access_token: 'page-token-2001' } },
    };
    const both = await connectOnce();
    expect(pagesOf(both.location!).map((page) => page.name)).toEqual(['Gxufy Streams', 'Business Page']);
    const reads = requests.filter((url) => /^\/v27\.0\/\d+$/.test(url.pathname)).map((url) => url.pathname);
    expect(reads).toEqual(['/v27.0/2001', '/v27.0/2002']);

    accounts = [];
    expect(pagesOf((await connectOnce()).location!).map((page) => page.name)).toEqual(['Business Page']);
    chosen.pages = {};
    expect((await connectOnce()).location).toBe('/facebook/connected#error=failed');
  });

  it('says what went wrong: cancelled, no Page chosen, or a failed step', async () => {
    const started = await call(connectHandler);
    const state = new URL(started.location!).searchParams.get('state')!;
    const cancelled = await call(callbackHandler, { query: { error: 'access_denied', state }, cookie: cookieOf(started) });
    expect(cancelled.location).toBe('/facebook/connected#error=cancelled');

    accounts = [];
    expect((await connectOnce()).location).toBe('/facebook/connected#error=no-pages');
    expect((await connectOnce('bad-code')).location).toBe('/facebook/connected#error=failed');
    /* No state cookie: another browser, or the link was used already. */
    expect((await call(callbackHandler, { query: { code: 'good-code', state } })).location).toBe('/facebook/connected#error=failed');
  });

  it('comes back to the Connect window when it started in one, which then closes', async () => {
    expect((await connectOnce('good-code', { popup: '1' })).location).toMatch(/^\/facebook\/connected\?popup=1#pages=/);
    expect((await connectOnce('bad-code', { popup: '1' })).location).toBe('/facebook/connected?popup=1#error=failed');
    expect((await connectOnce('good-code', { popup: 'yes' })).location).toMatch(/^\/facebook\/connected#pages=/);
  });
});

describe('sealed tokens', () => {
  it('open only with the same secret, for what they were sealed for, unchanged', () => {
    const sealed = sealToken('page-token', SECRET, 'facebook page');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('page-token');
    expect(unsealToken(sealed, SECRET, 'facebook page')).toBe('page-token');
    expect(unsealToken(sealed, 'y'.repeat(40), 'facebook page')).toBeNull();
    expect(unsealToken(sealed, SECRET, 'instagram account')).toBeNull();
    expect(unsealToken(`${sealed.slice(0, -2)}AA`, SECRET, 'facebook page')).toBeNull();
    expect(unsealToken('page-token', SECRET, 'facebook page')).toBeNull();
  });
});

describe('Facebook comments', () => {
  it('reads one comment from Meta\'s stream', () => {
    const now = Date.parse('2026-12-21T20:00:00Z');
    expect(readFacebookComment({
      id: '111_222', created_time: '2026-12-21T19:59:58+0000', from: { id: '42', name: 'Viewer One' }, message: 'hello\nthere',
    }, now)).toEqual({ type: 'chat', id: '111_222', senderId: '42', username: 'Viewer One', text: 'hello there', timestamp: now - 2000 });
    /* Meta leaves out who wrote it when they haven't allowed it. */
    expect(readFacebookComment({ id: '111_223', message: 'hi' }, now)).toMatchObject({ senderId: 'comment:111_223', username: 'Facebook user', timestamp: now });
    expect(readFacebookComment({ id: '111_224', message: '  ' }, now)).toBeNull();
    expect(readFacebookComment({ message: 'no id' }, now)).toBeNull();
    expect(readFacebookComment('nope', now)).toBeNull();
  });

  async function connectedPage(): Promise<string> {
    const [page] = await saveFacebookPages([{ pageId: '1001', handle: 'gxufy.streams', name: 'Gxufy Streams', token: 'page-token-1001' }]);
    return page!.page;
  }

  function listen(name: string) {
    const got: any[] = [];
    const stop = subscribeFacebook(name, (data) => got.push(data));
    return { got, stop };
  }

  it('passes a live Page\'s comments on to every overlay showing it', async () => {
    live['1001'] = { id: '555000', status: 'LIVE' };
    const page = await connectedPage();
    const first = listen(page);
    await vi.waitFor(() => expect(comments).toHaveLength(1));
    expect(comments[0]).toMatchObject({ liveId: '555000', token: 'page-token-1001' });
    await vi.waitFor(() => expect(first.got.at(-1)).toEqual({ type: 'status', status: 'connected' }));

    /* The same Page, written another way. */
    const second = listen('GxufyStreams');
    comments[0]!.push({ id: '555000_1', created_time: new Date().toISOString(), from: { id: '42', name: 'Viewer One' }, message: 'first!' });
    comments[0]!.push({ id: '555000_1', created_time: new Date().toISOString(), from: { id: '42', name: 'Viewer One' }, message: 'first!' });
    await vi.waitFor(() => expect(second.got.filter((e) => e.type === 'chat')).toHaveLength(1));
    expect(first.got.filter((e) => e.type === 'chat')).toEqual([
      expect.objectContaining({ id: '555000_1', username: 'Viewer One', text: 'first!' }),
    ]);
    /* One reader for both. */
    expect(comments).toHaveLength(1);

    /* An overlay that opens later gets the recent comments too. */
    const later = listen(page);
    expect(later.got.map((e) => e.type)).toEqual(['status', 'chat']);
  });

  it('knows the Page\'s own comments as the streamer\'s, who may run commands', async () => {
    live['1001'] = { id: '555000', status: 'LIVE' };
    const { got } = listen(await connectedPage());
    await vi.waitFor(() => expect(comments).toHaveLength(1));
    comments[0]!.push({ id: '555000_1', from: { id: '42', name: 'Gxufy Streams' }, message: 'not really' });
    comments[0]!.push({ id: '555000_2', from: { id: '1001', name: 'Gxufy Streams' }, message: '!flosschat clear' });
    await vi.waitFor(() => expect(got.filter((e) => e.type === 'chat')).toHaveLength(2));

    const messages: UnifiedMessage[] = [];
    let source: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal('EventSource', class { constructor() { source = this as typeof source; } close() {} });
    const connector = createFacebookConnector({ page: 'gxufy.streams', onMessage: (m) => messages.push(m), onDelete: () => {}, onStatus: () => {} });
    connector.start();
    for (const event of got) source.onmessage!({ data: JSON.stringify({ ...event, timestamp: Date.now() + 5 }) });
    connector.stop();
    const channels = { facebook: 'gxufy.streams' };
    expect(messages.map((m) => [m.badges.map((b) => b.type), multichatAccessLevel(m, channels)])).toEqual([[[], 0], [['broadcaster'], 1000]]);
  });

  it('says when the Page isn\'t live, isn\'t connected, or needs connecting again', async () => {
    const page = await connectedPage();
    const offline = listen(page);
    await vi.waitFor(() => expect(offline.got.at(-1)).toEqual({ type: 'status', status: 'offline', detail: 'Not live on Facebook' }));
    expect(comments).toHaveLength(0);
    offline.stop();
    resetFacebookHubForTests();

    live['1001'] = 'token';
    const revoked = listen(page);
    await vi.waitFor(() => expect(revoked.got.at(-1)).toEqual({ type: 'status', status: 'error', detail: 'Connect Facebook again on FlossChat' }));
    /* The generator offers to connect it again, until it is. */
    expect((await call(pageHandler, { query: { name: page } })).body).toEqual({ name: null });
    await connectOnce();
    expect((await call(pageHandler, { query: { name: page } })).body).toEqual({ name: 'Gxufy Streams' });
    /* So too when its token was sealed with another key. */
    vi.stubEnv('FLOSSCHAT_SESSION_SECRET', 'y'.repeat(40));
    expect((await call(pageHandler, { query: { name: page } })).body).toEqual({ name: null });
    vi.stubEnv('FLOSSCHAT_SESSION_SECRET', SECRET);

    const unknown = listen('nobody');
    await vi.waitFor(() => expect(unknown.got.at(-1)).toEqual({ type: 'status', status: 'error', detail: 'This Facebook Page is not connected to FlossChat' }));
    expect(() => subscribeFacebook('not a name', () => {})).toThrow();
  });

  it('gives the viewer counter how many are watching, asking Meta once for everyone', async () => {
    const page = await connectedPage();
    const count = async (name: string) => (await call(viewersHandler, { query: { facebook: name } })).body;
    const asked = () => requests.filter((url) => url.pathname.endsWith('/live_videos'));
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const later = () => { now += FACEBOOK_VIEWERS_CACHE_MS + VIEWER_CACHE_TTL_MS; };

    live['1001'] = { id: '5001', status: 'LIVE', live_views: 1234 };
    expect(await count(page)).toEqual({ facebook: { live: true, viewers: 1234 } });
    expect(await count('https://www.facebook.com/GxufyStreams')).toEqual({ facebook: { live: true, viewers: 1234 } });
    expect(await facebookViewers(page)).toEqual({ live: true, viewers: 1234 });
    expect(asked()).toHaveLength(1);
    expect(asked()[0]!.searchParams.get('fields')).toBe('status,live_views');

    /* Someone asking just before Meta's answer is too old doesn't make it last any longer. */
    now += FACEBOOK_VIEWERS_CACHE_MS - 1_000;
    live['1001'] = { id: '5001', status: 'LIVE', live_views: 1300 };
    expect(await count(page)).toEqual({ facebook: { live: true, viewers: 1234 } });
    now += VIEWER_FRESH_TTL_MS;
    expect(await count(page)).toEqual({ facebook: { live: true, viewers: 1300 } });
    expect(asked()).toHaveLength(2);

    later();
    live['1001'] = { id: '5001', status: 'LIVE' };
    expect(await count(page)).toEqual({ facebook: { live: true, viewers: null } });
    later();
    live['1001'] = null;
    expect(await count(page)).toEqual({ facebook: { live: false, viewers: null } });

    /* No answer, or no such Page: nothing is said about it, and the chat's connection isn't blamed. */
    live['1001'] = 'token';
    now += VIEWER_CACHE_STALE_IF_ERROR_MS + FACEBOOK_VIEWERS_CACHE_MS;
    expect(await count(page)).toEqual({});
    expect(await count(page)).toEqual({});
    expect(asked()).toHaveLength(5);
    expect((await call(pageHandler, { query: { name: page } })).body).toEqual({ name: 'Gxufy Streams' });
    expect(await count('nobody')).toEqual({});
    expect(asked()).toHaveLength(5);
  });

  it('starts by itself when the Page is connected while an overlay waits for it', async () => {
    live['1001'] = { id: '555000', status: 'LIVE' };
    const waiting = listen('gxufystreams');
    await vi.waitFor(() => expect(waiting.got.at(-1)).toMatchObject({ status: 'error' }));
    await connectOnce();
    await vi.waitFor(() => expect(waiting.got.at(-1)).toEqual({ type: 'status', status: 'connected' }));
  });
});
