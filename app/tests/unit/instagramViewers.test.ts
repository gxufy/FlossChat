/*
 * Instagram's live viewer count: "Count viewers" signs in to the Facebook Page
 * an account is linked to, and /api/viewers counts with that Page's token
 * (lib/server/facebookConnect, instagramViewers), against a pretend Meta.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import callbackHandler from '@/api/facebook/callback';
import connectHandler from '@/api/facebook/connect';
import accountHandler from '@/api/instagram/account';
import viewersHandler, { resetViewerResourcesForTests } from '@/api/viewers';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { facebookConnect } from '@/lib/server/facebookConnect';
import { facebookPage } from '@/lib/server/facebookPages';
import { INSTAGRAM_VIEWERS_CACHE_MS, resetInstagramViewersForTests } from '@/lib/server/instagramViewers';
import { __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import { buildViewerCounterQuery, DEFAULT_STYLE, parseViewerCounterConfig } from '@/lib/viewerCounterConfig';

let dir = '';
let requests: URL[];
let linked: Record<string, unknown>;
let live: { status: number; body: unknown };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakeMeta(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input));
  requests.push(url);
  const p = url.pathname.replace('/v27.0', '');
  const token = url.searchParams.get('access_token');
  if (url.hostname !== 'graph.facebook.com') throw new Error(`unexpected request to ${url.href}`);
  if (p === '/oauth/access_token') return json({ access_token: url.searchParams.get('code') ? 'short' : 'long' });
  if (p === '/me/accounts') {
    return json({ data: Object.keys(linked).map((id) => ({ id, name: `Page ${id}`, username: `page${id}`, access_token: `page-token-${id}` })) });
  }
  if (p === '/debug_token') return json({ data: { granular_scopes: [] } });
  const page = p.slice(1);
  if (page in linked && token === `page-token-${page}`) {
    const account = linked[page];
    return account === 'refused' ? json({ error: { code: 100, message: 'no' } }, 400) : json({ id: page, ...(account ? { instagram_business_account: account } : {}) });
  }
  if (p === '/17841/live_media' && token === 'page-token-1001') return json(live.body, live.status);
  return json({ error: { code: 100, message: 'unknown' } }, 400);
}

type Result = { status: number; body: any; location: string; cookie: string };

async function call(handler: (req: ApiRequest, res: ApiResponse) => unknown, query: Record<string, string> = {}, cookie = ''): Promise<Result> {
  const result: Result = { status: 200, body: undefined, location: '', cookie: '' };
  const headers: Record<string, unknown> = {};
  const res = {
    setHeader(name: string, value: unknown) { headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    end() { return this; },
    redirect(code: number, url: string) { result.status = code; result.location = url; return this; },
  } as unknown as ApiResponse;
  await handler({
    method: 'GET', query, headers: { host: 'localhost:3000', cookie }, socket: { remoteAddress: '203.0.113.42' },
  } as unknown as ApiRequest, res);
  result.cookie = [headers['set-cookie']].flat().map((c) => String(c).split(';')[0]!).filter((c) => !c.endsWith('=')).join('; ');
  return result;
}

async function countViewers(query: Record<string, string> = { popup: '1' }, answer: Record<string, string> = { code: 'good' }): Promise<string> {
  const started = await call(connectHandler, { for: 'instagram', ...query });
  const state = new URL(started.location).searchParams.get('state')!;
  return (await call(callbackHandler, { ...answer, state }, started.cookie)).location;
}

const count = async () => (await call(viewersHandler, { instagram: 'gxufy.live' })).body;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
  dir = mkdtempSync(path.join(tmpdir(), 'fc-igviewers-'));
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('FACEBOOK_APP_ID', '1234567890');
  vi.stubEnv('FACEBOOK_APP_SECRET', 'meta-app-secret');
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', 'x'.repeat(40));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', path.join(dir, 'supporters.db'));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  requests = [];
  linked = { 1001: { id: '17841', username: 'Gxufy.Live' } };
  live = { status: 200, body: { data: [{ live_status: 'STARTED', current_live_viewer_count: 128 }] } };
  vi.stubGlobal('fetch', vi.fn(fakeMeta));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  facebookConnect.resetLimitsForTests();
  resetInstagramViewersForTests();
  resetViewerResourcesForTests();
  __closeSupporterStoresForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe('Count viewers', () => {
  it('asks Facebook for the one permission more, and only then', async () => {
    const scope = (location: string) => new URL(location).searchParams.get('scope');
    const started = await call(connectHandler, { for: 'instagram', popup: '1' });
    expect(scope(started.location)).toBe('pages_show_list,pages_read_engagement,instagram_basic');
    /* The address Meta already knows. */
    expect(new URL(started.location).searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/facebook/callback');
    for (const other of [undefined, 'toString', 'x']) {
      expect(scope((await call(connectHandler, other ? { for: other } : {})).location)).not.toContain('instagram');
    }
  });

  it('finds the account linked to the Page and keeps that Page\'s token sealed, apart from the chat\'s', async () => {
    linked[1002] = null;
    linked[1003] = 'refused';
    const back = await countViewers();
    expect(back).toBe(`/instagram/viewers?popup=1#pages=${encodeURIComponent('[{"page":"gxufy.live","name":"gxufy.live"}]')}`);
    expect(await countViewers({})).toMatch(/^\/instagram\/viewers#pages=/);
    expect(await facebookPage('page1001')).toBeNull();
    __closeSupporterStoresForTests();
    expect(readFileSync(path.join(dir, 'supporters.db')).includes('page-token')).toBe(false);
  });

  it('says what went wrong', async () => {
    expect(await countViewers({ popup: '1' }, { error: 'access_denied' })).toBe('/instagram/viewers?popup=1#error=cancelled');
    linked = { 1001: null };
    expect(await countViewers()).toBe('/instagram/viewers?popup=1#error=no-instagram');
    linked = { 1001: 'refused' };
    expect(await countViewers({})).toBe('/instagram/viewers#error=failed');
    linked = {};
    expect(await countViewers()).toBe('/instagram/viewers?popup=1#error=no-pages');
  });

  it('keeps what it is for on the way to the main address', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await call(connectHandler, { for: 'instagram', popup: '1' })).location).toBe('https://flosschat.app/api/facebook/connect?popup=1&for=instagram');
    expect((await call(connectHandler, { popup: '1' })).location).toBe('https://flosschat.app/api/facebook/connect?popup=1');
    expect((await call(connectHandler)).location).toBe('https://flosschat.app/api/facebook/connect');
  });
});

describe('the count', () => {
  it('is the live video\'s, asked at most every half minute', async () => {
    await countViewers();
    expect(await count()).toEqual({ instagram: { live: true, viewers: 128 } });
    const asked = () => requests.filter((url) => url.pathname.endsWith('/live_media'));
    expect(asked()[0]!.searchParams.get('fields')).toBe('live_status,current_live_viewer_count');
    expect(asked()[0]!.searchParams.get('appsecret_proof')).toMatch(/^[0-9a-f]{64}$/);
    vi.setSystemTime(Date.now() + INSTAGRAM_VIEWERS_CACHE_MS - 1_000);
    await count();
    expect(asked()).toHaveLength(1);

    for (const [data, answer] of [
      [[], { live: false, viewers: null }],
      [[{ live_status: 'PREVIEW', current_live_viewer_count: 0 }], { live: false, viewers: null }],
      [[{ live_status: 'STARTED' }], { live: true, viewers: null }],
      [[{ live_status: 'STARTED', current_live_viewer_count: 0 }], { live: true, viewers: 0 }],
    ] as const) {
      live.body = { data };
      vi.setSystemTime(Date.now() + INSTAGRAM_VIEWERS_CACHE_MS + 1_000);
      expect(await count()).toEqual({ instagram: answer });
    }
  });

  it('is left out for an account nobody connected, and offered again once Meta refuses', async () => {
    const offered = async (name = 'gxufy.live') => (await call(accountHandler, { name })).body.viewers;
    expect(await count()).toEqual({});
    expect(await offered()).toBe(false);
    await countViewers();
    expect(await offered('https://instagram.com/Gxufy.Live')).toBe(true);
    live = { status: 400, body: { error: { code: 190, message: 'expired' } } };
    expect(await count()).toEqual({});
    expect(await offered()).toBe(false);
    /* Connecting again counts at once. */
    live = { status: 200, body: { data: [{ live_status: 'STARTED', current_live_viewer_count: 5 }] } };
    await countViewers();
    expect(await offered()).toBe(true);
    vi.setSystemTime(Date.now() + 1_000);
    resetViewerResourcesForTests();
    expect(await count()).toEqual({ instagram: { live: true, viewers: 5 } });
    vi.stubEnv('FACEBOOK_APP_ID', '');
    expect(await offered()).toBeNull();
  });

  it('has its place in the counter\'s link', () => {
    const query = buildViewerCounterQuery({ twitch: 'gxufy', instagram: 'https://www.instagram.com/Gxufy.Live/' }, DEFAULT_STYLE);
    expect(query).toMatch(/^twitch=gxufy&instagram=gxufy\.live&/);
    expect(parseViewerCounterConfig(Object.fromEntries(new URLSearchParams(query))).channels).toEqual({ twitch: 'gxufy', instagram: 'gxufy.live' });
    expect(buildViewerCounterQuery({ twitch: 'gxufy', instagram: 'two words' }, DEFAULT_STYLE)).toBe(buildViewerCounterQuery({ twitch: 'gxufy' }, DEFAULT_STYLE));
  });
});
