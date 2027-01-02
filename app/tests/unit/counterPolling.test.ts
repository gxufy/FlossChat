/*
 * The counter's polling engine on its own (lib/counterPolling.ts), as the
 * /counter page uses it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COUNTER_MAX_RETRY_AFTER_MS,
  COUNTER_POLL_INTERVAL_MS,
  COUNTER_REQUEST_TIMEOUT_MS,
  COUNTER_STALE_WINDOW_MS,
  COUNTER_START_WINDOW_MS,
  COUNTER_TWITCH_ENDED_MS,
  COUNTER_TWITCH_FEED_FRESH_MS,
  startCounterPolling,
} from '../../src/lib/counterPolling';
import type { PlatformCountStatus, ViewerPlatform } from '../../src/lib/viewerCounterConfig';

type Answer = Response | 'hang' | 'fail';
let answers: Record<string, Answer[]>;
let requested: string[];

function json(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
}

function answerFor(url: string): Answer {
  const key = url.startsWith('https://kick.com/') ? 'kick' : new URL(url, 'http://x').searchParams.keys().next().value!;
  const queue = answers[key] ?? [];
  return queue.length > 1 ? queue.shift()! : queue[0] ?? 'fail';
}

beforeEach(() => {
  vi.useFakeTimers();
  answers = {};
  requested = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    requested.push(url);
    const answer = answerFor(url);
    if (answer === 'fail') return Promise.reject(new TypeError('network'));
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      if (answer !== 'hang') resolve(answer.clone());
    });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function run(channels: Partial<Record<ViewerPlatform, string>>, endpoint: '/api/viewers' | '/api/audience' = '/api/viewers') {
  const seen: Array<[ViewerPlatform, PlatformCountStatus, boolean]> = [];
  let settled = 0;
  const stop = startCounterPolling({
    channels,
    serverEndpoint: endpoint,
    onStatus: (platform, status, usable) => seen.push([platform, status, usable]),
    onCycleSettled: () => { settled += 1; },
  });
  return { seen, stop, settled: () => settled };
}

describe('startCounterPolling', () => {
  it('asks each configured platform once, through the chosen endpoint, and Kick from the browser', async () => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } })];
    answers.kick = [json({ livestream: { viewer_count: 9 } })];
    const { seen, settled, stop } = run({ twitch: 'a', kick: 'b' }, '/api/audience');
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toEqual(['/api/audience?twitch=a', 'https://kick.com/api/v2/channels/b']);
    expect(seen).toEqual([
      ['twitch', { state: 'live', viewers: 5 }, true],
      ['kick', { state: 'live', viewers: 9 }, true],
    ]);
    expect(settled()).toBe(1);
    stop();
  });

  it('commits a fast platform without waiting for a slow one, and times the slow one out', async () => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } })];
    answers.tiktok = ['hang'];
    const { seen, settled, stop } = run({ twitch: 'a', tiktok: 'c' });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([['twitch', { state: 'live', viewers: 5 }, true]]);
    expect(settled()).toBe(0);
    await vi.advanceTimersByTimeAsync(COUNTER_REQUEST_TIMEOUT_MS);
    expect(seen.at(-1)).toEqual(['tiktok', { state: 'unavailable' }, false]);
    expect(settled()).toBe(1);
    stop();
  });

  it('polls again one interval after a cycle settles, never overlapping', async () => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } })];
    const { stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS - 1);
    expect(requested).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requested).toHaveLength(2);
    stop();
  });

  it('keeps the last good value through failures, then gives it up after the stale window', async () => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } }), 'fail'];
    const { seen, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(seen.at(-1)).toEqual(['twitch', { state: 'live', viewers: 5 }, true]);
    await vi.advanceTimersByTimeAsync(COUNTER_STALE_WINDOW_MS);
    expect(seen.at(-1)).toEqual(['twitch', { state: 'unavailable' }, false]);
    stop();
  });

  it('backs off a platform that answered 429 with Retry-After, without asking it', async () => {
    answers.youtube = [new Response('', { status: 429, headers: { 'retry-after': '15' } }), json({ youtube: { live: false } })];
    const { seen, stop } = run({ youtube: 'y' });
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(requested).toHaveLength(1);
    expect(seen.every(([, status]) => status.state === 'unavailable')).toBe(true);
    /* The first poll past the 15 s: asked again. */
    await vi.advanceTimersByTimeAsync(1);
    expect(requested).toHaveLength(2);
    expect(seen.at(-1)).toEqual(['youtube', { state: 'offline' }, true]);
    stop();
  });

  it.each([
    ['seconds', () => '300'],
    ['a date', () => new Date(Date.now() + 3_600_000).toUTCString()],
  ])('never leaves a platform out for long, however long the wait it was given (%s)', async (_kind, wait) => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } })];
    answers.youtube = [new Response('', { status: 429, headers: { 'retry-after': wait() } }), json({ youtube: { live: true, viewers: 9 } })];
    const { seen, stop } = run({ twitch: 'a', youtube: 'y' });
    await vi.advanceTimersByTimeAsync(COUNTER_MAX_RETRY_AFTER_MS - 1);
    expect(requested.filter((url) => url.includes('youtube='))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(seen.filter(([platform]) => platform === 'youtube').at(-1)![1]).toEqual({ state: 'live', viewers: 9 });
    stop();
  });

  it('asks for a fresh answer from a stream start until every platform counts viewers', async () => {
    answers.twitch = [json({ twitch: { live: false } }), json({ twitch: { live: true, viewers: 5 } })];
    answers.youtube = [json({ youtube: { live: false } }), json({ youtube: { live: false } }), json({ youtube: { live: true, viewers: 9 } })];
    const { seen, stop } = run({ twitch: 'a', youtube: 'y' });
    /* Nobody live: shared answers. */
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested).toHaveLength(4);
    expect(requested.some((url) => url.includes('fresh'))).toBe(false);
    /* Twitch is live: only YouTube still needs a fresh answer. */
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested.slice(4)).toEqual(['/api/viewers?twitch=a', '/api/viewers?youtube=y&fresh=1']);
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 9 });
    /* Both counted: shared answers again. */
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested.slice(6)).toEqual(['/api/viewers?twitch=a', '/api/viewers?youtube=y']);
    stop();
  });

  it('takes shared answers again when a platform never goes live, and starts over with the next stream', async () => {
    answers.twitch = [json({ twitch: { live: true, viewers: 5 } })];
    answers.youtube = [json({ youtube: { live: false } })];
    const { stop } = run({ twitch: 'a', youtube: 'y' });
    await vi.advanceTimersByTimeAsync(COUNTER_START_WINDOW_MS - 1);
    expect(requested.at(-1)).toContain('fresh');
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS + 1);
    expect(requested.at(-1)).not.toContain('fresh');
    answers.twitch = [json({ twitch: { live: false } }), json({ twitch: { live: true, viewers: 5 } })];
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS * 3);
    expect(requested.at(-1)).toContain('fresh');
    stop();
  });

  it('polls at once when the page is shown again or back online, not while hidden or already asking', async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const view = new EventTarget();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', view);
    answers.twitch = [json({ twitch: { live: false } })];
    const { stop } = run({ twitch: 'a' });
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requested).toHaveLength(1);
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toHaveLength(1);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toHaveLength(2);
    view.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(requested).toHaveLength(3);
    /* One timer only, a full interval after the last. */
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested).toHaveLength(4);
    stop();
    page.dispatchEvent(new Event('visibilitychange'));
    view.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested).toHaveLength(4);
  });

  it('reads Kick with no livestream as offline and a live one with no count as unknown', async () => {
    answers.kick = [json({ livestream: null }), json({ livestream: { viewer_count: 'x' } })];
    const { seen, stop } = run({ kick: 'k' });
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(seen.map(([, status]) => status.state)).toEqual(['offline', 'live-unknown']);
    stop();
  });

  it('stops: aborts what is in flight, reports nothing more, leaves no timer', async () => {
    answers.twitch = ['hang'];
    const { seen, settled, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(COUNTER_REQUEST_TIMEOUT_MS + COUNTER_POLL_INTERVAL_MS * 3);
    expect(seen).toEqual([]);
    expect(settled()).toBe(0);
    expect(requested).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Twitch's own feed", () => {
  class FakeSocket {
    static all: FakeSocket[] = [];
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    sent: string[] = [];
    closed = false;
    constructor(readonly url: string) { FakeSocket.all.push(this); }
    send(value: string) { this.sent.push(value); }
    close() { this.closed = true; }
    frame(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
  }
  const twitch = (live: boolean, viewers: number | null) => json({ twitch: { live, viewers, id: '42' } });
  const say = (message: unknown) => FakeSocket.all.at(-1)!.frame({ type: 'notification', notification: { pubsub: JSON.stringify(message) } });

  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  it('is listened to once the channel is known, and its numbers count at once', async () => {
    answers.twitch = [twitch(true, 5)];
    const { seen, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(FakeSocket.all).toHaveLength(1);
    FakeSocket.all[0]!.frame({ type: 'welcome' });
    expect(JSON.parse(FakeSocket.all[0]!.sent[0]!).subscribe.pubsub.topic).toBe('video-playback-by-id.42');
    say({ type: 'viewcount', viewers: 4_000 });
    expect(seen.at(-1)).toEqual(['twitch', { state: 'live', viewers: 4_000 }, true]);
    for (const viewers of [-1, 1.5, '9', null]) say({ type: 'viewcount', viewers });
    say({ type: 'commercial' });
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 4_000 });
    stop();
    expect(FakeSocket.all[0]!.closed).toBe(true);
  });

  it('notices a stream before the server does, and the server is not asked while it counts', async () => {
    answers.twitch = [twitch(false, null)];
    const { seen, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(0);
    say({ type: 'stream-up' });
    say({ type: 'viewcount', viewers: 7 });
    const asked = requested.length;
    await vi.advanceTimersByTimeAsync(COUNTER_TWITCH_FEED_FRESH_MS - 1);
    expect(requested).toHaveLength(asked);
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 7 });
    /* Silent for too long: the server's answer again. */
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(requested.length).toBeGreaterThan(asked);
    expect(seen.at(-1)![1]).toEqual({ state: 'offline' });
    stop();
  });

  it('keeps its number over an older one that was already being asked for', async () => {
    let answer!: (response: Response) => void;
    answers.twitch = [twitch(true, 5)];
    const { seen, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    say({ type: 'viewcount', viewers: 900 });
    answer(twitch(true, 5));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 900 });
    stop();
  });

  it('goes by the server once the stream ended, whatever the feed still counts', async () => {
    answers.twitch = [twitch(true, 5), twitch(false, null)];
    const { seen, stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(0);
    say({ type: 'viewcount', viewers: 900 });
    say({ type: 'stream-down' });
    say({ type: 'viewcount', viewers: 880 });
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS);
    expect(seen.at(-1)![1]).toEqual({ state: 'offline' });
    say({ type: 'viewcount', viewers: 300 });
    expect(seen.at(-1)![1]).toEqual({ state: 'offline' });
    /* Back within the minute: counted again at once. */
    say({ type: 'stream-up' });
    say({ type: 'viewcount', viewers: 20 });
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 20 });
    say({ type: 'stream-down' });
    await vi.advanceTimersByTimeAsync(COUNTER_TWITCH_ENDED_MS);
    say({ type: 'viewcount', viewers: 21 });
    expect(seen.at(-1)![1]).toEqual({ state: 'live', viewers: 21 });
    stop();
  });

  it('is left alone when the server does not know the channel', async () => {
    answers.twitch = [json({ twitch: { live: false, viewers: null } })];
    const { stop } = run({ twitch: 'a' });
    await vi.advanceTimersByTimeAsync(COUNTER_POLL_INTERVAL_MS * 3);
    expect(FakeSocket.all).toHaveLength(0);
    stop();
  });
});
