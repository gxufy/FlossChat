/* The $50 and $100 tiers: bought, reached by adding up,
   given and held like the others. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { ApiRequest } from '@/lib/server/apiTypes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sessionUser: { id: string; login: string; displayName: string } | null = null;
vi.mock('@/lib/server/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/session')>()),
  readSession: () => sessionUser,
}));

import { __resetGxufyBadgesCacheForTests, getGxufyBadges, heldBadgeIds, supporterStanding } from '@/lib/server/gxufyBadges';
import { readSupportOrderRequest, supportOrderDescription } from '@/lib/server/supportOrderRequest';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import { purchaseNoticeBody } from '@/lib/server/supporterDiscord';
import { tierForCents, tierPrices } from '@/lib/supporterTiers';

const FAN = { id: '777', login: 'testviewer', displayName: 'TestViewer' };
let dir = '';
let store: SupporterStore;
let orders = 0;

async function pay(amountCents: number) {
  orders += 1;
  await store.recordCreated({ orderId: `ORDER${orders}`, reference: `ref${orders}`, recipient: FAN, kind: 'self', amountCents });
  await store.markCompleted(`ORDER${orders}`, `CAPTURE${orders}`);
}

async function order(body: Record<string, unknown>) {
  const req = { method: 'POST', query: {}, headers: {}, body: { forSelf: true, ...body } } as unknown as ApiRequest;
  return readSupportOrderRequest(req, store);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-high-'));
  store = new SupporterStore(path.join(dir, 'supporters.db'));
  sessionUser = FAN;
  __resetGxufyBadgesCacheForTests();
});

afterEach(() => {
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('the $50 and $100 tiers', () => {
  it('cost only the difference from what was paid before', async () => {
    expect(tierPrices(0)).toEqual({ supporter: 500, suvy: 1000, 'top-suvy': 2000, ice: 5000, grandfather: 10_000 });
    expect(tierPrices(5000)).toEqual({ supporter: null, suvy: null, 'top-suvy': null, ice: null, grandfather: 5000 });
    expect([4999, 5000, 9999, 10_000, 50_000].map(tierForCents)).toEqual(['top-suvy', 'ice', 'ice', 'grandfather', 'grandfather']);

    expect(await order({ tier: 'grandfather' })).toMatchObject({ ok: true, order: { amountCents: 10_000, tier: 'grandfather' } });
    await pay(2000);
    const ice = await order({ tier: 'ice' });
    expect(ice).toMatchObject({ ok: true, order: { amountCents: 3000, tier: 'ice' } });
    expect(ice.ok && supportOrderDescription(ice.order)).toBe('FlossChat Ice badge for testviewer');
    await pay(3000);
    expect((await supporterStanding(FAN.id, store)).tier).toBe('ice');
    expect(await order({ tier: 'ice' })).toMatchObject({ ok: false, status: 409 });
    expect(await order({ tier: 'grandfather' })).toMatchObject({ ok: true, order: { amountCents: 5000 } });
  });

  it('are reached by a custom amount, which names the best one', async () => {
    expect(await order({ amountCents: 6000 })).toMatchObject({ ok: true, order: { amountCents: 6000, tier: 'ice' } });
    expect(await order({ amountCents: 50_000 })).toMatchObject({ ok: true, order: { tier: 'grandfather' } });
    await pay(4000);
    expect(await order({ amountCents: 1000 })).toMatchObject({ ok: true, order: { amountCents: 1000, tier: 'ice' } });
  });

  it('keep the tiers below, show the best one, and come off with a refund', async () => {
    await pay(10_000);
    expect(heldBadgeIds(await supporterStanding(FAN.id, store))).toEqual(['woo', 'grandfather', 'founder', 'ice', 'top-suvy', 'suvy', 'supporter']);
    const list = await getGxufyBadges(store);
    /* The most paid of all: their WOO is listed under the name "Top Donor". */
    expect(list.map((badge) => badge.id).slice(0, 8)).toEqual(['top-donor', 'woo', 'founder', 'grandfather', 'ice', 'top-suvy', 'suvy', 'supporter']);
    expect(list.find((badge) => badge.id === 'grandfather')).toMatchObject({ title: 'Grandfather', url: '/badges/gxufy/grandfather-hand.webp' });
    await store.markReversed(`CAPTURE${orders}`);
    expect((await supporterStanding(FAN.id, store)).tier).toBeNull();
  });

  it('can be given, pop up as a gift, and are on the owner’s account', async () => {
    await store.giveBadge(FAN, new Date(), 'ice');
    expect(await store.unopenedGifts(FAN.id)).toEqual(['ice']);
    expect((await supporterStanding(FAN.id, store)).prices.grandfather).toBe(5000);
    expect((await supporterStanding('204219574', store)).tier).toBe('grandfather');
  });

  it('are named in the purchase notice', () => {
    const notice = purchaseNoticeBody({ orderId: 'O', reference: 'r', recipient: FAN, kind: 'self', amountCents: 5000, tier: 'ice', status: 'completed' } as never, false);
    expect(JSON.stringify(notice)).toContain('New FlossChat Ice badge');
  });
});
