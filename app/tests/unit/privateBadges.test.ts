/* Badges given by hand from Owner tools: the private ones (not listed unless
   someone wears one), WOO and the seasonal ones. */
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
vi.mock('@/api/twitch/support-user', () => ({
  resolveSupportTwitchUser: async (login: string) => [FAN, OWNER].find((account) => account.login === login) ?? null,
}));

import meHandler from '@/api/auth/me';
import giftsHandler, { __resetGiftLimitForTests } from '@/api/badges/gifts';
import giveHandler, { __resetGiveBadgeLimitForTests } from '@/api/badges/give';
import wearHandler, { __resetWearLimitForTests } from '@/api/badges/wear';
import overlayListHandler from '@/api/twitch/gxufy-badges';
import publicListHandler from '@/api/v1/badges';
import { EXTRA_BADGES } from '@/lib/extraBadges';
import { PRIVATE_BADGES } from '@/lib/privateBadges';
import { __resetGxufyBadgesCacheForTests, getGxufyHolders, heldBadgeIds, pastWooHolders, supporterStanding, wooHolder } from '@/lib/server/gxufyBadges';
import { __closeSupporterStoresForTests, openSupporterStore } from '@/lib/server/supporterStore';
import { isSupporterTierId } from '@/lib/supporterTiers';

const FAN = { id: '777', login: 'testviewer', displayName: 'TestViewer' };
const OWNER = { id: '204219574', login: 'gxufy', displayName: 'Gxufy' };
const SITE = 'http://localhost:3000';
const PRIVATE_IDS: readonly string[] = PRIVATE_BADGES.map((badge) => badge.id);
let dir = '';

async function call(handler: (req: ApiRequest, res: ApiResponse) => unknown, method: string, requestBody?: unknown) {
  let statusCode = 200;
  let body: any;
  const req = {
    method,
    query: {},
    body: requestBody,
    headers: { host: 'localhost:3000', origin: SITE },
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

const as = async (user: typeof FAN | null, ...args: Parameters<typeof call>) => {
  sessionUser = user;
  return call(...args);
};

/** The private badges both badge lists show, with who wears them. */
async function listed() {
  const overlay = (await call(overlayListHandler, 'GET')).body as { id: string; userIds: string[] }[];
  const open = (await call(publicListHandler, 'GET')).body.badges as { id: string; users: string[] }[];
  const found = overlay.filter((badge) => PRIVATE_IDS.includes(badge.id)).map((badge) => [badge.id, badge.userIds]);
  expect(open.filter((badge) => PRIVATE_IDS.includes(badge.id)).map((badge) => [badge.id, badge.users])).toEqual(found);
  return found;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-private-'));
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', path.join(dir, 'supporters.db'));
  vi.stubEnv('NODE_ENV', 'development');
  __resetGxufyBadgesCacheForTests();
  __resetGiveBadgeLimitForTests();
  __resetGiftLimitForTests();
  __resetWearLimitForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('private badges', () => {
  it('are in no list while nobody wears one, and are not for sale', async () => {
    expect(await listed()).toEqual([]);
    for (const id of PRIVATE_IDS) expect(isSupporterTierId(id)).toBe(false);
    expect((await as(FAN, meHandler, 'GET')).body.badges).toEqual([]);
    expect((await as(FAN, wearHandler, 'POST', { badgeId: 'muddys', worn: true })).statusCode).toBe(403);
  });

  it('are given by name: one shows right away, pops up once, and can be taken back', async () => {
    const given = await as(OWNER, giveHandler, 'POST', { login: 'testviewer', tier: 'muddys' });
    expect(given).toMatchObject({ statusCode: 200, body: { extra: { ...FAN, badge: 'muddys' } } });
    expect((await as(OWNER, giveHandler, 'GET')).body).toMatchObject({ given: [], founders: [], extras: [given.body.extra] });
    /* Giving it again keeps the date. */
    expect((await as(OWNER, giveHandler, 'POST', { login: 'testviewer', tier: 'muddys' })).body).toEqual(given.body);

    expect(await listed()).toEqual([['muddys', ['777']]]);
    const me = (await as(FAN, meHandler, 'GET')).body;
    expect(me.badges).toEqual([{ id: 'muddys', title: "Muddy's", url: '/badges/gxufy/muddys-hand.webp', owned: true, worn: true }]);
    /* It brings no tier, no credit and no Founder spot. */
    expect(me.standing).toMatchObject({ tier: null, founder: false, prices: { supporter: 500 } });

    const gifts = await as(FAN, giftsHandler, 'GET');
    expect(gifts.body.gifts).toEqual([{ id: 'muddys', title: "Muddy's", url: '/badges/gxufy/muddys-hand.webp', worn: true }]);
    expect((await as(FAN, giftsHandler, 'POST', { open: 'muddys' })).body).toEqual({ opened: true });
    expect((await as(FAN, giftsHandler, 'GET')).body.gifts).toEqual([]);

    /* Off: nobody wears it, so the lists are quiet again. */
    await as(FAN, wearHandler, 'POST', { badgeId: 'muddys', worn: false });
    expect(await listed()).toEqual([]);
    await as(FAN, wearHandler, 'POST', { badgeId: 'muddys', worn: true });

    /* A plain take-back is for given tiers. */
    expect((await as(OWNER, giveHandler, 'POST', { takeBack: '777' })).body).toEqual({ takenBack: false });
    expect((await as(OWNER, giveHandler, 'POST', { takeBack: '777', badge: 'muddys' })).body).toEqual({ takenBack: true });
    expect(await listed()).toEqual([]);
    expect((await as(FAN, meHandler, 'GET')).body.badges).toEqual([]);
  });

  it('leave the badge someone picked before in place', async () => {
    const store = openSupporterStore()!;
    await store.giveBadge(FAN, new Date(), 'suvy');
    await store.selectBadge(FAN.id, 'supporter');
    await store.giveExtra(FAN, 'muddys');
    expect(heldBadgeIds(await supporterStanding(FAN.id, store))).toEqual(['muddys', 'suvy', 'supporter']);
    expect(await listed()).toEqual([]);
  });

  it('only the owner gives them, and only to others', async () => {
    expect((await as(OWNER, giveHandler, 'POST', { login: 'gxufy', tier: 'muddys' })).statusCode).toBe(409);
    expect((await as(FAN, giveHandler, 'POST', { login: 'testviewer', tier: 'muddys' })).statusCode).toBe(403);
    expect((await as(FAN, wearHandler, 'POST', { badgeId: 'owner', worn: true })).statusCode).toBe(403);

    expect((await getGxufyHolders()).owner).toEqual([OWNER.id]);
    /* WOO stays what the owner shows until another is picked. */
    expect(await listed()).toEqual([]);
    expect((await as(OWNER, wearHandler, 'POST', { badgeId: 'owner', worn: true })).statusCode).toBe(200);
    expect(await listed()).toEqual([['owner', [OWNER.id]]]);
  });
});

describe('every other badge', () => {
  it.each(EXTRA_BADGES.map((badge) => [badge.id, badge.title]))('%s can be given, pops up, and can be taken back', async (id, title) => {
    const given = await as(OWNER, giveHandler, 'POST', { login: 'testviewer', tier: id });
    expect(given).toMatchObject({ statusCode: 200, body: { extra: { ...FAN, badge: id } } });
    const shown = { id, title, url: `/badges/gxufy/${id}-hand.webp` };
    expect((await as(FAN, giftsHandler, 'GET')).body.gifts).toEqual([{ ...shown, worn: true }]);
    expect((await as(FAN, meHandler, 'GET')).body.badges).toEqual([{ ...shown, owned: true, worn: true }]);
    expect((await call(overlayListHandler, 'GET')).body.find((badge: { id: string }) => badge.id === id).userIds).toContain(FAN.id);
    expect((await as(FAN, giftsHandler, 'POST', { open: id })).body).toEqual({ opened: true });
    expect((await as(FAN, giftsHandler, 'GET')).body.gifts).toEqual([]);

    expect((await as(OWNER, giveHandler, 'POST', { takeBack: FAN.id, badge: id })).body).toEqual({ takenBack: true });
    expect((await as(FAN, meHandler, 'GET')).body.badges).toEqual([]);
    expect((await as(OWNER, giveHandler, 'GET')).body.extras).toEqual([]);
  });

  it('a given WOO is the badge only: nobody is #1 or a past leader for it, and first place keeps its price', async () => {
    const store = openSupporterStore()!;
    await store.giveExtra(FAN, 'woo');
    expect(await wooHolder(store)).toBeNull();
    expect(await pastWooHolders(store)).toEqual([]);
    expect(await supporterStanding(FAN.id, store)).toMatchObject({ woo: true, tier: null, founder: false, wooPrice: 2000 });
  });

  it('a given seasonal badge needs no payment, and stays after unlocking has ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-02-01T00:00:00.000Z') });
    try {
      expect((await as(OWNER, giveHandler, 'POST', { login: 'testviewer', tier: 'new-year-2027' })).statusCode).toBe(200);
      const me = (await as(FAN, meHandler, 'GET')).body;
      expect(me.badges).toMatchObject([{ id: 'new-year-2027', worn: true }]);
      expect(me.seasonal).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
