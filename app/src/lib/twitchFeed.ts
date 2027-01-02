/*
 * The feed Twitch's own site keeps its pages up to date with
 * (wss://hermes.twitch.tv), signed out. One connection listens to one topic:
 *
 *   received  {"type":"welcome","welcome":{"keepaliveSec":15}}
 *   sent      {"type":"subscribe","subscribe":{"type":"pubsub","pubsub":{"topic":"<topic>.<channel id>"}}}
 *   received  {"type":"subscribeResponse","subscribeResponse":{"result":"ok"}}
 *             {"type":"keepalive"}, {"type":"reconnect"}
 *             {"type":"notification","notification":{"pubsub":"<the topic's message, as JSON>"}}
 *
 * Twitch doesn't document it, so whatever listens must manage without it. The
 * overlay only listens. Reconnects after 1 s, doubling to 5 minutes, with jitter.
 */
export const TWITCH_FEED_URL = 'wss://hermes.twitch.tv/v1?clientId=kimne78kx3ncx6brgo4mv6wki5h1ko';
export const TWITCH_FEED_MIN_RETRY_MS = 1_000;
export const TWITCH_FEED_MAX_RETRY_MS = 5 * 60_000;
export const TWITCH_FEED_JITTER_MS = 1_000;
/** A connection silent for this long is dead: Twitch sends a keepalive every 15 s. */
export const TWITCH_FEED_SILENCE_MS = 45_000;

const MAX_FRAME_CHARS = 64 * 1024;
const CHANNEL_ID_RE = /^\d{1,20}$/;

export type TwitchFeedTopic = 'community-points-channel-v1' | 'video-playback-by-id';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One message of the feed, or null when it is no JSON object. */
export function parseTwitchFeedMessage(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string' || value.length > MAX_FRAME_CHARS) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Listens to a channel's topic, passing on each message as Twitch sent it; returns stop. */
export function startTwitchFeed(topic: TwitchFeedTopic, channelId: string, onMessage: (payload: unknown) => void): () => void {
  if (!CHANNEL_ID_RE.test(channelId)) return () => {};
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let silenceTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let stopped = false;

  function leave(): void {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = null;
    const current = socket;
    socket = null;
    try { current?.close(); } catch { /* already closed */ }
  }

  function retry(): void {
    leave();
    if (stopped || retryTimer) return;
    const wait = Math.min(TWITCH_FEED_MIN_RETRY_MS * 2 ** Math.min(failures, 9), TWITCH_FEED_MAX_RETRY_MS);
    failures += 1;
    retryTimer = setTimeout(connect, wait + Math.floor(Math.random() * TWITCH_FEED_JITTER_MS));
  }

  function heard(): void {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = setTimeout(retry, TWITCH_FEED_SILENCE_MS);
  }

  function handleFrame(current: WebSocket, frame: Record<string, unknown>): void {
    if (frame.type === 'welcome') {
      const id = Math.random().toString(36).slice(2);
      current.send(JSON.stringify({
        type: 'subscribe',
        id,
        subscribe: { id, type: 'pubsub', pubsub: { topic: `${topic}.${channelId}` } },
        timestamp: new Date().toISOString(),
      }));
    } else if (frame.type === 'subscribeResponse') {
      const answer = isRecord(frame.subscribeResponse) ? frame.subscribeResponse : {};
      if (answer.result === 'ok') failures = 0;
      else retry();
    } else if (frame.type === 'reconnect') {
      retry();
    } else if (frame.type === 'notification' && isRecord(frame.notification)) {
      onMessage(frame.notification.pubsub);
    }
  }

  function connect(): void {
    retryTimer = null;
    if (stopped) return;
    let current: WebSocket;
    try {
      current = new WebSocket(TWITCH_FEED_URL);
    } catch {
      retry();
      return;
    }
    socket = current;
    heard();
    current.onmessage = (event) => {
      if (socket !== current) return;
      heard();
      const frame = parseTwitchFeedMessage(event.data);
      if (frame) handleFrame(current, frame);
    };
    current.onerror = () => {};
    current.onclose = () => {
      if (socket === current) retry();
    };
  }

  connect();
  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    leave();
  };
}
