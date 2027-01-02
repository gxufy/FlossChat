import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';

const tiktok = vi.hoisted(() => ({
  liveCheck: vi.fn(),
  fetchRoomInfo: vi.fn(),
  AgeRestrictedError: class AgeRestrictedError extends Error {},
  hubCount: vi.fn(),
  watch: vi.fn(),
}));

vi.mock('piratetok-live-js', () => ({
  fetchRoomInfo: tiktok.fetchRoomInfo,
}));

vi.mock('@/lib/server/tiktokLiveCheck', () => ({
  tiktokLiveCheck: tiktok.liveCheck,
}));

vi.mock('@/lib/tiktokHub', () => ({
  tiktokHubViewerCount: tiktok.hubCount,
  watchTikTokViewerCount: tiktok.watch,
}));

import viewersHandler, {
  VIEWER_TIKTOK_TIMEOUT_MS,
  VIEWER_CACHE_STALE_IF_ERROR_MS,
  VIEWER_CACHE_TTL_MS,
  VIEWER_FRESH_TTL_MS,
  VIEWER_TWITCH_MAX_BYTES,
  VIEWER_TWITCH_TIMEOUT_MS,
  VIEWER_YOUTUBE_LIVE_TTL_MS,
  VIEWER_YOUTUBE_MAX_BYTES,
  VIEWER_YOUTUBE_MAX_REDIRECTS,
  VIEWER_YOUTUBE_OFFLINE_TTL_MS,
  resetViewerResourcesForTests,
  viewerResourceStatsForTests,
} from '@/api/viewers';
import audienceHandler from '@/api/audience';
import {
  VIEWER_ADMISSION_MAX_WORK,
  VIEWER_IN_FLIGHT_MAX,
  VIEWER_TIKTOK_MAX_CONCURRENCY,
} from '@/lib/server/viewerResourceControl';

class MockResponse {
  statusCode = 200;
  body: unknown;
  headers = new Map<string, string>();
  writableEnded = false;

  setHeader(name: string, value: string | number | readonly string[]) {
    this.headers.set(name.toLowerCase(), String(value));
    return this;
  }

  status(code: number) {
    this.statusCode = code;
    return this;
  }

  json(value: unknown) {
    this.body = value;
    this.writableEnded = true;
    return this;
  }

  end() {
    this.writableEnded = true;
    return this;
  }
}

function request(
  query: Record<string, string | string[]> = {},
  method = 'GET',
  remoteAddress = '127.0.0.1',
): ApiRequest {
  return {
    method,
    query,
    headers: {},
    socket: { remoteAddress },
  } as unknown as ApiRequest;
}

async function invoke(
  handler: typeof viewersHandler,
  query: Record<string, string | string[]> = {},
  method = 'GET',
  remoteAddress = '127.0.0.1',
) {
  const req = request(query, method, remoteAddress);
  const res = new MockResponse();
  await handler(req, res as unknown as ApiResponse);
  return res;
}

function twitchResponse(viewers: number, status = 200) {
  return new Response(JSON.stringify({
    data: { user: { stream: { viewersCount: viewers } } },
  }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function youtubeResponse(
  html: string,
  status = 200,
  headers: HeadersInit = { 'Content-Type': 'text/html; charset=utf-8' },
) {
  return new Response(html, {
    status,
    headers,
  });
}

/** The requests for whole YouTube pages, without the small questions before them. */
const pageRequests = (mock: { mock: { calls: unknown[][] } }) =>
  mock.mock.calls.filter(([url]) => String(url).includes('youtube.com/') && !String(url).includes('/youtubei/'));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetViewerResourcesForTests();
  tiktok.fetchRoomInfo.mockReset();
  tiktok.liveCheck.mockReset();
  tiktok.liveCheck.mockResolvedValue({ roomId: '7400000000000000000', viewers: 1200 });
  tiktok.hubCount.mockReset().mockReturnValue(null);
  tiktok.watch.mockReset().mockReturnValue(true);
  vi.restoreAllMocks();
});

afterEach(() => {
  resetViewerResourcesForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('bounded viewer API methods and compatibility', () => {
  it('uses the reviewed production resource limits', () => {
    expect(VIEWER_IN_FLIGHT_MAX).toBe(64);
    expect(VIEWER_ADMISSION_MAX_WORK).toBe(600);
    expect(VIEWER_TIKTOK_MAX_CONCURRENCY).toBe(8);
  });

  it('supports GET and CORS preflight while rejecting unsupported methods', async () => {
    const get = await invoke(viewersHandler);
    expect(get.statusCode).toBe(200);
    expect(get.body).toEqual({});
    expect(get.headers.get('access-control-allow-origin')).toBe('*');
    expect(get.headers.get('cache-control')).toBe('no-store');

    const options = await invoke(viewersHandler, {}, 'OPTIONS');
    expect(options.statusCode).toBe(204);
    expect(options.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');

    const post = await invoke(viewersHandler, {}, 'POST');
    expect(post.statusCode).toBe(405);
    expect(post.body).toEqual({ error: 'Method not allowed.' });
    expect(post.headers.get('allow')).toBe('GET, OPTIONS');
  });

  it('keeps partial-provider failure and response shape unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string | URL | Request) => {
      if (String(url).includes('twitch.tv')) return Promise.resolve(twitchResponse(123));
      return Promise.reject(new Error('youtube unavailable'));
    }));
    tiktok.fetchRoomInfo.mockResolvedValue({ viewers: 456 });

    const response = await invoke(viewersHandler, {
      twitch: 'Streamer',
      youtube: '@Creator',
      tiktok: '@TikToker',
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      twitch: { live: true, viewers: 123 },
      tiktok: { live: true, viewers: 456 },
    });
  });

  it('preserves YouTube live-unknown parsing semantics', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(youtubeResponse(
      '<meta property="og:url" content="https://www.youtube.com/watch?v=live">',
    ))));
    const response = await invoke(viewersHandler, { youtube: '@Creator' });
    expect(response.body).toEqual({
      youtube: { live: true, viewers: null },
    });
  });

  it('does not count a scheduled YouTube stream until it is live', async () => {
    const page = (now: boolean) => youtubeResponse([
      '<link rel="canonical" href="https://www.youtube.com/watch?v=abcdefghijk">',
      `"isUpcoming":${!now},"liveBroadcastDetails":{"isLiveNow":${now}}`,
      `"viewCount":{"runs":[{"text":"422"},{"text":" ${now ? 'watching now' : 'waiting'}"}]}`,
    ].join(''));
    vi.stubGlobal('fetch', vi.fn(async () => page(false)));
    expect((await invoke(viewersHandler, { youtube: '@Creator' })).body).toEqual({
      youtube: { live: false, viewers: null },
    });
    resetViewerResourcesForTests();
    vi.stubGlobal('fetch', vi.fn(async () => page(true)));
    expect((await invoke(viewersHandler, { youtube: '@Creator' })).body).toEqual({
      youtube: { live: true, viewers: 422 },
    });
  });

  it('takes a refused YouTube page as a failure and a missing channel as offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => youtubeResponse('', 503)));
    expect((await invoke(viewersHandler, { youtube: '@Creator' })).body).toEqual({});
    vi.stubGlobal('fetch', vi.fn(async () => youtubeResponse('', 404)));
    expect((await invoke(viewersHandler, { youtube: '@Creator' })).body).toEqual({
      youtube: { live: false, viewers: null },
    });
  });

  it("counts a YouTube stream from YouTube's small answers, asked for again within seconds", async () => {
    vi.useFakeTimers();
    let live = false;
    let watching = '128 waiting';
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      asked.push(new URL(String(url)).pathname.split('/').at(-1)!);
      return Response.json(String(url).includes('resolve_url')
        ? { endpoint: live ? { watchEndpoint: { videoId: 'abcdefghijk' } } : { browseEndpoint: { browseId: `UC${'o'.repeat(22)}` } } }
        : { actions: [{ updateViewershipAction: { viewCount: { videoViewCountRenderer: { viewCount: { simpleText: watching }, isLive: true } } } }] });
    }));
    const ask = async () => (await invoke(viewersHandler, { youtube: '@Creator' })).body;
    expect(await ask()).toEqual({ youtube: { live: false, viewers: null } });
    expect(asked).toEqual(['resolve_url']);
    live = true;
    vi.advanceTimersByTime(VIEWER_YOUTUBE_OFFLINE_TTL_MS - 1);
    expect(await ask()).toEqual({ youtube: { live: false, viewers: null } });
    expect(asked).toHaveLength(1);
    /* The waiting room of a scheduled stream, then the stream. */
    vi.advanceTimersByTime(1);
    expect(await ask()).toEqual({ youtube: { live: false, viewers: null } });
    expect(asked).toEqual(['resolve_url', 'resolve_url', 'updated_metadata']);
    watching = '19,447 watching now';
    vi.advanceTimersByTime(VIEWER_YOUTUBE_OFFLINE_TTL_MS);
    expect(await ask()).toEqual({ youtube: { live: true, viewers: 19_447 } });
    watching = '19,600 watching now';
    vi.advanceTimersByTime(VIEWER_YOUTUBE_LIVE_TTL_MS);
    expect(await ask()).toEqual({ youtube: { live: true, viewers: 19_600 } });
  });

  it('reads the whole YouTube page when the small answers fail, no more often than every other platform', async () => {
    vi.useFakeTimers();
    let pages = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('youtubei')) return new Response('', { status: 429 });
      pages += 1;
      return youtubeResponse('<link rel="canonical" href="https://www.youtube.com/watch?v=abcdefghijk">1,234 watching now');
    }));
    const ask = async () => (await invoke(viewersHandler, { youtube: '@Creator' })).body;
    expect(await ask()).toEqual({ youtube: { live: true, viewers: 1_234 } });
    vi.advanceTimersByTime(VIEWER_CACHE_TTL_MS - 1);
    await ask();
    expect(pages).toBe(1);
    vi.advanceTimersByTime(1);
    await ask();
    expect(pages).toBe(2);
  });

  it("gives the Twitch channel's id with its count, live or not", async () => {
    const user = (stream: unknown, id: unknown = '42') => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { user: { id, stream } } })));
    user({ viewersCount: 5 });
    expect((await invoke(viewersHandler, { twitch: 'one' })).body).toEqual({ twitch: { live: true, viewers: 5, id: '42' } });
    user(null);
    expect((await invoke(viewersHandler, { twitch: 'two' })).body).toEqual({ twitch: { live: false, viewers: null, id: '42' } });
    user(null, 'x');
    expect((await invoke(viewersHandler, { twitch: 'three' })).body).toEqual({ twitch: { live: false, viewers: null } });
  });

  it('looks again for a caller that wants a fresh answer, unless viewers are counted', async () => {
    vi.useFakeTimers();
    let viewers = 0;
    const fetchMock = vi.fn(async () => twitchResponse(viewers));
    vi.stubGlobal('fetch', fetchMock);
    const ask = async (query: Record<string, string>) =>
      (await invoke(viewersHandler, { twitch: 'Streamer', ...query })).body;

    expect(await ask({})).toEqual({ twitch: { live: true, viewers: 0 } });
    viewers = 25;
    vi.advanceTimersByTime(VIEWER_FRESH_TTL_MS - 1);
    expect(await ask({ fresh: '1' })).toEqual({ twitch: { live: true, viewers: 0 } });
    vi.advanceTimersByTime(1);
    expect(await ask({})).toEqual({ twitch: { live: true, viewers: 0 } });
    expect(await ask({ fresh: '1' })).toEqual({ twitch: { live: true, viewers: 25 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(VIEWER_FRESH_TTL_MS);
    expect(await ask({ fresh: '1' })).toEqual({ twitch: { live: true, viewers: 25 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses explicit Twitch redirect rejection and bounded same-host YouTube redirects', async () => {
    const fetchMock = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('twitch.tv')) {
        expect(init?.redirect).toBe('error');
        return Promise.resolve(twitchResponse(123));
      }
      if (String(url).includes('/youtubei/')) {
        expect(init?.redirect).toBe('error');
        return Promise.resolve(youtubeResponse('', 429));
      }
      expect(init?.redirect).toBe('manual');
      if (String(url).includes('/@Creator/live')) {
        return Promise.resolve(youtubeResponse('', 302, {
          Location: 'https://www.youtube.com/watch?v=abcdefghijk',
        }));
      }
      return Promise.resolve(youtubeResponse('456 watching now'));
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await invoke(viewersHandler, {
      twitch: 'Streamer',
      youtube: '@Creator',
    });
    expect(response.body).toEqual({
      twitch: { live: true, viewers: 123 },
      youtube: { live: true, viewers: 456 },
    });
    expect(pageRequests(fetchMock)).toHaveLength(2);
  });

  it('rejects cross-host and excessive YouTube redirects as partial-provider failures', async () => {
    const crossHostFetch = vi.fn(async (_url: string | URL | Request) => youtubeResponse('', 302, {
      Location: 'https://example.com/watch?v=abcdefghijk',
    }));
    vi.stubGlobal('fetch', crossHostFetch);
    expect((await invoke(viewersHandler, { youtube: 'CreatorOne' })).body).toEqual({});
    expect(pageRequests(crossHostFetch)).toHaveLength(1);

    resetViewerResourcesForTests();
    const loopFetch = vi.fn(async (_url: string | URL | Request) => youtubeResponse('', 302, {
      Location: 'https://www.youtube.com/@CreatorTwo/live',
    }));
    vi.stubGlobal('fetch', loopFetch);
    expect((await invoke(viewersHandler, { youtube: 'CreatorTwo' })).body).toEqual({});
    expect(pageRequests(loopFetch)).toHaveLength(VIEWER_YOUTUBE_MAX_REDIRECTS + 1);
  });

  it('keeps partial-provider semantics for oversized Twitch and YouTube bodies', async () => {
    const twitchCancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn((url: string | URL | Request) => {
      if (String(url).includes('twitch.tv')) {
        return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(VIEWER_TWITCH_MAX_BYTES));
            controller.enqueue(new Uint8Array([1]));
          },
          cancel: twitchCancel,
        })));
      }
      return Promise.resolve(youtubeResponse('88 watching now'));
    }));
    const twitchOversized = await invoke(viewersHandler, {
      twitch: 'OversizedTwitch',
      youtube: 'HealthyYouTube',
    });
    expect(twitchOversized.body).toEqual({
      youtube: { live: true, viewers: 88 },
    });
    expect(twitchCancel).toHaveBeenCalledTimes(1);

    resetViewerResourcesForTests();
    const youtubeCancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn((url: string | URL | Request) => {
      if (String(url).includes('twitch.tv')) return Promise.resolve(twitchResponse(77));
      if (String(url).includes('/youtubei/')) return Promise.resolve(youtubeResponse('', 429));
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(VIEWER_YOUTUBE_MAX_BYTES));
          controller.enqueue(new Uint8Array([1]));
        },
        cancel: youtubeCancel,
      }), {
        headers: { 'Content-Length': '1' },
      }));
    }));
    const youtubeOversized = await invoke(viewersHandler, {
      twitch: 'HealthyTwitch',
      youtube: 'OversizedYouTube',
    });
    expect(youtubeOversized.body).toEqual({
      twitch: { live: true, viewers: 77 },
    });
    expect(youtubeCancel).toHaveBeenCalledTimes(1);
  });

  it('treats malformed Twitch JSON and provider timeouts as omitted providers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{private malformed body')));
    expect((await invoke(viewersHandler, { twitch: 'Malformed' })).body).toEqual({});

    resetViewerResourcesForTests();
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    }));
    const pending = invoke(viewersHandler, { twitch: 'Timeout' });
    await vi.advanceTimersByTimeAsync(VIEWER_TWITCH_TIMEOUT_MS);
    expect((await pending).body).toEqual({});
    expect(signal?.aborted).toBe(true);
  });
});

describe('viewer cache, coalescing, and alias controls', () => {
  it('coalesces identical simultaneous work across /viewers and /audience', async () => {
    const upstream = deferred<Response>();
    const fetchMock = vi.fn(() => upstream.promise);
    vi.stubGlobal('fetch', fetchMock);

    const viewersRequest = invoke(viewersHandler, { twitch: 'same' });
    const audienceRequest = invoke(audienceHandler, { twitch: 'same' });
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(viewerResourceStatsForTests().inFlight).toBe(1);

    upstream.resolve(twitchResponse(99));
    const [viewers, audience] = await Promise.all([viewersRequest, audienceRequest]);
    expect(viewers.body).toEqual({ twitch: { live: true, viewers: 99 } });
    expect(audience.body).toEqual(viewers.body);
    expect(audience.headers.get('access-control-allow-origin')).toBe('*');

    const cached = await invoke(audienceHandler, { twitch: 'same' });
    expect(cached.body).toEqual(viewers.body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('serves a recent successful value when an upstream refresh temporarily fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const fetchMock = vi.fn(() =>
      Promise.resolve(twitchResponse(321)),
    );

    vi.stubGlobal('fetch', fetchMock);

    const first = await invoke(
      viewersHandler,
      { twitch: 'stale-safe' },
    );

    expect(first.statusCode).toBe(200);

    expect(first.body).toEqual({
      twitch: {
        live: true,
        viewers: 321,
      },
    });

    vi.setSystemTime(20_000);

    fetchMock.mockRejectedValueOnce(
      new Error('temporary upstream failure'),
    );

    const fallback = await invoke(
      audienceHandler,
      { twitch: 'stale-safe' },
    );

    expect(fallback.statusCode).toBe(200);

    expect(fallback.body).toEqual({
      twitch: {
        live: true,
        viewers: 321,
      },
    });

    vi.setSystemTime(
      VIEWER_CACHE_STALE_IF_ERROR_MS + 1,
    );

    fetchMock.mockRejectedValueOnce(
      new Error('still unavailable'),
    );

    const expired = await invoke(
      viewersHandler,
      { twitch: 'stale-safe' },
    );

    expect(expired.statusCode).toBe(200);
    expect(expired.body).toEqual({});
  });

  it('does not let cache hits or the audience alias bypass or double-charge admission', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(twitchResponse(10)));
    vi.stubGlobal('fetch', fetchMock);

    for (let index = 0; index < VIEWER_ADMISSION_MAX_WORK; index += 1) {
      const response = await invoke(viewersHandler, { twitch: `channel${index}` });
      expect(response.statusCode).toBe(200);
    }

    const cachedChannel = 'channel' + String(VIEWER_ADMISSION_MAX_WORK - 1);
    const cached = await invoke(audienceHandler, { twitch: cachedChannel });
    expect(cached.statusCode).toBe(200);
    expect(cached.body).toEqual({ twitch: { live: true, viewers: 10 } });

    const rejected = await invoke(audienceHandler, { twitch: 'one-more' });
    expect(rejected.statusCode).toBe(429);
    expect(rejected.body).toEqual({ error: 'Too many viewer requests.' });
    expect(Number(rejected.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(VIEWER_ADMISSION_MAX_WORK);
  });

  it('keeps audience OPTIONS free and rejects its unsupported methods', async () => {
    const options = await invoke(audienceHandler, {}, 'OPTIONS');
    expect(options.statusCode).toBe(204);
    expect(viewerResourceStatsForTests()).toMatchObject({
      inFlight: 0,
      limiterEntries: 0,
    });

    const post = await invoke(audienceHandler, {}, 'POST');
    expect(post.statusCode).toBe(405);
    expect(post.body).toEqual({ error: 'Method not allowed.' });
  });
});

describe('TikTok viewers', () => {
  it('is offline when TikTok has no live room for the creator, without asking for room info', async () => {
    tiktok.liveCheck.mockResolvedValueOnce(null);
    const response = await invoke(viewersHandler, { tiktok: '@Creator' });
    expect(response.body).toEqual({ tiktok: { live: false, viewers: null } });
    expect(tiktok.liveCheck).toHaveBeenCalledWith('Creator', expect.any(Number));
    expect(tiktok.fetchRoomInfo).not.toHaveBeenCalled();
  });

  it('counts the live room and keeps both requests within the timeout', async () => {
    tiktok.fetchRoomInfo.mockResolvedValueOnce({ viewers: 1234 });
    const response = await invoke(viewersHandler, { tiktok: 'creator' });
    expect(response.body).toEqual({ tiktok: { live: true, viewers: 1234 } });
    expect(tiktok.fetchRoomInfo).toHaveBeenCalledWith('7400000000000000000', expect.any(Number));
    const [, firstTimeout] = tiktok.liveCheck.mock.calls[0];
    const [, secondTimeout] = tiktok.fetchRoomInfo.mock.calls[0];
    expect(firstTimeout).toBeLessThanOrEqual(VIEWER_TIKTOK_TIMEOUT_MS);
    expect(secondTimeout).toBeLessThanOrEqual(firstTimeout);
  });

  it('leaves the count out when TikTok refuses (not offline, just unknown)', async () => {
    tiktok.liveCheck.mockRejectedValueOnce(new Error('blocked'));
    const response = await invoke(viewersHandler, { tiktok: 'blockedcreator' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({});
  });

  it('counts an 18+ LIVE from the live check, and opens its chat socket, when TikTok keeps the room back', async () => {
    tiktok.liveCheck.mockResolvedValueOnce({ roomId: '7716940136147815174', viewers: 318 });
    tiktok.fetchRoomInfo.mockRejectedValueOnce(new tiktok.AgeRestrictedError('18+'));
    const response = await invoke(viewersHandler, { tiktok: '@imnaiz7' });
    expect(response.body).toEqual({ tiktok: { live: true, viewers: 318 } });
    expect(tiktok.fetchRoomInfo).toHaveBeenCalledWith('7716940136147815174', expect.any(Number));
    expect(tiktok.hubCount).toHaveBeenCalledWith('imnaiz7');
    expect(tiktok.watch).toHaveBeenCalledWith('imnaiz7');
  });

  it('uses the chat socket’s viewer number for an 18+ LIVE once it has one', async () => {
    tiktok.liveCheck.mockResolvedValueOnce({ roomId: '7716940136147815174', viewers: 1 });
    tiktok.fetchRoomInfo.mockRejectedValueOnce(new tiktok.AgeRestrictedError('18+'));
    tiktok.hubCount.mockReturnValueOnce(57);
    const response = await invoke(viewersHandler, { tiktok: 'imnaiz7' });
    expect(response.body).toEqual({ tiktok: { live: true, viewers: 57 } });
    expect(tiktok.watch).toHaveBeenCalledWith('imnaiz7');
  });

  it('opens no chat socket when the room’s own count is there, or the creator is offline', async () => {
    tiktok.fetchRoomInfo.mockResolvedValueOnce({ viewers: 40 });
    await invoke(viewersHandler, { tiktok: 'publicroom' });
    tiktok.liveCheck.mockResolvedValueOnce(null);
    await invoke(viewersHandler, { tiktok: 'offlinecreator' });
    expect(tiktok.hubCount).not.toHaveBeenCalled();
    expect(tiktok.watch).not.toHaveBeenCalled();
  });

  it('still says live, count unknown, when neither lookup has a number', async () => {
    tiktok.liveCheck.mockResolvedValueOnce({ roomId: '7716940136147815174', viewers: null });
    tiktok.fetchRoomInfo.mockRejectedValueOnce(new tiktok.AgeRestrictedError('18+'));
    const response = await invoke(viewersHandler, { tiktok: 'hiddencount' });
    expect(response.body).toEqual({ tiktok: { live: true, viewers: null } });
  });

  it('prefers the room’s own count whenever TikTok gives it', async () => {
    tiktok.liveCheck.mockResolvedValueOnce({ roomId: '7400000000000000000', viewers: 950 });
    tiktok.fetchRoomInfo.mockResolvedValueOnce({ viewers: 961 });
    const response = await invoke(viewersHandler, { tiktok: 'bothcounts' });
    expect(response.body).toEqual({ tiktok: { live: true, viewers: 961 } });
  });
});

describe('TikTok non-abortable viewer work', () => {
  it('caps abandoned room-info work until the real operations settle', async () => {
    vi.useFakeTimers();
    const pending = Array.from(
      { length: VIEWER_TIKTOK_MAX_CONCURRENCY },
      () => deferred<Record<string, unknown>>(),
    );
    for (const item of pending) tiktok.fetchRoomInfo.mockImplementationOnce(() => item.promise);

    const requests = pending.map((_, index) => (
      invoke(viewersHandler, { tiktok: `creator${index}` })
    ));
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(tiktok.fetchRoomInfo).toHaveBeenCalledTimes(VIEWER_TIKTOK_MAX_CONCURRENCY);
    expect(viewerResourceStatsForTests().activeTikTok).toBe(VIEWER_TIKTOK_MAX_CONCURRENCY);

    await vi.advanceTimersByTimeAsync(VIEWER_TIKTOK_TIMEOUT_MS);
    const timedOut = await Promise.all(requests);
    expect(timedOut.every((response) => (
      response.statusCode === 200 && JSON.stringify(response.body) === '{}'
    ))).toBe(true);
    expect(viewerResourceStatsForTests()).toMatchObject({
      inFlight: 0,
      activeTikTok: VIEWER_TIKTOK_MAX_CONCURRENCY,
    });

    const rejected = await invoke(viewersHandler, { tiktok: 'capacityblocked' });
    expect(rejected.statusCode).toBe(503);
    expect(rejected.body).toEqual({ error: 'Viewer data temporarily unavailable.' });
    expect(tiktok.fetchRoomInfo).toHaveBeenCalledTimes(VIEWER_TIKTOK_MAX_CONCURRENCY);

    for (const item of pending) item.resolve({ viewers: 0 });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(viewerResourceStatsForTests().activeTikTok).toBe(0);

    tiktok.fetchRoomInfo.mockResolvedValueOnce({ viewers: 77 });
    const recovered = await invoke(viewersHandler, { tiktok: 'aftercapacity' });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.body).toEqual({ tiktok: { live: true, viewers: 77 } });
  });
});
