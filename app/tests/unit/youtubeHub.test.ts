import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const upstream = vi.hoisted(() => ({
  discover: vi.fn(),
  bootstrap: vi.fn(),
  fetchChat: vi.fn(),
  next: vi.fn(),
  quickLook: vi.fn(),
}));

vi.mock('@/lib/server/youtubeUpstream', () => ({
  YOUTUBE_OFFLINE_RECHECK_MS: 60_000,
  YOUTUBE_SLOW_RECHECK_MS: 120_000,
  discoverYouTubeLiveVideos: upstream.discover,
  bootstrapYouTubeChat: upstream.bootstrap,
  fetchYouTubeChat: upstream.fetchChat,
  nextYouTubeContinuation: upstream.next,
  youtubeLiveVideoId: upstream.quickLook,
}));

import {
  resetYouTubeHubForTests,
  subscribeYouTube,
  YOUTUBE_HUB_LINGER_MS,
  YOUTUBE_FRESH_MS,
  YOUTUBE_HUB_MAX_CHANNELS,
  YOUTUBE_HUB_MAX_LOOKUPS,
  YOUTUBE_HUB_MAX_SUBSCRIBERS,
  YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL,
  YOUTUBE_HUB_RECENT_MAX_LENGTH,
  YOUTUBE_QUICK_LOOK_FAILED_MS,
  YOUTUBE_QUICK_LOOK_MS,
  youtubeHubAggregateStats,
  youtubeQuietWaitMs,
} from '@/lib/server/youtubeHub';
import { SharedSseCapacityError } from '@/lib/server/sharedSseAdmission';

beforeEach(() => {
  vi.useFakeTimers();
  resetYouTubeHubForTests();
  upstream.discover.mockReset().mockResolvedValue({
    videoIds: ['AAAAAAAAAAA'],
    featuredVideoId: 'AAAAAAAAAAA',
    liveShortVideoId: null,
  });
  upstream.bootstrap.mockReset().mockResolvedValue({
    videoId: 'AAAAAAAAAAA',
    apiKey: 'key',
    clientVersion: '1',
    continuation: 'c0',
    channelId: 'UC1234567890123456789012',
  });
  upstream.fetchChat.mockReset().mockResolvedValue({
    continuationContents: {
      liveChatContinuation: {
        actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'm1' } } } }],
        continuations: [],
      },
    },
  });
  upstream.next.mockReset().mockReturnValue({ continuation: null, timeoutMs: 0 });
  upstream.quickLook.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  resetYouTubeHubForTests();
  vi.useRealTimers();
});

describe('shared YouTube hub', () => {
  it("joins a chat as the channel it looked up, so another channel's is refused", async () => {
    upstream.discover.mockResolvedValue({
      videoIds: ['AAAAAAAAAAA', 'STRANGER_01'], featuredVideoId: 'AAAAAAAAAAA', liveShortVideoId: 'STRANGER_01', channelId: 'UCown',
    });
    const boot = await upstream.bootstrap();
    upstream.bootstrap.mockReset().mockImplementation(async (videoId: string, _signal: AbortSignal, expected: string) =>
      (videoId === 'STRANGER_01' && expected === 'UCown' ? null : { ...boot, videoId }));
    const send = vi.fn();
    const stop = subscribeYouTube('owncheck', send);
    await vi.advanceTimersByTimeAsync(0);
    const events = send.mock.calls.map(([event]) => event);
    expect(new Set(events.filter((event) => event.type === 'actions').map((event) => event.videoId))).toEqual(new Set(['AAAAAAAAAAA']));
    stop();
  });

  it('uses one discovery/bootstrap/poll upstream for multiple subscribers of the same channel', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subscribeYouTube('@Streamer', first);
    const unsubscribeSecond = subscribeYouTube('streamer', second);

    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(upstream.discover).toHaveBeenCalledTimes(1);
    expect(upstream.bootstrap).toHaveBeenCalledTimes(1);
    expect(upstream.fetchChat).toHaveBeenCalledTimes(1);
    expect(first.mock.calls.some(([event]) => event.type === 'actions')).toBe(true);
    expect(second.mock.calls.some(([event]) => event.type === 'actions')).toBe(true);
    const stats = youtubeHubAggregateStats();
    expect(stats.subscribers).toBe(2);
    expect(stats.actionBatches).toBe(1);
    expect(stats.lastActionBatchSize).toBe(1);
    expect(stats.maxActionBatchSize).toBe(1);
    expect(stats.recentActionBatchSizes).toEqual([1]);
    expect(stats.lastDeliverySpanMs).toBe(0);

    unsubscribeFirst();
    unsubscribeSecond();
  });

  it('reports batch size, provider lag, and planned pacing without changing the overlay', async () => {
    vi.setSystemTime(20_000);
    upstream.fetchChat.mockResolvedValue({
      continuationContents: {
        liveChatContinuation: {
          actions: [
            { addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'm1', timestampUsec: '19000000' } } } },
            { addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'm2', timestampUsec: '19000000' } } } },
            { addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'm3', timestampUsec: '19000000' } } } },
          ],
          continuations: [],
        },
      },
    });

    const unsubscribe = subscribeYouTube('streamer', vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    const stats = youtubeHubAggregateStats();
    expect(stats.actionBatches).toBe(1);
    expect(stats.actions).toBe(3);
    expect(stats.averageActionBatchSize).toBe(3);
    expect(stats.lastActionBatchSize).toBe(3);
    expect(stats.maxActionBatchSize).toBe(3);
    expect(stats.recentActionBatchSizes).toEqual([3]);
    expect(stats.providerLagSamples).toBe(3);
    expect(stats.averageProviderLagMs).toBe(1000);
    expect(stats.lastProviderLagMs).toBe(1000);
    expect(stats.lastDeliveryGapMs).toBe(150);
    expect(stats.lastDeliverySpanMs).toBe(300);
    unsubscribe();
  });

  it('plans pacing for chat items only (deletes, bans and tickers take no turn)', async () => {
    vi.setSystemTime(20_000);
    const item = (id: string) => ({ addChatItemAction: { item: { liveChatTextMessageRenderer: { id, timestampUsec: '19000000' } } } });
    upstream.fetchChat.mockResolvedValue({
      continuationContents: {
        liveChatContinuation: {
          actions: [
            ...Array.from({ length: 8 }, (_, i) => item(`m${i}`)),
            { markChatItemAsDeletedAction: { targetItemId: 'm0' } },
            { markChatItemsByAuthorAsDeletedAction: { externalChannelId: 'UC-x' } },
            { addLiveChatTickerItemAction: { item: {} } },
            { addLiveChatTickerItemAction: { item: {} } },
          ],
          continuations: [],
        },
      },
    });

    const unsubscribe = subscribeYouTube('streamer', vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    const stats = youtubeHubAggregateStats();
    expect(stats.lastActionBatchSize).toBe(12);
    expect(stats.lastDeliveryGapMs).toBe(150);
    expect(stats.lastDeliverySpanMs).toBe(1050);
    unsubscribe();
  });

  it('starts one independent upstream chat for each simultaneous regular live and live Short', async () => {
    upstream.discover.mockResolvedValue({
      videoIds: ['AAAAAAAAAAA', 'BBBBBBBBBBB'],
      featuredVideoId: 'AAAAAAAAAAA',
      liveShortVideoId: 'BBBBBBBBBBB',
    });
    upstream.bootstrap.mockImplementation(async (videoId: string) => ({
      videoId,
      apiKey: `key-${videoId}`,
      clientVersion: '1',
      continuation: `c-${videoId}`,
      channelId: 'UC1234567890123456789012',
    }));

    const unsubscribe = subscribeYouTube('streamer', vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(upstream.discover).toHaveBeenCalledTimes(1);
    expect(upstream.bootstrap).toHaveBeenCalledTimes(2);
    expect(new Set(upstream.bootstrap.mock.calls.map(([videoId]) => videoId)))
      .toEqual(new Set(['AAAAAAAAAAA', 'BBBBBBBBBBB']));
    unsubscribe();
  });
});

describe('YouTube shared-hub resource limits', () => {
  it('bounds channels atomically while keeping an existing channel admissible', async () => {
    const unsubscribes = Array.from({ length: YOUTUBE_HUB_MAX_CHANNELS }, (_, index) => (
      subscribeYouTube(`streamer${index}`, () => {})
    ));
    expect(youtubeHubAggregateStats().activeChannels).toBe(YOUTUBE_HUB_MAX_CHANNELS);
    await vi.advanceTimersByTimeAsync(0);
    const lookups = upstream.discover.mock.calls.length;
    expect(lookups).toBe(YOUTUBE_HUB_MAX_CHANNELS);

    const sameChannel = subscribeYouTube('streamer0', () => {});
    expect(youtubeHubAggregateStats().subscribers).toBe(YOUTUBE_HUB_MAX_CHANNELS + 1);
    expect(() => subscribeYouTube('newstreamer', () => {})).toThrow(SharedSseCapacityError);
    expect(upstream.discover).toHaveBeenCalledTimes(lookups);

    unsubscribes[1]();
    await vi.advanceTimersByTimeAsync(YOUTUBE_HUB_LINGER_MS - 1);
    expect(() => subscribeYouTube('newstreamer', () => {})).toThrow(SharedSseCapacityError);
    await vi.advanceTimersByTimeAsync(1);
    const replacement = subscribeYouTube('newstreamer', () => {});
    expect(youtubeHubAggregateStats().activeChannels).toBe(YOUTUBE_HUB_MAX_CHANNELS);
    replacement();
    sameChannel();
    for (const unsubscribe of unsubscribes) unsubscribe();
  });

  it('cannot exceed the channel cap under near-simultaneous admissions', async () => {
    const admissions = await Promise.allSettled(
      Array.from({ length: YOUTUBE_HUB_MAX_CHANNELS + 8 }, async (_, index) => (
        subscribeYouTube(`parallel${index}`, () => {})
      )),
    );
    expect(admissions.filter((result) => result.status === 'fulfilled')).toHaveLength(
      YOUTUBE_HUB_MAX_CHANNELS,
    );
    expect(admissions.filter((result) => result.status === 'rejected')).toHaveLength(8);
    expect(youtubeHubAggregateStats().activeChannels).toBe(YOUTUBE_HUB_MAX_CHANNELS);
  });

  it('enforces and releases the per-channel subscriber limit idempotently', () => {
    const unsubscribes = Array.from(
      { length: YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL },
      () => subscribeYouTube('popular', () => {}),
    );
    expect(() => subscribeYouTube('popular', () => {})).toThrow(SharedSseCapacityError);
    expect(youtubeHubAggregateStats().subscribers).toBe(
      YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL,
    );

    unsubscribes[0]();
    unsubscribes[0]();
    const replacement = subscribeYouTube('popular', () => {});
    expect(youtubeHubAggregateStats().subscribers).toBe(
      YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL,
    );
    replacement();
    for (const unsubscribe of unsubscribes) unsubscribe();
  });

  it('enforces and releases the provider-wide subscriber limit without new upstream work', () => {
    const unsubscribes: Array<() => void> = [];
    const channelCount = Math.ceil(
      YOUTUBE_HUB_MAX_SUBSCRIBERS / YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL,
    );
    for (let channel = 0; channel < channelCount; channel += 1) {
      for (let subscriber = 0; subscriber < YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL; subscriber += 1) {
        if (unsubscribes.length >= YOUTUBE_HUB_MAX_SUBSCRIBERS) break;
        unsubscribes.push(subscribeYouTube(`global${channel}`, () => {}));
      }
    }

    const discoveries = upstream.discover.mock.calls.length;
    expect(youtubeHubAggregateStats().subscribers).toBe(YOUTUBE_HUB_MAX_SUBSCRIBERS);
    expect(() => subscribeYouTube('global-extra', () => {})).toThrow(SharedSseCapacityError);
    expect(upstream.discover).toHaveBeenCalledTimes(discoveries);

    unsubscribes[0]();
    unsubscribes[0]();
    const replacement = subscribeYouTube('global-extra', () => {});
    expect(youtubeHubAggregateStats().subscribers).toBe(YOUTUBE_HUB_MAX_SUBSCRIBERS);
    replacement();
    for (const unsubscribe of unsubscribes) unsubscribe();
  });

  it('keeps recovery replay ordered while a zero-subscriber channel lingers', async () => {
    const first = vi.fn();
    const unsubscribeFirst = subscribeYouTube('streamer', first);
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
    unsubscribeFirst();

    const recovered = vi.fn();
    const unsubscribeRecovered = subscribeYouTube('streamer', recovered);
    /* What a browser gets is the text. */
    const actionEvents = recovered.mock.calls
      .filter(([event]) => event.type === 'actions')
      .map(([, text]) => JSON.parse(text));
    expect(actionEvents).toHaveLength(1);
    expect(actionEvents[0].actions[0].addChatItemAction.item.liveChatTextMessageRenderer.id)
      .toBe('m1');
    expect(upstream.discover).toHaveBeenCalledTimes(1);
    unsubscribeRecovered();
  });
});

describe('how often YouTube is asked', () => {
  const nobodyLive = { videoIds: [], featuredVideoId: null, liveShortVideoId: null };

  it('looks up only so many channels at the same time, and every one in the end', async () => {
    const finish: Array<() => void> = [];
    upstream.discover.mockImplementation(() => new Promise((resolve) => { finish.push(() => resolve(nobodyLive)); }));
    const stops = Array.from({ length: 40 }, (_, index) => subscribeYouTube(`many${index}`, () => {}));
    expect(finish).toHaveLength(YOUTUBE_HUB_MAX_LOOKUPS);
    for (let done = 0; done < 40; done += 1) {
      finish[done]!();
      await vi.advanceTimersByTimeAsync(0);
      expect(finish).toHaveLength(Math.min(40, YOUTUBE_HUB_MAX_LOOKUPS + done + 1));
    }
    for (const stop of stops) stop();
  });

  it('looks every minute at first, then every other minute', async () => {
    upstream.discover.mockResolvedValue(nobodyLive);
    const stop = subscribeYouTube('sleeping', () => {});
    await vi.advanceTimersByTimeAsync(YOUTUBE_FRESH_MS);
    const first = upstream.discover.mock.calls.length;
    expect(first).toBe(1 + YOUTUBE_FRESH_MS / 60_000);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(upstream.discover.mock.calls.length - first).toBe(5);
    stop();
  });

  it('looks again within a minute of a stream ending, however long it ran', async () => {
    upstream.next.mockReturnValue({ continuation: 'c1', timeoutMs: 1_000 });
    const stop = subscribeYouTube('streaming', () => {});
    await vi.advanceTimersByTimeAsync(YOUTUBE_FRESH_MS * 2);
    upstream.discover.mockClear().mockResolvedValue(nobodyLive);
    upstream.next.mockReturnValue({ continuation: null, timeoutMs: 0 });
    await vi.advanceTimersByTimeAsync(65_000);
    expect(upstream.discover).toHaveBeenCalled();
    upstream.discover.mockClear();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(upstream.discover).toHaveBeenCalledTimes(5);
    stop();
  });

  it('reads the chat of a stream within seconds of its start, between the full looks', async () => {
    upstream.discover.mockResolvedValue(nobodyLive);
    upstream.next.mockReturnValue({ continuation: 'c1', timeoutMs: 1_000 });
    const send = vi.fn();
    const stop = subscribeYouTube('starting', send);
    await vi.advanceTimersByTimeAsync(YOUTUBE_FRESH_MS + 1_000);
    const before = upstream.discover.mock.calls.length;
    upstream.quickLook.mockResolvedValue('AAAAAAAAAAA');
    upstream.discover.mockResolvedValue({ videoIds: ['AAAAAAAAAAA'], featuredVideoId: 'AAAAAAAAAAA', liveShortVideoId: null });
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_MS);
    expect(upstream.discover.mock.calls.length).toBe(before + 1);
    expect(send.mock.calls.at(-1)![0].type).toBe('actions');
    /* Reading it already: nothing more to look for. */
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_MS * 4);
    expect(upstream.discover.mock.calls.length).toBe(before + 1);
    stop();
  });

  it('looks fully once, not at every quick look, for a stream without a chat', async () => {
    upstream.discover.mockResolvedValue({ videoIds: ['AAAAAAAAAAA'], featuredVideoId: 'AAAAAAAAAAA', liveShortVideoId: null });
    upstream.bootstrap.mockResolvedValue(null);
    upstream.quickLook.mockResolvedValue('AAAAAAAAAAA');
    const stop = subscribeYouTube('chatless', () => {});
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(upstream.quickLook.mock.calls.length).toBeGreaterThanOrEqual(5 * 60_000 / YOUTUBE_QUICK_LOOK_MS);
    expect(upstream.discover.mock.calls.length).toBeLessThanOrEqual(7);
    stop();
  });

  it('reads a chat that was cut off again within seconds, under the same address', async () => {
    upstream.quickLook.mockResolvedValue('AAAAAAAAAAA');
    upstream.next.mockReturnValue({ continuation: 'c1', timeoutMs: 1_000 });
    const stop = subscribeYouTube('waiting-room', () => {});
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_MS * 2);
    expect(upstream.bootstrap).toHaveBeenCalledTimes(1);
    upstream.next.mockReturnValueOnce({ continuation: null, timeoutMs: 0 });
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_MS + 2_000);
    expect(upstream.bootstrap).toHaveBeenCalledTimes(2);
    stop();
  });

  it('leaves the quick looks for a while when YouTube refuses them, and ends them with the channel', async () => {
    upstream.discover.mockResolvedValue(nobodyLive);
    upstream.quickLook.mockRejectedValue(new Error('refused'));
    const stop = subscribeYouTube('refused', () => {});
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_MS);
    expect(upstream.quickLook).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_FAILED_MS / 2 - YOUTUBE_QUICK_LOOK_MS);
    expect(upstream.quickLook).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(YOUTUBE_QUICK_LOOK_FAILED_MS);
    expect(upstream.quickLook.mock.calls.length).toBeGreaterThan(1);
    stop();
    await vi.advanceTimersByTimeAsync(YOUTUBE_HUB_LINGER_MS);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks a silent chat less often, and every second again once someone writes', async () => {
    expect([0, 29_999, 30_000, 299_999, 300_000].map(youtubeQuietWaitMs)).toEqual([0, 0, 2_000, 2_000, 4_000]);
    const chat = (actions: unknown[]) => ({ continuationContents: { liveChatContinuation: { actions, continuations: [] } } });
    upstream.fetchChat.mockResolvedValue(chat([]));
    upstream.next.mockReturnValue({ continuation: 'c1', timeoutMs: 1_000 });
    const stop = subscribeYouTube('silent', () => {});
    const asked = async (ms: number) => {
      const before = upstream.fetchChat.mock.calls.length;
      await vi.advanceTimersByTimeAsync(ms);
      return upstream.fetchChat.mock.calls.length - before;
    };
    expect(await asked(20_000)).toBeGreaterThanOrEqual(20);
    await asked(20_000);
    expect(await asked(20_000)).toBe(10);
    await asked(5 * 60_000);
    expect(await asked(20_000)).toBe(5);
    upstream.fetchChat.mockResolvedValue(chat([{ addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'm2' } } } }]));
    await asked(5_000);
    expect(await asked(20_000)).toBe(20);
    stop();
  });

  it('keeps the newest messages of a busy chat, up to a size', async () => {
    let id = 0;
    upstream.fetchChat.mockImplementation(async () => ({
      continuationContents: { liveChatContinuation: {
        actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { id: `m${id += 1}`, message: 'x'.repeat(20_000) } } } }],
        continuations: [],
      } },
    }));
    upstream.next.mockReturnValue({ continuation: 'c1', timeoutMs: 1_000 });
    const stop = subscribeYouTube('busy', () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    const late = vi.fn();
    const stopLate = subscribeYouTube('busy', late);
    const texts = late.mock.calls.filter(([event]) => event.type === 'actions').map(([, text]) => String(text));
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.join('').length).toBeLessThanOrEqual(YOUTUBE_HUB_RECENT_MAX_LENGTH);
    expect(texts.at(-1)).toContain(`"m${id}"`);
    stopLate();
    stop();
  });
});
