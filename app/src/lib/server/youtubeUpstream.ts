import { normalizeChatChannel } from '../channelValidation';
import {
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  readBoundedFixedProviderText,
  withFixedProviderTimeout,
} from './fixedProviderProxy';

const API_KEY_RE = /"INNERTUBE_API_KEY":"([^"]+)"/;
const CLIENT_VERSION_RE = /"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/;
const CONTINUATION_RE = /"continuation":"([^"]+)"/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
/* On a channel's own pages: which channel it is. */
const PAGE_CHANNEL_ID_RE = /"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{22})"/;

const CANONICAL_WATCH_RE =
  /<link[^>]+rel=["']canonical["'][^>]+href=["']https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})[^"']*["']/i;
const OG_WATCH_RE =
  /<meta[^>]+property=["']og:url["'][^>]+content=["']https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})[^"']*["']/i;
const VIDEO_DETAILS_RE =
  /"videoDetails"\s*:\s*\{[\s\S]{0,10000}?"videoId"\s*:\s*"([\w-]{11})"/;

/* YouTube can expose a separate live broadcast in the Shorts shelf while
 * /@handle/live points at the featured long-form stream. */
const SHORTS_ITEM_RE = /"shortsLockupViewModel":\{"entityId":"shorts-shelf-item-([\w-]{11})"/g;
const SHORTS_LIVE_RE = /"liveBadgeText"|"badgeStyle":"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"/;
const SHORTS_BLOCK_WINDOW = 4_000;

export const YOUTUBE_OFFLINE_RECHECK_MS = 60_000;
/** Between looks at a channel that is live already, or has been quiet for a while. */
export const YOUTUBE_SLOW_RECHECK_MS = 2 * 60_000;
export const YOUTUBE_POLL_FLOOR_MS = 800;
export const YOUTUBE_POLL_CEILING_MS = 1_000;
export const YOUTUBE_UPSTREAM_TIMEOUT_MS = 8_000;
export const YOUTUBE_HTML_MAX_BYTES = 4 * 1024 * 1024;
export const YOUTUBE_CHAT_MAX_BYTES = 2 * 1024 * 1024;
const YOUTUBE_ANSWER_MAX_BYTES = 256 * 1024;
export const YOUTUBE_MAX_REDIRECTS = 2;

const YOUTUBE_PAGE_HOSTS = new Set(['youtube.com', 'www.youtube.com']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'SOCS=CAI; CONSENT=YES+cb',
};

export interface YouTubeLiveDiscovery {
  videoIds: string[];
  featuredVideoId: string | null;
  liveShortVideoId: string | null;
  /** The channel itself, when its page said so: a chat of any other is not its. */
  channelId?: string;
}

export interface YouTubeChatBootstrap {
  videoId: string;
  apiKey: string;
  clientVersion: string;
  continuation: string;
  channelId?: string;
}

/* A piece cut out of a page keeps the whole page (a megabyte or more) in memory
   for as long as the piece is used: what a chat holds on to is copied out. */
function copiedMatch(html: string, pattern: RegExp): string | null {
  const found = html.match(pattern)?.[1];
  return found ? Buffer.from(found).toString() : null;
}

function abortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function validateYouTubePageUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new FixedProviderUpstreamError('invalid YouTube URL');
  }
  if (url.protocol !== 'https:'
    || url.username
    || url.password
    || rawUrl.includes('#')
    || (url.port && url.port !== '443')
    || !YOUTUBE_PAGE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new FixedProviderUpstreamError('untrusted YouTube URL');
  }
  return url;
}

async function fetchYouTubePage(
  rawUrl: string,
  init: RequestInit,
  parentSignal?: AbortSignal,
): Promise<{ response: Response; finalUrl: string }> {
  return withFixedProviderTimeout(YOUTUBE_UPSTREAM_TIMEOUT_MS, async (signal) => {
    let current = validateYouTubePageUrl(rawUrl);
    let redirects = 0;
    while (true) {
      const response = await fetch(current, {
        ...init,
        redirect: 'manual',
        signal,
      });
      if (!REDIRECT_STATUSES.has(response.status)) {
        return { response, finalUrl: current.toString() };
      }

      await discardFixedProviderBody(response);
      if (redirects >= YOUTUBE_MAX_REDIRECTS) {
        throw new FixedProviderUpstreamError('too many YouTube redirects');
      }
      const location = response.headers.get('location');
      if (!location) throw new FixedProviderUpstreamError('invalid YouTube redirect');
      current = validateYouTubePageUrl(new URL(location, current).toString());
      redirects += 1;
    }
  }, parentSignal);
}

export function extractAssignedJson(html: string, marker: string): any | null {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return null;
  const start = html.indexOf('{', markerIndex + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, index + 1)); }
        catch { return null; }
      }
    }
  }
  return null;
}

export function liveViewContinuation(initialData: any): string | null {
  const items = initialData?.contents?.liveChatRenderer?.header?.liveChatHeaderRenderer
    ?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems;
  if (!Array.isArray(items)) return null;
  const continuationOf = (item: any): string | null => {
    const continuation = item?.continuation?.reloadContinuationData?.continuation;
    return typeof continuation === 'string' && continuation ? continuation : null;
  };
  const live = items.find((item: any) =>
    typeof item?.title === 'string'
    && item.title.toLowerCase().includes('live')
    && !item.title.toLowerCase().includes('top'));
  const preferred = continuationOf(live);
  if (preferred) return preferred;

  /* Titles are localized and have changed shape before. YouTube orders the
     normal/all-messages mode after Top chat, so the last valid reload
     continuation is the safest structured fallback before the legacy bare
     continuation parser gets a chance. */
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const continuation = continuationOf(items[index]);
    if (continuation) return continuation;
  }
  return null;
}

export function youtubeBootstrapContinuation(html: string, initialData: any): string | null {
  return liveViewContinuation(initialData) ?? copiedMatch(html, CONTINUATION_RE);
}

export function currentLiveVideoIdFromHtml(html: string): string | null {
  const marker = '"currentVideoEndpoint"';
  let cursor = 0;
  while (cursor < html.length) {
    const markerIndex = html.indexOf(marker, cursor);
    if (markerIndex < 0) return null;
    const endpoint = extractAssignedJson(html.slice(markerIndex), marker);
    const url = endpoint?.url;
    if (endpoint?.isLive === true && typeof url === 'string') {
      const videoId = /^\/watch\?v=([\w-]{11})(?:&|$)/.exec(url)?.[1];
      if (videoId) return videoId;
    }
    cursor = markerIndex + marker.length;
  }
  return null;
}

export function liveShortVideoIdFromHtml(html: string): string | null {
  const matches = [...html.matchAll(SHORTS_ITEM_RE)];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const start = match.index ?? 0;
    let end = Math.min(html.length, start + SHORTS_BLOCK_WINDOW);
    const nextStart = matches[index + 1]?.index;
    if (typeof nextStart === 'number') end = Math.min(end, nextStart);
    if (SHORTS_LIVE_RE.test(html.slice(start, end))) return match[1];
  }
  return null;
}

export function mergeYouTubeLiveVideoIds(
  featuredVideoId: string | null,
  liveShortVideoId: string | null,
): string[] {
  return [...new Set([featuredVideoId, liveShortVideoId].filter((value): value is string => Boolean(value)))];
}

function videoIdFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (
      (url.hostname === 'youtube.com' || url.hostname === 'www.youtube.com') &&
      url.pathname === '/watch'
    ) {
      const id = url.searchParams.get('v');
      if (id && /^[\w-]{11}$/.test(id)) return id;
    }
  } catch {
    // Ignore malformed upstream URLs.
  }
  return null;
}

/** The channel a watch page's own video belongs to, never one it recommends. */
export function videoOwnerIdFromHtml(html: string): string | null {
  const player = extractAssignedJson(html, 'ytInitialPlayerResponse');
  const known = (id: unknown): id is string => typeof id === 'string' && CHANNEL_ID_RE.test(id);
  const fromPlayer = [
    player?.videoDetails?.channelId,
    player?.microformat?.playerMicroformatRenderer?.externalChannelId,
  ].find(known);
  if (fromPlayer) return fromPlayer;

  /* YouTube can hold the player's details back; the line under the video has it too. */
  const contents = extractAssignedJson(html, 'var ytInitialData')
    ?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
  if (!Array.isArray(contents)) return null;
  return contents
    .map((item: any) => item?.videoSecondaryInfoRenderer?.owner?.videoOwnerRenderer
      ?.navigationEndpoint?.browseEndpoint?.browseId)
    .find(known) ?? null;
}

/* Only what names the page's own video counts. A page without it gives nothing:
   its other videos are recommendations, which are other people's streams. */
export function featuredLiveVideoIdFromHtml(html: string): string | null {
  const canonical = html.match(CANONICAL_WATCH_RE)?.[1];
  if (canonical) return canonical;

  /* Newer /@handle/live pages can render the canonical watch link as
     undefined while retaining the live-only navigation endpoint. Keep this
     bounded and require the associated object to identify itself as live so
     an ordinary featured upload cannot become a false-positive. */
  const currentVideo = currentLiveVideoIdFromHtml(html);
  if (currentVideo) return currentVideo;

  const og = html.match(OG_WATCH_RE)?.[1];
  if (og) return og;
  return html.match(VIDEO_DETAILS_RE)?.[1] ?? null;
}

/*
 * Two small questions YouTube's own pages ask it: which video an address leads
 * to, and how many are watching a video. The answers are a few kilobytes where
 * a page is over a megabyte, so they can be asked every few seconds. Anything
 * unexpected throws; the pages still say it all.
 */
async function askYouTube(
  path: 'navigation/resolve_url' | 'updated_metadata',
  question: Record<string, string>,
  parentSignal?: AbortSignal,
): Promise<any | null> {
  return withFixedProviderTimeout(YOUTUBE_UPSTREAM_TIMEOUT_MS, async (signal) => {
    const response = await fetch(`https://www.youtube.com/youtubei/v1/${path}?prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...HEADERS },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20240101.00.00', hl: 'en', gl: 'US' } },
        ...question,
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      if (response.status === 404) return null;
      throw new FixedProviderUpstreamError('upstream refused');
    }
    return readBoundedFixedProviderJson(response, YOUTUBE_ANSWER_MAX_BYTES);
  }, parentSignal);
}

/** The video @channel/live leads to (a live stream, or the waiting room of one), or null. */
export async function youtubeLiveVideoId(channel: string, signal?: AbortSignal): Promise<string | null> {
  const answer = await askYouTube('navigation/resolve_url', { url: `https://www.youtube.com/@${channel}/live` }, signal);
  if (!answer) return null;
  const videoId = answer.endpoint?.watchEndpoint?.videoId;
  if (typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId)) return videoId;
  /* The channel's own page instead of a stream: it is not live. */
  if (CHANNEL_ID_RE.test(answer.endpoint?.browseEndpoint?.browseId)) return null;
  throw new FixedProviderUpstreamError('malformed upstream response');
}

/** Whether a video is live now, and to how many (null when YouTube doesn't say). */
export async function youtubeWatching(
  videoId: string,
  signal?: AbortSignal,
): Promise<{ live: boolean; viewers: number | null }> {
  const answer = await askYouTube('updated_metadata', { videoId }, signal);
  const count = Array.isArray(answer?.actions)
    ? answer.actions.find((action: any) => action?.updateViewershipAction)
      ?.updateViewershipAction?.viewCount?.videoViewCountRenderer
    : null;
  if (!count) throw new FixedProviderUpstreamError('malformed upstream response');
  const text = count.viewCount?.simpleText ?? count.viewCount?.runs?.map((run: any) => run?.text).join('') ?? '';
  /* A waiting room calls itself live too, and counts the people waiting. */
  if (count.isLive !== true || /waiting/i.test(text)) return { live: false, viewers: null };
  const digits = String(text).replace(/\D/g, '');
  return { live: true, viewers: digits ? Number(digits) : null };
}

async function findFeaturedLiveVideo(
  channel: string,
  signal?: AbortSignal,
): Promise<{ videoId: string; ownerId: string | null } | null> {
  const urls = [
    `https://www.youtube.com/@${channel}/live`,
    `https://www.youtube.com/c/${channel}/live`,
  ];
  for (const url of urls) {
    try {
      const { response, finalUrl } = await fetchYouTubePage(url, { headers: HEADERS }, signal);
      if (!response.ok) {
        await discardFixedProviderBody(response);
        continue;
      }
      const redirectedId = videoIdFromUrl(finalUrl);
      if (redirectedId) {
        await discardFixedProviderBody(response);
        return { videoId: redirectedId, ownerId: null };
      }
      const html = await readBoundedFixedProviderText(response, YOUTUBE_HTML_MAX_BYTES);
      const videoId = featuredLiveVideoIdFromHtml(html);
      if (videoId) return { videoId, ownerId: videoOwnerIdFromHtml(html) };
      /* The channel's own page instead of a stream: it is not live. */
      if (PAGE_CHANNEL_ID_RE.test(html)) return null;
    } catch (error) {
      if (abortError(error)) throw error;
    }
  }
  return null;
}

async function findLiveShort(
  channel: string,
  signal?: AbortSignal,
): Promise<{ videoId: string | null; channelId: string | null }> {
  const nothing = { videoId: null, channelId: null };
  try {
    const { response } = await fetchYouTubePage(
      `https://www.youtube.com/@${channel}/shorts`,
      { headers: HEADERS },
      signal,
    );
    if (!response.ok) {
      await discardFixedProviderBody(response);
      return nothing;
    }
    const html = await readBoundedFixedProviderText(response, YOUTUBE_HTML_MAX_BYTES);
    return {
      videoId: liveShortVideoIdFromHtml(html),
      channelId: copiedMatch(html, PAGE_CHANNEL_ID_RE),
    };
  } catch (error) {
    if (abortError(error)) throw error;
    return nothing;
  }
}

export async function discoverYouTubeLiveVideos(
  rawChannel: string,
  signal?: AbortSignal,
): Promise<YouTubeLiveDiscovery> {
  const channel = normalizeChatChannel('youtube', rawChannel);
  if (!channel) return { videoIds: [], featuredVideoId: null, liveShortVideoId: null };

  const [featured, { videoId: liveShortVideoId, channelId }] = await Promise.all([
    findFeaturedLiveVideo(channel, signal),
    findLiveShort(channel, signal),
  ]);
  /* /c/name can be somebody else's than @name. */
  const someoneElses = Boolean(featured?.ownerId && channelId && featured.ownerId !== channelId);
  const featuredVideoId = someoneElses ? null : featured?.videoId ?? null;
  return {
    videoIds: mergeYouTubeLiveVideoIds(featuredVideoId, liveShortVideoId),
    featuredVideoId,
    liveShortVideoId,
    ...(channelId ? { channelId } : {}),
  };
}

async function findVideoChannelId(videoId: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const { response } = await fetchYouTubePage(
      `https://www.youtube.com/watch?v=${videoId}`,
      { headers: HEADERS },
      signal,
    );
    if (!response.ok) {
      await discardFixedProviderBody(response);
      return null;
    }
    return videoOwnerIdFromHtml(await readBoundedFixedProviderText(response, YOUTUBE_HTML_MAX_BYTES));
  } catch (error) {
    if (abortError(error)) throw error;
    return null;
  }
}

/** Null when there is no chat to read, or the video is not `expectedChannelId`'s. */
export async function bootstrapYouTubeChat(
  videoId: string,
  signal?: AbortSignal,
  expectedChannelId?: string,
): Promise<YouTubeChatBootstrap | null> {
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const channelIdPromise = findVideoChannelId(videoId, signal);
  const { response } = await fetchYouTubePage(
    `https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`,
    { headers: HEADERS },
    signal,
  );
  if (!response.ok) {
    await discardFixedProviderBody(response);
    return null;
  }
  const html = await readBoundedFixedProviderText(response, YOUTUBE_HTML_MAX_BYTES);
  const apiKey = copiedMatch(html, API_KEY_RE);
  const clientVersion = copiedMatch(html, CLIENT_VERSION_RE);
  const initialData = extractAssignedJson(html, 'ytInitialData');
  const continuation = youtubeBootstrapContinuation(html, initialData);
  if (!apiKey || !clientVersion || !continuation) return null;
  const channelId = await channelIdPromise;
  if (expectedChannelId && channelId && channelId !== expectedChannelId) return null;
  return {
    videoId,
    apiKey,
    clientVersion,
    continuation,
    ...(channelId ? { channelId } : {}),
  };
}

export async function fetchYouTubeChat(
  apiKey: string,
  clientVersion: string,
  continuation: string,
  signal?: AbortSignal,
): Promise<any> {
  return withFixedProviderTimeout(YOUTUBE_UPSTREAM_TIMEOUT_MS, async (requestSignal) => {
    const response = await fetch(
      `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...HEADERS,
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion } },
          continuation,
        }),
        redirect: 'error',
        signal: requestSignal,
      },
    );
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error(`innertube: ${response.status}`);
    }
    return readBoundedFixedProviderJson(response, YOUTUBE_CHAT_MAX_BYTES);
  }, signal);
}

export function nextYouTubeContinuation(cont: any): { continuation: string | null; timeoutMs: number } {
  for (const value of cont?.continuations ?? []) {
    const data = value.invalidationContinuationData ?? value.timedContinuationData ?? value.reloadContinuationData;
    if (data?.continuation) {
      const raw = typeof data.timeoutMs === 'number' && Number.isFinite(data.timeoutMs)
        ? data.timeoutMs
        : 2_000;
      return {
        continuation: data.continuation,
        timeoutMs: Math.min(Math.max(raw, YOUTUBE_POLL_FLOOR_MS), YOUTUBE_POLL_CEILING_MS),
      };
    }
  }
  return { continuation: null, timeoutMs: 0 };
}
