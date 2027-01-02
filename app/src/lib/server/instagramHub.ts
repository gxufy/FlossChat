/*
 * Instagram live comments, passed on as Meta sends them.
 *
 * Nothing is read from Instagram here. Meta sends each comment on a connected
 * account's live video to api/instagram/webhook, and this passes it to every
 * overlay showing that account. The last few minutes of an account's comments
 * are kept, so an overlay that reconnects gets what it missed.
 *
 * The webhook and the overlays' streams are different routes, so the state
 * lives on globalThis: one copy however the server bundles them.
 */
import { normalizeChatChannel } from '../channelValidation';
import { instagramAccount, keepInstagramAccount } from './instagramAccounts';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';

/** How often a waiting overlay's account is looked up again, and a shown one's token looked after. */
export const INSTAGRAM_NOT_CONNECTED_EVERY_MS = 10 * 60_000;
export const INSTAGRAM_KEEP_EVERY_MS = 12 * 60 * 60_000;
/** Meta retries for 36 hours what it couldn't deliver: by then it isn't live chat. */
export const INSTAGRAM_LATE_MS = 5 * 60_000;
export const INSTAGRAM_RECENT_MAX = 100;
export const INSTAGRAM_HUB_MAX_ACCOUNTS = HUB_MAX_CHANNELS;
export const INSTAGRAM_HUB_MAX_SUBSCRIBERS_PER_ACCOUNT = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const INSTAGRAM_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
/* Accounts whose comments are kept, shown right now or not. */
const RECENT_ACCOUNTS_MAX = 64;
const TEXT_MAX = 2_000;

type HubData = Record<string, unknown>;
type Send = (data: HubData, serialized: string) => void;
type BufferedEvent = { data: HubData; serialized: string };

export type InstagramChatEvent = {
  type: 'chat';
  id: string;
  senderId: string;
  username: string;
  text: string;
  timestamp: number;
};

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const idOf = (value: unknown): string => {
  const id = typeof value === 'number' ? String(value) : value;
  return typeof id === 'string' && /^\w{1,80}$/.test(id) ? id : '';
};

/** One live comment, or null when it is something else. */
function readComment(change: Record<string, unknown>, timestamp: number): InstagramChatEvent | null {
  const comment = record(change.value);
  /* Meta's docs show live comments both under their own field and under `comments`. */
  const live = change.field === 'live_comments' || (change.field === 'comments' && record(comment.media).media_product_type === 'LIVE');
  if (!live) return null;
  const from = record(comment.from);
  const id = idOf(comment.id);
  const username = typeof from.username === 'string' ? from.username.trim().slice(0, 80) : '';
  const text = typeof comment.text === 'string' ? comment.text.replace(/[\r\n]+/g, ' ').trim().slice(0, TEXT_MAX) : '';
  return id && username && text ? { type: 'chat', id, senderId: idOf(from.id) || username, username, text, timestamp } : null;
}

/** The live comments in one webhook, each with the account it was sent for. */
export function readInstagramWebhook(body: unknown, now = Date.now()): Array<{ accountId: string; event: InstagramChatEvent }> {
  if (record(body).object !== 'instagram') return [];
  return list(record(body).entry).flatMap((raw) => {
    const entry = record(raw);
    const accountId = idOf(entry.id);
    /* Seconds or milliseconds. */
    const sent = Number(entry.time) * (Number(entry.time) < 1e11 ? 1000 : 1);
    const timestamp = sent > 0 && sent <= now ? sent : now;
    if (!accountId || now - timestamp > INSTAGRAM_LATE_MS) return [];
    /* A list of changes, or the one change in the entry itself: the docs show both. */
    const changes = Array.isArray(entry.changes) ? entry.changes.map(record) : [entry];
    return changes.flatMap((change) => {
      const event = readComment(change, timestamp);
      return event ? [{ accountId, event }] : [];
    });
  });
}

interface Room {
  name: string;
  accountId: string;
  subs: Set<Send>;
  status: BufferedEvent;
  checking: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

type HubState = { rooms: Map<string, Room>; recent: Map<string, BufferedEvent[]> };
const state = ((globalThis as Record<string, unknown>).__flosschatInstagramHub ??= { rooms: new Map(), recent: new Map() }) as HubState;

const buffered = (data: HubData): BufferedEvent => ({ data, serialized: JSON.stringify(data) });

function deliver(room: Room, event: BufferedEvent): void {
  for (const send of room.subs) {
    try { send(event.data, event.serialized); } catch { /* its request-close handler removes it */ }
  }
}

function setStatus(room: Room, status: string, detail?: string): void {
  const next = buffered({ type: 'status', status, ...(detail ? { detail } : {}) });
  if (next.serialized === room.status.serialized) return;
  room.status = next;
  deliver(room, next);
}

/** Pass a webhook's live comments on to the overlays showing their accounts. */
export function receiveInstagramWebhook(body: unknown, now = Date.now()): void {
  for (const { accountId, event } of readInstagramWebhook(body, now)) {
    const events = state.recent.get(accountId) ?? [];
    /* Meta may send one twice. */
    if (events.some(({ data }) => data.id === event.id)) continue;
    const entry = buffered(event);
    events.push(entry);
    if (events.length > INSTAGRAM_RECENT_MAX) events.shift();
    state.recent.delete(accountId);
    state.recent.set(accountId, events);
    if (state.recent.size > RECENT_ACCOUNTS_MAX) state.recent.delete(state.recent.keys().next().value!);
    for (const room of state.rooms.values()) {
      if (room.accountId === accountId) deliver(room, entry);
    }
  }
}

function recentOf(room: Room, now = Date.now()): BufferedEvent[] {
  if (!room.accountId) return [];
  return (state.recent.get(room.accountId) ?? []).filter(({ data }) => Number(data.timestamp) > now - INSTAGRAM_LATE_MS);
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
  let wait = INSTAGRAM_NOT_CONNECTED_EVERY_MS;
  try {
    const account = await instagramAccount(room.name);
    const before = room.accountId;
    room.accountId = account?.accountId ?? '';
    if (!account) setStatus(room, 'error', 'This Instagram account is not connected to FlossChat');
    else {
      if (await keepInstagramAccount(account.username)) {
        setStatus(room, 'connected');
        wait = INSTAGRAM_KEEP_EVERY_MS;
      } else setStatus(room, 'error', 'Connect Instagram again on FlossChat');
      if (before !== room.accountId) for (const event of recentOf(room)) deliver(room, event);
    }
  } catch {
    setStatus(room, 'error', 'Instagram connection failed');
  } finally {
    room.checking = false;
  }
  if (state.rooms.get(room.name) === room && !room.timer) schedule(room, wait);
}

/** An account was just connected: overlays waiting for one look again now. */
export function recheckInstagramAccounts(): void {
  for (const room of state.rooms.values()) {
    if (room.status.data.status === 'error') schedule(room, 0);
  }
}

function close(room: Room): void {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.subs.clear();
  if (state.rooms.get(room.name) === room) state.rooms.delete(room.name);
}

export function subscribeInstagram(rawName: string, send: Send): () => void {
  const name = normalizeChatChannel('instagram', rawName);
  if (!name) throw new Error('invalid Instagram username');
  let room = state.rooms.get(name);
  if (!room && state.rooms.size >= INSTAGRAM_HUB_MAX_ACCOUNTS) throw new SharedSseCapacityError('channels');
  let subscribers = 0;
  for (const open of state.rooms.values()) subscribers += open.subs.size;
  if (subscribers >= INSTAGRAM_HUB_MAX_SUBSCRIBERS) throw new SharedSseCapacityError('provider-subscribers');
  if (room && room.subs.size >= INSTAGRAM_HUB_MAX_SUBSCRIBERS_PER_ACCOUNT) throw new SharedSseCapacityError('channel-subscribers');

  if (!room) {
    room = { name, accountId: '', subs: new Set(), status: buffered({ type: 'status', status: 'connecting' }), checking: false, timer: null };
    state.rooms.set(name, room);
  }
  const open = room;
  open.subs.add(send);
  for (const event of [open.status, ...recentOf(open)]) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (!open.timer && !open.checking) void check(open);

  return () => {
    open.subs.delete(send);
    if (!open.subs.size) close(open);
  };
}

export function resetInstagramHubForTests(): void {
  for (const room of [...state.rooms.values()]) close(room);
  state.recent.clear();
}
