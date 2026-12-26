/*
 * Rumble. A stream, by its video id, as any logged-out visitor sees it:
 *
 *   wn0.rumble.com: whether that video is live, and how many are watching.
 *   web7.rumble.com/chat/api/chat/<video id>/stream: its chat, as server-sent
 *     events (rumbleEvents reads them).
 *   rumble.com/service.php?name=emote.list: the emotes its chat can show.
 *
 * And a connected channel's Live Stream API (rumble.com/account/livestream-api),
 * which tells its live stream. Its address works like a password, and its answer
 * also holds the streamer's stream key: the address is never logged or passed
 * on, and only the fields read below leave this file.
 *
 * Every request says it is FlossChat.
 */
import { isRumbleEmoteName, isRumbleImageUrl } from '../rumbleEmotes';
import { discardFixedProviderBody, withFixedProviderTimeout } from './fixedProviderProxy';

export const RUMBLE_SITE = 'https://rumble.com';
export const RUMBLE_WATCHING_URL = 'https://wn0.rumble.com/service.php';
export const RUMBLE_CHAT_URL = 'https://web7.rumble.com/chat/api/chat';
export const RUMBLE_SERVICE_URL = `${RUMBLE_SITE}/service.php`;
export const RUMBLE_API_URL = `${RUMBLE_SITE}/-livestream-api/get-data`;
export const RUMBLE_USER_AGENT = 'FlossChat (+https://flosschat.app)';
export const RUMBLE_TIMEOUT_MS = 10_000;
const WATCHING_MAX_BYTES = 16 * 1024;
/** A chat's emote list is about 11 kB. */
const EMOTES_MAX_BYTES = 512 * 1024;
/** The API's answer: fifty of each kind of message, follower and subscriber. */
const API_MAX_BYTES = 2 * 1024 * 1024;
/** What Rumble answers about a video that is not live, or that it doesn't know. */
const NOT_LIVE_CODE = '409';
const KEY_RE = /^[A-Za-z0-9._~=+/-]{8,512}$/;
export const RUMBLE_EMOTES_MAX = 1_000;

export class RumbleReadError extends Error {
  /**
   * `not-connected`: nobody connected this channel. `refused`: Rumble no longer
   * accepts its private link (reset or deleted). `unavailable`: no answer, or
   * not one that can be read.
   */
  constructor(readonly kind: 'not-connected' | 'refused' | 'unavailable' = 'unavailable') {
    super(`Rumble: ${kind}`);
    this.name = 'RumbleReadError';
  }
}

const HEADERS = { 'User-Agent': RUMBLE_USER_AGENT } as const;

/** Asks Rumble and reads its answer, both within the time limit. */
async function ask<T>(url: string, read: (response: Response) => Promise<T>): Promise<T> {
  try {
    return await withFixedProviderTimeout(RUMBLE_TIMEOUT_MS, async (signal) =>
      read(await fetch(url, { headers: { ...HEADERS, Accept: 'application/json' }, redirect: 'follow', signal })));
  } catch (error) {
    throw error instanceof RumbleReadError ? error : new RumbleReadError();
  }
}

/** The first `max` bytes of a body as text (the rest is not read). */
async function readStart(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (bytes < max) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return text;
}

export type RumbleWatching = {
  /** Streaming right now. */
  live: boolean;
  /** Scheduled, not started yet: its chat may already be open. */
  upcoming: boolean;
  viewers: number | null;
};

/** Whether a video is live, and how many watch it. */
export async function rumbleWatching(videoId: string): Promise<RumbleWatching> {
  const url = `${RUMBLE_WATCHING_URL}?video_id=${encodeURIComponent(videoId)}&name=video.watching-now`;
  const body: { data?: Record<string, unknown>; errors?: unknown } | null = await ask(url, async (response) =>
    JSON.parse(await readStart(response, WATCHING_MAX_BYTES)));
  if (!body?.data) {
    /* "Live stream not found": an old video, not a live one. Any other error says nothing about it. */
    const over = Array.isArray(body?.errors) && body.errors.some((error) => String(error?.code) === NOT_LIVE_CODE);
    if (over) return { live: false, upcoming: false, viewers: null };
    throw new RumbleReadError();
  }
  const status = Number(body.data.livestream_status);
  const viewers = Number(body.data.num_watching_now ?? body.data.viewer_count);
  return {
    live: status === 2,
    upcoming: status === 1,
    viewers: status === 2 && Number.isFinite(viewers) && viewers >= 0 ? Math.floor(viewers) : null,
  };
}

export type RumbleEmote = { url: string; subsOnly: boolean };

/**
 * The emotes a video's chat can show, the channel's own and Rumble's, by the
 * code its chat writes (`:name:`), as Rumble's player reads them.
 */
export async function rumbleEmotes(videoId: string): Promise<Map<string, RumbleEmote>> {
  const url = `${RUMBLE_SERVICE_URL}?name=emote.list&chat_id=${encodeURIComponent(videoId)}`;
  const body: { data?: { items?: unknown } } | null = await ask(url, async (response) => {
    if (response.ok) return JSON.parse(await readStart(response, EMOTES_MAX_BYTES));
    await discardFixedProviderBody(response);
    throw new RumbleReadError();
  });
  const emotes = new Map<string, RumbleEmote>();
  const items = body?.data?.items;
  for (const item of Array.isArray(items) ? items : []) {
    const list = (item as { emotes?: unknown } | null)?.emotes;
    for (const emote of Array.isArray(list) ? list : []) {
      const { name, file, is_subs_only: subsOnly } = (emote ?? {}) as Record<string, unknown>;
      if (typeof name !== 'string' || !isRumbleEmoteName(name)) continue;
      if (typeof file !== 'string' || !isRumbleImageUrl(file)) continue;
      if (!emotes.has(`:${name}:`)) emotes.set(`:${name}:`, { url: file, subsOnly: subsOnly === true });
      if (emotes.size >= RUMBLE_EMOTES_MAX) return emotes;
    }
  }
  return emotes;
}

/** The key in a pasted private link, or null when it isn't one. */
export function rumbleKeyFromLink(link: unknown): string | null {
  if (typeof link !== 'string' || link.length > 1_024) return null;
  const text = link.trim();
  let url: URL;
  try {
    url = new URL(/^(?:www\.)?rumble\.com\//i.test(text) ? `https://${text}` : text);
  } catch {
    return null;
  }
  if (`${url.origin.replace('//www.', '//')}${url.pathname}` !== RUMBLE_API_URL || url.username || url.password) return null;
  const keys = url.searchParams.getAll('key');
  return keys.length === 1 && KEY_RE.test(keys[0]!) ? keys[0]! : null;
}

export type RumbleAccount = {
  /** An account's id (`u...`) or one of its channels' (`c...`). */
  id: string;
  name: string;
  /** An account's username, which no other account has. A channel has only a title, which others can use too. */
  username: string | null;
  /** The video id of its live stream; null while it isn't live. */
  liveVideoId: string | null;
};

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) : '';

/** Whose private link this is and what it is streaming, from Rumble's API. */
export async function rumbleAccountOf(key: string): Promise<RumbleAccount> {
  const body: Record<string, unknown> | null = await ask(`${RUMBLE_API_URL}?${new URLSearchParams({ key })}`, async (response) => {
    if (response.ok) return JSON.parse(await readStart(response, API_MAX_BYTES));
    /* A wrong or reset key is refused in JSON; a page in front of the API says nothing about it. */
    const refused = [400, 401, 403, 404, 410].includes(response.status) && /json/i.test(response.headers.get('content-type') ?? '');
    await discardFixedProviderBody(response);
    throw new RumbleReadError(refused ? 'refused' : 'unavailable');
  });
  const ofChannel = body?.type === 'channel';
  const id = text(ofChannel ? body?.channel_id : body?.user_id);
  if (!body || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || !Array.isArray(body.livestreams)) throw new RumbleReadError();
  /* Its id is the video's, in base 36. Several live at once: the newest. */
  const [live] = (body.livestreams as Array<Record<string, unknown> | null>)
    .filter((stream) => stream?.is_live === true && stream.visibility !== 'private' && /^[a-z0-9]{3,9}$/i.test(text(stream.id)))
    .sort((a, b) => (Date.parse(text(b!.created_on)) || 0) - (Date.parse(text(a!.created_on)) || 0));
  return {
    id: `${ofChannel ? 'c' : 'u'}${id}`,
    name: (ofChannel && text(body.channel_name)) || text(body.username) || id,
    username: (!ofChannel && text(body.username)) || null,
    liveVideoId: live ? String(parseInt(text(live.id), 36)) : null,
  };
}

/** The video's chat stream, or null once Rumble says the chat is over (HTTP 204). */
export async function openRumbleChat(videoId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  let response: Response;
  try {
    response = await fetch(`${RUMBLE_CHAT_URL}/${encodeURIComponent(videoId)}/stream`, {
      headers: { ...HEADERS, Accept: 'text/event-stream' },
      redirect: 'error',
      signal,
    });
  } catch {
    throw new RumbleReadError();
  }
  if (response.status === 204) return null;
  if (!response.ok || !response.body) {
    await discardFixedProviderBody(response);
    throw new RumbleReadError();
  }
  return response.body;
}
