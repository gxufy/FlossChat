/*
 * Rumble chat, one shared reader per connected channel or single stream.
 *
 * While an overlay shows one, this keeps Rumble's public chat of its live
 * stream open (rumbleApi) and passes what comes on to every overlay showing it.
 * A connected channel's stream comes from its Live Stream API (rumbleAccounts),
 * asked every 30 seconds while it isn't live. A single stream that isn't live is
 * looked at every two minutes. The viewer counter reads the same lookups. Each
 * stream's emote list is read once and shared too, and read again every ten
 * minutes.
 */
import { normalizeChatChannel } from '../channelValidation';
import { readRumbleBadgeArt, readRumbleChatEvent, type RumbleBadgeArt } from './rumbleEvents';
import { connectedRumbleLive } from './rumbleAccounts';
import {
  openRumbleChat,
  RumbleReadError,
  rumbleEmotes,
  rumbleWatching,
  type RumbleEmote,
  type RumbleWatching,
} from './rumbleApi';
import { cached, type Cached } from './cachedAnswers';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';

/** While live: is it still? */
export const RUMBLE_CHECK_EVERY_MS = 60_000;
/** While not live: has it started? A channel's next stream shows up sooner. */
export const RUMBLE_OFFLINE_EVERY_MS = 2 * 60_000;
export const RUMBLE_CHANNEL_OFFLINE_EVERY_MS = 30_000;
export const RUMBLE_NOT_CONNECTED_EVERY_MS = 60_000;
/** A private link Rumble refused is tried again no sooner than this. */
export const RUMBLE_REFUSED_EVERY_MS = 5 * 60_000;
export const RUMBLE_FAILED_MAX_MS = 2 * 60_000;
/** A chat stream that sends nothing for this long has stalled. */
export const RUMBLE_CHAT_IDLE_MS = 90_000;
export const RUMBLE_RECONNECT_MS = 2_000;
/** A chat that closes sooner than this counts as a failed one. */
export const RUMBLE_CHAT_SHORT_MS = 30_000;
/** How long a channel's live stream, and a stream's viewer count, are reused. */
export const RUMBLE_LIVE_CACHE_MS = 25_000;
export const RUMBLE_WATCHING_CACHE_MS = 20_000;
/** How long a stream's emote list is reused (a streamer may add one mid-stream). */
export const RUMBLE_EMOTES_CACHE_MS = 10 * 60_000;
export const RUMBLE_HUB_LINGER_MS = 30_000;
export const RUMBLE_HUB_MAX_READERS = HUB_MAX_CHANNELS;
export const RUMBLE_HUB_MAX_SUBSCRIBERS_PER_READER = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const RUMBLE_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
export const RUMBLE_RECENT_MAX = 100;
const SEEN_MAX = 1_000;
/** A line longer than this is not Rumble's. */
const LINE_MAX_LENGTH = 1024 * 1024;

type HubData = Record<string, unknown>;
type Send = (data: HubData, serialized: string) => void;
type BufferedEvent = { data: HubData; serialized: string };

/* ---- Lookups, shared by the chat and the viewer count ---- */

const lives = new Map<string, Cached<string | null>>();
const watching = new Map<string, Cached<RumbleWatching>>();
const emoteLists = new Map<string, Cached<ReadonlyMap<string, RumbleEmote>>>();
const NO_EMOTES: ReadonlyMap<string, RumbleEmote> = new Map();

const isStream = (target: string): boolean => /^\d+$/.test(target);
const refused = (error: unknown): boolean => error instanceof RumbleReadError && error.kind === 'refused';

/** The video id a target stands for: a stream's own, or a connected channel's live one. */
async function liveVideo(target: string): Promise<string | null> {
  if (isStream(target)) return target;
  return cached(lives, target.toLowerCase(), RUMBLE_LIVE_CACHE_MS, () => connectedRumbleLive(target), (error) =>
    refused(error) ? RUMBLE_REFUSED_EVERY_MS : 0);
}

function watchingOf(videoId: string): Promise<RumbleWatching> {
  return cached(watching, videoId, RUMBLE_WATCHING_CACHE_MS, () => rumbleWatching(videoId));
}

function emotesOf(videoId: string): Promise<ReadonlyMap<string, RumbleEmote>> {
  return cached(emoteLists, videoId, RUMBLE_EMOTES_CACHE_MS, () => rumbleEmotes(videoId));
}

/** The live viewer count of a connected channel or a single stream. */
export async function rumbleViewers(target: string): Promise<{ live: boolean; viewers: number | null }> {
  const videoId = await liveVideo(target);
  if (!videoId) return { live: false, viewers: null };
  const { live, viewers } = await watchingOf(videoId);
  return { live, viewers };
}

/* ---- The chat ---- */

interface Reader {
  key: string;
  /** What it reads: a connected channel's name, or a stream's video id. */
  target: string;
  subs: Set<Send>;
  recent: BufferedEvent[];
  status: BufferedEvent;
  /** Message ids already passed on (Rumble repeats its last 50 on every reconnect). */
  seen: Set<string>;
  /** The live stream whose chat is (being) read. */
  videoId: string | null;
  /** That stream's emotes (none until read, or when Rumble didn't answer). */
  emotes: ReadonlyMap<string, RumbleEmote>;
  /** The badge pictures its chat gave on opening. */
  badgeArt: RumbleBadgeArt;
  /** The reader of its chat, while open. */
  chat: AbortController | null;
  live: boolean;
  checking: boolean;
  failures: number;
  chatFailures: number;
  timer: ReturnType<typeof setTimeout> | null;
  lingerTimer: ReturnType<typeof setTimeout> | null;
}

const readers = new Map<string, Reader>();

const buffered = (data: HubData): BufferedEvent => ({ data, serialized: JSON.stringify(data) });

function deliver(reader: Reader, event: BufferedEvent): void {
  for (const send of reader.subs) {
    try { send(event.data, event.serialized); } catch { /* its request-close handler removes it */ }
  }
}

function setStatus(reader: Reader, status: string, detail?: string): void {
  const next = buffered({ type: 'status', status, ...(detail ? { detail } : {}) });
  if (next.serialized === reader.status.serialized) return;
  reader.status = next;
  deliver(reader, next);
}

function receive(reader: Reader, raw: unknown): void {
  if ((raw as { type?: unknown } | null)?.type === 'init' && reader.live) setStatus(reader, 'connected');
  reader.badgeArt = readRumbleBadgeArt(raw) ?? reader.badgeArt;
  for (const event of readRumbleChatEvent(raw, Date.now(), reader.emotes, reader.badgeArt)) {
    if (event.type === 'delete') {
      /* What a moderator removed must not come back to an overlay that reconnects. */
      reader.recent = reader.recent.filter(({ data }) => data.id !== event.id);
    } else {
      if (reader.seen.has(event.id)) continue;
      reader.seen.add(event.id);
      if (reader.seen.size > SEEN_MAX) reader.seen.delete(reader.seen.values().next().value!);
    }
    const entry = buffered(event);
    if (event.type !== 'delete') {
      reader.recent.push(entry);
      if (reader.recent.length > RUMBLE_RECENT_MAX) reader.recent.shift();
    }
    deliver(reader, entry);
  }
}

function schedule(reader: Reader, wait: number): void {
  if (reader.timer) clearTimeout(reader.timer);
  reader.timer = setTimeout(() => {
    reader.timer = null;
    void check(reader);
  }, wait);
}

function closeChat(reader: Reader): void {
  reader.chat?.abort();
  reader.chat = null;
}

async function refreshEmotes(reader: Reader, videoId: string): Promise<void> {
  const emotes = await emotesOf(videoId).catch(() => null);
  /* No answer: the list read before stays. */
  if (emotes && reader.videoId === videoId) reader.emotes = emotes;
}

async function openChat(reader: Reader, videoId: string): Promise<void> {
  const controller = new AbortController();
  reader.chat = controller;
  if (reader.videoId !== videoId) reader.emotes = NO_EMOTES;
  reader.videoId = videoId;
  let idle: ReturnType<typeof setTimeout> | null = null;
  const stillGoing = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => controller.abort(), RUMBLE_CHAT_IDLE_MS);
  };
  let heardAt = 0;
  try {
    stillGoing();
    /* Read first, so the last 50 messages Rumble sends on opening have theirs. */
    await refreshEmotes(reader, videoId);
    const body = (await openRumbleChat(videoId, controller.signal))?.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (body) {
      const { done, value } = await body.read();
      if (done) break;
      stillGoing();
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        try {
          receive(reader, JSON.parse(line.slice(5)));
          heardAt ||= Date.now();
        } catch { /* not one of Rumble's events */ }
      }
      if (buffer.length > LINE_MAX_LENGTH) {
        controller.abort();
        break;
      }
    }
  } catch { /* stalled, dropped or refused: looked at again below */ } finally {
    if (idle) clearTimeout(idle);
  }
  if (reader.chat !== controller) return;
  reader.chat = null;
  if (readers.get(reader.key) !== reader) return;
  /* A chat that is over says nothing, or closes at once: asked about less and
     less, until the stream itself is no longer live. */
  reader.chatFailures = heardAt && Date.now() - heardAt >= RUMBLE_CHAT_SHORT_MS ? 0 : reader.chatFailures + 1;
  schedule(reader, Math.min(RUMBLE_RECONNECT_MS * 2 ** reader.chatFailures, RUMBLE_FAILED_MAX_MS));
}

/** What to say about a failed look, and how long to wait before the next. */
function failed(reader: Reader, error: unknown): number {
  const kind = error instanceof RumbleReadError ? error.kind : 'unavailable';
  if (kind === 'not-connected') {
    setStatus(reader, 'error', `Rumble channel "${reader.target}" is not connected to FlossChat`);
    return RUMBLE_NOT_CONNECTED_EVERY_MS;
  }
  if (kind === 'refused') {
    setStatus(reader, 'error', `Rumble channel "${reader.target}" has to be connected to FlossChat again`);
    return RUMBLE_REFUSED_EVERY_MS;
  }
  reader.failures += 1;
  /* One missed answer is not worth a notice. */
  if (reader.failures > 1 && !reader.chat) setStatus(reader, 'error', 'Rumble connection failed');
  return Math.min(RUMBLE_RECONNECT_MS * 2 ** reader.failures, RUMBLE_FAILED_MAX_MS);
}

async function check(reader: Reader): Promise<void> {
  if (reader.checking || readers.get(reader.key) !== reader) return;
  reader.checking = true;
  let wait: number;
  try {
    /* While its chat is open, the stream is known: only whether it is still live. */
    const videoId = reader.chat && reader.videoId ? reader.videoId : await liveVideo(reader.target);
    const state = videoId ? await watchingOf(videoId) : null;
    reader.failures = 0;
    reader.live = state?.live === true;
    if (videoId && state && (state.live || state.upcoming)) {
      if (!reader.chat) void openChat(reader, videoId);
      else void refreshEmotes(reader, videoId);
      if (!state.live) setStatus(reader, 'offline', 'Not live on Rumble yet');
      else if (reader.status.data.status !== 'connected') setStatus(reader, 'connecting');
      wait = RUMBLE_CHECK_EVERY_MS;
    } else {
      closeChat(reader);
      const single = isStream(reader.target);
      setStatus(reader, 'offline', single ? 'This Rumble stream is not live' : 'Not live on Rumble');
      wait = single ? RUMBLE_OFFLINE_EVERY_MS : RUMBLE_CHANNEL_OFFLINE_EVERY_MS;
    }
  } catch (error) {
    wait = failed(reader, error);
  } finally {
    reader.checking = false;
  }
  if (readers.get(reader.key) !== reader || !reader.subs.size) return;
  if (!reader.timer) schedule(reader, wait);
}

function close(reader: Reader): void {
  if (readers.get(reader.key) !== reader) return;
  if (reader.timer) clearTimeout(reader.timer);
  if (reader.lingerTimer) clearTimeout(reader.lingerTimer);
  reader.timer = null;
  closeChat(reader);
  reader.subs.clear();
  readers.delete(reader.key);
}

/** A channel was just connected (again): overlays waiting for it look now. */
export function rumbleConnected(channel: string): void {
  const key = channel.toLowerCase();
  lives.delete(key);
  const reader = readers.get(key);
  if (reader?.subs.size && !reader.chat) schedule(reader, 0);
}

export function subscribeRumble(rawTarget: string, send: Send): () => void {
  const target = normalizeChatChannel('rumble', rawTarget);
  if (!target) throw new Error('invalid Rumble channel');
  const key = target.toLowerCase();
  let open = readers.get(key);
  if (!open && readers.size >= RUMBLE_HUB_MAX_READERS) throw new SharedSseCapacityError('channels');
  let subscribers = 0;
  for (const other of readers.values()) subscribers += other.subs.size;
  if (subscribers >= RUMBLE_HUB_MAX_SUBSCRIBERS) throw new SharedSseCapacityError('provider-subscribers');
  if (open && open.subs.size >= RUMBLE_HUB_MAX_SUBSCRIBERS_PER_READER) throw new SharedSseCapacityError('channel-subscribers');

  if (!open) {
    open = {
      key, target, subs: new Set(), recent: [], status: buffered({ type: 'status', status: 'connecting' }), seen: new Set(),
      videoId: null, emotes: NO_EMOTES, badgeArt: new Map(), chat: null, live: false, checking: false, failures: 0, chatFailures: 0, timer: null, lingerTimer: null,
    };
    readers.set(key, open);
  }
  const reader = open;
  if (reader.lingerTimer) clearTimeout(reader.lingerTimer);
  reader.lingerTimer = null;
  reader.subs.add(send);
  for (const event of [reader.status, ...reader.recent]) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (!reader.timer && !reader.checking) void check(reader);

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    reader.subs.delete(send);
    if (reader.subs.size || readers.get(key) !== reader || reader.lingerTimer) return;
    /* The chat stays open a little while: an overlay that reloads comes straight back. */
    if (reader.timer) clearTimeout(reader.timer);
    reader.timer = null;
    reader.lingerTimer = setTimeout(() => close(reader), RUMBLE_HUB_LINGER_MS);
  };
}

/** The Rumble chats this copy is serving, and how many overlays each has. */
export function rumbleHubReaders(): Array<{ target: string; subscribers: number }> {
  return [...readers.values()]
    .filter((reader) => reader.subs.size > 0)
    .map((reader) => ({ target: reader.target, subscribers: reader.subs.size }));
}

export function resetRumbleHubForTests(): void {
  for (const reader of [...readers.values()]) close(reader);
  lives.clear();
  watching.clear();
  emoteLists.clear();
}
