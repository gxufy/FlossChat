/* A badge service that is down or slow: its list goes on being given out from
 * our copy, nobody waits for it, and it is asked again at a calm pace. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import sevenOverlayHandler, { resetSevenOverlayBadgesForTests } from '@/api/twitch/7overlay-badges';
import chattyHandler, { resetChattyBadgesForTests } from '@/api/twitch/chatty-badges';
import turtegHandler, { parseTurtegBadges, resetTurtegBadgesForTests } from '@/api/twitch/turteg-badges';
import { BADGE_LIST_FRESH_MS, BADGE_LIST_KEEP_MS, BADGE_LIST_RETRY_MS } from '@/lib/server/badgeListCopy';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const turteg = (title: string) => ({
  badges: [{ id: 'badge:admin', title, image: 'https://i.xslash.ovh/turtegbot/badges/admin/4x.webp', urls: {}, users: ['123'] }],
});
const sevenOverlay = (title: string) => ({ api_version: 1, badges: [{ id: 'founder', display_name: title }], users: { 123: 'founder' } });
const chatty = (title: string) => [{ id: 'supporter', meta_title: title, image_url: 'https://tduva.com/img/a.png', userids: ['123'] }];

async function ask(handler: (req: ApiRequest, res: ApiResponse) => unknown) {
  let status = 200;
  let body: unknown;
  const req = { method: 'GET', query: {}, headers: {}, socket: { remoteAddress: '203.0.113.10' } } as unknown as ApiRequest;
  const res = {
    setHeader() {},
    status(code: number) { status = code; return this; },
    json(value: unknown) { body = value; return this; },
  } as unknown as ApiResponse;
  await handler(req, res);
  return { status, body: JSON.stringify(body) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  resetTurtegBadgesForTests();
  resetChattyBadgesForTests();
  resetSevenOverlayBadgesForTests();
  resetFixedProviderResourcesForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each([
  ['Turteg', turtegHandler, turteg],
  ['Chatty', chattyHandler, chatty],
  ['7Overlay', sevenOverlayHandler, sevenOverlay],
] as const)('%s’s list', (_name, handler, list) => {
  it('is asked for once and shared while it is fresh', async () => {
    const fetchMock = vi.fn(async () => json(list('One')));
    vi.stubGlobal('fetch', fetchMock);
    for (let i = 0; i < 5; i += 1) expect((await ask(handler)).body).toContain('One');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is given out from the copy during an outage, asked again once a minute, then replaced', async () => {
    let answer = async () => json(list('One'));
    const fetchMock = vi.fn(() => answer());
    vi.stubGlobal('fetch', fetchMock);
    await ask(handler);
    answer = async () => json({}, 503);
    await vi.advanceTimersByTimeAsync(BADGE_LIST_FRESH_MS);
    for (let i = 0; i < 4; i += 1) {
      expect(await ask(handler)).toMatchObject({ status: 200, body: expect.stringContaining('One') });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    answer = async () => json(list('Two'));
    await vi.advanceTimersByTimeAsync(BADGE_LIST_RETRY_MS);
    await ask(handler);
    await vi.advanceTimersByTimeAsync(10);
    expect((await ask(handler)).body).toContain('Two');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('answers at once when the service hangs', async () => {
    let answer = async () => json(list('One'));
    vi.stubGlobal('fetch', vi.fn(() => answer()));
    await ask(handler);
    await vi.advanceTimersByTimeAsync(BADGE_LIST_FRESH_MS);
    answer = () => new Promise<Response>(() => {});
    expect((await ask(handler)).body).toContain('One');
  });

  it('is an error once the copy is a day old, and when there never was one', async () => {
    let answer = async () => json({}, 503);
    vi.stubGlobal('fetch', vi.fn(() => answer()));
    expect((await ask(handler)).status).toBe(502);
    answer = async () => json(list('One'));
    expect((await ask(handler)).status).toBe(200);
    answer = async () => json({}, 503);
    await vi.advanceTimersByTimeAsync(BADGE_LIST_KEEP_MS);
    expect((await ask(handler)).status).toBe(502);
  });

  it('never puts an unreadable answer in the copy', async () => {
    let answer = async () => json(list('One'));
    vi.stubGlobal('fetch', vi.fn(() => answer()));
    await ask(handler);
    answer = async () => json({ error: 'maintenance' });
    await vi.advanceTimersByTimeAsync(BADGE_LIST_FRESH_MS);
    await ask(handler);
    await vi.advanceTimersByTimeAsync(10);
    expect((await ask(handler)).body).toContain('One');
  });
});

describe('7Overlay’s slow first answer', () => {
  it('is waited for, so the next overlay has the list at once', async () => {
    const fetchMock = vi.fn(async () => {
      await new Promise((done) => setTimeout(done, 5_200));
      return json(sevenOverlay('Founder'));
    });
    vi.stubGlobal('fetch', fetchMock);
    const first = ask(sevenOverlayHandler);
    await vi.advanceTimersByTimeAsync(5_200);
    expect(await first).toMatchObject({ status: 200, body: JSON.stringify({ badges: sevenOverlay('Founder').badges, users: { 123: 'founder' } }) });
    expect((await ask(sevenOverlayHandler)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Turteg’s badges', () => {
  it('keeps the largest picture, and only badges somebody wears with a picture of Turteg’s', () => {
    const image = 'https://i.xslash.ovh/a/2x.webp';
    expect(parseTurtegBadges({
      badges: [
        { id: 'a', title: 'A', urls: { 1: 'https://i.xslash.ovh/a/1x.webp', 2: image }, users: ['1', 'name', 2] },
        { id: 'nobody', title: 'B', image, users: [] },
        { id: 'elsewhere', title: 'C', image: 'https://attacker.example/x.png', users: ['1'] },
        null,
      ],
    })).toEqual([{ id: 'a', title: 'A', image, users: ['1', '2'] }]);
    expect(parseTurtegBadges([])).toBeNull();
    expect(parseTurtegBadges({ badges: 'none' })).toBeNull();
  });
});
