/*
 * Connected X accounts' live chat, one feed for all of them.
 *
 * X sends every connected account's chat down a single connection (xApi). It is
 * kept open while any overlay shows a connected account, and each message goes to
 * the overlays showing the account it was written to, whichever stream is live.
 * X allows two such connections, which is one for each of the server's copies
 * while a deploy hands over.
 */
import { xAccountName } from '../xBroadcast';
import { cached, type Cached } from './cachedAnswers';
import { noteConnection } from './connectionNotes';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';
import { xAccount, xSetup } from './xAccounts';
import { openXActivity, X_CHAT_EVENTS, xChatEventsOf } from './xApi';
import { readXFeed, xLimitedFor } from './xFeed';
import { X_TEXT_MAX, xWords, type XAuthor, type XChatEvent } from './xHub';

export const X_ACCOUNT_NOT_CONNECTED_EVERY_MS = 60_000;
/** Whether X still sends an account's chat: its owner can end that on x.com. */
export const X_ACCOUNT_CHECK_EVERY_MS = 30 * 60_000;
export const X_ACCOUNT_REFUSED_EVERY_MS = 5 * 60_000;
/** How long that answer is shared: overlays coming and going don't each ask X. */
export const X_ACCOUNT_SENT_CACHE_MS = 4 * 60_000;
/* X sends a blank line every 20 seconds while nobody is writing. */
export const X_FEED_IDLE_MS = 45_000;
export const X_FEED_OPEN_TIMEOUT_MS = 15_000;
export const X_FEED_LINGER_MS = 30_000;
/** A feed that closes sooner than this counts as a failed one. */
const SHORT_MS = 30_000;
const DROPPED_WAIT_MS = 1_000;
const DROPPED_MAX_MS = 16_000;
const REFUSED_WAIT_MS = 5_000;
const REFUSED_MAX_MS = 320_000;
export const X_ACCOUNT_HUB_MAX_ROOMS = HUB_MAX_CHANNELS;
export const X_ACCOUNT_HUB_MAX_SUBSCRIBERS_PER_ROOM = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const X_ACCOUNT_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
export const X_ACCOUNT_RECENT_MAX = 100;
/** An overlay that comes back gets what it missed, but nothing older than this. */
const RECENT_FOR_MS = 5 * 60_000;
/* Accounts whose messages are kept, shown right now or not. */
const RECENT_ACCOUNTS_MAX = 64;

type HubData = Record<string, unknown>;
type Send = (data: HubData, serialized: string) => void;
type BufferedEvent = { data: HubData; serialized: string };

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
const idOf = (value: unknown): string => (typeof value === 'string' && /^\d{1,30}$/.test(value) ? value : '');

export type XActivity =
  | { userId: string; event: XChatEvent; replyTo: string }
  | { userId: string; removed: string };

/** A message written in, or removed from, a connected account's chat; null when it is something else. */
export function readXActivity(raw: unknown, now = Date.now()): XActivity | null {
  const { event_type: type, created_at: at, filter, payload: rawPayload } = record(record(raw).data);
  const userId = idOf(record(filter).user_id);
  const payload = record(rawPayload);
  const id = idOf(payload.message_id);
  if (!userId || !id) return null;
  if (type === 'broadcast.chat.remove') return { userId, removed: id };
  const author = record(record(payload.author).data);
  const senderId = idOf(author.id);
  const text = xWords(payload.message, X_TEXT_MAX);
  if (type !== 'broadcast.chat' || !senderId || !text) return null;
  const handle = typeof author.username === 'string' && /^\w{1,30}$/.test(author.username) ? author.username : '';
  const sent = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  /* X never marks the streamer in their own chat. */
  const role = senderId === userId ? 'broadcaster' : payload.is_moderator === true ? 'moderator' : null;
  return {
    userId,
    replyTo: idOf(payload.reply_to),
    event: {
      type: 'chat',
      id,
      senderId,
      handle,
      username: xWords(author.name, 80) || handle || 'X user',
      text,
      timestamp: sent > 0 && sent <= now ? sent : now,
      ...(author.verified === true ? { verified: true as const } : {}),
      ...(role ? { role } : {}),
      ...(payload.is_subscriber === true ? { subscriber: true as const } : {}),
    },
  };
}

interface Room {
  key: string;
  name: string;
  /** The account's id once it is known to be connected. */
  userId: string;
  subs: Set<Send>;
  status: BufferedEvent;
  checking: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, Room>();
const sentEvents = new Map<string, Cached<Set<string>>>();
/** By account id. */
const recent = new Map<string, BufferedEvent[]>();
const feed = {
  controller: null as AbortController | null,
  open: false,
  failures: 0,
  timer: null as ReturnType<typeof setTimeout> | null,
  linger: null as ReturnType<typeof setTimeout> | null,
};

const buffered = (data: HubData): BufferedEvent => ({ data, serialized: JSON.stringify(data) });

function deliver(room: Room, event: BufferedEvent): void {
  for (const send of room.subs) {
    try { send(event.data, event.serialized); } catch { /* its request-close handler removes it */ }
  }
}

function setStatus(room: Room, status: string, detail?: string): void {
  const next = buffered({
    type: 'status',
    status,
    ...(detail ? { detail } : {}),
    ...(status === 'connected' ? { account: room.userId } : {}),
  });
  if (next.serialized === room.status.serialized) return;
  room.status = next;
  deliver(room, next);
}

/* ---- The feed ---- */

function receive(raw: unknown): void {
  const activity = readXActivity(raw);
  if (!activity) return;
  const { userId } = activity;
  let events = recent.get(userId) ?? [];
  let entry: BufferedEvent;
  if ('removed' in activity) {
    /* What a moderator removed must not come back to an overlay that reconnects. */
    events = events.filter(({ data }) => data.id !== activity.removed);
    entry = buffered({ type: 'delete', id: activity.removed });
  } else {
    const { event, replyTo } = activity;
    if (events.some(({ data }) => data.id === event.id)) return;
    /* A reply names only the message it answers. */
    const parent = replyTo ? events.find(({ data }) => data.id === replyTo)?.data as (XAuthor & { id: string; text: string }) | undefined : undefined;
    entry = buffered(parent
      ? { ...event, reply: { id: parent.id, senderId: parent.senderId, handle: parent.handle, username: parent.username, text: parent.text } }
      : event);
    events = [...events, entry].slice(-X_ACCOUNT_RECENT_MAX);
  }
  recent.delete(userId);
  recent.set(userId, events);
  if (recent.size > RECENT_ACCOUNTS_MAX) recent.delete(recent.keys().next().value!);
  for (const room of rooms.values()) if (room.userId === userId) deliver(room, entry);
}

const connectedRooms = (): Room[] => [...rooms.values()].filter((room) => room.userId);

/** Reads the feed until it closes; returns how long to wait before opening it again. */
async function readFeed(controller: AbortController): Promise<number> {
  let quiet: ReturnType<typeof setTimeout> | null = null;
  const giveUpAfter = (ms: number) => {
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(() => controller.abort(), ms);
  };
  let refusedFor = 0;
  let openedAt = 0;
  try {
    const app = xSetup();
    if (!app) throw new Error('X is not set up');
    giveUpAfter(X_FEED_OPEN_TIMEOUT_MS);
    const response = await openXActivity(app, controller.signal);
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      refusedFor = response.status === 429 ? xLimitedFor(response) : Math.min(REFUSED_WAIT_MS * 2 ** feed.failures, REFUSED_MAX_MS);
      console.warn(`[x chat] X answered ${response.status} for the feed`);
    } else {
      openedAt = Date.now();
      feed.open = true;
      for (const room of connectedRooms()) setStatus(room, 'connected');
      giveUpAfter(X_FEED_IDLE_MS);
      await readXFeed(response.body, () => giveUpAfter(X_FEED_IDLE_MS), receive);
    }
  } catch { /* silent, dropped or not reached: opened again below */ } finally {
    if (quiet) clearTimeout(quiet);
  }
  if (feed.controller !== controller) return 0;
  /* One dropped connection is not worth a notice. */
  feed.failures = openedAt && Date.now() - openedAt >= SHORT_MS ? 0 : feed.failures + 1;
  if (!openedAt && feed.failures > 1) for (const room of connectedRooms()) setStatus(room, 'error', 'X connection failed');
  feed.open = false;
  return refusedFor || Math.min(DROPPED_WAIT_MS * 2 ** feed.failures, DROPPED_MAX_MS);
}

async function openFeed(): Promise<void> {
  if (feed.linger) clearTimeout(feed.linger);
  feed.linger = null;
  if (feed.controller || feed.timer) return;
  const controller = new AbortController();
  feed.controller = controller;
  const wait = await readFeed(controller);
  if (feed.controller !== controller) return;
  feed.controller = null;
  if (!connectedRooms().length) return;
  feed.timer = setTimeout(() => {
    feed.timer = null;
    /* The last overlay may have left meanwhile: then it stays closed. */
    if (connectedRooms().length) void openFeed();
  }, wait);
}

function closeFeed(): void {
  if (feed.timer) clearTimeout(feed.timer);
  if (feed.linger) clearTimeout(feed.linger);
  const { controller } = feed;
  Object.assign(feed, { controller: null, open: false, failures: 0, timer: null, linger: null });
  controller?.abort();
  recent.clear();
}

/* ---- The overlays ---- */

function recentOf(room: Room, now = Date.now()): BufferedEvent[] {
  return room.userId ? (recent.get(room.userId) ?? []).filter(({ data }) => Number(data.timestamp) > now - RECENT_FOR_MS) : [];
}

function schedule(room: Room, wait: number): void {
  if (room.timer) clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    room.timer = null;
    void check(room);
  }, wait);
}

async function check(room: Room): Promise<void> {
  if (room.checking) return;
  room.checking = true;
  let wait = X_ACCOUNT_NOT_CONNECTED_EVERY_MS;
  try {
    const app = xSetup();
    const account = app ? await xAccount(room.name) : null;
    /* No answer says nothing about the account: the feed shows whether X works. */
    const sent = app && account
      ? await cached(sentEvents, account.userId, X_ACCOUNT_SENT_CACHE_MS, () => xChatEventsOf(app, account.userId)).catch(() => null)
      : null;
    if (!account) {
      room.userId = '';
      setStatus(room, 'error', `X account "@${room.key}" is not connected to FlossChat`);
    } else if (sent && !sent.has(X_CHAT_EVENTS[0])) {
      room.userId = '';
      noteConnection('x', account.userId, false);
      setStatus(room, 'error', `X account "@${room.key}" has to be connected to FlossChat again`);
      wait = X_ACCOUNT_REFUSED_EVERY_MS;
    } else {
      if (sent) noteConnection('x', account.userId, true);
      wait = X_ACCOUNT_CHECK_EVERY_MS;
      if (room.userId !== account.userId) {
        room.userId = account.userId;
        for (const event of recentOf(room)) deliver(room, event);
      }
      if (rooms.get(room.key) === room) {
        if (feed.open) setStatus(room, 'connected');
        void openFeed();
      }
    }
  } catch {
    setStatus(room, 'error', 'X connection failed');
  } finally {
    room.checking = false;
  }
  if (rooms.get(room.key) === room && !room.timer) schedule(room, wait);
}

/** An account was just connected: overlays waiting for one look again now. */
export function recheckXAccounts(): void {
  sentEvents.clear();
  for (const room of rooms.values()) if (!room.userId) schedule(room, 0);
}

function close(room: Room): void {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.subs.clear();
  if (rooms.get(room.key) === room) rooms.delete(room.key);
  /* The feed stays open a little while: an overlay that reloads comes straight back. */
  if (!connectedRooms().length && !feed.linger) feed.linger = setTimeout(closeFeed, X_FEED_LINGER_MS);
}

export function subscribeXAccount(rawName: string, send: Send): () => void {
  const name = xAccountName(rawName);
  if (!name) throw new Error('invalid X username');
  const key = name.replace(/^@/, '');
  let room = rooms.get(key);
  if (!room && rooms.size >= X_ACCOUNT_HUB_MAX_ROOMS) throw new SharedSseCapacityError('channels');
  let subscribers = 0;
  for (const other of rooms.values()) subscribers += other.subs.size;
  if (subscribers >= X_ACCOUNT_HUB_MAX_SUBSCRIBERS) throw new SharedSseCapacityError('provider-subscribers');
  if (room && room.subs.size >= X_ACCOUNT_HUB_MAX_SUBSCRIBERS_PER_ROOM) throw new SharedSseCapacityError('channel-subscribers');

  if (!room) {
    room = { key, name, userId: '', subs: new Set(), status: buffered({ type: 'status', status: 'connecting' }), checking: false, timer: null };
    rooms.set(key, room);
  }
  const joined = room;
  joined.subs.add(send);
  for (const event of [joined.status, ...recentOf(joined)]) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (!joined.timer && !joined.checking) void check(joined);

  return () => {
    if (joined.subs.delete(send) && !joined.subs.size) close(joined);
  };
}

/** The connected accounts this copy is serving, and how many overlays each has. */
export function xAccountHubRooms(): Array<{ name: string; subscribers: number }> {
  return connectedRooms().map((room) => ({ name: room.name, subscribers: room.subs.size }));
}

export function resetXAccountHubForTests(): void {
  for (const room of [...rooms.values()]) close(room);
  closeFeed();
  sentEvents.clear();
}
