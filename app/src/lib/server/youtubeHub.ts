import { normalizeChatChannel } from '../channelValidation';
import { isPacedAction, youtubeDeliveryIntervalMs, youtubePlannedDeliverySpanMs } from '../youtubePacing';
import { HUB_MAX_CHANNELS, HUB_MAX_SUBSCRIBERS, HUB_MAX_SUBSCRIBERS_PER_CHANNEL, SharedSseCapacityError } from './sharedSseAdmission';
import {
  bootstrapYouTubeChat,
  discoverYouTubeLiveVideos,
  fetchYouTubeChat,
  nextYouTubeContinuation,
  youtubeLiveVideoId,
  YOUTUBE_OFFLINE_RECHECK_MS,
  YOUTUBE_SLOW_RECHECK_MS,
} from './youtubeUpstream';

type HubStatus = 'connecting' | 'connected' | 'offline' | 'error';

type YouTubeHubEvent =
  | {
      type: 'status';
      status: HubStatus;
      detail?: string;
      videoId?: string;
      channelId?: string;
      liveCount?: number;
    }
  | {
      type: 'actions';
      videoId: string;
      actions: any[];
      timestamp: number;
    };

/** A batch sent again to someone who joins later: what it says is in the text. */
type ReplayedActions = { type: 'actions'; videoId: string; timestamp: number };

type Send = (data: YouTubeHubEvent | ReplayedActions, serialized: string) => void;

type BufferedEvent = {
  data: YouTubeHubEvent;
  serialized: string;
};

/* Batches are kept as text only: parsed too, each would weigh about double. */
type RecentBatch = {
  data: ReplayedActions;
  serialized: string;
};

type ChatState = {
  videoId: string;
  abort: AbortController;
  healthy: boolean;
};

type YouTubeMetrics = {
  startedAt: number;
  discoveries: number;
  actionBatches: number;
  actions: number;
  lastActionBatchSize: number;
  maxActionBatchSize: number;
  recentActionBatchSizes: number[];
  polls: number;
  totalUpstreamRequestMs: number;
  lastUpstreamRequestMs: number;
  maxUpstreamRequestMs: number;
  providerLagSamples: number;
  totalProviderLagMs: number;
  lastProviderLagMs: number;
  maxProviderLagMs: number;
  continuationDelaySamples: number;
  totalContinuationDelayMs: number;
  lastContinuationDelayMs: number;
  lastDeliveryGapMs: number;
  lastDeliverySpanMs: number;
  maxDeliverySpanMs: number;
  upstreamReconnects: number;
  upstreamErrors: number;
  subscriberDeliveries: number;
};

function createMetrics(): YouTubeMetrics {
  return {
    startedAt: Date.now(),
    discoveries: 0,
    actionBatches: 0,
    actions: 0,
    lastActionBatchSize: 0,
    maxActionBatchSize: 0,
    recentActionBatchSizes: [],
    polls: 0,
    totalUpstreamRequestMs: 0,
    lastUpstreamRequestMs: 0,
    maxUpstreamRequestMs: 0,
    providerLagSamples: 0,
    totalProviderLagMs: 0,
    lastProviderLagMs: 0,
    maxProviderLagMs: 0,
    continuationDelaySamples: 0,
    totalContinuationDelayMs: 0,
    lastContinuationDelayMs: 0,
    lastDeliveryGapMs: 0,
    lastDeliverySpanMs: 0,
    maxDeliverySpanMs: 0,
    upstreamReconnects: 0,
    upstreamErrors: 0,
    subscriberDeliveries: 0,
  };
}

type ChannelState = {
  channel: string;
  subs: Set<Send>;
  recent: RecentBatch[];
  recentLength: number;
  status: BufferedEvent | null;
  chats: Map<string, ChatState>;
  featuredVideoId: string | null;
  channelId?: string;
  /** When it was opened, or its last stream ended. */
  quietSince: number;
  discoveryTimer: ReturnType<typeof setTimeout> | null;
  discoveryAbort: AbortController | null;
  quickLookTimer: ReturnType<typeof setTimeout> | null;
  /** The video the last quick look led to, once a full look has been asked for it. */
  quickLookVideoId: string | null;
  lingerTimer: ReturnType<typeof setTimeout> | null;
  metrics: YouTubeMetrics;
  closed: boolean;
};

const channels = new Map<string, ChannelState>();
export const YOUTUBE_HUB_LINGER_MS = 30_000;
export const YOUTUBE_HUB_MAX_CHANNELS = HUB_MAX_CHANNELS;
export const YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL = HUB_MAX_SUBSCRIBERS_PER_CHANNEL;
export const YOUTUBE_HUB_MAX_SUBSCRIBERS = HUB_MAX_SUBSCRIBERS;
export const YOUTUBE_HUB_RECENT_MAX = 100;
/** The most text kept for one chat, whatever its batches weigh (about 170 messages). */
export const YOUTUBE_HUB_RECENT_MAX_LENGTH = 256 * 1024;
/** Channels looked up at the same time: a deploy opens every one of them together. */
export const YOUTUBE_HUB_MAX_LOOKUPS = 16;
/** A channel is looked at every minute for this long after it opens or its stream ends. */
export const YOUTUBE_FRESH_MS = 15 * 60_000;
/** Between the full looks, a small question whether the channel leads to another
 * stream by now: a chat is read within this long of its stream starting. */
export const YOUTUBE_QUICK_LOOK_MS = 15_000;
/** Until the next one when YouTube doesn't answer it. */
export const YOUTUBE_QUICK_LOOK_FAILED_MS = 2 * 60_000;
const CHAT_RETRY_START_MS = 5_000;
const CHAT_RETRY_MAX_MS = 60_000;
const RECENT_BATCH_SIZE_MAX = 20;

const metrics = createMetrics();
let lookups: { running: number; waiting: ChannelState[] } = { running: 0, waiting: [] };

function subscriberCount(): number {
  let subscribers = 0;
  for (const ch of channels.values()) subscribers += ch.subs.size;
  return subscribers;
}

function roundedAverage(total: number, count: number): number {
  return count > 0 ? Math.round((total / count) * 10) / 10 : 0;
}

function actionTimestampMs(action: any): number | null {
  const item = action?.addChatItemAction?.item;
  if (!item || typeof item !== 'object') return null;
  for (const renderer of Object.values(item) as any[]) {
    const raw = Number(
      renderer?.timestampUsec
      ?? renderer?.header?.liveChatSponsorshipsHeaderRenderer?.timestampUsec,
    );
    if (Number.isFinite(raw) && raw > 0) return Math.floor(raw / 1000);
  }
  return null;
}

function recordActionBatch(target: YouTubeMetrics, actions: any[], receivedAt: number): void {
  target.actionBatches += 1;
  target.actions += actions.length;
  target.lastActionBatchSize = actions.length;
  target.maxActionBatchSize = Math.max(target.maxActionBatchSize, actions.length);
  target.recentActionBatchSizes.push(actions.length);
  while (target.recentActionBatchSizes.length > RECENT_BATCH_SIZE_MAX) {
    target.recentActionBatchSizes.shift();
  }

  const paced = actions.filter(isPacedAction).length;
  target.lastDeliveryGapMs = youtubeDeliveryIntervalMs(paced);
  target.lastDeliverySpanMs = youtubePlannedDeliverySpanMs(paced);
  target.maxDeliverySpanMs = Math.max(target.maxDeliverySpanMs, target.lastDeliverySpanMs);

  let batchLagTotal = 0;
  let batchLagSamples = 0;
  let batchLagMax = 0;
  for (const action of actions) {
    const timestampMs = actionTimestampMs(action);
    if (timestampMs == null || timestampMs > receivedAt) continue;
    const lag = receivedAt - timestampMs;
    batchLagTotal += lag;
    batchLagSamples += 1;
    batchLagMax = Math.max(batchLagMax, lag);
  }
  if (batchLagSamples > 0) {
    target.providerLagSamples += batchLagSamples;
    target.totalProviderLagMs += batchLagTotal;
    target.lastProviderLagMs = roundedAverage(batchLagTotal, batchLagSamples);
    target.maxProviderLagMs = Math.max(target.maxProviderLagMs, batchLagMax);
  }
}

function serialize(data: YouTubeHubEvent): string | null {
  try { return JSON.stringify(data); }
  catch { return null; }
}

function keepRecent(ch: ChannelState, batch: RecentBatch): void {
  ch.recent.push(batch);
  ch.recentLength += batch.serialized.length;
  while (ch.recent.length > 1
    && (ch.recent.length > YOUTUBE_HUB_RECENT_MAX || ch.recentLength > YOUTUBE_HUB_RECENT_MAX_LENGTH)) {
    ch.recentLength -= ch.recent.shift()!.serialized.length;
  }
}

function sendActions(ch: ChannelState, data: Extract<YouTubeHubEvent, { type: 'actions' }>): void {
  const serialized = serialize(data);
  if (!serialized) return;
  keepRecent(ch, { data: { type: 'actions', videoId: data.videoId, timestamp: data.timestamp }, serialized });
  for (const send of ch.subs) {
    try {
      send(data, serialized);
      metrics.subscriberDeliveries += 1;
      ch.metrics.subscriberDeliveries += 1;
    } catch {
      // The route removes dead subscribers when the request closes.
    }
  }
}

function setStatus(ch: ChannelState, data: Omit<Extract<YouTubeHubEvent, { type: 'status' }>, 'type'>): void {
  const event: YouTubeHubEvent = { type: 'status', ...data };
  const serialized = serialize(event);
  if (!serialized) return;
  ch.status = { data: event, serialized };
  for (const send of ch.subs) {
    try {
      send(event, serialized);
      metrics.subscriberDeliveries += 1;
      ch.metrics.subscriberDeliveries += 1;
    } catch {
      // Request-close cleanup owns subscriber removal.
    }
  }
}

function healthyChatCount(ch: ChannelState): number {
  let count = 0;
  for (const chat of ch.chats.values()) if (chat.healthy) count += 1;
  return count;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function chatDetail(ch: ChannelState): string {
  return `Connected to @${ch.channel}${ch.chats.size > 1 ? ' (+ live Short)' : ''}`;
}

/**
 * How long to wait before asking a chat for more when nobody has written for
 * `quietMs`. YouTube itself asks for ten seconds; a chat with people in it is
 * asked every second, so they show at once.
 */
export function youtubeQuietWaitMs(quietMs: number): number {
  if (quietMs < 30_000) return 0;
  return quietMs < 5 * 60_000 ? 2_000 : 4_000;
}

async function runChat(ch: ChannelState, state: ChatState): Promise<void> {
  let retry = CHAT_RETRY_START_MS;
  let connectedOnce = false;
  try {
    while (!ch.closed && !state.abort.signal.aborted) {
      try {
        const boot = await bootstrapYouTubeChat(state.videoId, state.abort.signal, ch.channelId);
        if (!boot) return;
        state.healthy = true;
        retry = CHAT_RETRY_START_MS;
        setStatus(ch, {
          status: 'connected',
          detail: chatDetail(ch),
          videoId: state.videoId,
          ...(boot.channelId ? { channelId: boot.channelId } : {}),
          liveCount: Math.max(healthyChatCount(ch), 1),
        });
        connectedOnce = true;

        let lastWrittenAt = Date.now();
        let continuation: string | null = boot.continuation;
        while (continuation && !ch.closed && !state.abort.signal.aborted) {
          const pollStartedAt = Date.now();
          const data = await fetchYouTubeChat(
            boot.apiKey,
            boot.clientVersion,
            continuation,
            state.abort.signal,
          );
          const receivedAt = Date.now();
          const upstreamRequestMs = Math.max(0, receivedAt - pollStartedAt);
          metrics.polls += 1;
          metrics.totalUpstreamRequestMs += upstreamRequestMs;
          metrics.lastUpstreamRequestMs = upstreamRequestMs;
          metrics.maxUpstreamRequestMs = Math.max(metrics.maxUpstreamRequestMs, upstreamRequestMs);
          ch.metrics.polls += 1;
          ch.metrics.totalUpstreamRequestMs += upstreamRequestMs;
          ch.metrics.lastUpstreamRequestMs = upstreamRequestMs;
          ch.metrics.maxUpstreamRequestMs = Math.max(ch.metrics.maxUpstreamRequestMs, upstreamRequestMs);
          const live = data?.continuationContents?.liveChatContinuation;
          if (!live) return;
          const actions = Array.isArray(live.actions) ? live.actions : [];
          if (actions.length) {
            recordActionBatch(metrics, actions, receivedAt);
            recordActionBatch(ch.metrics, actions, receivedAt);
            if (actions.some(isPacedAction)) lastWrittenAt = receivedAt;
            sendActions(ch, {
              type: 'actions',
              videoId: state.videoId,
              actions,
              timestamp: receivedAt,
            });
          }
          const next = nextYouTubeContinuation(live);
          continuation = next.continuation;
          if (continuation) {
            metrics.continuationDelaySamples += 1;
            metrics.totalContinuationDelayMs += next.timeoutMs;
            metrics.lastContinuationDelayMs = next.timeoutMs;
            ch.metrics.continuationDelaySamples += 1;
            ch.metrics.totalContinuationDelayMs += next.timeoutMs;
            ch.metrics.lastContinuationDelayMs = next.timeoutMs;
            const quietWait = youtubeQuietWaitMs(receivedAt - lastWrittenAt);
            await sleep(Math.max(next.timeoutMs, quietWait), state.abort.signal);
          }
        }
        return;
      } catch (error) {
        if (isAbort(error) || ch.closed) return;
        state.healthy = false;
        metrics.upstreamErrors += 1;
        ch.metrics.upstreamErrors += 1;
        if (connectedOnce) {
          metrics.upstreamReconnects += 1;
          ch.metrics.upstreamReconnects += 1;
        }
        if (healthyChatCount(ch) === 0) {
          setStatus(ch, {
            status: 'error',
            detail: `YouTube chat reconnecting in ${Math.round(retry / 1000)}s`,
          });
        }
        await sleep(retry, state.abort.signal);
        retry = Math.min(retry * 2, CHAT_RETRY_MAX_MS);
      }
    }
  } finally {
    const current = ch.chats.get(state.videoId);
    if (current === state) ch.chats.delete(state.videoId);
    if (!ch.closed) {
      if (ch.chats.size === 0) {
        ch.quietSince = Date.now();
        /* Back under the same address, it is worth a full look again. */
        if (connectedOnce) ch.quickLookVideoId = null;
        setStatus(ch, { status: 'offline', detail: 'Live chat ended — rechecking' });
      }
      /* A stream that dropped is often back under a new address in a moment. */
      scheduleDiscovery(ch);
    }
  }
}

function startChat(ch: ChannelState, videoId: string): void {
  if (ch.closed || ch.chats.has(videoId)) return;
  const state: ChatState = { videoId, abort: new AbortController(), healthy: false };
  ch.chats.set(videoId, state);
  void runChat(ch, state);
}

/** Every minute while a stream is likely to start, then every other minute. */
function recheckMs(ch: ChannelState): number {
  return ch.chats.size === 0 && Date.now() - ch.quietSince < YOUTUBE_FRESH_MS
    ? YOUTUBE_OFFLINE_RECHECK_MS
    : YOUTUBE_SLOW_RECHECK_MS;
}

function scheduleDiscovery(ch: ChannelState, delay = YOUTUBE_OFFLINE_RECHECK_MS): void {
  if (ch.closed) return;
  if (ch.discoveryTimer) clearTimeout(ch.discoveryTimer);
  ch.discoveryTimer = setTimeout(() => {
    ch.discoveryTimer = null;
    lookUp(ch);
  }, delay);
}

/* Each at its own moment, however many channels were opened together. */
function scheduleQuickLook(ch: ChannelState, within = YOUTUBE_QUICK_LOOK_MS): void {
  if (ch.closed) return;
  ch.quickLookTimer = setTimeout(() => void quickLook(ch), within * (0.5 + Math.random() / 2));
}

async function quickLook(ch: ChannelState): Promise<void> {
  try {
    const videoId = await youtubeLiveVideoId(ch.channel);
    if (videoId !== ch.quickLookVideoId) {
      ch.quickLookVideoId = videoId;
      if (videoId && !ch.closed && !ch.chats.has(videoId)) lookUp(ch);
    }
    scheduleQuickLook(ch);
  } catch {
    scheduleQuickLook(ch, YOUTUBE_QUICK_LOOK_FAILED_MS);
  }
}

/** Look a channel up as soon as fewer than YOUTUBE_HUB_MAX_LOOKUPS others are. */
function lookUp(ch: ChannelState): void {
  const line = lookups;
  if (line.running >= YOUTUBE_HUB_MAX_LOOKUPS) {
    line.waiting.push(ch);
    return;
  }
  line.running += 1;
  void discover(ch).finally(() => {
    line.running -= 1;
    const next = line.waiting.shift();
    if (next) lookUp(next);
  });
}

async function discover(ch: ChannelState): Promise<void> {
  if (ch.closed) return;
  ch.discoveryAbort?.abort();
  const controller = new AbortController();
  ch.discoveryAbort = controller;
  metrics.discoveries += 1;
  ch.metrics.discoveries += 1;
  if (ch.chats.size === 0) setStatus(ch, { status: 'connecting', detail: `Looking up @${ch.channel}…` });

  try {
    const result = await discoverYouTubeLiveVideos(ch.channel, controller.signal);
    if (ch.closed || controller.signal.aborted) return;
    ch.featuredVideoId = result.featuredVideoId;
    ch.channelId = result.channelId ?? ch.channelId;
    for (const videoId of result.videoIds) startChat(ch, videoId);
    if (!result.videoIds.length && ch.chats.size === 0) {
      setStatus(ch, {
        status: 'offline',
        detail: 'Not live right now',
      });
    }
    scheduleDiscovery(ch, recheckMs(ch));
  } catch (error) {
    if (isAbort(error) || ch.closed) return;
    metrics.upstreamErrors += 1;
    ch.metrics.upstreamErrors += 1;
    if (ch.chats.size === 0) {
      setStatus(ch, { status: 'error', detail: 'YouTube lookup failed — retrying' });
    }
    scheduleDiscovery(ch, CHAT_RETRY_START_MS);
  } finally {
    if (ch.discoveryAbort === controller) ch.discoveryAbort = null;
  }
}

function destroyChannel(channel: string, expected?: ChannelState): void {
  const ch = channels.get(channel);
  if (!ch || (expected && ch !== expected)) return;
  ch.closed = true;
  if (ch.discoveryTimer) clearTimeout(ch.discoveryTimer);
  if (ch.lingerTimer) clearTimeout(ch.lingerTimer);
  if (ch.quickLookTimer) clearTimeout(ch.quickLookTimer);
  ch.discoveryTimer = null;
  ch.quickLookTimer = null;
  ch.lingerTimer = null;
  ch.discoveryAbort?.abort();
  ch.discoveryAbort = null;
  for (const chat of ch.chats.values()) chat.abort.abort();
  ch.chats.clear();
  channels.delete(channel);
  ch.subs.clear();
}

function createChannel(channel: string): ChannelState {
  return {
    channel,
    subs: new Set(),
    recent: [],
    recentLength: 0,
    status: null,
    chats: new Map(),
    featuredVideoId: null,
    quietSince: Date.now(),
    discoveryTimer: null,
    discoveryAbort: null,
    quickLookTimer: null,
    quickLookVideoId: null,
    lingerTimer: null,
    metrics: createMetrics(),
    closed: false,
  };
}

export function subscribeYouTube(rawChannel: string, send: Send): () => void {
  const channel = normalizeChatChannel('youtube', rawChannel);
  if (!channel) throw new Error('invalid YouTube channel');
  const key = channel.toLowerCase();
  let ch = channels.get(key);
  if (!ch && channels.size >= YOUTUBE_HUB_MAX_CHANNELS) {
    throw new SharedSseCapacityError('channels');
  }
  const duplicateSubscriber = ch?.subs.has(send) ?? false;
  if (!duplicateSubscriber && subscriberCount() >= YOUTUBE_HUB_MAX_SUBSCRIBERS) {
    throw new SharedSseCapacityError('provider-subscribers');
  }
  if (
    ch
    && !duplicateSubscriber
    && ch.subs.size >= YOUTUBE_HUB_MAX_SUBSCRIBERS_PER_CHANNEL
  ) {
    throw new SharedSseCapacityError('channel-subscribers');
  }

  let created = false;
  if (!ch) {
    ch = createChannel(channel);
    channels.set(key, ch);
    created = true;
  } else if (ch.lingerTimer) {
    clearTimeout(ch.lingerTimer);
    ch.lingerTimer = null;
  }

  if (!duplicateSubscriber) ch.subs.add(send);
  if (ch.status) {
    try { send(ch.status.data, ch.status.serialized); } catch { /* noop */ }
  } else {
    const status: YouTubeHubEvent = { type: 'status', status: 'connecting' };
    const serialized = JSON.stringify(status);
    try { send(status, serialized); } catch { /* noop */ }
  }
  for (const event of ch.recent) {
    try { send(event.data, event.serialized); } catch { break; }
  }
  if (created) {
    lookUp(ch);
    scheduleQuickLook(ch);
  }

  let active = !duplicateSubscriber;
  return () => {
    if (!active) return;
    active = false;
    const current = channels.get(key);
    if (!current || current !== ch || !current.subs.delete(send)) return;
    if (current.subs.size === 0 && !current.lingerTimer) {
      current.lingerTimer = setTimeout(
        () => destroyChannel(key, current),
        YOUTUBE_HUB_LINGER_MS,
      );
    }
  };
}

function metricsSnapshot(target: YouTubeMetrics) {
  return {
    uptimeMs: Math.max(0, Date.now() - target.startedAt),
    discoveries: target.discoveries,
    actionBatches: target.actionBatches,
    actions: target.actions,
    averageActionBatchSize: roundedAverage(target.actions, target.actionBatches),
    lastActionBatchSize: target.lastActionBatchSize,
    maxActionBatchSize: target.maxActionBatchSize,
    recentActionBatchSizes: [...target.recentActionBatchSizes],
    polls: target.polls,
    averageUpstreamRequestMs: roundedAverage(target.totalUpstreamRequestMs, target.polls),
    lastUpstreamRequestMs: target.lastUpstreamRequestMs,
    maxUpstreamRequestMs: target.maxUpstreamRequestMs,
    providerLagSamples: target.providerLagSamples,
    averageProviderLagMs: roundedAverage(target.totalProviderLagMs, target.providerLagSamples),
    lastProviderLagMs: target.lastProviderLagMs,
    maxProviderLagMs: target.maxProviderLagMs,
    averageContinuationDelayMs: roundedAverage(
      target.totalContinuationDelayMs,
      target.continuationDelaySamples,
    ),
    lastContinuationDelayMs: target.lastContinuationDelayMs,
    lastDeliveryGapMs: target.lastDeliveryGapMs,
    lastDeliverySpanMs: target.lastDeliverySpanMs,
    maxDeliverySpanMs: target.maxDeliverySpanMs,
    upstreamReconnects: target.upstreamReconnects,
    upstreamErrors: target.upstreamErrors,
    subscriberDeliveries: target.subscriberDeliveries,
  };
}

/** The YouTube chats this copy is serving, and how many streams each has. */
export function youtubeHubChannels(): Array<{ channel: string; subscribers: number }> {
  return [...channels.values()]
    .filter((ch) => !ch.closed && ch.subs.size > 0)
    .map((ch) => ({ channel: ch.channel, subscribers: ch.subs.size }));
}

export function youtubeHubAggregateStats() {
  let subscribers = 0;
  let liveChats = 0;
  let lingeringChannels = 0;
  let bufferedEvents = 0;
  for (const ch of channels.values()) {
    subscribers += ch.subs.size;
    liveChats += ch.chats.size;
    bufferedEvents += ch.recent.length;
    if (ch.lingerTimer) lingeringChannels += 1;
  }
  return {
  activeChannels: channels.size,
  subscribers,
  liveChats,
  lingeringChannels,
  bufferedEvents,
  ...metricsSnapshot(metrics),
};
}

export function youtubeHubChannelStats(rawChannel: string) {
  const channel = normalizeChatChannel('youtube', rawChannel);
  if (!channel) return null;
  const ch = channels.get(channel.toLowerCase());
  if (!ch) return { channel, active: false };
  return {
    channel: ch.channel,
    active: true,
    subscribers: ch.subs.size,
    liveChats: ch.chats.size,
    healthyLiveChats: healthyChatCount(ch),
    bufferedEvents: ch.recent.length,
    lingering: Boolean(ch.lingerTimer),
    ...metricsSnapshot(ch.metrics),
  };
}

/** Test-only reset; production callers never need to enumerate channel keys. */
export function resetYouTubeHubForTests(): void {
  for (const key of [...channels.keys()]) destroyChannel(key);
  lookups = { running: 0, waiting: [] };
  Object.assign(metrics, createMetrics());
}
