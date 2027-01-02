/*
 * The live chat of one stream on X, one shared reader per stream, with no key or
 * sign-in (connected accounts: xAccountHub).
 *
 * While an overlay shows a stream, this keeps X's public chat feed of it open
 * (one JSON message per line) and passes each message on to every overlay
 * showing it. X answers 403 for a stream that isn't live, whether it ended,
 * hasn't started or never existed, so this asks again, less and less often.
 * Every request says it is FlossChat.
 */
import { xBroadcastId } from '../xBroadcast';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';
import { readXFeed, X_USER_AGENT, xLimitedFor } from './xFeed';

export const X_CHAT_URL = 'https://api.x.com/live-chat';
export const X_OPEN_TIMEOUT_MS = 10_000;
/* A quiet chat sends nothing at all, not even a keep-alive, so only a long
   silence is worth opening it again for. */
export const X_CHAT_IDLE_MS = 4 * 60_000;
export const X_RECONNECT_MS = 2_000;
/** A chat that closes sooner than this counts as a failed one. */
export const X_CHAT_SHORT_MS = 30_000;
export const X_FAILED_MAX_MS = 2 * 60_000;
/** Not live: asked again after this, doubling up to the longest wait. */
export const X_OFFLINE_FIRST_MS = 30_000;
export const X_OFFLINE_MAX_MS = 2 * 60_000;
export const X_HUB_LINGER_MS = 30_000;
export const X_HUB_MAX_STREAMS = HUB_MAX_CHANNELS;
export const X_HUB_MAX_SUBSCRIBERS_PER_STREAM = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const X_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
export const X_RECENT_MAX = 100;
const SEEN_MAX = 1_000;
export const X_TEXT_MAX = 2_000;

/* The feed's kinds of line. Others (someone reposted the stream) are not chat. */
const MESSAGE = 1;
const REMOVED = 39;

type HubData = Record<string, unknown>;
type Send = (data: HubData, serialized: string) => void;
type BufferedEvent = { data: HubData; serialized: string };

export type XAuthor = { senderId: string; handle: string; username: string };

export type XChatEvent = XAuthor & {
  type: 'chat';
  id: string;
  text: string;
  timestamp: number;
  verified?: true;
  /** Known only in a connected account's chat. */
  role?: 'broadcaster' | 'moderator';
  subscriber?: true;
  reply?: XAuthor & { id: string; text: string };
};

export const xWords = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '';

/** One line of the feed (or the message it replies to) as id, author and text. */
function readLine(raw: Record<string, unknown>): (XAuthor & { id: string; ts: string; text: string; verified: boolean }) | null {
  const ts = typeof raw.ts === 'string' && /^\d{16,20}$/.test(raw.ts) ? raw.ts : '';
  const senderId = typeof raw.userId === 'string' && /^\d{1,30}$/.test(raw.userId) ? raw.userId : '';
  const text = xWords(raw.message, X_TEXT_MAX);
  if (!ts || !senderId || !text) return null;
  const info = (raw.userInfo ?? {}) as Record<string, unknown>;
  const handle = typeof info.username === 'string' && /^\w{1,30}$/.test(info.username) ? info.username : '';
  return {
    id: `${ts}-${senderId}`,
    ts,
    senderId,
    handle,
    username: xWords(info.displayName, 80) || handle || 'X user',
    text,
    verified: info.isBlueVerified === true,
  };
}

/** A chat message from X's feed, or null when the line isn't one. */
export function readXChatMessage(raw: unknown, now = Date.now()): XChatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const line = raw as Record<string, unknown>;
  if (line.chatType !== MESSAGE) return null;
  const message = readLine(line);
  if (!message) return null;
  const parent = line.reply && typeof line.reply === 'object' ? readLine(line.reply as Record<string, unknown>) : null;
  const { id, senderId, handle, username, text } = message;
  /* X's times are in nanoseconds. */
  const sent = Number(message.ts.slice(0, -6));
  return {
    type: 'chat',
    id,
    senderId,
    handle,
    username,
    text,
    timestamp: sent > 0 && sent <= now ? sent : now,
    ...(message.verified ? { verified: true as const } : {}),
    ...(parent ? { reply: { id: parent.id, senderId: parent.senderId, handle: parent.handle, username: parent.username, text: parent.text } } : {}),
  };
}

/** The time of the message a moderator removed, or ''. */
export function readXRemovedTime(raw: unknown): string {
  const { chatType, message } = (raw ?? {}) as { chatType?: unknown; message?: unknown };
  return chatType === REMOVED && typeof message === 'string' ? /\b\d{16,20}\b/.exec(message)?.[0] ?? '' : '';
}

interface Stream {
  id: string;
  subs: Set<Send>;
  recent: BufferedEvent[];
  status: BufferedEvent;
  /** Messages already passed on (X repeats the last ones on every opening). */
  seen: Set<string>;
  chat: AbortController | null;
  failures: number;
  offline: number;
  timer: ReturnType<typeof setTimeout> | null;
  lingerTimer: ReturnType<typeof setTimeout> | null;
}

const streams = new Map<string, Stream>();

const buffered = (data: HubData): BufferedEvent => ({ data, serialized: JSON.stringify(data) });

function deliver(stream: Stream, event: BufferedEvent): void {
  for (const send of stream.subs) {
    try { send(event.data, event.serialized); } catch { /* its request-close handler removes it */ }
  }
}

function setStatus(stream: Stream, status: string, detail?: string): void {
  const next = buffered({ type: 'status', status, ...(detail ? { detail } : {}) });
  if (next.serialized === stream.status.serialized) return;
  stream.status = next;
  deliver(stream, next);
}

function receive(stream: Stream, raw: unknown): void {
  const removed = readXRemovedTime(raw);
  if (removed) {
    for (const id of [...stream.seen].filter((seen) => seen.startsWith(`${removed}-`))) {
      /* What a moderator removed must not come back to an overlay that reconnects. */
      stream.recent = stream.recent.filter(({ data }) => data.id !== id);
      deliver(stream, buffered({ type: 'delete', id }));
    }
    return;
  }
  const event = readXChatMessage(raw);
  if (!event || stream.seen.has(event.id)) return;
  stream.seen.add(event.id);
  if (stream.seen.size > SEEN_MAX) stream.seen.delete(stream.seen.values().next().value!);
  const entry = buffered(event);
  stream.recent.push(entry);
  if (stream.recent.length > X_RECENT_MAX) stream.recent.shift();
  deliver(stream, entry);
}

/** Reads the chat until it closes; returns how long to wait before opening it again. */
async function readChat(stream: Stream, controller: AbortController): Promise<number> {
  let quiet: ReturnType<typeof setTimeout> | null = null;
  const giveUpAfter = (ms: number) => {
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(() => controller.abort(), ms);
  };
  let openedAt = 0;
  try {
    giveUpAfter(X_OPEN_TIMEOUT_MS);
    const response = await fetch(`${X_CHAT_URL}?broadcastId=${encodeURIComponent(stream.id)}`, {
      headers: { 'User-Agent': X_USER_AGENT, Accept: 'application/x-ndjson' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 403 || response.status === 404) {
        stream.failures = 0;
        setStatus(stream, 'offline', 'This X stream is not live');
        return Math.min(X_OFFLINE_FIRST_MS * 2 ** stream.offline++, X_OFFLINE_MAX_MS);
      }
      if (response.status === 429) return xLimitedFor(response);
      throw new Error(`X answered ${response.status}`);
    }
    openedAt = Date.now();
    stream.offline = 0;
    giveUpAfter(X_CHAT_IDLE_MS);
    setStatus(stream, 'connected');
    await readXFeed(response.body, () => giveUpAfter(X_CHAT_IDLE_MS), (raw) => receive(stream, raw));
  } catch { /* silent, dropped or refused: opened again below */ } finally {
    if (quiet) clearTimeout(quiet);
  }
  stream.failures = openedAt && Date.now() - openedAt >= X_CHAT_SHORT_MS ? 0 : stream.failures + 1;
  /* One missed answer is not worth a notice. */
  if (stream.failures > 1 && !openedAt && stream.chat === controller) setStatus(stream, 'error', 'X connection failed');
  return Math.min(X_RECONNECT_MS * 2 ** stream.failures, X_FAILED_MAX_MS);
}

async function open(stream: Stream): Promise<void> {
  if (stream.chat || streams.get(stream.id) !== stream) return;
  const controller = new AbortController();
  stream.chat = controller;
  const wait = await readChat(stream, controller);
  if (stream.chat !== controller) return;
  stream.chat = null;
  if (streams.get(stream.id) !== stream || !stream.subs.size) return;
  stream.timer = setTimeout(() => {
    stream.timer = null;
    void open(stream);
  }, wait);
}

function close(stream: Stream): void {
  if (streams.get(stream.id) !== stream) return;
  if (stream.timer) clearTimeout(stream.timer);
  if (stream.lingerTimer) clearTimeout(stream.lingerTimer);
  stream.timer = null;
  const chat = stream.chat;
  stream.chat = null;
  chat?.abort();
  stream.subs.clear();
  streams.delete(stream.id);
}

export function subscribeX(rawId: string, send: Send): () => void {
  const id = xBroadcastId(rawId);
  if (!id) throw new Error('invalid X stream');
  let stream = streams.get(id);
  if (!stream && streams.size >= X_HUB_MAX_STREAMS) throw new SharedSseCapacityError('channels');
  let subscribers = 0;
  for (const other of streams.values()) subscribers += other.subs.size;
  if (subscribers >= X_HUB_MAX_SUBSCRIBERS) throw new SharedSseCapacityError('provider-subscribers');
  if (stream && stream.subs.size >= X_HUB_MAX_SUBSCRIBERS_PER_STREAM) throw new SharedSseCapacityError('channel-subscribers');

  if (!stream) {
    stream = {
      id, subs: new Set(), recent: [], status: buffered({ type: 'status', status: 'connecting' }), seen: new Set(),
      chat: null, failures: 0, offline: 0, timer: null, lingerTimer: null,
    };
    streams.set(id, stream);
  }
  if (stream.lingerTimer) clearTimeout(stream.lingerTimer);
  stream.lingerTimer = null;
  const joined = stream;
  joined.subs.add(send);
  for (const event of [joined.status, ...joined.recent]) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (!joined.timer) void open(joined);

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    joined.subs.delete(send);
    if (joined.subs.size || streams.get(id) !== joined || joined.lingerTimer) return;
    /* The chat stays open a little while: an overlay that reloads comes straight back. */
    joined.lingerTimer = setTimeout(() => close(joined), X_HUB_LINGER_MS);
  };
}

export function resetXHubForTests(): void {
  for (const stream of [...streams.values()]) close(stream);
}
