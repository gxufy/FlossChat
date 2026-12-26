/*
 * A chat hub's server-sent-events route (TikTok, Rumble, Facebook, Instagram and X):
 *   GET <route>?<channel parameter>=<name>&since=<overlayStartMs>
 *
 * A thin subscriber onto the hub: its events as they come (`data: <json>`),
 * without the ones from before `since`, a keep-alive comment, and a "moving"
 * message when a deploy hands over to the other server copy.
 */
import { normalizeChatChannel } from '../channelValidation';
import type { Platform } from '../types';
import type { ApiRequest, ApiResponse } from './apiTypes';
import { onStreamsMove } from './drain';
import {
  createSharedSseAdmissionLimiter,
  SHARED_SSE_CAPACITY_RETRY_AFTER_SECONDS,
  sharedSseClientKey,
} from './sharedSseAdmission';

const KEEPALIVE_MS = 15_000;
/** What one visitor may have open at once: a hub has room for 32 channels in all. */
export const HUB_PER_CLIENT = { channels: 8, streams: 16 } as const;

export function sseSince(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function shouldSendSseEvent(data: object, since: number | null): boolean {
  if (since === null) return true;
  const timestamp = Number((data as { timestamp?: unknown }).timestamp);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return true;
  return timestamp >= since;
}

type HubSubscribe = (channel: string, send: (data: object, serialized: string) => void) => () => void;

export function createHubSseRoute(options: {
  platform: Platform;
  parameter: string;
  subscribe: HubSubscribe;
  /** Without it, only how fast one visitor opens streams is limited. */
  perClient?: { channels: number; streams: number };
}) {
  const admissionLimiter = createSharedSseAdmissionLimiter();
  /* Each visitor's open streams, by the channel they show. */
  const openStreams = new Map<string, string[]>();

  function hasRoom(client: string, channel: string): boolean {
    const own = openStreams.get(client);
    if (!own || !options.perClient) return true;
    return own.length < options.perClient.streams
      && (own.includes(channel) || new Set(own).size < options.perClient.channels);
  }

  function leave(client: string, channel: string): void {
    const own = openStreams.get(client);
    if (!own) return;
    own.splice(own.indexOf(channel), 1);
    if (!own.length) openStreams.delete(client);
  }

  async function handler(req: ApiRequest, res: ApiResponse) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method not allowed.' });
    }
    const channel = normalizeChatChannel(options.platform, req.query[options.parameter]);
    if (!channel) return res.status(400).json({ error: `invalid ${options.parameter}` });
    const since = sseSince(req.query.since);

    const client = sharedSseClientKey(req);
    const admission = admissionLimiter.consume(client);
    if (!admission.allowed) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Retry-After', String(admission.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many stream requests.' });
    }
    const shown = channel.toLowerCase();
    if (!hasRoom(client, shown)) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Retry-After', String(SHARED_SSE_CAPACITY_RETRY_AFTER_SECONDS));
      return res.status(429).json({ error: 'Too many streams open.' });
    }

    let streaming = false;
    const pending: Array<{ data: object; serialized: string }> = [];
    const send = (data: object, serialized: string) => {
      if (!shouldSendSseEvent(data, since)) return;
      if (!streaming) {
        pending.push({ data, serialized });
        return;
      }
      res.write(`data: ${serialized}\n\n`);
    };

    let unsubscribe: () => void;
    try {
      unsubscribe = options.subscribe(channel, send);
    } catch {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Retry-After', String(SHARED_SSE_CAPACITY_RETRY_AFTER_SECONDS));
      return res.status(503).json({ error: 'Stream temporarily unavailable.' });
    }
    openStreams.set(client, [...(openStreams.get(client) ?? []), shown]);

    let keepalive: ReturnType<typeof setInterval> | null = null;
    let cancelMove: (() => void) | null = null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      cancelMove?.();
      cancelMove = null;
      req.off('close', cleanup);
      req.off('aborted', cleanup);
      res.off('close', cleanup);
      res.off('error', cleanup);
      res.off('finish', cleanup);
      if (keepalive) clearInterval(keepalive);
      keepalive = null;
      unsubscribe();
      leave(client, shown);
      try {
        if (!res.writableEnded) res.end();
      } catch { /* already closed */ }
    };

    req.once('close', cleanup);
    req.once('aborted', cleanup);
    res.once('close', cleanup);
    res.once('error', cleanup);
    res.once('finish', cleanup);

    try {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      streaming = true;
      for (const event of pending) send(event.data, event.serialized);
      pending.length = 0;
      if (cleaned) return;
      keepalive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { cleanup(); }
      }, KEEPALIVE_MS);
      /* A deploy is handing over to the other server copy: tell the overlay to
         reconnect right away (it lands on the new copy) instead of waiting for
         the stream to drop and backing off. */
      cancelMove = onStreamsMove(() => {
        try { res.write('data: {"type":"moving"}\n\n'); } catch { /* closing anyway */ }
        cleanup();
      });
    } catch {
      cleanup();
    }
  }

  return { handler, resetAdmissionForTests: () => admissionLimiter.reset() };
}
