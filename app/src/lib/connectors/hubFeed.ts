/*
 * Connector over a chat hub's own event stream (TikTok, Rumble, Facebook,
 * Instagram and X): the platform is read on the server, once per channel
 * (lib/tiktokHub, lib/server/*Hub), and overlays subscribe to that shared feed.
 */
import type { Connector, ConnectorCallbacks, Platform, UnifiedMessage } from '../types';
import { isMessageFromCurrentOverlaySession } from '../startupMessageBaseline';
import { EVENT_SOURCE_CONNECTING, openOverlayEventSource, type OverlayEventSource } from '../overlayEventStream';

const SEEN_MAX = 512;
const RECONNECT_START_MS = 5_000;
const RECONNECT_MAX_MS = 120_000;
/* After a planned handover, reconnect within about a second (spread out so
   every overlay does not arrive at the same instant). */
const MOVING_RECONNECT_MIN_MS = 250;
const MOVING_RECONNECT_SPREAD_MS = 1_000;
function movingReconnectDelay(): number {
  return MOVING_RECONNECT_MIN_MS + Math.floor(Math.random() * MOVING_RECONNECT_SPREAD_MS);
}

export interface HubFeedOptions extends ConnectorCallbacks {
  /** The stream's path and what it is asked for, without `since`. */
  path: string;
  query: Record<string, string>;
  /** The id of the account this is, for a feed that says so once connected. */
  onAccount?(accountId: string): void;
  /** A feed event as a message, or null when it isn't one. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  toMessage(event: any): UnifiedMessage | null;
}

/** A hub's plain chat message: who said it, and the words. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function hubChatMessage(platform: Platform, d: any): UnifiedMessage | null {
  if (d?.type !== 'chat') return null;
  const username = String(d.username ?? '');
  return {
    platform,
    id: String(d.id ?? ''),
    senderId: String(d.senderId ?? '') || username.toLowerCase(),
    username,
    color: '',
    badges: [],
    text: String(d.text ?? ''),
    emotes: [],
    timestamp: Number(d.timestamp) || Date.now(),
    kind: 'chat',
  };
}

export function createHubFeedConnector(opts: HubFeedOptions): Connector {
  let es: OverlayEventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let reconnectDelay = RECONNECT_START_MS;
  const startedAt = Date.now();
  const seen = new Set<string>();
  const seenOrder: string[] = [];

  function remember(id: unknown): boolean {
    if (id === null || id === undefined || id === '') return true;
    const key = String(id);
    if (seen.has(key)) return false;
    seen.add(key);
    seenOrder.push(key);
    while (seenOrder.length > SEEN_MAX) {
      const oldest = seenOrder.shift();
      if (oldest !== undefined) seen.delete(oldest);
    }
    return true;
  }

  function reconnectAfter(wait: number): void {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, wait);
  }

  function connect() {
    if (stopped) return;
    opts.onStatus('connecting');
    const query = new URLSearchParams({ ...opts.query, since: String(startedAt) });
    es = openOverlayEventSource(`${opts.path}?${query.toString()}`);
    es.onmessage = (e) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let d: any;
      try { d = JSON.parse(e.data); } catch { return; }
      switch (d.type) {
        case 'moving':
          /* The server is handing over to its other copy (a deploy):
             reconnect almost at once, without backing off. */
          es?.close();
          es = null;
          reconnectDelay = RECONNECT_START_MS;
          reconnectAfter(movingReconnectDelay());
          return;
        case 'status':
          if (d.status === 'connected') reconnectDelay = RECONNECT_START_MS;
          opts.onStatus(d.status, d.detail);
          if (typeof d.account === 'string' && d.account) opts.onAccount?.(d.account);
          return;
        case 'delete':
          opts.onDelete(d.senderId ? { senderId: d.senderId } : { id: d.id });
          return;
      }
      const message = opts.toMessage(d);
      if (!message || !remember(d.id)) return;
      /* The SSE endpoint already filters startup replay by `since`, but retain the
       * browser-side cutoff as a defense against stale proxies or older servers. */
      if (!isMessageFromCurrentOverlaySession(message.timestamp, startedAt)) return;
      opts.onMessage(message);
    };
    es.onerror = () => {
      /* On the page's shared stream, a dropped connection comes back by
         itself (CONNECTING) and picks up from its last event; a refused or
         closed stream, or one on its own connection, waits out the backoff
         here. */
      if (es?.readyState === EVENT_SOURCE_CONNECTING && es.sharedReconnect) {
        opts.onStatus('connecting');
        return;
      }
      es?.close();
      es = null;
      if (stopped || reconnectTimer) return;
      const wait = reconnectDelay;
      reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
      reconnectAfter(wait);
    };
  }

  return {
    start() { connect(); },
    stop() {
      stopped = true;
      es?.close();
      es = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
    },
  };
}
