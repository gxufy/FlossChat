/*
 * Facebook Page chat, one shared reader per connected Page.
 *
 * While an overlay shows a Page (by its name, see facebookPages), this asks Meta
 * once a minute whether the Page is live and, while it is, keeps the live
 * video's comment stream open and passes each comment on to every overlay
 * showing it.
 */
import { normalizeChatChannel } from '../channelValidation';
import { facebookPageKey } from '../facebookPageName';
import { cached, type Cached } from './cachedAnswers';
import { noteConnection } from './connectionNotes';
import { facebookPage } from './facebookPages';
import { facebookAppConfig, facebookLiveViewers, findFacebookLive, openFacebookComments } from './facebookGraph';
import { MetaApiError } from './metaApi';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';

export const FACEBOOK_CHECK_EVERY_MS = 60_000;
export const FACEBOOK_NOT_CONNECTED_EVERY_MS = 10 * 60_000;
export const FACEBOOK_FAILED_MAX_MS = 2 * 60_000;
/* Meta limits how often a small Page may be asked in a day. */
export const FACEBOOK_VIEWERS_CACHE_MS = 30_000;
export const FACEBOOK_RECONNECT_MS = 2_000;
/** A chat that closes sooner than this counts as a failed one. */
export const FACEBOOK_CHAT_SHORT_MS = 30_000;
/* Meta sends a keep-alive comment while nobody is writing. */
export const FACEBOOK_CHAT_IDLE_MS = 2 * 60_000;
export const FACEBOOK_HUB_LINGER_MS = 30_000;
export const FACEBOOK_HUB_MAX_PAGES = HUB_MAX_CHANNELS;
export const FACEBOOK_HUB_MAX_SUBSCRIBERS_PER_PAGE = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const FACEBOOK_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
export const FACEBOOK_RECENT_MAX = 100;
const SEEN_MAX = 1_000;
const TEXT_MAX = 2_000;
const LINE_MAX_LENGTH = 256 * 1024;

type HubData = Record<string, unknown>;
type Send = (data: HubData, serialized: string) => void;
type BufferedEvent = { data: HubData; serialized: string };

export type FacebookChatEvent = {
  type: 'chat';
  id: string;
  senderId: string;
  username: string;
  text: string;
  timestamp: number;
  role?: 'broadcaster';
};

const viewerCounts = new Map<string, Cached<{ live: boolean; viewers: number | null }>>();

/** The live viewer count of a connected Page. Throws when it isn't connected or Meta doesn't answer. */
export function facebookViewers(name: string): Promise<{ live: boolean; viewers: number | null }> {
  return cached(viewerCounts, facebookPageKey(name), FACEBOOK_VIEWERS_CACHE_MS, async () => {
    const app = facebookAppConfig();
    const page = await facebookPage(name);
    if (!app || !page?.token) throw new MetaApiError('unavailable', 0, 'not connected');
    return facebookLiveViewers(app, page.pageId, page.token);
  }, () => FACEBOOK_VIEWERS_CACHE_MS);
}

/** One comment from Meta's live comment stream, or null when it isn't one. */
export function readFacebookComment(raw: unknown, now = Date.now()): FacebookChatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const comment = raw as Record<string, unknown>;
  const id = typeof comment.id === 'string' && /^[\w.-]{1,80}$/.test(comment.id) ? comment.id : '';
  const text = typeof comment.message === 'string' ? comment.message.replace(/[\r\n]+/g, ' ').trim().slice(0, TEXT_MAX) : '';
  if (!id || !text) return null;
  const from = (comment.from ?? {}) as Record<string, unknown>;
  const senderId = typeof from.id === 'string' && /^\d{1,30}$/.test(from.id) ? from.id : '';
  const name = typeof from.name === 'string' ? from.name.trim().slice(0, 80) : '';
  const created = typeof comment.created_time === 'string' ? Date.parse(comment.created_time) : NaN;
  return {
    type: 'chat',
    id,
    senderId: senderId || `comment:${id}`,
    /* Meta leaves the commenter out when they haven't allowed it. */
    username: name || 'Facebook user',
    text,
    timestamp: Number.isFinite(created) && created <= now ? created : now,
  };
}

interface Page {
  key: string;
  /** The Page's own id: what it writes in its live chat is the streamer's. */
  pageId: string;
  subs: Set<Send>;
  recent: BufferedEvent[];
  status: BufferedEvent;
  seen: Set<string>;
  liveId: string | null;
  chat: AbortController | null;
  checking: boolean;
  failures: number;
  chatFailures: number;
  timer: ReturnType<typeof setTimeout> | null;
  lingerTimer: ReturnType<typeof setTimeout> | null;
}

const pages = new Map<string, Page>();

const buffered = (data: HubData): BufferedEvent => ({ data, serialized: JSON.stringify(data) });

function deliver(page: Page, event: BufferedEvent): void {
  for (const send of page.subs) {
    try { send(event.data, event.serialized); } catch { /* its request-close handler removes it */ }
  }
}

function setStatus(page: Page, status: string, detail?: string): void {
  const next = buffered({ type: 'status', status, ...(detail ? { detail } : {}) });
  if (next.serialized === page.status.serialized) return;
  page.status = next;
  deliver(page, next);
}

function receive(page: Page, raw: unknown): void {
  const event = readFacebookComment(raw);
  if (!event || page.seen.has(event.id)) return;
  page.seen.add(event.id);
  if (page.seen.size > SEEN_MAX) page.seen.delete(page.seen.values().next().value!);
  const entry = buffered(event.senderId === page.pageId ? { ...event, role: 'broadcaster' } : event);
  page.recent.push(entry);
  if (page.recent.length > FACEBOOK_RECENT_MAX) page.recent.shift();
  deliver(page, entry);
}

function schedule(page: Page, wait: number): void {
  if (page.timer) clearTimeout(page.timer);
  page.timer = setTimeout(() => {
    page.timer = null;
    void check(page);
  }, wait);
}

function closeChat(page: Page): void {
  page.chat?.abort();
  page.chat = null;
}

async function readChat(page: Page, liveId: string, token: string, controller: AbortController): Promise<void> {
  const app = facebookAppConfig();
  let idle: ReturnType<typeof setTimeout> | null = null;
  const stillGoing = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => controller.abort(), FACEBOOK_CHAT_IDLE_MS);
  };
  let openedAt = 0;
  try {
    if (!app) throw new MetaApiError('unavailable');
    stillGoing();
    const body = await openFacebookComments(app, liveId, token, controller.signal);
    openedAt = Date.now();
    if (page.chat === controller) setStatus(page, 'connected');
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stillGoing();
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        try {
          receive(page, JSON.parse(line.slice(5)));
        } catch { /* not a comment */ }
      }
      if (buffer.length > LINE_MAX_LENGTH) {
        controller.abort();
        break;
      }
    }
  } catch { /* stalled, dropped or refused: looked at again below */ } finally {
    if (idle) clearTimeout(idle);
  }
  if (page.chat !== controller) return;
  page.chat = null;
  if (pages.get(page.key) !== page) return;
  page.chatFailures = openedAt && Date.now() - openedAt >= FACEBOOK_CHAT_SHORT_MS ? 0 : page.chatFailures + 1;
  /* The stream ended or dropped: is the video still live? */
  schedule(page, Math.min(FACEBOOK_RECONNECT_MS * 2 ** page.chatFailures, FACEBOOK_FAILED_MAX_MS));
}

function openChat(page: Page, liveId: string, token: string): void {
  closeChat(page);
  const controller = new AbortController();
  page.chat = controller;
  page.liveId = liveId;
  void readChat(page, liveId, token, controller);
}

async function check(page: Page): Promise<void> {
  if (page.checking || pages.get(page.key) !== page) return;
  page.checking = true;
  let wait = FACEBOOK_CHECK_EVERY_MS;
  let pageId = '';
  try {
    const app = facebookAppConfig();
    const stored = await facebookPage(page.key);
    if (!app || !stored || !stored.token) {
      closeChat(page);
      setStatus(page, 'error', 'This Facebook Page is not connected to FlossChat');
      wait = FACEBOOK_NOT_CONNECTED_EVERY_MS;
    } else {
      pageId = page.pageId = stored.pageId;
      const liveId = await findFacebookLive(app, pageId, stored.token);
      noteConnection('facebook', pageId, true);
      page.failures = 0;
      if (liveId) {
        if (!page.chat || page.liveId !== liveId) {
          if (page.status.data.status !== 'connected' || page.liveId !== liveId) setStatus(page, 'connecting');
          openChat(page, liveId, stored.token);
        }
      } else {
        closeChat(page);
        page.liveId = null;
        setStatus(page, 'offline', 'Not live on Facebook');
      }
    }
  } catch (error) {
    if (error instanceof MetaApiError && error.kind === 'token') {
      closeChat(page);
      noteConnection('facebook', pageId, false);
      setStatus(page, 'error', 'Connect Facebook again on FlossChat');
      wait = FACEBOOK_NOT_CONNECTED_EVERY_MS;
    } else {
      page.failures += 1;
      /* One missed answer is not worth a notice. */
      if (page.failures > 1 && !page.chat) setStatus(page, 'error', 'Facebook connection failed');
      wait = Math.min(FACEBOOK_RECONNECT_MS * 2 ** page.failures, FACEBOOK_FAILED_MAX_MS);
    }
  } finally {
    page.checking = false;
  }
  if (pages.get(page.key) !== page || !page.subs.size) return;
  if (!page.timer) schedule(page, wait);
}

function close(page: Page): void {
  if (pages.get(page.key) !== page) return;
  if (page.timer) clearTimeout(page.timer);
  if (page.lingerTimer) clearTimeout(page.lingerTimer);
  page.timer = null;
  closeChat(page);
  page.subs.clear();
  pages.delete(page.key);
}

/** A Page was just connected: overlays waiting for one look again now. */
export function recheckFacebookPages(): void {
  for (const page of pages.values()) {
    if (page.status.data.status === 'error' && page.subs.size) schedule(page, 0);
  }
}

export function subscribeFacebook(name: string, send: Send): () => void {
  const key = facebookPageKey(normalizeChatChannel('facebook', name));
  if (!key) throw new Error('invalid Facebook Page name');
  let page = pages.get(key);
  if (!page && pages.size >= FACEBOOK_HUB_MAX_PAGES) throw new SharedSseCapacityError('channels');
  let subscribers = 0;
  for (const open of pages.values()) subscribers += open.subs.size;
  if (subscribers >= FACEBOOK_HUB_MAX_SUBSCRIBERS) throw new SharedSseCapacityError('provider-subscribers');
  if (page && page.subs.size >= FACEBOOK_HUB_MAX_SUBSCRIBERS_PER_PAGE) throw new SharedSseCapacityError('channel-subscribers');

  if (!page) {
    page = {
      key, pageId: '', subs: new Set(), recent: [], status: buffered({ type: 'status', status: 'connecting' }), seen: new Set(),
      liveId: null, chat: null, checking: false, failures: 0, chatFailures: 0, timer: null, lingerTimer: null,
    };
    pages.set(key, page);
  }
  if (page.lingerTimer) clearTimeout(page.lingerTimer);
  page.lingerTimer = null;
  const open = page;
  open.subs.add(send);
  for (const event of [open.status, ...open.recent]) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (!open.timer && !open.checking) void check(open);

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    open.subs.delete(send);
    if (open.subs.size || pages.get(key) !== open || open.lingerTimer) return;
    /* The chat stays open a little while: an overlay that reloads comes straight back. */
    if (open.timer) clearTimeout(open.timer);
    open.timer = null;
    open.lingerTimer = setTimeout(() => close(open), FACEBOOK_HUB_LINGER_MS);
  };
}

export function resetFacebookHubForTests(): void {
  for (const page of [...pages.values()]) close(page);
  viewerCounts.clear();
}
