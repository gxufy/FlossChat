/*
 * JilTV's live cosmetics feed, held by the server: one socket for the whole
 * app (wss://api.jiltv.app/v1/events/ws, subprotocol jiltv.events.v1, topic
 * `cosmetics`; jiltv.app/docs/chat-clients).
 *
 *  - `user.cosmetics` {login, p, b, d, bn, ch}: that chatter changed what they
 *    wear. The server forgets its cached looks for them in every channel and
 *    asks JilTV afresh next time, passing the event id as `t` so JilTV's own
 *    one-minute cache is skipped. Open overlays are told which chatters
 *    changed (event `jiltv` on /api/overlay/live, batched once a second) and
 *    forget theirs, so the chatter's next message shows the new paint.
 *  - `subscribed` with `resync`: events were lost while we were away, so every
 *    cached look is forgotten and overlays are told to forget all of theirs.
 *  - Personal emotes, other events and unknown messages are ignored, as JilTV
 *    asks.
 *
 * Resumes from the newest event id seen (`since`), so a dropped socket misses
 * nothing JilTV still holds. JilTV sends a heartbeat every `hello.heartbeat`
 * ms; two intervals of silence mean the socket is dead and it is reopened.
 * After a close: 1 s, doubling to 60 s, plus jitter; JilTV's `reconnect`
 * (it is restarting): at once. Open only while overlays that show badges are
 * connected and the JilTV cosmetics gate is on; two minutes after the last
 * one leaves it closes.
 */
import { createRequire } from 'module';
import { isRecord, jiltvAccount } from '../jiltvCosmeticsContract';

export const JILTV_EVENTS_URL = 'wss://api.jiltv.app/v1/events/ws';
export const JILTV_EVENTS_PROTOCOL = 'jiltv.events.v1';
export const JILTV_LIVE_TOPIC = 'cosmetics';
/** Until JilTV's `hello` says otherwise (it says 25 s). */
export const JILTV_LIVE_DEFAULT_HEARTBEAT_MS = 25_000;
export const JILTV_LIVE_MIN_RETRY_MS = 1_000;
export const JILTV_LIVE_MAX_RETRY_MS = 60_000;
export const JILTV_LIVE_JITTER_MS = 1_000;
export const JILTV_LIVE_IDLE_CHECK_MS = 30_000;
export const JILTV_LIVE_IDLE_STOP_MS = 2 * 60_000;
export const JILTV_LIVE_BATCH_MS = 1_000;
/** More chatters than this in one batch: overlays forget every look instead. */
export const JILTV_LIVE_MAX_BATCH_LOGINS = 500;
/** JilTV's events are small; anything far bigger is dropped. */
export const JILTV_LIVE_MAX_MESSAGE_CHARS = 256 * 1024;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const EVENT_ID_RE = /^\d{1,16}-\d{1,9}$/;

/** What open overlays are sent (event `jiltv` on /api/overlay/live). */
export type JilTVLiveUpdate =
  /** Twitch logins, and YouTube channel ids. */
  | { t: 'looks'; logins: string[] }
  | { t: 'reload' };

export type JilTVLiveSocket = {
  on(event: 'open', listener: () => void): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: (code: number) => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  send(data: string): void;
  terminate(): void;
};

export type JilTVLiveDeps = {
  /** Opens the socket (the `ws` package unless a test gives its own). */
  open?: (url: string, protocol: string) => JilTVLiveSocket;
  /** Forget the server's cached looks: these chatters (JilTV's event id
   *  goes with the next lookup), or every look. */
  forget: (logins: readonly string[] | 'all', eventId: string) => void;
  broadcast: (update: JilTVLiveUpdate) => void;
  /** Overlays that show badges, connected right now. */
  connections: () => number;
  now?: () => number;
  random?: () => number;
};

type WsCtor = new (
  url: string,
  protocols: string[],
  options: { handshakeTimeout: number; perMessageDeflate: boolean; maxPayload: number },
) => JilTVLiveSocket;

/* require() rather than an import so this server-only module does not need
   @types/ws; `ws` is a production dependency (the Kick hub uses it too). The
   require comes from createRequire, as the dev server runs plain ES modules. */
export function openJilTVSocketWithWs(url: string, protocol: string): JilTVLiveSocket {
  const WebSocket = createRequire(import.meta.url)('ws') as WsCtor;
  return new WebSocket(url, [protocol], {
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    perMessageDeflate: true,
    maxPayload: JILTV_LIVE_MAX_MESSAGE_CHARS * 4,
  });
}

function messageText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data) && data.every((part) => Buffer.isBuffer(part))) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return '';
}

/** True when event id `a` comes after `b` (JilTV's ids are `<ms>-<sequence>`). */
export function jiltvEventIdAfter(a: string, b: string): boolean {
  if (!b) return true;
  const [aMs, aSeq] = a.split('-').map(Number);
  const [bMs, bSeq] = b.split('-').map(Number);
  return aMs > bMs || (aMs === bMs && aSeq > bSeq);
}

type Live = {
  deps: JilTVLiveDeps;
  running: boolean;
  socket: JilTVLiveSocket | null;
  /** Bumped each time the socket is (re)opened or stopped, so old ones are ignored. */
  generation: number;
  /** The newest event id seen: where a new socket resumes. */
  lastId: string;
  heartbeatMs: number;
  failures: number;
  /** JilTV said it is restarting: the next reconnect is at once. */
  reconnectNow: boolean;
  silence: ReturnType<typeof setTimeout> | null;
  reconnect: ReturnType<typeof setTimeout> | null;
  idleCheck: ReturnType<typeof setInterval> | null;
  idleSince: number | null;
  batch: ReturnType<typeof setTimeout> | null;
  pending: Set<string>;
  reloadPending: boolean;
};

function createLive(deps: JilTVLiveDeps): Live {
  return {
    deps,
    running: false,
    socket: null,
    generation: 0,
    lastId: '',
    heartbeatMs: JILTV_LIVE_DEFAULT_HEARTBEAT_MS,
    failures: 0,
    reconnectNow: false,
    silence: null,
    reconnect: null,
    idleCheck: null,
    idleSince: null,
    batch: null,
    pending: new Set(),
    reloadPending: false,
  };
}

const now = (live: Live) => (live.deps.now ?? Date.now)();
const jitter = (live: Live) => Math.floor((live.deps.random ?? Math.random)() * JILTV_LIVE_JITTER_MS);

function flush(live: Live): void {
  live.batch = null;
  if (live.reloadPending) {
    live.reloadPending = false;
    live.pending.clear();
    live.deps.broadcast({ t: 'reload' });
    return;
  }
  if (!live.pending.size) return;
  const logins = [...live.pending];
  live.pending.clear();
  live.deps.broadcast({ t: 'looks', logins });
}

function scheduleFlush(live: Live): void {
  if (live.batch) return;
  live.batch = setTimeout(() => flush(live), JILTV_LIVE_BATCH_MS);
  live.batch.unref?.();
}

function changed(live: Live, login: string, eventId: string): void {
  live.deps.forget([login], eventId);
  if (live.reloadPending) return;
  live.pending.add(login);
  if (live.pending.size > JILTV_LIVE_MAX_BATCH_LOGINS) {
    live.pending.clear();
    live.reloadPending = true;
  }
  scheduleFlush(live);
}

function forgetEverything(live: Live): void {
  live.deps.forget('all', live.lastId);
  live.pending.clear();
  live.reloadPending = true;
  scheduleFlush(live);
}

function onMessage(live: Live, socket: JilTVLiveSocket, text: string): void {
  if (!text || text.length > JILTV_LIVE_MAX_MESSAGE_CHARS) return;
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return;
  }
  if (!isRecord(message)) return;
  switch (message.op) {
    case 'hello': {
      const heartbeat = Number(message.heartbeat);
      if (Number.isFinite(heartbeat) && heartbeat >= 1_000 && heartbeat <= 5 * 60_000) live.heartbeatMs = heartbeat;
      return;
    }
    case 'subscribed': {
      if (message.t !== JILTV_LIVE_TOPIC) return;
      live.failures = 0;
      /* A first subscription starts from now; a resumed one keeps its place
         until the events it missed have come. */
      if (!live.lastId && typeof message.id === 'string' && EVENT_ID_RE.test(message.id)) live.lastId = message.id;
      if (message.resync === true) forgetEverything(live);
      return;
    }
    case 'event': {
      if (message.t !== JILTV_LIVE_TOPIC || typeof message.id !== 'string' || !EVENT_ID_RE.test(message.id)) return;
      if (!jiltvEventIdAfter(message.id, live.lastId)) return;
      live.lastId = message.id;
      if (!isRecord(message.d)) return;
      const who = message.type === 'user.cosmetics' ? message.d.login : message.type === 'youtube.cosmetics' ? message.d.id : null;
      const account = typeof who === 'string' ? jiltvAccount(who) : null;
      if (account) changed(live, account, message.id);
      return;
    }
    case 'reconnect':
      live.reconnectNow = true;
      socket.terminate();
      return;
    default:
      /* hb, error and anything new: nothing to do (any message keeps the
         socket alive). */
  }
}

function clearSilence(live: Live): void {
  if (live.silence) clearTimeout(live.silence);
  live.silence = null;
}

function armSilence(live: Live, socket: JilTVLiveSocket): void {
  clearSilence(live);
  live.silence = setTimeout(() => socket.terminate(), live.heartbeatMs * 2);
  live.silence.unref?.();
}

function scheduleReconnect(live: Live): void {
  if (!live.running) return;
  if (live.reconnect) clearTimeout(live.reconnect);
  let delayMs: number;
  if (live.reconnectNow) {
    live.reconnectNow = false;
    delayMs = jitter(live);
  } else {
    delayMs = Math.min(JILTV_LIVE_MIN_RETRY_MS * 2 ** Math.min(live.failures, 6), JILTV_LIVE_MAX_RETRY_MS) + jitter(live);
    live.failures += 1;
  }
  live.reconnect = setTimeout(() => {
    live.reconnect = null;
    connect(live);
  }, delayMs);
  live.reconnect.unref?.();
}

function connect(live: Live): void {
  if (!live.running) return;
  const generation = ++live.generation;
  let socket: JilTVLiveSocket;
  try {
    socket = (live.deps.open ?? openJilTVSocketWithWs)(JILTV_EVENTS_URL, JILTV_EVENTS_PROTOCOL);
  } catch {
    scheduleReconnect(live);
    return;
  }
  live.socket = socket;
  let closed = false;
  socket.on('open', () => {
    if (generation !== live.generation) return;
    armSilence(live, socket);
    const topic = live.lastId ? { t: JILTV_LIVE_TOPIC, since: live.lastId } : { t: JILTV_LIVE_TOPIC };
    try {
      socket.send(JSON.stringify({ op: 'subscribe', topics: [topic] }));
    } catch {
      socket.terminate();
    }
  });
  socket.on('message', (data) => {
    if (generation !== live.generation) return;
    armSilence(live, socket);
    onMessage(live, socket, messageText(data));
  });
  /* An error is followed by a close, which reconnects. */
  socket.on('error', () => {});
  socket.on('close', () => {
    if (closed) return;
    closed = true;
    if (generation !== live.generation) return;
    clearSilence(live);
    live.socket = null;
    scheduleReconnect(live);
  });
}

function checkIdle(live: Live): void {
  if (live.deps.connections() > 0) {
    live.idleSince = null;
    return;
  }
  const at = now(live);
  if (live.idleSince === null) live.idleSince = at;
  else if (at - live.idleSince >= JILTV_LIVE_IDLE_STOP_MS) stop(live);
}

function start(live: Live): void {
  if (live.running) return;
  live.running = true;
  live.idleSince = null;
  live.failures = 0;
  live.idleCheck = setInterval(() => checkIdle(live), JILTV_LIVE_IDLE_CHECK_MS);
  live.idleCheck.unref?.();
  connect(live);
}

function stop(live: Live): void {
  live.running = false;
  live.generation += 1;
  const socket = live.socket;
  live.socket = null;
  try { socket?.terminate(); } catch { /* already closed */ }
  clearSilence(live);
  if (live.reconnect) clearTimeout(live.reconnect);
  if (live.idleCheck) clearInterval(live.idleCheck);
  if (live.batch) clearTimeout(live.batch);
  live.reconnect = null;
  live.idleCheck = null;
  live.batch = null;
  live.pending.clear();
  live.reloadPending = false;
  live.reconnectNow = false;
}

/* One per server process (kept across hot reloads in development). The last
   event id stays when it closes, so reopening later catches up. */
const store = globalThis as { __flosschatJilTVLive?: Live };

/**
 * Opens the socket if it isn't open (call when an overlay that shows badges
 * connects and the JilTV cosmetics gate is on). Does nothing in tests unless
 * they installed their own deps.
 */
export function ensureJilTVLive(deps: () => JilTVLiveDeps): void {
  if (!store.__flosschatJilTVLive) {
    if (process.env.NODE_ENV === 'test') return;
    store.__flosschatJilTVLive = createLive(deps());
  }
  start(store.__flosschatJilTVLive);
}

export function jiltvLiveRunning(): boolean {
  return store.__flosschatJilTVLive?.running === true;
}

export function startJilTVLiveForTests(deps: JilTVLiveDeps): void {
  stopJilTVLiveForTests();
  store.__flosschatJilTVLive = createLive(deps);
  start(store.__flosschatJilTVLive);
}

export function stopJilTVLiveForTests(): void {
  const live = store.__flosschatJilTVLive;
  if (live) stop(live);
  delete store.__flosschatJilTVLive;
}
