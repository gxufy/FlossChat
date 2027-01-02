/* Owner tools "Give a badge": the store's given list and the owner-only API. */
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
const twitchAccounts: Record<string, { id: string; login: string; displayName: string }> = {
  testviewer: { id: '777', login: 'testviewer', displayName: 'TestViewer' },
  kaicenat: { id: '641972806', login: 'kaicenat', displayName: 'KaiCenat' },
};
const lookups: string[] = [];
vi.mock('@/api/twitch/support-user', () => ({
  resolveSupportTwitchUser: async (login: string) => {
    lookups.push(login);
    return twitchAccounts[login] ?? null;
  },
}));

import handler, { __resetGiveBadgeLimitForTests } from '@/api/badges/give';
import { SupporterStore, __closeSupporterStoresForTests, openSupporterStore } from '@/lib/server/supporterStore';
import { getGxufyHolders, heldBadgeIds, ownsSupporterBadge, supporterStanding, __resetGxufyBadgesCacheForTests } from '@/lib/server/gxufyBadges';
import { FOUNDER_EXTENSION, FOUNDER_MAX, founderStatus } from '@/lib/founders';
import { FOUNDER_LIMIT } from '@/lib/supporterTiers';

/** A completed $5 order for `id`, completed at `completedAt`. */
async function paid(store: SupporterStore, id: string, completedAt: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(completedAt));
  try {
    await store.recordCreated({ orderId: `O${id}`, reference: `r${id}`, recipient: { id, login: `fan${id}`, displayName: `Fan${id}` }, kind: 'gift', amountCents: 500 });
    await store.markCompleted(`O${id}`, `CAPTURE${id}`);
  } finally {
    vi.useRealTimers();
  }
}

const OWNER = { id: '204219574', login: 'gxufy', displayName: 'Gxufy' };
const SITE = 'http://localhost:3000';
let dir = '';
let file = '';

/** `origin: null` sends no Origin header, as a browser's same-site GET does. */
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
  dir = mkdtempSync(path.join(tmpdir(), 'fc-give-'));
  file = path.join(dir, 'supporters.db');
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', file);
  vi.stubEnv('NODE_ENV', 'development');
  sessionUser = null;
  lookups.length = 0;
  __resetGiveBadgeLimitForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('given badges in the store', () => {
  it('count as owning the badge, keep the first date, and come back off cleanly', async () => {
    const store = new SupporterStore(file);
    const before = await store.revision();
    const first = await store.giveBadge({ id: '777', login: 'testviewer', displayName: 'TestViewer' }, new Date('2026-11-18T10:00:00Z'));
    expect(first.givenAt).toBe('2026-11-18T10:00:00.000Z');
    expect(await store.revision()).not.toBe(before);
    expect(await store.supporterIds()).toEqual(['777']);
    expect(await ownsSupporterBadge('777', store)).toBe(true);

    /* Again, after a rename: same date, new name. */
    const again = await store.giveBadge({ id: '777', login: 'renamed', displayName: 'Renamed' }, new Date('2026-11-19T10:00:00Z'));
    expect(again.givenAt).toBe('2026-11-18T10:00:00.000Z');
    expect(await store.givenBadges()).toEqual([{ id: '777', login: 'renamed', displayName: 'Renamed', givenAt: '2026-11-18T10:00:00.000Z', tier: 'supporter' }]);

    /* Giving a tier: the same entry, now that tier. */
    const suvy = await store.giveBadge({ id: '777', login: 'renamed', displayName: 'Renamed' }, new Date('2026-11-20T10:00:00Z'), 'suvy');
    expect([suvy.givenAt, suvy.tier]).toEqual(['2026-11-18T10:00:00.000Z', 'suvy']);
    expect(await store.creditFor('777')).toBe(1000);

    expect(await store.takeBackGivenBadge('777')).toBe(true);
    expect(await store.takeBackGivenBadge('777')).toBe(false);
    expect(await store.supporterIds()).toEqual([]);
    expect(await ownsSupporterBadge('777', store)).toBe(false);
  });

  it('never takes back a badge someone paid for', async () => {
    const store = new SupporterStore(file);
    const buyer = { id: '888', login: 'buyer', displayName: 'Buyer' };
    await store.recordCreated({ orderId: 'O1', reference: 'r', recipient: buyer, kind: 'self', amountCents: 500 });
    await store.markCompleted('O1', 'C1');
    await store.giveBadge(buyer);
    expect(await store.supporterIds()).toEqual(['888']);
    expect(await store.takeBackGivenBadge('888')).toBe(true);
    expect(await store.supporterIds()).toEqual(['888']);
    /* Nothing to take back for a paid-only badge. */
    expect(await store.takeBackGivenBadge('888')).toBe(false);
  });
});

describe('Founders in the store', () => {
  const FAN = { id: '777', login: 'testviewer', displayName: 'TestViewer' };
  const numbers = async (store: SupporterStore) => Object.fromEntries((await store.founders()).map(({ id, number }) => [id, number]));

  it('are paid and given ones in line, each with a number, and a given one has only the Founder badge', async () => {
    const store = new SupporterStore(file);
    await paid(store, '100', '2026-11-20T10:00:00.000Z');
    await paid(store, '300', '2026-11-22T10:00:00.000Z');
    const before = await store.revision();
    expect(await store.giveFounder(FAN, undefined, new Date('2026-11-21T10:00:00.000Z'))).toEqual({ status: 'done' });
    expect(await store.revision()).not.toBe(before);
    /* Numbered when they became one: 300 was there before the given one. */
    expect((await store.founders()).map(({ id, number, given }) => [id, number, given])).toEqual([['100', 1, false], ['777', 3, true], ['300', 2, false]]);
    expect((await store.founders())[1]).toEqual({ ...FAN, number: 3, since: '2026-11-21T10:00:00.000Z', given: true });

    __resetGxufyBadgesCacheForTests();
    expect((await getGxufyHolders(store)).founder).toEqual(['100', '204219574', '300', '777']);
    const standing = await supporterStanding('777', store);
    expect([standing.tier, standing.founder, standing.founderNumber]).toEqual([null, true, 3]);
    expect(heldBadgeIds(standing)).toEqual(['founder']);
    expect(await ownsSupporterBadge('777', store)).toBe(true);
    /* No tier comes with it. */
    expect(await store.creditFor('777')).toBe(0);

    /* Giving again changes nothing but the name. */
    expect(await store.giveFounder({ ...FAN, login: 'renamed', displayName: 'Renamed' })).toEqual({ status: 'already' });
    expect((await store.founders())[1]).toEqual({ id: '777', login: 'renamed', displayName: 'Renamed', number: 3, since: '2026-11-21T10:00:00.000Z', given: true });
    expect(await store.giveFounder({ id: '100', login: 'fan100', displayName: 'Fan100' })).toEqual({ status: 'already' });

    /* Taking back a given tier leaves the given Founder alone, and the other way round. */
    await store.giveBadge(FAN, new Date('2026-11-23T11:00:00.000Z'), 'suvy');
    expect(await store.takeBackGivenBadge('777')).toBe(true);
    expect(await numbers(store)).toEqual({ 100: 1, 300: 2, 777: 3 });
    expect(await store.takeBackGivenFounder('777')).toBe(true);
    expect(await store.takeBackGivenFounder('777')).toBe(false);
    expect(await numbers(store)).toEqual({ 100: 1, 300: 2 });
    expect(await ownsSupporterBadge('777', store)).toBe(false);
  });

  it('keep their number when someone else leaves, and the next one takes the free number', async () => {
    const store = new SupporterStore(file);
    for (const [n, id] of ['100', '200', '300'].entries()) await paid(store, id, `2026-11-20T1${n}:00:00.000Z`);
    expect(await numbers(store)).toEqual({ 100: 1, 200: 2, 300: 3 });
    await store.markReversed('CAPTURE200');
    expect(await numbers(store)).toEqual({ 100: 1, 300: 3 });
    await paid(store, '400', '2026-11-21T10:00:00.000Z');
    await paid(store, '500', '2026-11-22T10:00:00.000Z');
    expect(await numbers(store)).toEqual({ 100: 1, 300: 3, 400: 2, 500: 4 });
  });

  it('can be given any free number, paid ones too, but never one someone has', async () => {
    const store = new SupporterStore(file);
    await paid(store, '100', '2026-11-20T10:00:00.000Z');
    expect(await store.giveFounder(FAN, 69)).toEqual({ status: 'done' });
    expect(await store.giveFounder({ id: '888', login: 'late', displayName: 'Late' }, 69)).toEqual({ status: 'taken', by: 'TestViewer' });
    expect(await numbers(store)).toEqual({ 100: 1, 777: 69 });
    expect(await store.setFounderNumber('100', 69)).toEqual({ status: 'taken', by: 'TestViewer' });
    expect(await store.setFounderNumber('100', 1)).toEqual({ status: 'already' });
    expect(await store.setFounderNumber('888', 5)).toEqual({ status: 'none' });
    const before = await store.revision();
    expect(await store.setFounderNumber('100', 7)).toEqual({ status: 'done' });
    expect(await store.revision()).not.toBe(before);
    /* Giving with a number to someone who is a Founder already moves them. */
    expect(await store.giveFounder(FAN, 8)).toEqual({ status: 'done' });
    expect(await numbers(store)).toEqual({ 100: 7, 777: 8 });
    await paid(store, '200', '2026-11-21T10:00:00.000Z');
    expect((await numbers(store))['200']).toBe(1);
  });

  it('are the first 25, then everyone who pays before the extension closes, and nobody after', async () => {
    const store = new SupporterStore(file);
    for (let n = 0; n < FOUNDER_LIMIT; n += 1) await paid(store, String(1000 + n), `2026-11-20T10:${String(n).padStart(2, '0')}:00.000Z`);
    await paid(store, '2000', '2027-01-15T11:59:59.000Z');
    await paid(store, '3000', FOUNDER_EXTENSION.closesAt);
    expect(await numbers(store)).toMatchObject({ 1000: 1, 1024: 25, 2000: 26 });
    expect(await numbers(store)).not.toHaveProperty('3000');
    /* One can still be given by hand. */
    expect(await store.giveFounder(FAN, undefined, new Date('2027-03-01T10:00:00.000Z'))).toEqual({ status: 'done' });
    expect((await numbers(store))['777']).toBe(27);
  });

  it('stop at the last number there is a picture for', async () => {
    const store = new SupporterStore(file);
    for (let n = 0; n < FOUNDER_MAX + 1; n += 1) await paid(store, String(1000 + n), new Date(Date.parse('2026-12-20T10:00:00.000Z') + n * 60_000).toISOString());
    const founders = await store.founders();
    expect(founders).toHaveLength(FOUNDER_MAX);
    expect(new Set(founders.map(({ number }) => number)).size).toBe(FOUNDER_MAX);
    expect(await store.giveFounder(FAN)).toEqual({ status: 'full' });
  });

  it('never number the owner’s account: it is #0', async () => {
    const store = new SupporterStore(file);
    await paid(store, '204219574', '2026-11-20T10:00:00.000Z');
    await paid(store, '100', '2026-11-20T11:00:00.000Z');
    expect(await numbers(store)).toEqual({ 204219574: 0, 100: 1 });
    expect((await supporterStanding('204219574', store)).founderNumber).toBe(0);
  });
});

describe('founderStatus', () => {
  const founders = (count: number) => Array.from({ length: count }, (_, n) => ({ id: String(n), login: 'a', displayName: 'A', number: n + 1, since: '', given: false }));
  const during = Date.parse('2027-01-03T00:00:00.000Z');

  it('counts the first 25, then says until when it stays open, then closes', () => {
    expect(founderStatus(founders(13), during)).toEqual({ left: 12, next: 14 });
    expect(founderStatus(founders(25), during)).toEqual({ left: 0, next: 26, until: 'Jan 14' });
    expect(founderStatus(founders(40), Date.parse(FOUNDER_EXTENSION.closesAt))).toEqual({ left: 0, next: null });
    expect(founderStatus(founders(FOUNDER_MAX), during)).toEqual({ left: 0, next: null });
  });
});

describe('/api/badges/give', () => {
  it('is for the owner only, and changes only from our own pages', async () => {
    expect((await call('GET')).statusCode).toBe(403);
    expect((await call('POST', { login: 'testviewer' })).statusCode).toBe(403);
    sessionUser = { id: '555', login: 'someone', displayName: 'Someone' };
    expect((await call('GET')).statusCode).toBe(403);
    expect((await call('POST', { login: 'testviewer' })).statusCode).toBe(403);

    sessionUser = OWNER;
    expect((await call('POST', { login: 'testviewer' }, 'https://evil.example')).statusCode).toBe(403);
    expect((await call('POST', { login: 'testviewer' }, null)).statusCode).toBe(403);
    expect((await call('PUT', { login: 'testviewer' })).statusCode).toBe(405);
    expect(lookups).toEqual([]);
    expect(await openSupporterStore()!.supporterIds()).toEqual([]);
  });

  it('gives by Twitch name, lists, and takes back', async () => {
    sessionUser = OWNER;
    const given = await call('POST', { login: '@TestViewer' });
    expect(given.statusCode).toBe(200);
    expect(given.body.given).toMatchObject({ id: '777', login: 'testviewer', displayName: 'TestViewer' });
    expect(lookups).toEqual(['testviewer']);

    /* Reading the list needs only the owner's sign-in (browsers send no Origin on GET). */
    const list = await call('GET', undefined, null);
    expect(list.statusCode).toBe(200);
    expect(list.body.given).toEqual([given.body.given]);
    expect(await ownsSupporterBadge('777')).toBe(true);

    const back = await call('POST', { takeBack: '777' });
    expect(back.body).toEqual({ takenBack: true });
    expect((await call('GET', undefined, null)).body.given).toEqual([]);
    expect(await ownsSupporterBadge('777')).toBe(false);
  });

  it('refuses bad names, unknown accounts and bad ids', async () => {
    sessionUser = OWNER;
    expect((await call('POST', { login: '' })).statusCode).toBe(400);
    expect((await call('POST', { login: 'not a name!' })).statusCode).toBe(400);
    expect((await call('POST', {})).statusCode).toBe(400);
    const missing = await call('POST', { login: 'nobodyhere' });
    expect(missing.statusCode).toBe(404);
    expect(missing.body.error).toBe('No Twitch account found.');
    expect((await call('POST', { takeBack: 'abc' })).statusCode).toBe(400);
    expect((await call('POST', { takeBack: 12 })).statusCode).toBe(400);
    expect(await openSupporterStore()!.supporterIds()).toEqual([]);
  });

  it('gives a Founder by name with a number, lists every Founder, changes numbers, and takes it back', async () => {
    sessionUser = OWNER;
    const store = new SupporterStore(file);
    await paid(store, '100', '2026-11-20T10:00:00.000Z');
    const given = await call('POST', { login: 'testviewer', tier: 'founder' });
    expect(given.statusCode).toBe(200);
    expect(given.body).toEqual({ founders: [
      expect.objectContaining({ id: '100', number: 1, given: false }),
      expect.objectContaining({ id: '777', login: 'testviewer', displayName: 'TestViewer', number: 2, given: true }),
    ] });
    const list = await call('GET', undefined, null);
    expect(list.body).toEqual({ given: [], founders: given.body.founders, extras: [] });

    /* Again: refused, unless it is for another number. */
    const again = await call('POST', { login: 'testviewer', tier: 'founder' });
    expect([again.statusCode, again.body.error]).toEqual([409, 'That account is already a Founder.']);
    const moved = await call('POST', { login: 'testviewer', tier: 'founder', number: 69 });
    expect(moved.body.founders[1]).toMatchObject({ id: '777', number: 69 });

    /* From the list, for paid ones too. */
    const taken = await call('POST', { founder: '100', number: 69 });
    expect([taken.statusCode, taken.body.error]).toEqual([409, '#69 belongs to TestViewer. Give them another number first.']);
    expect((await call('POST', { founder: '100', number: 7 })).body.founders[0]).toMatchObject({ id: '100', number: 7 });
    expect((await call('POST', { founder: '999', number: 8 })).statusCode).toBe(404);
    for (const number of [0, 100, 1.5, '7']) expect((await call('POST', { founder: '100', number })).statusCode).toBe(400);
    expect((await call('POST', { founder: '100' })).statusCode).toBe(400);
    expect((await call('POST', { founder: 'x', number: 9 })).statusCode).toBe(400);

    /* The owner's account has every badge already. */
    twitchAccounts.gxufy = OWNER;
    const self = await call('POST', { login: 'gxufy', tier: 'founder' });
    delete twitchAccounts.gxufy;
    expect([self.statusCode, self.body.error]).toEqual([409, 'That account already has every badge.']);

    /* A plain take-back is for given tiers; badge "founder" takes the Founder back. */
    expect((await call('POST', { takeBack: '777' })).body).toEqual({ takenBack: false });
    expect((await call('POST', { takeBack: '777', badge: 'other' })).statusCode).toBe(400);
    expect((await call('POST', { takeBack: '777', badge: 'founder' })).body).toEqual({ takenBack: true });
    expect(await ownsSupporterBadge('777')).toBe(false);
    expect((await call('GET', undefined, null)).body.founders).toEqual([expect.objectContaining({ id: '100', number: 7 })]);
  });

  it('only the owner changes Founder numbers', async () => {
    await paid(new SupporterStore(file), '100', '2026-11-20T10:00:00.000Z');
    sessionUser = { id: '100', login: 'fan100', displayName: 'Fan100' };
    expect((await call('POST', { founder: '100', number: 7 })).statusCode).toBe(403);
    sessionUser = OWNER;
    expect((await call('POST', { founder: '100', number: 7 }, 'https://evil.example')).statusCode).toBe(403);
  });

  it('refuses a Founder once every number is taken', async () => {
    sessionUser = OWNER;
    const store = new SupporterStore(file);
    for (let n = 0; n < FOUNDER_MAX; n += 1) await paid(store, String(1000 + n), new Date(Date.parse('2026-12-20T10:00:00.000Z') + n * 60_000).toISOString());
    const full = await call('POST', { login: 'kaicenat', tier: 'founder' });
    expect([full.statusCode, full.body.error]).toEqual([409, `All ${FOUNDER_MAX} Founder numbers are taken.`]);
  });

  it('limits how fast changes can be made', async () => {
    sessionUser = OWNER;
    for (let i = 0; i < 30; i += 1) expect((await call('POST', { takeBack: '777' })).statusCode).toBe(200);
    expect((await call('POST', { takeBack: '777' })).statusCode).toBe(429);
  });
});
