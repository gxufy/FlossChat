/* The paint a chatter picks for FlossChat on /badges: saving a pick (signed
 * in, our own pages only), the list overlays read and the fingerprint that
 * tells them to reload it; and the 7TV account lookup /badges links with
 * (read from 7TV without signing in). The supporter store is a real file in a
 * temp folder; 7TV is faked. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import paintHandler, { __resetPaintLimitForTests } from '@/api/badges/paint';
import accountHandler, { __resetSevenTVAccountLimitForTests } from '@/api/badges/seventv-account';
import layoutHandler, { __resetLayoutLimitForTests } from '@/api/badges/layout';
import layoutsHandler from '@/api/twitch/flosschat-layouts';
import meHandler from '@/api/auth/me';
import versionHandler from '@/api/twitch/gxufy-badges-version';
import { writeSession } from '@/lib/server/session';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import { __resetGxufyBadgesCacheForTests } from '@/lib/server/gxufyBadges';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';
import {
  SEVENTV_ACCOUNT_TTL_MS,
  __resetSevenTVAccountsForTests,
  parseSevenTVAccount,
  sevenTVAccountId,
} from '@/lib/server/sevenTVAccount';

const SECRET = 'x'.repeat(40);
const ORIGIN = 'http://localhost:3000';
const VIEWER = { id: '555', login: 'viewer', displayName: 'Viewer' };
let dir = '';
let storePath = '';

type Result = { status: number; body: any; headers: Record<string, unknown> };

function makeRes() {
  const result: Result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    end() { return this; },
  } as unknown as ApiResponse;
  return { res, result };
}

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { method?: string; body?: unknown; cookie?: string; origin?: string } = {},
) {
  const { res, result } = makeRes();
  const headers: Record<string, string> = { host: 'localhost:3000' };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.origin) headers.origin = init.origin;
  const req = {
    method: init.method ?? 'GET',
    query: {},
    body: init.body,
    headers,
    socket: { remoteAddress: '203.0.113.41' },
  } as unknown as ApiRequest;
  await handler(req, res);
  return result;
}

async function signedIn(user = VIEWER): Promise<string> {
  const { res, result } = makeRes();
  writeSession(res, user);
  const value = result.headers['set-cookie'];
  const list = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  return list.map((c) => c.split(';')[0]).filter((pair) => !pair.endsWith('=')).join('; ');
}

const SEVENTV_ID = '01GHZ2PCJR00071M75Z649W9ES';
let sevenTVCalls: string[] = [];
let sevenTVAnswer: () => Response;

const sevenTVUser = (user: unknown = { id: SEVENTV_ID }) =>
  new Response(JSON.stringify({ data: { users: { userByConnection: user } } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-paint-'));
  storePath = path.join(dir, 'supporters.db');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GXUFY_SUPPORT_PAGE_ENABLED', '1');
  vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
  vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', SECRET);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  __resetPaintLimitForTests();
  __resetSevenTVAccountLimitForTests();
  __resetLayoutLimitForTests();
  __resetGxufyBadgesCacheForTests();
  __resetSevenTVAccountsForTests();
  resetFixedProviderResourcesForTests();
  sevenTVCalls = [];
  sevenTVAnswer = () => sevenTVUser();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url !== 'https://api.7tv.app/v4/gql') throw new Error(`unexpected request ${url}`);
    expect(init?.redirect).toBe('error');
    sevenTVCalls.push(JSON.parse(String(init?.body)).query);
    return sevenTVAnswer();
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('the 7TV account behind a Twitch account', () => {
  it('asks 7TV only for the account id, by Twitch id', async () => {
    expect(await sevenTVAccountId('555')).toBe(SEVENTV_ID);
    expect(sevenTVCalls).toHaveLength(1);
    expect(sevenTVCalls[0]).toContain('userByConnection(platform: TWITCH, platformId: "555") { id }');
    expect(sevenTVCalls[0]).not.toContain('inventory');
  });

  it('keeps an answer a while and shares one request between callers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await Promise.all([sevenTVAccountId('555'), sevenTVAccountId('555')]);
    await sevenTVAccountId('555');
    expect(sevenTVCalls).toHaveLength(1);
    vi.setSystemTime(Date.now() + SEVENTV_ACCOUNT_TTL_MS + 1);
    await sevenTVAccountId('555');
    expect(sevenTVCalls).toHaveLength(2);
  });

  it('no 7TV account is null; an odd id is null; a bad Twitch id asks nothing; errors throw', async () => {
    expect(parseSevenTVAccount({ data: { users: { userByConnection: null } } })).toBeNull();
    expect(parseSevenTVAccount({ data: { users: { userByConnection: { id: '../../x' } } } })).toBeNull();
    expect(await sevenTVAccountId('not-a-number')).toBeNull();
    expect(sevenTVCalls).toHaveLength(0);
    expect(() => parseSevenTVAccount({ errors: [{ message: 'nope' }] })).toThrow();
    expect(() => parseSevenTVAccount('x')).toThrow();
    sevenTVAnswer = () => new Response('{}', { status: 500 });
    await expect(sevenTVAccountId('556')).rejects.toThrow();
  });
});

describe('GET /api/badges/seventv-account', () => {
  it('gives the signed-in chatter their own 7TV account, and nobody else anything', async () => {
    expect((await call(accountHandler)).status).toBe(401);
    const cookie = await signedIn();
    const answer = await call(accountHandler, { cookie });
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('private, no-store');
    expect(answer.body).toEqual({ sevenTVId: SEVENTV_ID });
    sevenTVAnswer = () => new Response('{}', { status: 502 });
    __resetSevenTVAccountsForTests();
    expect((await call(accountHandler, { cookie })).status).toBe(502);
    expect((await call(accountHandler, { cookie, method: 'POST' })).status).toBe(405);
  });
});

describe('picking a paint (/api/badges/paint)', () => {
  it('saves where their paint comes from, lists it for overlays and changes the fingerprint', async () => {
    const cookie = await signedIn();
    const v1 = (await call(versionHandler)).body.v;
    expect((await call(meHandler, { cookie })).body.paint).toBeNull();

    const saved = await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: 'jiltv' } });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ paint: { source: 'jiltv' } });
    expect((await call(meHandler, { cookie })).body.paint).toEqual({ source: 'jiltv' });
    expect((await call(layoutsHandler)).body).toEqual({ users: { '555': { o: [], h: [], p: { s: 'jiltv' } } } });
    const v2 = (await call(versionHandler)).body.v;
    expect(v2).not.toBe(v1);

    expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: '7tv' } })).body).toEqual({ paint: { source: '7tv' } });
    expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: 'none' } })).body).toEqual({ paint: { source: 'none' } });
    expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: 'auto' } })).body).toEqual({ paint: null });
    /* Saving never asks 7TV anything. */
    expect(sevenTVCalls).toHaveLength(0);
    expect((await call(layoutsHandler)).body).toEqual({ users: {} });
    expect((await call(versionHandler)).body.v).toBe(v1);
  });

  it('a paint pick and a badge layout share one entry', async () => {
    const cookie = await signedIn();
    await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { order: ['7'], hidden: ['bt'] } });
    await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: 'none' } });
    expect((await call(layoutsHandler)).body.users).toEqual({ '555': { o: ['7'], h: ['bt'], p: { s: 'none' } } });
  });

  it('refuses signed-out visitors, other sites, other methods, odd bodies and too many saves', async () => {
    const cookie = await signedIn();
    expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, body: { source: 'none' } })).status).toBe(401);
    expect((await call(paintHandler, { method: 'POST', origin: 'https://evil.example', cookie, body: { source: 'none' } })).status).toBe(403);
    expect((await call(paintHandler, { cookie })).status).toBe(405);
    for (const body of [{}, { source: 'rainbow' }, { source: 7 }, null]) {
      expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body })).status).toBe(400);
    }
    let last = 0;
    for (let index = 0; index < 30; index += 1) {
      last = (await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: index % 2 ? 'none' : 'jiltv' } })).status;
    }
    expect(last).toBe(429);
  });

  it('is hidden while sign-in is not set up', async () => {
    vi.stubEnv('TWITCH_CLIENT_SECRET', '');
    expect((await call(paintHandler, { method: 'POST', origin: ORIGIN, body: { source: 'none' } })).status).toBe(404);
    expect((await call(accountHandler)).status).toBe(404);
  });
});

describe('picking a badge (/api/badges/layout { badge })', () => {
  it('saves which badge shows, lists it for overlays, changes the fingerprint, and goes back to the default', async () => {
    const cookie = await signedIn();
    const v1 = (await call(versionHandler)).body.v;
    expect((await call(meHandler, { cookie })).body.badge).toBeNull();
    const saved = await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { badge: 'jiltv' } });
    expect(saved).toMatchObject({ status: 200, body: { badge: { source: 'jiltv' } } });
    expect((await call(meHandler, { cookie })).body).toMatchObject({ badge: { source: 'jiltv' }, layout: null });
    expect((await call(layoutsHandler)).body).toEqual({ users: { '555': { o: [], h: [], b: { s: 'jiltv' } } } });
    expect((await call(versionHandler)).body.v).not.toBe(v1);
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { badge: 'none' } })).body).toEqual({ badge: { source: 'none' } });
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { badge: 'auto' } })).body).toEqual({ badge: null });
    expect((await call(layoutsHandler)).body).toEqual({ users: {} });
    expect((await call(versionHandler)).body.v).toBe(v1);
  });

  it('keeps the order and visibility when the badge changes, and the badge when they change or reset', async () => {
    const cookie = await signedIn();
    const layout = (body: unknown) => call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body });
    await layout({ order: ['7'], hidden: ['bt'] });
    await layout({ badge: '7tv' });
    await call(paintHandler, { method: 'POST', origin: ORIGIN, cookie, body: { source: 'none' } });
    expect((await call(layoutsHandler)).body.users).toEqual({ '555': { o: ['7'], h: ['bt'], p: { s: 'none' }, b: { s: '7tv' } } });
    expect((await layout({ order: ['bt'], hidden: [] })).body).toEqual({ layout: { order: ['bt'], hidden: [] } });
    expect((await call(meHandler, { cookie })).body).toMatchObject({ layout: { order: ['bt'], hidden: [] }, badge: { source: '7tv' } });
    await layout({ reset: true });
    expect((await call(meHandler, { cookie })).body).toMatchObject({ layout: null, badge: { source: '7tv' } });
    expect((await call(layoutsHandler)).body.users['555']).toEqual({ o: [], h: [], p: { s: 'none' }, b: { s: '7tv' } });
  });

  it('refuses an odd badge, and anyone signed out or on another site', async () => {
    const cookie = await signedIn();
    for (const badge of ['rainbow', 7, null, '']) {
      expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { badge } })).status).toBe(400);
    }
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, body: { badge: 'none' } })).status).toBe(401);
    expect((await call(layoutHandler, { method: 'POST', origin: 'https://evil.example', cookie, body: { badge: 'none' } })).status).toBe(403);
    expect((await call(layoutsHandler)).body).toEqual({ users: {} });
  });
});

describe('the store', () => {
  it('keeps a badge pick and a badge layout in one row, each saved without the other, and bumps the revision only on a change', async () => {
    const store = new SupporterStore(storePath);
    await store.setBadgePick('555', 'jiltv');
    const r1 = await store.revision();
    await store.setBadgePick('555', 'jiltv');
    expect(await store.revision()).toBe(r1);
    await store.setBadgeLayout('555', { order: ['7'], hidden: [] });
    expect(await store.badgeLayout('555')).toEqual({ order: ['7'], hidden: [], badge: 'jiltv' });
    await store.setBadgePick('555', null);
    expect(await store.badgeLayout('555')).toEqual({ order: ['7'], hidden: [] });
    await store.setBadgePick('555', 'none');
    await store.setBadgeLayout('555', null);
    expect([...(await store.badgeLayouts())]).toEqual([['555', { order: [], hidden: [], badge: 'none' }]]);
    await store.setBadgePick('555', null);
    expect(await store.badgeLayout('555')).toBeNull();
    expect((await store.badgeLayouts()).size).toBe(0);
  });

  it('keeps one pick per account and bumps the revision only on a change', async () => {
    const store = new SupporterStore(storePath);
    const r0 = await store.revision();
    await store.setPaintChoice('555', { source: '7tv' });
    const r1 = await store.revision();
    expect(r1).not.toBe(r0);
    await store.setPaintChoice('555', { source: '7tv' });
    expect(await store.revision()).toBe(r1);
    expect(await store.paintChoice('555')).toEqual({ source: '7tv' });
    await store.setPaintChoice('556', { source: 'jiltv' });
    expect([...(await store.paintChoices()).keys()]).toEqual(['555', '556']);
    await store.setPaintChoice('555', null);
    expect(await store.paintChoice('555')).toBeNull();
    await store.setPaintChoice('555', null);
    expect([...(await store.paintChoices()).keys()]).toEqual(['556']);
  });
});
