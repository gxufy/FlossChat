/* A badge given from Owner tools waits for its owner as a gift to open. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sessionUser: { id: string; login: string; displayName: string } | null = null;
vi.mock('@/lib/server/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/session')>()),
  readSession: () => sessionUser,
}));
vi.mock('@/lib/server/twitchOAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/twitchOAuth')>()),
  signInReady: () => true,
}));

import handler, { __resetGiftLimitForTests } from '@/api/badges/gifts';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';

const FAN = { id: '777', login: 'testviewer', displayName: 'TestViewer' };
const SITE = 'http://localhost:3000';
let dir = '';
let file = '';

async function call(method: string, requestBody?: unknown, origin: string | null = SITE) {
  let statusCode = 200;
  let body: any;
  const req = {
    method,
    query: {},
    body: requestBody,
    headers: { host: 'localhost:3000', ...(origin ? { origin } : {}) },
    socket: { remoteAddress: '203.0.113.9' },
  } as unknown as ApiRequest;
  const res = {
    setHeader() {},
    status(code: number) { statusCode = code; return this; },
    json(value: unknown) { body = value; return this; },
  } as unknown as ApiResponse;
  await handler(req, res);
  return { statusCode, body };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-gift-'));
  file = path.join(dir, 'supporters.db');
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', file);
  vi.stubEnv('NODE_ENV', 'development');
  sessionUser = null;
  __resetGiftLimitForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('unopened gifts in the store', () => {
  it('wait once for a new badge, and again only for a higher tier', async () => {
    const store = new SupporterStore(file);
    expect(await store.unopenedGifts(FAN.id)).toEqual([]);
    await store.giveBadge(FAN);
    expect(await store.unopenedGifts(FAN.id)).toEqual(['supporter']);
    expect(await store.unopenedGifts('778')).toEqual([]);

    const before = await store.revision();
    expect(await store.openGift(FAN.id, 'supporter')).toBe(true);
    expect(await store.openGift(FAN.id, 'supporter')).toBe(false);
    expect(await store.unopenedGifts(FAN.id)).toEqual([]);
    /* Opening changes no badge, so overlays don't read them again. */
    expect(await store.revision()).toBe(before);

    await store.giveBadge(FAN);
    expect(await store.unopenedGifts(FAN.id)).toEqual([]);
    await store.giveBadge(FAN, new Date(), 'top-suvy');
    expect(await store.unopenedGifts(FAN.id)).toEqual(['top-suvy']);
    /* Corrected before they opened it: the gift is what they have now. */
    await store.giveBadge(FAN, new Date(), 'suvy');
    expect(await store.unopenedGifts(FAN.id)).toEqual(['suvy']);
    expect(await store.openGift(FAN.id, 'top-suvy')).toBe(false);
  });

  it('go with a badge that is taken back, and come with one given again', async () => {
    const store = new SupporterStore(file);
    await store.giveBadge(FAN);
    await store.giveFounder(FAN);
    expect(await store.unopenedGifts(FAN.id)).toEqual(['founder', 'supporter']);
    await store.takeBackGivenFounder(FAN.id);
    await store.openGift(FAN.id, 'supporter');
    await store.takeBackGivenBadge(FAN.id);
    expect(await store.unopenedGifts(FAN.id)).toEqual([]);
    await store.giveBadge(FAN);
    expect(await store.unopenedGifts(FAN.id)).toEqual(['supporter']);
  });

  it('are none for badges given before gifts existed', async () => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE given (twitch_id TEXT PRIMARY KEY, login TEXT NOT NULL, display TEXT NOT NULL, given_at TEXT NOT NULL);
      CREATE TABLE given_founders (twitch_id TEXT PRIMARY KEY, login TEXT NOT NULL, display TEXT NOT NULL, given_at TEXT NOT NULL);
      INSERT INTO given VALUES ('777', 'testviewer', 'TestViewer', '2026-11-18T10:00:00.000Z');
      INSERT INTO given_founders VALUES ('777', 'testviewer', 'TestViewer', '2026-11-18T10:00:00.000Z');`);
    old.close();
    const store = new SupporterStore(file);
    expect((await store.givenBadges()).map((row) => row.id)).toEqual(['777']);
    expect(await store.unopenedGifts(FAN.id)).toEqual([]);
  });
});

describe('/api/badges/gifts', () => {
  it('lists the signed-in account’s own gifts until they are opened', async () => {
    const store = new SupporterStore(file);
    await store.giveBadge(FAN, new Date(), 'suvy');
    expect((await call('GET', undefined, null)).body).toEqual({ signedIn: false, gifts: [] });
    sessionUser = { id: '555', login: 'someone', displayName: 'Someone' };
    expect((await call('GET', undefined, null)).body).toEqual({ signedIn: true, gifts: [] });
    expect((await call('POST', { open: 'suvy' })).body).toEqual({ opened: false });

    sessionUser = FAN;
    const suvy = { id: 'suvy', title: 'Suvy', url: '/badges/gxufy/suvy-hand.webp', worn: true };
    expect((await call('GET', undefined, null)).body).toEqual({ signedIn: true, gifts: [suvy] });
    /* They wear another one, or none: this one isn't worn yet. */
    await store.setBadgeWorn(FAN.id, false);
    expect((await call('GET', undefined, null)).body.gifts).toEqual([{ ...suvy, worn: false }]);

    expect((await call('POST', { open: 'suvy' })).body).toEqual({ opened: true });
    expect((await call('GET', undefined, null)).body).toEqual({ signedIn: true, gifts: [] });
  });

  it('opens only from our own pages, signed in, and only real badges', async () => {
    expect((await call('POST', { open: 'suvy' })).statusCode).toBe(401);
    sessionUser = FAN;
    expect((await call('POST', { open: 'suvy' }, 'https://evil.example')).statusCode).toBe(403);
    expect((await call('POST', { open: 'not-a-badge' })).statusCode).toBe(400);
    expect((await call('POST')).statusCode).toBe(400);
    expect((await call('PUT', { open: 'suvy' })).statusCode).toBe(405);
  });
});
