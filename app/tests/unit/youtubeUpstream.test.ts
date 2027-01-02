import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapYouTubeChat,
  discoverYouTubeLiveVideos,
  featuredLiveVideoIdFromHtml,
  liveViewContinuation,
  liveShortVideoIdFromHtml,
  mergeYouTubeLiveVideoIds,
  nextYouTubeContinuation,
  videoOwnerIdFromHtml,
  youtubeBootstrapContinuation,
  youtubeLiveVideoId,
  youtubeWatching,
  YOUTUBE_POLL_CEILING_MS,
  YOUTUBE_POLL_FLOOR_MS,
} from '@/lib/server/youtubeUpstream';
import {
  shouldSendYouTubeSseEvent,
  youtubeSseSince,
} from '@/api/youtube/stream';

describe('YouTube live broadcast discovery', () => {
  it('keeps the old canonical watch-link discovery path', () => {
    expect(featuredLiveVideoIdFromHtml(
      '<link rel="canonical" href="https://www.youtube.com/watch?v=AAAAAAAAAAA">',
    )).toBe('AAAAAAAAAAA');
  });

  it('accepts the new currentVideoEndpoint only when its bounded object is live', () => {
    expect(featuredLiveVideoIdFromHtml([
      '"currentVideoEndpoint":{',
      '"url":"/watch?v=BBBBBBBBBBB&feature=share",',
      '"watchEndpointSupportedOnesieConfig":{"html5PlaybackOnesieConfig":{"commonConfig":{}}},',
      '"isLive":true}',
    ].join(''))).toBe('BBBBBBBBBBB');

    expect(featuredLiveVideoIdFromHtml([
      '"currentVideoEndpoint":{',
      '"url":"/watch?v=CCCCCCCCCCC",',
      '"isLive":false}',
    ].join(''))).toBeNull();
  });

  it('finds the live Short without mistaking ordinary Shorts for live broadcasts', () => {
    const html = [
      '"shortsLockupViewModel":{"entityId":"shorts-shelf-item-AAAAAAAAAAA","overlayMetadata":{"primaryText":"old short"}}',
      '"shortsLockupViewModel":{"entityId":"shorts-shelf-item-BBBBBBBBBBB","overlayMetadata":{"primaryText":"LIVE"},"badgeStyle":"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"}',
      '"shortsLockupViewModel":{"entityId":"shorts-shelf-item-CCCCCCCCCCC","overlayMetadata":{"primaryText":"another short"}}',
    ].join('');
    expect(liveShortVideoIdFromHtml(html)).toBe('BBBBBBBBBBB');
  });

  it('keeps the featured broadcast first and de-duplicates a Short that resolves to the same video', () => {
    expect(mergeYouTubeLiveVideoIds('AAAAAAAAAAA', 'BBBBBBBBBBB'))
      .toEqual(['AAAAAAAAAAA', 'BBBBBBBBBBB']);
    expect(mergeYouTubeLiveVideoIds('AAAAAAAAAAA', 'AAAAAAAAAAA'))
      .toEqual(['AAAAAAAAAAA']);
    expect(mergeYouTubeLiveVideoIds(null, 'BBBBBBBBBBB'))
      .toEqual(['BBBBBBBBBBB']);
  });
});

describe("only the channel's own streams", () => {
  const OWN = `UC${'o'.repeat(22)}`;
  const OTHER = `UC${'x'.repeat(22)}`;
  /* A watch page with somebody else's live stream in the list beside the video. */
  const recommended = '"viewCount":{"runs":[{"text":"1,247"}]},"isLiveNow":true,"videoId":"STRANGER_01","label":"900 watching now"';
  const watchPage = (videoId: string, owner: string) =>
    `<link rel="canonical" href="https://www.youtube.com/watch?v=${videoId}">var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId, channelId: owner } })};${recommended}`;
  const shortsPage = (channelId: string, liveShort = '') =>
    `"channelMetadataRenderer":{"title":"Streamer","externalId":"${channelId}"}${liveShort && `"shortsLockupViewModel":{"entityId":"shorts-shelf-item-${liveShort}","badgeStyle":"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"}`}`;
  const chatPage = '"INNERTUBE_API_KEY":"key","INNERTUBE_CONTEXT_CLIENT_VERSION":"1","continuation":"c0"';
  const serve = (pages: Record<string, string>) => vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
    const page = pages[`${url.pathname}${url.search}`];
    return new Response(page ?? '', { status: page === undefined ? 404 : 200 });
  }));
  afterEach(() => vi.unstubAllGlobals());

  it('never takes a recommended stream from a page that does not name its own', async () => {
    expect(featuredLiveVideoIdFromHtml(recommended)).toBeNull();
    serve({ '/@streamer/live': recommended, '/c/streamer/live': recommended, '/@streamer/shorts': shortsPage(OWN) });
    expect((await discoverYouTubeLiveVideos('streamer')).videoIds).toEqual([]);
  });

  it("finds the channel's stream and its live Short", async () => {
    serve({ '/@streamer/live': watchPage('AAAAAAAAAAA', OWN), '/@streamer/shorts': shortsPage(OWN, 'BBBBBBBBBBB') });
    expect(await discoverYouTubeLiveVideos('streamer')).toEqual({
      videoIds: ['AAAAAAAAAAA', 'BBBBBBBBBBB'], featuredVideoId: 'AAAAAAAAAAA', liveShortVideoId: 'BBBBBBBBBBB', channelId: OWN,
    });
  });

  it("does not take the stream of another channel that has the name as its /c/ address", async () => {
    serve({ '/@streamer/live': shortsPage(OWN), '/c/streamer/live': watchPage('STRANGER_01', OTHER), '/@streamer/shorts': shortsPage(OWN) });
    expect((await discoverYouTubeLiveVideos('streamer')).videoIds).toEqual([]);
    /* Its own page says it is not live: the /c/ address is not even asked for. */
    expect(vi.mocked(fetch).mock.calls.map(([url]) => (url as URL).pathname).sort()).toEqual(['/@streamer/live', '/@streamer/shorts']);
    /* With no @streamer at all, the /c/ address is the channel. */
    serve({ '/c/streamer/live': watchPage('AAAAAAAAAAA', OTHER) });
    expect((await discoverYouTubeLiveVideos('streamer')).videoIds).toEqual(['AAAAAAAAAAA']);
  });

  it("reads no chat of a video that is another channel's", async () => {
    serve({ '/watch?v=AAAAAAAAAAA': watchPage('AAAAAAAAAAA', OTHER), '/live_chat?is_popout=1&v=AAAAAAAAAAA': chatPage });
    expect(await bootstrapYouTubeChat('AAAAAAAAAAA', undefined, OWN)).toBeNull();
    expect(await bootstrapYouTubeChat('AAAAAAAAAAA', undefined, OTHER)).toMatchObject({ channelId: OTHER, continuation: 'c0' });
    expect(await bootstrapYouTubeChat('AAAAAAAAAAA')).toMatchObject({ channelId: OTHER });
  });

  it("knows the video's owner without the player's details, and never from a recommendation", () => {
    const owner = { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: { navigationEndpoint: { browseEndpoint: { browseId: OWN } } } } } };
    const data = { contents: { twoColumnWatchNextResults: { results: { results: { contents: [{ videoPrimaryInfoRenderer: {} }, owner] } } } } };
    expect(videoOwnerIdFromHtml(`"channelId":"${OTHER}" var ytInitialData = ${JSON.stringify(data)};`)).toBe(OWN);
    expect(videoOwnerIdFromHtml(`"channelId":"${OTHER}"`)).toBeNull();
  });
});

describe("YouTube's small answers", () => {
  const OWN = `UC${'o'.repeat(22)}`;
  const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
  const watching = (text: string | null, isLive?: boolean) => ({ actions: [
    { updateDateTextAction: {} },
    { updateViewershipAction: { viewCount: { videoViewCountRenderer: { ...(text === null ? {} : { viewCount: { simpleText: text } }), ...(isLive === undefined ? {} : { isLive }) } } } },
  ] });
  afterEach(() => vi.unstubAllGlobals());

  it('says which stream a channel leads to, and asks nothing else', async () => {
    answer({ endpoint: { watchEndpoint: { videoId: 'AAAAAAAAAAA' } } });
    expect(await youtubeLiveVideoId('streamer')).toBe('AAAAAAAAAAA');
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe('https://www.youtube.com/youtubei/v1/navigation/resolve_url?prettyPrint=false');
    expect(JSON.parse(String(init!.body)).url).toBe('https://www.youtube.com/@streamer/live');
    answer({ endpoint: { browseEndpoint: { browseId: OWN } } });
    expect(await youtubeLiveVideoId('streamer')).toBeNull();
    answer({ error: {} }, 404);
    expect(await youtubeLiveVideoId('nobody')).toBeNull();
  });

  it('never takes a refusal or an unknown answer for "not live"', async () => {
    for (const [body, status] of [[{}, 429], [{}, 200], [{ endpoint: { watchEndpoint: { videoId: 'x' } } }, 200], [{ endpoint: { browseEndpoint: { browseId: 'FEhome' } } }, 200]] as const) {
      answer(body, status);
      await expect(youtubeLiveVideoId('streamer')).rejects.toThrow();
    }
    for (const [body, status] of [[{}, 429], [{}, 404], [{ actions: [] }, 200]] as const) {
      answer(body, status);
      await expect(youtubeWatching('AAAAAAAAAAA')).rejects.toThrow();
    }
  });

  it('counts who is watching, not who is waiting or who has watched', async () => {
    for (const [text, isLive, expected] of [
      ['19,447 watching now', true, { live: true, viewers: 19_447 }],
      ['1 watching now', true, { live: true, viewers: 1 }],
      [null, true, { live: true, viewers: null }],
      ['128 waiting', true, { live: false, viewers: null }],
      ['310,108 views', undefined, { live: false, viewers: null }],
    ] as const) {
      answer(watching(text, isLive));
      expect(await youtubeWatching('AAAAAAAAAAA')).toEqual(expected);
    }
  });
});

describe('YouTube initial live-chat continuation', () => {
  const item = (title: string, continuation: string) => ({
    title,
    continuation: { reloadContinuationData: { continuation } },
  });

  it('prefers the normal Live chat continuation over Top chat', () => {
    const initialData = {
      contents: { liveChatRenderer: { header: { liveChatHeaderRenderer: {
        viewSelector: { sortFilterSubMenuRenderer: { subMenuItems: [
          item('Top chat', 'paid-heavy-top'),
          item('Live chat', 'all-messages'),
        ] } },
      } } } },
    };

    expect(liveViewContinuation(initialData)).toBe('all-messages');
    expect(youtubeBootstrapContinuation(
      '"continuation":"legacy-first"',
      initialData,
    )).toBe('all-messages');
  });

  it('uses the last structured reload continuation when labels are localized', () => {
    const initialData = {
      contents: { liveChatRenderer: { header: { liveChatHeaderRenderer: {
        viewSelector: { sortFilterSubMenuRenderer: { subMenuItems: [
          item('Destacados', 'localized-top'),
          item('Todos', 'localized-all'),
        ] } },
      } } } },
    };
    expect(liveViewContinuation(initialData)).toBe('localized-all');
  });

  it('retains the legacy bare continuation fallback', () => {
    expect(youtubeBootstrapContinuation(
      'before "continuation":"legacy-continuation" after',
      null,
    )).toBe('legacy-continuation');
  });
});

describe('YouTube continuation cadence', () => {
  const continuation = (timeoutMs: number) => ({
    continuations: [{ timedContinuationData: { continuation: 'next', timeoutMs } }],
  });

  it('caps long YouTube hints so busy chat is polled in smaller batches', () => {
    expect(YOUTUBE_POLL_CEILING_MS).toBe(1_000);
    expect(nextYouTubeContinuation(continuation(10_000))).toEqual({
      continuation: 'next', timeoutMs: YOUTUBE_POLL_CEILING_MS,
    });
    expect(nextYouTubeContinuation(continuation(100))).toEqual({
      continuation: 'next', timeoutMs: YOUTUBE_POLL_FLOOR_MS,
    });
    expect(nextYouTubeContinuation(continuation(1_500))).toEqual({
      continuation: 'next', timeoutMs: YOUTUBE_POLL_CEILING_MS,
    });
  });
});

describe('YouTube shared SSE session cutoff', () => {
  it('parses a valid browser-source start timestamp', () => {
    expect(youtubeSseSince('10000')).toBe(10_000);
    expect(youtubeSseSince(['12000', '13000'])).toBe(12_000);
    expect(youtubeSseSince('bad')).toBeNull();
    expect(youtubeSseSince('0')).toBeNull();
  });

  it('drops buffered action batches from before this browser source while preserving status/control data', () => {
    const since = 10_000;
    expect(shouldSendYouTubeSseEvent({ type: 'actions', timestamp: 9_999 }, since)).toBe(false);
    expect(shouldSendYouTubeSseEvent({ type: 'actions', timestamp: 10_000 }, since)).toBe(true);
    expect(shouldSendYouTubeSseEvent({ type: 'status' }, since)).toBe(true);
  });
});
