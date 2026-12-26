/* Instagram accounts: Connect Instagram (Meta's sign-in, faked here), the
 * webhook that brings live comments, and the overlays they go to. The store is
 * a real file in a temp folder. */
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import connectHandler from '@/api/instagram/connect';
import callbackHandler from '@/api/instagram/callback';
import accountHandler from '@/api/instagram/account';
import webhookHandler from '@/api/instagram/webhook';
import { instagramConnect } from '@/lib/server/instagramConnect';
import { instagramAccount, keepInstagramAccount, saveInstagramAccount } from '@/lib/server/instagramAccounts';
import {
  INSTAGRAM_LATE_MS,
  INSTAGRAM_RECENT_MAX,
  readInstagramWebhook,
  receiveInstagramWebhook,
  resetInstagramHubForTests,
  subscribeInstagram,
} from '@/lib/server/instagramHub';
import { instagramName } from '@/lib/instagramName';
import { buildMultichatQuery, MULTICHAT_GENERATOR_DEFAULT_CHANNELS, MULTICHAT_GENERATOR_DEFAULTS } from '@/lib/multichatConfig';
import { __closeSupporterStoresForTests } from '@/lib/server/supporterStore';

const APP_SECRET = 'instagram-app-secret';
const META_SECRET = 'meta-app-secret';
const VERIFY = 'a-long-verify-token';
const DAY = 24 * 60 * 60_000;
let dir = '';
let storePath = '';

type Result = { status: number; body: any; headers: Record<string, unknown>; location?: string };

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { method?: string; query?: Record<string, string>; cookie?: string; headers?: Record<string, string>; raw?: string } = {},
): Promise<Result> {
  const result: Result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    send(value: unknown) { result.body = value; return this; },
    redirect(code: number, url: string) { result.status = code; result.location = url; return this; },
  } as unknown as ApiResponse;
  const req = Object.assign(Readable.from(init.raw === undefined ? [] : [Buffer.from(init.raw)]), {
    method: init.method ?? 'GET',
    query: init.query ?? {},
    headers: { host: 'localhost:3000', ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers },
    socket: { remoteAddress: '203.0.113.42' },
  }) as unknown as ApiRequest;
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

/* ---- A pretend Instagram ---- */

let me: Record<string, unknown>;
let permissions: unknown;
let wrapped: boolean;
let refresh: () => Response;
let requests: Array<{ url: URL; method: string; form: URLSearchParams }>;

async function fakeInstagram(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const form = new URLSearchParams(String(init?.body ?? ''));
  const method = init?.method ?? 'GET';
  requests.push({ url, method, form });
  const answer = (body: object) => json(wrapped ? { data: [body] } : body);
  const token = url.searchParams.get('access_token');
  switch (`${method} ${url.host}${url.pathname}`) {
    case 'POST api.instagram.com/oauth/access_token':
      if (form.get('code') !== 'good-code' || form.get('client_secret') !== APP_SECRET) {
        return json({ error_type: 'OAuthException', code: 400, error_message: 'Invalid authorization code' }, 400);
      }
      return answer({ access_token: 'short-token', user_id: '17840001', permissions });
    case 'GET graph.instagram.com/access_token':
      return token === 'short-token' && url.searchParams.get('client_secret') === APP_SECRET
        ? json({ access_token: 'long-token', token_type: 'bearer', expires_in: 60 * 86_400 }) : json({ error: { code: 190 } }, 400);
    case 'GET graph.instagram.com/v27.0/me':
      return token === 'long-token' ? answer(me) : json({ error: { code: 190 } }, 400);
    case 'POST graph.instagram.com/v27.0/17840001/subscribed_apps':
      return json({ success: url.searchParams.get('subscribed_fields') === 'live_comments' && token === 'long-token' });
    case 'GET graph.instagram.com/refresh_access_token':
      return refresh();
  }
  throw new Error(`unexpected request to ${method} ${url.href}`);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-instagram-'));
  storePath = path.join(dir, 'supporters.db');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('INSTAGRAM_APP_ID', '1234567890');
  vi.stubEnv('INSTAGRAM_APP_SECRET', APP_SECRET);
  vi.stubEnv('INSTAGRAM_WEBHOOK_VERIFY_TOKEN', VERIFY);
  vi.stubEnv('FACEBOOK_APP_SECRET', META_SECRET);
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', 'x'.repeat(40));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  instagramConnect.resetLimitsForTests();
  me = { user_id: '17840001', username: 'Gxufy.Live' };
  permissions = 'instagram_business_basic,instagram_business_manage_comments';
  wrapped = true;
  refresh = () => json({ access_token: 'renewed-token', token_type: 'bearer', expires_in: 60 * 86_400 });
  requests = [];
  vi.stubGlobal('fetch', vi.fn(fakeInstagram));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  resetInstagramHubForTests();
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

const save = (expiresAt = Date.now() + 60 * DAY, over: object = {}) =>
  saveInstagramAccount({ accountId: '17840001', username: 'gxufy.live', token: 'long-token', expiresAt, ...over });

let comments = 0;
/** One live comment as Meta sends it. */
function comment(text: string, over: { id?: string; from?: object } = {}) {
  comments += 1;
  return { id: over.id ?? `9${comments}`, from: over.from ?? { id: '42', username: 'viewer.one' }, text, media: { id: '77', media_product_type: 'LIVE' } };
}
const webhook = (value: object, field = 'live_comments', time = Date.now(), id = '17840001') =>
  ({ object: 'instagram', entry: [{ id, time, changes: [{ field, value }] }] });

function listen(name: string) {
  const got: any[] = [];
  const stop = subscribeInstagram(name, (data) => got.push(data));
  return { got, stop, chat: () => got.filter((event) => event.type === 'chat').map((event) => event.text) };
}

describe('an Instagram username', () => {
  it('is read from what is typed or from the profile\'s link', () => {
    for (const [typed, name] of [
      ['gxufy', 'gxufy'], [' @Gxufy.Live ', 'gxufy.live'], ['_g_', '_g_'], ['https://www.instagram.com/Gxufy.Live/', 'gxufy.live'],
      ['instagram.com/gxufy?igsh=abc', 'gxufy'], ['m.instagram.com/gxufy/reels/', 'gxufy'], ['https://www.instagram.com/stories/gxufy/123/', 'gxufy'],
    ] as const) expect(instagramName(typed), typed).toBe(name);
    for (const typed of ['', 'two words', '..', 'instagram.com', 'https://www.instagram.com/', 'https://www.instagram.com/p/Cabc123/', 'instagram.com/reel/abc', 'https://example.com/gxufy', 'g'.repeat(31), 'gxufy&x=1', null, 7]) {
      expect(instagramName(typed), String(typed)).toBe('');
    }
  });

  it('goes into the overlay link only once it is one', () => {
    const link = (instagram: string) => buildMultichatQuery({ ...MULTICHAT_GENERATOR_DEFAULT_CHANNELS, twitch: 'a', instagram }, MULTICHAT_GENERATOR_DEFAULTS);
    expect(link('https://www.instagram.com/Gxufy.Live/')).toContain('instagram=gxufy.live&');
    expect(link('two words')).toBe(link(''));
  });
});

describe('Connect Instagram', () => {
  it('is off until all three keys are set', async () => {
    for (const key of ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_WEBHOOK_VERIFY_TOKEN']) {
      const before = process.env[key]!;
      vi.stubEnv(key, '');
      expect((await call(connectHandler)).status).toBe(404);
      expect((await call(webhookHandler)).status).toBe(404);
      expect((await call(accountHandler)).body).toEqual({ ready: false });
      vi.stubEnv(key, before);
    }
    expect((await call(accountHandler)).body).toEqual({ ready: true });
  });

  it('sends the streamer to Instagram\'s own sign-in, for reading comments', async () => {
    const started = await call(connectHandler);
    expect(started.status).toBe(302);
    const url = new URL(started.location!);
    expect(url.origin + url.pathname).toBe('https://www.instagram.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('1234567890');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/instagram/callback');
    expect(url.searchParams.get('scope')).toBe('instagram_business_basic,instagram_business_manage_comments');
    expect(cookieOf(started)).toMatch(/^fc_oauth=/);
  });

  it.each([true, false])('keeps the account with its token sealed and asks for its comments (answers in a list: %s)', async (inList) => {
    wrapped = inList;
    permissions = inList ? permissions : ['instagram_business_basic', 'instagram_business_manage_comments'];
    const done = await connectOnce('good-code', { popup: '1' });
    expect(done.location).toBe(`/instagram/connected?popup=1#pages=${encodeURIComponent('[{"page":"gxufy.live","name":"gxufy.live"}]')}`);
    expect(requests.map(({ method, url }) => `${method} ${url.pathname}`)).toEqual([
      'POST /oauth/access_token', 'GET /access_token', 'GET /v27.0/me', 'POST /v27.0/17840001/subscribed_apps',
    ]);
    expect((await call(accountHandler, { query: { name: '@Gxufy.Live' } })).body).toEqual({ name: 'gxufy.live', viewers: null });
    expect((await call(accountHandler, { query: { name: 'nobody' } })).body).toEqual({ name: null, viewers: null });
    __closeSupporterStoresForTests();
    expect(readFileSync(storePath).includes('long-token')).toBe(false);
  });

  it('says what went wrong: cancelled, comments turned off, or a failed step', async () => {
    const started = await call(connectHandler);
    const state = new URL(started.location!).searchParams.get('state')!;
    const cancelled = await call(callbackHandler, { query: { error: 'access_denied', state }, cookie: cookieOf(started) });
    expect(cancelled.location).toBe('/instagram/connected#error=cancelled');
    expect((await call(callbackHandler, { query: { code: 'good-code', state } })).location).toBe('/instagram/connected#error=failed');
    expect((await connectOnce('bad-code')).location).toBe('/instagram/connected#error=failed');

    permissions = 'instagram_business_basic';
    expect((await connectOnce()).location).toBe('/instagram/connected#error=no-comments');
    expect(await instagramAccount('gxufy.live')).toBeNull();
  });

  it('gives a username to the account that has it now', async () => {
    await save();
    await save(undefined, { accountId: '17840002' });
    expect(await instagramAccount('gxufy.live')).toEqual({ accountId: '17840002', username: 'gxufy.live' });
    await save(undefined, { accountId: '17840002', username: 'renamed' });
    expect(await instagramAccount('gxufy.live')).toBeNull();
  });
});

describe('an account\'s 60-day token', () => {
  it('is renewed while an overlay uses it, once it is ten days old', async () => {
    const now = Date.now();
    await save(now + 55 * DAY);
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(true);
    expect(requests).toHaveLength(0);

    await save(now + 45 * DAY);
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url.searchParams.get('access_token')).toBe('long-token');
    /* The new one lasts 60 days again. */
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('needs connecting again once Meta refuses it or it ran out, not when Meta is down', async () => {
    const now = Date.now();
    await save(now + 45 * DAY);
    refresh = () => json({ error: { message: 'down', code: 2 } }, 503);
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(true);
    /* The generator says the same: connected, or to be connected (again). */
    const shown = async () => (await call(accountHandler, { query: { name: 'gxufy.live' } })).body.name;
    expect(await shown()).toBe('gxufy.live');
    refresh = () => json({ error: { message: 'Error validating access token', code: 190 } }, 400);
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(false);
    expect(await shown()).toBeNull();
    await connectOnce();
    expect(await shown()).toBe('gxufy.live');
    await save(now - 1);
    expect(await keepInstagramAccount('gxufy.live', undefined, now)).toBe(false);
    expect(await shown()).toBeNull();
  });
});

describe('the webhook', () => {
  const sign = (raw: string, secret = APP_SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  const post = (raw: string, signature?: string) =>
    call(webhookHandler, { method: 'POST', raw, headers: signature ? { 'x-hub-signature-256': signature } : {} });

  it('answers Meta\'s check of the address only with our verify token', async () => {
    const query = { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '1158201444' };
    expect(await call(webhookHandler, { query })).toMatchObject({ status: 200, body: '1158201444' });
    expect((await call(webhookHandler, { query: { ...query, 'hub.verify_token': 'guess' } })).status).toBe(403);
    expect((await call(webhookHandler, { query: { ...query, 'hub.challenge': '<script>' } })).status).toBe(403);
    expect((await call(webhookHandler)).status).toBe(403);
    expect((await call(webhookHandler, { method: 'PUT' })).status).toBe(405);
  });

  it('passes on only what Meta signed', async () => {
    await save();
    const overlay = listen('gxufy.live');
    await vi.waitFor(() => expect(overlay.got.at(-1)).toEqual({ type: 'status', status: 'connected' }));

    const forged = JSON.stringify(webhook(comment('forged')));
    expect((await post(forged)).status).toBe(400);
    expect((await post(forged, sign(forged, 'guess'))).status).toBe(400);
    expect((await post(`${forged} `, sign(forged))).status).toBe(400);
    expect((await post('{oops', sign('{oops'))).status).toBe(400);
    const huge = JSON.stringify({ pad: 'x'.repeat(1024 * 1024) });
    expect((await post(huge, sign(huge))).status).toBe(400);
    expect(overlay.chat()).toEqual([]);

    /* Either of the app's two secrets, and accents as they were sent. */
    for (const [text, secret] of [['¿qué tal? 🔥', APP_SECRET], ['second', META_SECRET]] as const) {
      const raw = JSON.stringify(webhook(comment(text)));
      expect((await post(raw, sign(raw, secret))).status).toBe(200);
    }
    expect(overlay.chat()).toEqual(['¿qué tal? 🔥', 'second']);
  });

  it('reads live comments in each shape Meta\'s docs show, and nothing else', () => {
    const now = Date.parse('2026-12-22T20:00:00Z');
    const value = { ...comment('hello\nthere'), id: '555' };
    const event = { type: 'chat', id: '555', senderId: '42', username: 'viewer.one', text: 'hello there', timestamp: now - 2000 };
    expect(readInstagramWebhook(webhook(value, 'live_comments', now - 2000), now)).toEqual([{ accountId: '17840001', event }]);
    /* Seconds, and the change in the entry itself. */
    expect(readInstagramWebhook({ object: 'instagram', entry: [{ id: '17840001', time: now / 1000 - 2, field: 'comments', value }] }, now)).toEqual([{ accountId: '17840001', event }]);

    /* A comment on a post, too old, or not readable. */
    expect(readInstagramWebhook(webhook({ ...value, media: { id: '1', media_product_type: 'FEED' } }, 'comments', now), now)).toEqual([]);
    expect(readInstagramWebhook(webhook(value, 'messages', now), now)).toEqual([]);
    expect(readInstagramWebhook(webhook(value, 'live_comments', now - INSTAGRAM_LATE_MS - 1000), now)).toEqual([]);
    for (const bad of [{ ...value, id: '' }, { ...value, from: {} }, { ...value, text: '  ' }, {}]) {
      expect(readInstagramWebhook(webhook(bad, 'live_comments', now), now)).toEqual([]);
    }
    for (const body of [null, 'x', [], { object: 'page', entry: [] }, { object: 'instagram' }, { object: 'instagram', entry: [null, 7] }]) {
      expect(readInstagramWebhook(body, now)).toEqual([]);
    }
  });
});

describe('Instagram comments on overlays', () => {
  it('reach every overlay showing the account, once each, and later ones catch up', async () => {
    await save();
    await save(undefined, { accountId: '17840002', username: 'someone.else' });
    const first = listen('gxufy.live');
    const second = listen('@Gxufy.Live');
    const other = listen('someone.else');
    await vi.waitFor(() => expect(other.got.at(-1)).toEqual({ type: 'status', status: 'connected' }));

    const one = webhook(comment('first!'));
    receiveInstagramWebhook(one);
    receiveInstagramWebhook(one);
    receiveInstagramWebhook(webhook(comment('for nobody'), 'live_comments', Date.now(), '999'));
    expect(first.chat()).toEqual(['first!']);
    expect(second.chat()).toEqual(['first!']);
    expect(other.chat()).toEqual([]);

    first.stop();
    second.stop();
    /* Said while no overlay was open, moments ago: it still shows. */
    receiveInstagramWebhook(webhook(comment('second')));
    const later = listen('gxufy.live');
    await vi.waitFor(() => expect(later.chat()).toEqual(['first!', 'second']));
    expect(first.chat()).toEqual(['first!']);

    for (let i = 0; i < INSTAGRAM_RECENT_MAX + 20; i += 1) receiveInstagramWebhook(webhook(comment(`line ${i}`)));
    const last = listen('gxufy.live');
    expect(last.chat()).toHaveLength(INSTAGRAM_RECENT_MAX);
    expect(last.chat().at(-1)).toBe(`line ${INSTAGRAM_RECENT_MAX + 19}`);
  });

  it('start by themselves once the account is connected, and say when it must be connected again', async () => {
    const waiting = listen('gxufy.live');
    await vi.waitFor(() => expect(waiting.got.at(-1)).toEqual({
      type: 'status', status: 'error', detail: 'This Instagram account is not connected to FlossChat',
    }));
    await connectOnce();
    await vi.waitFor(() => expect(waiting.got.at(-1)).toEqual({ type: 'status', status: 'connected' }));
    receiveInstagramWebhook(webhook(comment('hello')));
    expect(waiting.chat()).toEqual(['hello']);
    waiting.stop();

    await save(Date.now() - 1);
    const expired = listen('gxufy.live');
    await vi.waitFor(() => expect(expired.got).toContainEqual({ type: 'status', status: 'error', detail: 'Connect Instagram again on FlossChat' }));
    expect(() => subscribeInstagram('not a name', () => {})).toThrow();
  });
});
