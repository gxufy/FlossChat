/* A seasonal badge: unlocked by accounts with a paid badge while it is open,
   theirs after that, and nowhere until it is released. */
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

import meHandler from '@/api/auth/me';
import unlockHandler, { __resetUnlockLimitForTests } from '@/api/badges/unlock';
import wearHandler from '@/api/badges/wear';
import { __resetGxufyBadgesCacheForTests, getGxufyBadges, getGxufyHolders } from '@/lib/server/gxufyBadges';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import { SEASONAL_BADGES, openSeasonalBadges } from '@/lib/seasonalBadges';

const FAN = { id: '777', login: 'testviewer', displayName: 'TestViewer' };
const OWNER = { id: '204219574', login: 'gxufy', displayName: 'Gxufy' };
const SITE = 'http://localhost:3000';
const BADGE = SEASONAL_BADGES[0];
const released = BADGE.released;
const OPEN = new Date('2027-01-05T12:00:00.000Z');
const LAST_MINUTE = new Date('2027-01-15T11:59:00.000Z');
const CLOSED = new Date('2027-01-15T12:00:00.000Z');
let dir = '';
let file = '';

function release(value: boolean) {
  (BADGE as { released: boolean }).released = value;
}

async function call(handler: (req: ApiRequest, res: ApiResponse) => unknown, method: string, requestBody?: unknown, origin = SITE) {
  let statusCode = 200;
  let body: any;
  const req = {
    method,
    query: {},
    body: requestBody,
    headers: { host: 'localhost:3000', origin },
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

const unlock = (badgeId: unknown = BADGE.id, origin = SITE) => call(unlockHandler, 'POST', { badgeId }, origin);
const me = async () => (await call(meHandler, 'GET')).body;
const wornBy = async (badgeId: string) => (await getGxufyBadges()).find((badge) => badge.id === badgeId)?.userIds;

async function pay(store: SupporterStore, orderId = 'ORDER1', captureId = 'CAPTURE1', recipientId = FAN.id) {
  const recipient = { ...FAN, id: recipientId };
  await store.recordCreated({ orderId, reference: `ref-${orderId}`, recipient, kind: 'self', amountCents: 500 });
  await store.markCompleted(orderId, captureId);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: OPEN });
  dir = mkdtempSync(path.join(tmpdir(), 'fc-season-'));
  file = path.join(dir, 'supporters.db');
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', file);
  vi.stubEnv('NODE_ENV', 'development');
  sessionUser = FAN;
  release(true);
  __resetUnlockLimitForTests();
  __resetGxufyBadgesCacheForTests();
});

afterEach(() => {
  release(released);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('a seasonal badge', () => {
  it('is unlocked by a badge buyer, then worn like any other', async () => {
    await pay(new SupporterStore(file));
    const url = `/badges/gxufy/${BADGE.id}-hand.webp`;
    expect((await me()).seasonal).toEqual([{ id: BADGE.id, title: BADGE.title, url, until: 'Jan 14', canUnlock: true }]);
    expect(await wornBy('supporter')).toContain(FAN.id);

    expect(await unlock()).toEqual({ statusCode: 200, body: { unlocked: true } });
    const after = await me();
    expect(after.seasonal).toBeUndefined();
    expect(after.badges.map((badge: any) => [badge.id, badge.worn])).toEqual([['founder', false], ['supporter', true], [BADGE.id, false]]);
    expect(await wornBy('supporter')).toContain(FAN.id);

    expect((await call(wearHandler, 'POST', { badgeId: BADGE.id, worn: true })).statusCode).toBe(200);
    expect(await wornBy(BADGE.id)).toContain(FAN.id);
    expect(await wornBy('supporter')).not.toContain(FAN.id);
    /* Unlocking again changes nothing. */
    const revision = await new SupporterStore(file).revision();
    expect((await unlock()).statusCode).toBe(200);
    expect(await new SupporterStore(file).revision()).toBe(revision);
  });

  it('needs a paid badge: no badge or a free one doesn’t count', async () => {
    const store = new SupporterStore(file);
    expect((await me()).seasonal[0].canUnlock).toBe(false);
    expect((await unlock()).statusCode).toBe(403);
    await store.giveBadge(FAN, new Date(), 'top-suvy');
    expect((await me()).seasonal[0].canUnlock).toBe(false);
    expect((await unlock()).statusCode).toBe(403);
    expect((await getGxufyHolders())[BADGE.id]).not.toContain(FAN.id);
    /* A payment made for someone else is theirs, not this account's. */
    await pay(store, 'ORDER2', 'CAPTURE2', '888');
    expect((await unlock()).statusCode).toBe(403);
  });

  it('closes after its last day and stays with those who unlocked it', async () => {
    const store = new SupporterStore(file);
    await pay(store);
    vi.setSystemTime(LAST_MINUTE);
    expect((await unlock()).statusCode).toBe(200);
    vi.setSystemTime(CLOSED);
    expect((await me()).badges.map((badge: any) => badge.id)).toContain(BADGE.id);

    await pay(store, 'ORDER2', 'CAPTURE2', '888');
    sessionUser = { id: '888', login: 'late', displayName: 'Late' };
    expect((await me()).seasonal).toBeUndefined();
    expect(await unlock()).toEqual({ statusCode: 410, body: { error: 'New Years 2027 ended on Jan 14.' } });
  });

  it('goes when the payment is refunded', async () => {
    const store = new SupporterStore(file);
    await pay(store);
    await unlock();
    expect((await getGxufyHolders())[BADGE.id]).toContain(FAN.id);
    await store.markReversed('CAPTURE1');
    expect((await getGxufyHolders())[BADGE.id]).not.toContain(FAN.id);
    expect((await me()).badges).toEqual([]);
  });

  it('is on the owner’s account without unlocking', async () => {
    sessionUser = OWNER;
    const mine = await me();
    expect(mine.badges.map((badge: any) => badge.id)).toContain(BADGE.id);
    expect(mine.seasonal).toBeUndefined();
  });

  it('is nowhere before it is released', async () => {
    release(false);
    await pay(new SupporterStore(file));
    expect(openSeasonalBadges()).toEqual([]);
    expect((await me()).seasonal).toBeUndefined();
    expect((await unlock()).statusCode).toBe(400);
    expect((await call(wearHandler, 'POST', { badgeId: BADGE.id, worn: true })).statusCode).toBe(400);
    expect((await getGxufyBadges()).map((badge) => badge.id)).not.toContain(BADGE.id);
    sessionUser = OWNER;
    expect((await me()).badges.map((badge: any) => badge.id)).not.toContain(BADGE.id);
  });

  it('is unlocked only from our own pages, signed in, and only a real one', async () => {
    await pay(new SupporterStore(file));
    expect((await unlock(BADGE.id, 'https://evil.example')).statusCode).toBe(403);
    expect((await unlock('woo')).statusCode).toBe(400);
    expect((await call(unlockHandler, 'POST')).statusCode).toBe(400);
    expect((await call(unlockHandler, 'GET')).statusCode).toBe(405);
    sessionUser = null;
    expect((await unlock()).statusCode).toBe(401);
  });
});
