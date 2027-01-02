/*
 * The chat overlay's engine (web/src/lib/overlay/chat/MultichatOverlay.svelte):
 * connectors for Kick, Twitch, YouTube, TikTok and Rumble;
 * 7TV/BTTV/FFZ emotes and 7TV cosmetics (with live 7TV events); the message
 * model; the presentation clock (with the moderation and cosmetics holds);
 * fades; moderator deletes; restore on reload; the Hype Train row; !flosschat
 * commands, floats and speech; usage reporting and the owner's refresh
 * commands.
 *
 * A page starts it with the URL query and a host that receives what to draw;
 * it returns the stop function (null when the query names no channel or does
 * not parse). It needs a browser: it uses window, document and EventSource.
 */
import {
  hasConfiguredMultichatChannel,
  MULTICHAT_MAX_MESSAGE_LINES,
  multichatKickChannel,
  multichatPlatformCount,
  safeParseMultichatConfig,
  type MultichatConfig,
} from './multichatConfig';
import {
  getSevenTVGlobalEmotes,
  getSevenTVChannelEmotes,
  loadSevenTVChannelEmotes,
  type KickChannel,
  type SevenTVEmote,
  type SevenTVBadge,
  type SevenTVPaint,
  type Entitlements,
  type ParsedMessage,
  type SevenTVChannelAnswer,
} from './kick';
import type { Connector, ConnectorCallbacks, Platform, UnifiedMessage } from './types';
import { createKickConnector } from './connectors/kick';
import { createTwitchConnector } from './connectors/twitch';
import { createYouTubeConnector } from './connectors/youtube';
import { createTikTokConnector } from './connectors/tiktok';
import { createRumbleConnector } from './connectors/rumble';
import { createFacebookConnector } from './connectors/facebook';
import { createInstagramConnector } from './connectors/instagram';
import { createXConnector } from './connectors/x';
/* The one UnifiedMessage → ParsedMessage conversion, and the one display filter,
   shared with the generator preview so both apply the parse-time settings and the
   blacklists identically. */
import { buildMessageFilter, buildParsedMessage, streamerMentionColor } from './multichatMessageModel';
import { fetchTwitchChannelProfile } from './twitchProfileClient';
import type { MentionPaint } from './renderCore';
import { subscribeRuntimeEventVisibility } from './multichatEventRuntime';
import { clearTwitchEmoteResourceCache, loadTwitchEmotes } from './twitchEmotes';
import { applyBttvEmoteChange, createBttvChanges, sameBttvEmotes, startBttvLive } from './bttvLive';
import { anyEmoteService, emoteServices, emotesOfServices } from './emoteServices';
import { createLinkedLooks, type LinkedLook } from './linkedLooks';
import { JILTV_COSMETICS_ENABLED, applyJilTVLiveUpdate } from './jiltvCosmetics';
import { buildSevenTVEventUrl } from './sevenTVEventUrl';
import { routeSevenTVDispatch } from './sevenTVEventRouting';
import { SevenTVPersonalEmoteStore } from './sevenTVPersonalEmotes';
import { isSevenTVPlatform, type SevenTVPlatform } from './sevenTVPlatforms';
import { clearSevenTVEmoteSetCache } from './sevenTVEmoteSetCache';
import { createStreamerEmotes } from './streamerEmotes';
import { createCosmeticsFetcher } from './cosmetics';
import { createSevenTVBadgeFromEvent, parseSevenTVPaint } from './cosmeticMetadata';
import { createMessageFadeScheduler, MOD_DELETE_COLLAPSE_MS } from './messageFadeScheduler';
import {
  startTwitchHypeTrainPoller,
  type TwitchHypeTrainEvent,
  type TwitchHypeTrainPoller,
} from './twitchHypeTrainPoller';
import {
  RELOAD_STAMP_KEY,
  createMultichatCommandRunner,
} from './multichatCommandRuntime';
import { publishCounterBackgroundControl } from './multichatControlBus';
import type { ImageWarmer } from './imageWarmer';
import {
  BURST_PRESENT_INTERVAL_MS,
  IMAGE_HOLD_MAX_MS,
  MOD_REMOVAL_HOLD_MS,
  drainBurstPresentationQueue,
  startBurstPresentationTicker,
  takeReadyPresentationPrefix,
} from './chatBurstPresentation';
import {
  loadRestoredMultichatMessages,
  multichatMessageStorageKey,
  multichatSessionStorage,
  saveRestoredMultichatMessages,
} from './multichatMessagePersistence';
import { createOverlayUsageReporter } from './overlayUsage';
import { startOverlayRefreshWatcher, type OverlayChannel } from './overlayRefreshWatcher';
import { multichatBadgeSlotSizePx } from './limerinoBadges';
import { applyFlossChatLiveUpdate, applyLimerinoLiveUpdate } from './communityBadges';
import { readStoredEmotes, storeEmotes, type StoredEmotePlatform } from './emoteListStore';
import {
  STARTUP_LOADER_FADE_MS,
  STARTUP_LOADER_MAX_MS,
  STARTUP_LOADER_MIN_MS,
  type StartupLoaderPhase,
} from './startupLoader';
import { BoundedMap, BoundedSet, CHATTER_MEMORY_LIMIT, MENTION_MEMORY_LIMIT } from './boundedCollections';
import { startOverlayStreamMux } from './overlayEventStream';
import { hypeTrainUpdate } from './render/hypeTrainCard';
import { createBttvWornPaints } from './bttvPaints';
import { createPaintChoices, type PaintSource } from './paintChoice';

/* Longest a smooth-mode update waits for an animation frame before it is
   drawn anyway (OBS may not give a hidden source frames). */
const FRAME_FLUSH_FALLBACK_MS = 250;

const RESTORE_WRITE_DELAY_MS = 100;

/** The URL query as a page has it (parsed search params; a repeated key is a list). */
export type MultichatQuery = Readonly<Record<string, string | string[] | undefined>>;

/** What the runtime tells the page to draw. */
export interface MultichatRuntimeHost {
  /** The parsed settings, once, before anything else. */
  onConfig(config: MultichatConfig): void;
  /** The startup card's phase. */
  onLoaderPhase(phase: StartupLoaderPhase): void;
  /** The rows on screen now, oldest first (a new array each time). */
  onMessages(messages: ParsedMessage[]): void;
  /** The rows fading out now (a new set each time). */
  onFadingIds(ids: Set<string>): void;
  /** Whether Shared Chat partner rows are shown (changed by sharedon/sharedoff). */
  onSharedChat(enabled: boolean): void;
  /** A connection error to show instead of chat (null clears it). */
  onError(message: string | null): void;
  /**
   * Loads each row's images before it is drawn (imageWarmer.ts). Without one,
   * rows are drawn as soon as they are due and their images fill in.
   */
  imageWarmer?: ImageWarmer;
}

/** Live 7TV state the message model reads; mutable, so later arrivals apply on the next rebuild. */
type RuntimeState = {
  emotes: Record<Platform, SevenTVEmote[]>;
  badges: SevenTVBadge[];
  paints: SevenTVPaint[];
  entitlements: Entitlements;
  /** Chatters' personal 7TV emotes, keyed `${platform}:${senderId}`. */
  personalEmotes: Record<string, SevenTVEmote[]>;
  /** BTTV Pro chatters' personal emotes, keyed `twitch:${senderId}`. */
  bttvPersonalEmotes: Record<string, SevenTVEmote[]>;
  /** The name effect BTTV Pro chatters wear, keyed `twitch:${senderId}`. */
  bttvPaints: ReadonlyMap<string, string>;
  /** What chatters outside Twitch wear by their linked accounts (lib/linkedLooks). */
  linkedLooks: ReadonlyMap<string, LinkedLook>;
  /** Which paint chatters wearing both asked for (paintChoice.ts). */
  paintSources: ReadonlyMap<string, PaintSource>;
  messages: ParsedMessage[];
  channel: KickChannel | null;
  config: MultichatConfig | null;
};

/** Starts the overlay for this query; returns its stop function, or null if there is nothing to show. */
/** The live Hype Train card (one row in the chat; see upsertHypeTrainEvent). */
function isHypeTrainRow(message: { category?: string }): boolean {
  return message.category === 'hypetrain';
}

export function startMultichatRuntime(query: MultichatQuery, host: MultichatRuntimeHost): (() => void) | null {
  const state: RuntimeState = {
    emotes: { kick: [], twitch: [], youtube: [], tiktok: [], rumble: [], facebook: [], instagram: [], x: [] },
    badges: [],
    paints: [],
    entitlements: {},
    personalEmotes: {},
    bttvPersonalEmotes: {},
    bttvPaints: new Map(),
    linkedLooks: new Map(),
    paintSources: new Map(),
    messages: [],
    channel: null,
    config: null,
  };
  /** Rows already handed to the page, and rows waiting for the presentation clock. */
  const queues: { presented: ParsedMessage[]; pending: ParsedMessage[] } = { presented: [], pending: [] };

  const parsed = safeParseMultichatConfig(query);
  if (!parsed.success) return null;
  const cfg = {
    ...parsed.data,
    // Smooth handling is the normal runtime path. Existing/generated URLs do
    // not need a flag; smoothScroll=0/false is the explicit legacy fallback.
    smoothScroll: query.smoothScroll === undefined
      ? true
      : parsed.data.smoothScroll,
  };
  const kickChannel = multichatKickChannel(cfg);
  const platformCount = multichatPlatformCount(cfg);
  if (!hasConfiguredMultichatChannel(cfg)) return null;

  host.onConfig(cfg);
  host.onSharedChat(cfg.sharedChatEnabled);
  host.onError(null);
  state.config = cfg;
  host.onLoaderPhase('visible');

  const loaderStartedAt = Date.now();
  let loaderDismissRequested = false;
  let loaderMinimumTimer: ReturnType<typeof setTimeout> | null = null;
  let loaderFadeTimer: ReturnType<typeof setTimeout> | null = null;
  let loaderMaximumTimer: ReturnType<typeof setTimeout> | null = null;

  /** With one platform, its error takes the chat's place, until that platform answers again. */
  function showOnlyPlatformError(status: string, message: string): void {
    if (platformCount !== 1) return;
    if (status === 'error') host.onError(message);
    else if (status !== 'connecting') host.onError(null);
  }

  function beginLoaderFade() {
    if (loaderDismissRequested) return;
    loaderDismissRequested = true;
    host.onLoaderPhase('fading');
    loaderFadeTimer = setTimeout(() => host.onLoaderPhase('hidden'), STARTUP_LOADER_FADE_MS);
  }

  function dismissLoaderWhenEligible() {
    if (loaderDismissRequested || loaderMinimumTimer) return;
    const remaining = STARTUP_LOADER_MIN_MS - (Date.now() - loaderStartedAt);
    if (remaining <= 0) {
      beginLoaderFade();
      return;
    }
    loaderMinimumTimer = setTimeout(() => {
      loaderMinimumTimer = null;
      beginLoaderFade();
    }, remaining);
  }

  loaderMaximumTimer = setTimeout(beginLoaderFade, STARTUP_LOADER_MAX_MS);

  const s = state;
  /* Twitch is where chatters wear JilTV paints, so its channel names the
     remembered choices. */
  const paintChoices = createPaintChoices(cfg.twitch ? `twitch:${cfg.twitch.trim().toLowerCase()}` : '');
  s.paintSources = paintChoices.sources;
  const bttvPaints = cfg.bttvPaintsEnabled ? createBttvWornPaints() : null;
  if (bttvPaints) s.bttvPaints = bttvPaints.worn;
  s.messages = [];
  queues.presented = [];
  queues.pending = [];
  host.onMessages([]);
  /* The overlay's server streams (owner commands, Kick, YouTube, TikTok, Rumble)
     share one connection from here on (lib/overlayEventStream). */
  const stopStreamMux = startOverlayStreamMux();
  const connectors: Connector[] = [];
  const cleanups: (() => void)[] = [];
  let twitchRoomId: string | null = null; // for !multichat refresh emotes
  let youtubeChannelId: string | null = null;
  let kickUsageChannel = '';
  const usageReporter = createOverlayUsageReporter([
    ...(kickChannel ? ['kick' as const] : []),
    ...(cfg.twitch ? ['twitch' as const] : []),
    ...(cfg.youtube ? ['youtube' as const] : []),
    ...(cfg.tiktok ? ['tiktok' as const] : []),
    ...(cfg.rumble ? ['rumble' as const] : []),
    ...(cfg.facebook ? ['facebook' as const] : []),
    ...(cfg.instagram ? ['instagram' as const] : []),
    ...(cfg.x ? ['x' as const] : []),
  ]);
  cleanups.push(() => usageReporter.stop());


  const cosmeticsFetcher = createCosmeticsFetcher(
    {
      get paints() { return s.paints; },
      set paints(value) { s.paints = value; },
      get badges() { return s.badges; },
      set badges(value) { s.badges = value; },
      entitlements: s.entitlements,
    },
    (keys) => {
      const keySet = new Set(keys);
      let touched = false;
      s.messages = s.messages.map(m => {
        if (!m.platform || !m.senderId || !m.raw) return m;
        if (!keySet.has(`${m.platform}:${m.senderId}`)) return m;
        touched = true;
        return rebuildParsed(m);
      });
      if (touched) markDirty();
    },
    (key, account) => linkedLooks?.link(key, account),
    cfg.sevenTVCosmeticsEnabled,
  );
  cleanups.push(() => cosmeticsFetcher.stop());
  /* Chatters outside Twitch: what they wear by the Twitch account they linked. */
  const jiltvPaints = JILTV_COSMETICS_ENABLED && cfg.jiltvCosmeticsEnabled;
  const linkedLooks = jiltvPaints || cfg.solrinoPaintsEnabled || cfg.bttvPaintsEnabled || cfg.chatterinoPlusPaintsEnabled
    ? createLinkedLooks({
      jiltv: jiltvPaints,
      solrino: cfg.solrinoPaintsEnabled,
      chatterinoPlus: cfg.chatterinoPlusPaintsEnabled,
      twitchChannel: cfg.twitch ?? '',
      youtubeChannelId: () => youtubeChannelId ?? '',
      onChange: (key) => rebuildSenders([key]),
    })
    : null;
  if (linkedLooks) {
    s.linkedLooks = linkedLooks.looks;
    cleanups.push(() => linkedLooks.stop());
  }
  /** Queues a chatter for their 7TV paint and badge, and outside Twitch for the
   *  accounts they linked. An X chatter without an id has none to ask for. */
  function wantCosmetics(platform: string | undefined, senderId: string | undefined): void {
    if (!platform || !senderId || !isSevenTVPlatform(platform)) return;
    const linkable = platform !== 'twitch' && linkedLooks;
    if (!cfg.sevenTVCosmeticsEnabled && !linkable) return;
    if (platform === 'x' && !/^\d+$/.test(senderId)) return;
    cosmeticsFetcher.want(platform, senderId);
    if (linkable) linkable.seen(`${platform}:${senderId}`);
  }
  // Loader hides once every requested platform has reported some status
  const settled = new Set<string>();
  let greeted = false;
  function settle(platform: string) {
    settled.add(platform);
    if (settled.size >= platformCount) {
      dismissLoaderWhenEligible();

      if (!greeted) {
        greeted = true;
        showFloat(1, 'FlossChat by @Gxufy', 5000, 0.3);
      }
    }
  }


  /* Bounded so a long stream in a big channel doesn't grow memory for hours. */
  const mentionColors = new BoundedMap<string, string>(MENTION_MEMORY_LIMIT);
  const mentionCtx = {
    enabled: cfg.mentionColor,
    colors: mentionColors,
    paints: new BoundedMap<string, MentionPaint>(MENTION_MEMORY_LIMIT),
    streamers: new Map<string, string>(),
  };

  /* UnifiedMessage → ParsedMessage. The conversion itself now lives in
     lib/multichatMessageModel, because the generator's preview has to perform
     exactly the same one — four settings (both 7TV toggles, paintShadows,
     mentionColor) are applied during this step rather than by ChatOverlay, so a
     preview that built nodes by hand could not respond to any of them.

     `s` is passed as the cosmetics source: its emotes/badges/paints/
     entitlements/channel fields are precisely what the conversion reads, and
     they are live, so a paint arriving later applies on the next rebuild. */
  const buildParsed = (um: UnifiedMessage): ParsedMessage =>
    buildParsedMessage(um, cfg, s, mentionCtx, Date.now());

  /* The services whose emotes are on; every chat shows them
     (lib/twitchEmotes for Twitch, lib/streamerEmotes for the others). */
  const services = emoteServices(cfg);

  /* BTTV's live changes in the streamer's channels (lib/bttvLive), kept ten
     minutes so a reload of the whole list (a 7TV change, a refresh) that
     BTTV's cached answer hasn't caught up with yet keeps them; and BTTV Pro
     chatters' personal emotes, for the 2,000 most recent of them. */
  const BTTV_PERSONAL_MAX_USERS = 2_000;
  const bttvChanges = createBttvChanges();
  const bttvFollowed = new Map<string, () => void>();
  cleanups.push(() => { for (const stop of bttvFollowed.values()) stop(); });

  /** `twitch:<id>` or `youtube:<channel id>`. */
  function followBttvChanges(channel: string) {
    if (!(services.bttv || bttvPaints) || bttvFollowed.has(channel)) return;
    bttvFollowed.set(channel, startBttvLive(channel, (change) => {
      if (change.kind === 'user') {
        const key = change.user;
        const personal = s.bttvPersonalEmotes;
        const newPaint = bttvPaints?.set(key, change.paint) ?? false;
        const newEmotes = services.bttv && !sameBttvEmotes(personal[key], change.emotes);
        if (newEmotes) {
          delete personal[key];
          if (change.emotes.length) {
            personal[key] = change.emotes;
            const keys = Object.keys(personal);
            for (const oldest of keys.slice(0, Math.max(0, keys.length - BTTV_PERSONAL_MAX_USERS))) delete personal[oldest];
          }
        }
        if (newPaint || newEmotes) {
          const id = key.startsWith('twitch:') ? key.slice('twitch:'.length) : '';
          rebuildSenders([key, ...(id ? [...s.linkedLooks].flatMap(([other, look]) => (look.twitchId === id ? [other] : [])) : [])]);
        }
        return;
      }
      if (!services.bttv) return;
      bttvChanges.add(channel, change);
      streamerEmotes.bttvChange(channel, change);
      if (channel !== `twitch:${twitchRoomId}`) return;
      const next = applyBttvEmoteChange(s.emotes.twitch, change);
      if (next) showEmotes('twitch', next);
    }));
  }

  /** Puts a chat's emote list in place and redraws its messages with it. */
  function showEmotes(platform: Platform, emotes: SevenTVEmote[]) {
    s.emotes[platform] = emotes;
    let touched = false;
    s.messages = s.messages.map((message) => {
      if (message.platform !== platform || message.raw == null) return message;
      touched = true;
      return rebuildParsed(message);
    });
    if (touched) markDirty();
  }

  async function loadOverlayTwitchEmotes(
    roomId: string,
    fresh: boolean,
    sevenTVChannel?: Parameters<typeof loadTwitchEmotes>[3],
  ): Promise<SevenTVEmote[]> {
    return bttvChanges.apply(`twitch:${roomId}`, await loadTwitchEmotes(roomId, undefined, fresh, sevenTVChannel, services));
  }

  /* The other chats' emotes: the streamer's own from every service. */
  const otherChats = ([
    ['kick', kickChannel], ['youtube', cfg.youtube], ['tiktok', cfg.tiktok], ['rumble', cfg.rumble],
    ['facebook', cfg.facebook], ['instagram', cfg.instagram], ['x', cfg.x],
  ] as const).flatMap(([platform, channel]) => (channel ? [platform] : []));
  /** Where a chat's whole list is kept for next time, once 7TV has named its set. */
  const storeAs = new Map<Platform, string>();
  const streamerEmotes = createStreamerEmotes({
    platforms: otherChats,
    services,
    changes: bttvChanges,
    onEmotes(platform, emotes, whole) {
      showEmotes(platform, emotes);
      const channelId = storeAs.get(platform);
      if (whole && channelId && (platform === 'kick' || platform === 'youtube')) storeEmotes(platform, channelId, emotes);
    },
    onAccount: followBttvChanges,
  });
  cleanups.push(() => streamerEmotes.stop());
  void streamerEmotes.loadGlobal();
  /** 7TV's answer for a channel, for its own chat and the ones it stands in for. */
  function learnSevenTV(platform: SevenTVPlatform, channelId: string, answer: SevenTVChannelAnswer): void {
    if (answer.setId || answer.emotes.length) storeAs.set(platform, channelId);
    streamerEmotes.learn(platform, answer);
    /* BTTV's name effects come over the same feed, with its emotes off too. */
    if (bttvPaints && answer.twitchId) followBttvChanges(`twitch:${answer.twitchId}`);
  }

  const rebuildParsed = (
    previous: ParsedMessage,
    raw = previous.raw as UnifiedMessage,
  ): ParsedMessage => ({
    ...buildParsed(raw),
    id: previous.id,
    timestamp: previous.timestamp,
    ...(previous.suppressEntryAnimation ? { suppressEntryAnimation: true } : {}),
  });

  /* Chat mentions the streamer more than anyone, and the streamer may never
     type in it. Once Twitch says whose channel this is, mentions of them take
     the colour their own messages would have; when they do chat, their own
     colour and paint take over. Rows already shown that mention someone are
     redrawn with it. */
  let streamerLookupClosed = false;
  cleanups.push(() => { streamerLookupClosed = true; });
  function learnTwitchStreamer(roomId: string): void {
    if (!cfg.mentionColor) return;
    void fetchTwitchChannelProfile(roomId).then((profile) => {
      if (!profile || streamerLookupClosed) return;
      const color = streamerMentionColor('twitch', roomId, profile.displayName ?? '', profile.chatColor);
      for (const name of [cfg.twitch, profile.login, profile.displayName]) {
        const key = name?.trim().replace(/^@/, '').toLowerCase();
        if (key) mentionCtx.streamers.set(key, color);
      }
      let touched = false;
      s.messages = s.messages.map((message) => {
        const raw = message.raw as UnifiedMessage | undefined;
        if (!raw || !(raw.text.includes('@') || raw.reply)) return message;
        touched = true;
        return rebuildParsed(message);
      });
      if (touched) markDirty();
    });
  }

  /* Last session's emote list for this channel, shown straight away while
     the fresh one loads; the fresh list replaces it the normal way (see
     lib/emoteListStore). Only used while no list is loaded yet. */
  /** Puts the list kept from this channel's last full load in place while the
   *  new one loads; true when there was one. */
  function applyStoredEmotes(platform: StoredEmotePlatform, channelId: string): boolean {
    if (s.emotes[platform].length) return false;
    /* A list kept while another service was on still has its emotes. */
    const stored = emotesOfServices(readStoredEmotes(platform, channelId) ?? [], services);
    if (!stored.length) return false;
    showEmotes(platform, stored);
    return true;
  }

  /* When 7TV doesn't answer as an overlay starts (an outage, a 5xx, a dropped
     connection), the channel's 7TV emotes would stay missing until OBS
     reloads the page. Ask again after 5 s, 15 s, 30 s, 1 min and 2 min, then
     every 5 min, until 7TV answers or the overlay closes. `attempt` gives
     true once it has the channel's answer. */
  const SEVENTV_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000];
  const SEVENTV_RETRY_EVERY_MS = 300_000;
  function retrySevenTV(attempt: () => Promise<boolean>) {
    let tries = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const delay = SEVENTV_RETRY_DELAYS_MS[tries] ?? SEVENTV_RETRY_EVERY_MS;
      tries += 1;
      timer = setTimeout(async () => {
        if (stopped) return;
        let answered = false;
        try {
          answered = await attempt();
        } catch {
          answered = false;
        }
        if (!answered && !stopped) schedule();
      }, delay);
    };
    cleanups.push(() => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    });
    schedule();
  }

  /* Personal 7TV emotes: one store per overlay session, read by the message
     model through `s.personalEmotes`. Only the messages of chatters whose
     personal emotes changed are rebuilt. */
  const personalEmoteStore = new SevenTVPersonalEmoteStore();
  s.personalEmotes = personalEmoteStore.byUser;
  const rebuildSenders = (keys: string[]) => {
    if (!keys.length) return;
    const keySet = new Set(keys);
    let touched = false;
    s.messages = s.messages.map((message) => {
      if (!message.platform || !message.senderId || !message.raw) return message;
      if (!keySet.has(`${message.platform}:${message.senderId}`)) return message;
      touched = true;
      return rebuildParsed(message);
    });
    if (touched) markDirty();
  };

  /* Bots and blacklists, from the same helper the generator's preview uses.
     These gates run before ChatOverlay sees a message, so the preview has to
     apply the identical predicate to respond to the filter settings at all. */
  const shouldDisplay = buildMessageFilter(cfg);

  /* Twitch supplies a real first-message flag. Other providers do not, so
     their equivalent is the first live message observed from each chatter
     during this browser-source session. Backlog rows are excluded by time. */
  const sessionStartedAt = Date.now();
  const sessionFirstSeen = new BoundedSet<string>(CHATTER_MEMORY_LIMIT);
  function withSessionFirstMessage(message: UnifiedMessage): UnifiedMessage {
    if (message.platform === 'twitch' || message.kind !== 'chat') return message;
    if ((message.timestamp ?? 0) < sessionStartedAt - 2_000) return message;
    const identity = message.senderId || message.username.trim().toLowerCase();
    if (!identity) return message;
    const key = `${message.platform}:${identity}`;
    if (sessionFirstSeen.has(key)) return message;
    sessionFirstSeen.add(key);
    return { ...message, firstMessage: true };
  }

  /* Runtime visibility controls deliberately do not stop connectors. That is
     what lets a moderator issue twitchon/youtubeon from a platform that is
     currently hidden without reloading the browser source. */
  const hiddenPlatforms = new Set<Platform>();
  let sharedChatRuntime = cfg.sharedChatEnabled;
  let chatPresentationPaused = false;
  let pausedChatMessages: UnifiedMessage[] = [];


  /* Match the production phase-locked presentation clock: one 200 ms interval
     commits whatever connector messages are waiting. Repaint-only mutations
     keep their existing OBS-safe frame path and never reveal queued arrivals
     ahead of that clock. */
  const smoothRuntime = cfg.smoothScroll;
  let dirty = false;
  let flushFrame: number | null = null;
  let flushFallback: ReturnType<typeof setTimeout> | null = null;

  /* When each row first appeared on screen. The fade timer counts from this
     (local clock), not from the platform's own timestamp, which can be
     seconds off between Twitch, Kick, YouTube and TikTok. */
  const shownAtById = new Map<string, number>();

  function publishMessages(next: ParsedMessage[]) {
    queues.presented = next;
    host.onMessages(next);
  }

  /* A row on screen keeps the version it is drawn with until a newer one's
     new images have loaded (up to IMAGE_HOLD_MAX_MS), so a late paint, badge
     or personal emote appears drawn rather than as empty space. A removed
     row (deleted) is never held. */
  const imageWarmer = host.imageWarmer;
  const updateWaitingSince = new Map<string, number>();
  let updatesWaiting = false;

  function versionToDraw(shown: ParsedMessage, latest: ParsedMessage, now: number): ParsedMessage {
    if (!imageWarmer || shown === latest || latest.deleted || imageWarmer.ready(latest)) {
      updateWaitingSince.delete(latest.id);
      return latest;
    }
    const since = updateWaitingSince.get(latest.id) ?? now;
    if (now - since >= IMAGE_HOLD_MAX_MS) {
      updateWaitingSince.delete(latest.id);
      return latest;
    }
    updateWaitingSince.set(latest.id, since);
    updatesWaiting = true;
    return shown;
  }

  function latestPresentedMessages() {
    const byId = new Map(s.messages.map((message) => [message.id, message] as const));
    const now = Date.now();
    updatesWaiting = false;
    const drawn = queues.presented
      .filter((message) => byId.has(message.id))
      .map((message) => versionToDraw(message, byId.get(message.id)!, now));
    for (const id of updateWaitingSince.keys()) if (!byId.has(id)) updateWaitingSince.delete(id);
    return drawn;
  }

  function flushMessages() {
    if (!dirty) return;
    dirty = false;
    publishMessages(latestPresentedMessages());
  }

  function runFrameFlush() {
    if (flushFrame !== null) cancelAnimationFrame(flushFrame);
    if (flushFallback !== null) clearTimeout(flushFallback);
    flushFrame = null;
    flushFallback = null;
    flushMessages();
  }

  function markDirty() {
    dirty = true;
    if (!smoothRuntime || flushFrame !== null) return;
    flushFrame = requestAnimationFrame(runFrameFlush);
    /* A hidden browser source may get no animation frames; this still drains. */
    flushFallback = setTimeout(runFrameFlush, FRAME_FLUSH_FALLBACK_MS);
  }

  /* When each waiting message arrived, for the removal hold and the 7TV
     cosmetics hold. */
  const pendingArrivedAt = new Map<string, number>();
  /* Hold each new message for half a second so a quick delete, timeout or
     ban (moderation bots act within about 0.4 s) lands before it is shown:
     removeMessages drops messages that are not on screen yet. Pointless when
     moderation actions are turned off. */
  const removalHoldMs = cfg.modAction ? MOD_REMOVAL_HOLD_MS : 0;

  function flushBurstPresentation() {
    /* An update held for its images is looked at again each tick. */
    if (updatesWaiting) markDirty();
    const liveIds = new Set(s.messages.map((message) => message.id));
    queues.pending = queues.pending.filter((message) => liveIds.has(message.id));
    for (const id of pendingArrivedAt.keys()) if (!liveIds.has(id)) pendingArrivedAt.delete(id);
    /* Rows that have left the list (the 100-message cap, clears, hidden
       platforms) no longer need their on-screen time; without this a long
       stream would keep one entry per message it ever showed. */
    for (const id of shownAtById.keys()) if (!liveIds.has(id)) shownAtById.delete(id);
    /* Every waiting message's images start loading now, not only the
       first one's, and are checked in the version that will be drawn. */
    const imagesLoading = new Set<string>();
    if (imageWarmer && queues.pending.length) {
      const latestById = new Map(s.messages.map((message) => [message.id, message] as const));
      for (const message of queues.pending) {
        if (!imageWarmer.ready(latestById.get(message.id) ?? message)) imagesLoading.add(message.id);
      }
    }
    /* A new chatter's first message waits (briefly) for their 7TV paint and
       badge, and any message for its images, so it is shown complete; see
       takeReadyPresentationPrefix. */
    const ready = takeReadyPresentationPrefix(
      queues.pending,
      (message) => Boolean(message.platform)
        && cosmeticsFetcher.isPending(message.platform ?? '', message.senderId),
      (message) => pendingArrivedAt.get(message.id),
      Date.now(),
      removalHoldMs,
      (message) => imagesLoading.has(message.id),
    );
    for (const message of ready) pendingArrivedAt.delete(message.id);
    const batch = drainBurstPresentationQueue(ready);

    if (batch.length) {
      const byId = new Map(s.messages.map((message) => [message.id, message] as const));
      let current = latestPresentedMessages();
      const currentIds = new Set(current.map((message) => message.id));
      for (const message of batch) {
        const latest = byId.get(message.id);
        if (!latest || currentIds.has(message.id)) continue;
        current.push(latest);
        currentIds.add(message.id);
        if (!shownAtById.has(message.id)) shownAtById.set(message.id, Date.now());
      }
      /* The Hype Train card moves down: its new copy takes the old one's
         place in the same tick, so the card is never missing in between. */
      const hypeRows = current.filter(isHypeTrainRow);
      if (hypeRows.length > 1) {
        const superseded = new Set(hypeRows.slice(0, -1).map((message) => message.id));
        current = current.filter((message) => !superseded.has(message.id));
        s.messages = s.messages.filter((message) => !superseded.has(message.id));
      }
      publishMessages(current.slice(-100));
      /* Arm the fade countdown for the rows just shown. When they arrived
         they were still held back (not on screen), so a quiet chat had
         nothing to arm it with and the last rows stayed until the next
         message came. (Called from the ticker, after setup has run.) */
      fadeScheduler?.wake();
    }
  }

  function enqueueBurstPresentation(message: ParsedMessage) {
    if (
      queues.presented.some((presented) => presented.id === message.id)
      || queues.pending.some((pending) => pending.id === message.id)
    ) return;
    queues.pending.push(message);
    pendingArrivedAt.set(message.id, Date.now());
  }

  const stopBurstPresentationTicker = startBurstPresentationTicker(flushBurstPresentation);

  const restoreStorage = cfg.restoreOnReload ? multichatSessionStorage() : null;
  const restoreStorageKey = restoreStorage ? multichatMessageStorageKey(cfg) : '';
  const restoreOptions = {
    maxMessages: cfg.maxMessageLines,
    maxAgeSeconds: cfg.maxMessageAge,
  };
  let restoreWriteTimer: ReturnType<typeof setTimeout> | null = null;

  function persistMessagesNow() {
    if (!restoreStorage) return;
    if (restoreWriteTimer) {
      clearTimeout(restoreWriteTimer);
      restoreWriteTimer = null;
    }
    saveRestoredMultichatMessages(
      restoreStorage,
      restoreStorageKey,
      s.messages.filter(
        (message) =>
          message.category !==
          'hypetrain'
          && !message.deleted,
      ),
      restoreOptions,
    );
  }

  function scheduleMessagePersistence() {
    if (!restoreStorage || restoreWriteTimer) return;
    restoreWriteTimer = setTimeout(persistMessagesNow, RESTORE_WRITE_DELAY_MS);
  }

  function pauseChatPresentation() {
    chatPresentationPaused = true;
  }

  function resumeChatPresentation() {
    if (!chatPresentationPaused) return;
    chatPresentationPaused = false;
    const buffered = pausedChatMessages;
    pausedChatMessages = [];
    for (const message of buffered) addMessage(message);
  }

  function toggleChatPresentation() {
    if (chatPresentationPaused) resumeChatPresentation();
    else pauseChatPresentation();
  }

  function bufferPausedChatMessage(message: UnifiedMessage) {
    pausedChatMessages.push(message);
    const overflow = pausedChatMessages.length - MULTICHAT_MAX_MESSAGE_LINES;
    if (overflow > 0) pausedChatMessages.splice(0, overflow);
  }

  /**
   * Clear every ordinary-message layer in one command turn.
   *
   * Floats/media, speech, visibility controls, runtime feature switches,
   * and provider connectors live outside these stores and are intentionally left
   * alone. Persist immediately so a browser-source reload cannot race a delayed
   * write and restore rows that the command just removed.
   */
  function clearOrdinaryChatMessages() {
    s.messages = [];
    queues.pending = [];
    pausedChatMessages = [];
    dirty = false;
    publishMessages([]);
    persistMessagesNow();
  }

  if (restoreStorage) {
    const restored = loadRestoredMultichatMessages(
      restoreStorage,
      restoreStorageKey,
      restoreOptions,
    )
      .filter(({ raw }) => !(raw.platform === 'twitch' && raw.sharedChat && !sharedChatRuntime))
      .filter(({ raw }) => shouldDisplay(raw))
      .map(({ raw, displayedAt }) => ({
        ...buildParsed(raw),
        timestamp: displayedAt,
        suppressEntryAnimation: true,
      }));
    s.messages = restored;
    publishMessages(restored);
    for (const message of restored) wantCosmetics(message.platform, message.senderId);
    window.addEventListener('pagehide', persistMessagesNow);
    cleanups.push(() => {
      window.removeEventListener('pagehide', persistMessagesNow);
      persistMessagesNow();
    });
  }

  const flushInterval: ReturnType<typeof setInterval> | null = smoothRuntime
    ? null
    : setInterval(flushMessages, 200);
  let fadeScheduler: ReturnType<typeof createMessageFadeScheduler> | null = null;

  /* The live Hype Train is one row in the chat. Each time the train changes
     the card is drawn again as the newest row (a fresh id, so it arrives like
     a new event) and the old one goes; its level-up celebration comes with
     its data (render/hypeTrainCard: hypeTrainUpdate). */
  let latestHypeTrainEvent:
    TwitchHypeTrainEvent
    | null = null;

  let hypeTrainHideTimer:
    ReturnType<
      typeof setTimeout
    >
    | null = null;

  let hypeTrainRowSequence = 0;

  /* Started with the connectors (Twitch only); poked by contributions in chat. */
  let hypeTrainPoller: TwitchHypeTrainPoller | null = null;


  function removeHypeTrainRow(
    clearLatest = false,
  ) {
    /*
     * A completed train is intentionally ephemeral. If visibility changes
     * while its five-second completion state is showing, never preserve that
     * ended state for a later events-on/platform-on command.
     */
    if (
      latestHypeTrainEvent?.phase ===
      'end'
    ) {
      clearLatest = true;
    }

    if (
      hypeTrainHideTimer
    ) {
      clearTimeout(
        hypeTrainHideTimer,
      );

      hypeTrainHideTimer =
        null;
    }

    const before =
      s.messages.length;

    s.messages =
      s.messages.filter(
        (message) =>
          !isHypeTrainRow(message),
      );

    queues.pending =
      queues.pending.filter(
        (message) =>
          !isHypeTrainRow(message),
      );

    if (clearLatest) {
      latestHypeTrainEvent =
        null;
    }

    if (
      s.messages.length !==
      before
    ) {
      markDirty();
    }
  }

  function upsertHypeTrainEvent(
    incoming:
      TwitchHypeTrainEvent,
  ) {
    /* A celebration starts here, once, as the update arrives. */
    const event =
      hypeTrainUpdate(
        latestHypeTrainEvent,
        incoming,
        Date.now(),
      );

    latestHypeTrainEvent =
      event;

    if (
      hypeTrainHideTimer
    ) {
      clearTimeout(
        hypeTrainHideTimer,
      );

      hypeTrainHideTimer =
        null;
    }

    hypeTrainRowSequence += 1;

    const raw:
      UnifiedMessage = {
      platform: 'twitch',
      id: `hype-train-${hypeTrainRowSequence}`,
      senderId:
        'twitch-hype-train',
      username: 'Twitch',
      color: '#9147ff',
      badges: [],
      text:
        event.phase ===
        'end'
          ? `Hype Train complete at Level ${event.level}`
          : `Hype Train Level ${event.level}: ${event.progress} / ${event.goal}`,
      emotes: [],
      timestamp:
        Date.now(),
      kind: 'system',
      category:
        'hypetrain',
      hypeTrain:
        event,
    };

    if (
      hiddenPlatforms.has(
        'twitch',
      ) ||
      !shouldDisplay(raw)
    ) {
      removeHypeTrainRow();
      return;
    }

    /* The new card arrives as the newest row and replaces the old one as it
       is shown (see the presentation tick); a copy not yet shown is dropped. */
    queues.pending =
      queues.pending.filter(
        (message) =>
          !isHypeTrainRow(message),
      );

    const parsed =
      buildParsed(raw);

    s.messages.push(
      parsed,
    );

    if (
      s.messages.length >
      100
    ) {
      s.messages.shift();
    }

    enqueueBurstPresentation(
      parsed,
    );

    markDirty();

    if (
      event.phase ===
      'end'
    ) {
      const hideAfter =
        Math.max(
          0,
          event.hideAfterMs ??
            5_000,
        );

      hypeTrainHideTimer =
        setTimeout(
          () => {
            hypeTrainHideTimer =
              null;

            latestHypeTrainEvent =
              null;

            removeHypeTrainRow(
              true,
            );
          },
          hideAfter,
        );
    }
  }

  const stopHypeTrainVisibility =
    subscribeRuntimeEventVisibility(
      (
        target,
        visible,
      ) => {
        if (
          target !== 'all' &&
          target !==
            'hypetrain'
        ) {
          return;
        }

        if (!visible) {
          removeHypeTrainRow();
          return;
        }

        if (
          latestHypeTrainEvent
        ) {
          upsertHypeTrainEvent(
            latestHypeTrainEvent,
          );
        }
      },
    );

  cleanups.push(
    stopHypeTrainVisibility,
  );

  cleanups.push(() => {
    if (
      hypeTrainHideTimer
    ) {
      clearTimeout(
        hypeTrainHideTimer,
      );
    }

    hypeTrainHideTimer =
      null;

    latestHypeTrainEvent =
      null;
  });

  function setPlatformChatVisible(platform: Platform, visible: boolean) {
    if (visible) {
      hiddenPlatforms.delete(platform);

      if (
        platform === 'twitch' &&
        latestHypeTrainEvent
      ) {
        upsertHypeTrainEvent(
          latestHypeTrainEvent,
        );
      }

      return;
    }
    hiddenPlatforms.add(platform);
    s.messages = s.messages.filter((message) => message.platform !== platform);
    scheduleMessagePersistence();
    markDirty();
  }

  function setSharedChatVisible(visible: boolean) {
    sharedChatRuntime = visible;
    host.onSharedChat(visible);
    if (visible) return;
    s.messages = s.messages.filter((message) => {
      if (message.platform !== 'twitch' || !message.raw) return true;
      return !(message.raw as UnifiedMessage).sharedChat;
    });
    scheduleMessagePersistence();
    markDirty();
  }

  function addMessage(incoming: UnifiedMessage) {
    const um = withSessionFirstMessage(incoming);
    /* Shared partner traffic is completely outside the overlay while the
       feature is off, including its commands. Local Twitch chat remains live
       and can turn Shared Chat on at any time. */
    if (um.platform === 'twitch' && um.sharedChat && !sharedChatRuntime) return;
    const restoredDuplicate = cfg.restoreOnReload && s.messages.some((message) => {
      if (!message.raw) return false;
      const raw = message.raw as UnifiedMessage;
      return raw.platform === um.platform && raw.id === um.id;
    });
    /* A sub, gift or cheer can start or move a Hype Train: look now rather
       than at the next scheduled check. */
    if (
      !restoredDuplicate
      && um.platform === 'twitch'
      && (um.category === 'subscription' || um.category === 'gift' || um.category === 'cheer')
    ) {
      hypeTrainPoller?.poke();
    }
    const handledCommand = restoredDuplicate
      ? null
      : handleCommand(um); // !multichat commands work from any enabled source chat
    /* Commands run before platform suppression so a hidden platform can issue
       its own ...on command. A sharedoff command can also remove its own
       partner row immediately after it executes. */
    if (um.platform === 'twitch' && um.sharedChat && !sharedChatRuntime) return;
    /* Successful history/presentation controls should not become ordinary
       chat rows themselves. Other commands keep their historical rendering
       behavior, including while paused. */
    if (
      handledCommand?.name === 'clear'
      || handledCommand?.name === 'pause'
      || handledCommand?.name === 'resume'
      || handledCommand?.name === 'togglepause'
    ) return;
    if (hiddenPlatforms.has(um.platform)) return;
    if (!shouldDisplay(um)) return;
    if (chatPresentationPaused && um.kind === 'chat') {
      bufferPausedChatMessage(um);
      return;
    }
    wantCosmetics(um.platform, um.senderId);
    const parsedMessage = buildParsed(um);
    const existingIndex = cfg.restoreOnReload
      ? s.messages.findIndex((message) => message.id === parsedMessage.id)
      : -1;
    if (existingIndex >= 0) {
      parsedMessage.timestamp = s.messages[existingIndex]!.timestamp;
      s.messages[existingIndex] = parsedMessage;
      scheduleMessagePersistence();
      markDirty();
      fadeScheduler?.wake();
      dismissLoaderWhenEligible();
      return;
    }
    s.messages.push(parsedMessage);
    if (s.messages.length > 100) s.messages.shift();
    scheduleMessagePersistence();
    enqueueBurstPresentation(parsedMessage);
    fadeScheduler?.wake();
    dismissLoaderWhenEligible();
  }

  /*
   * Moderator deletes/bans/clears. A row that is already on screen is marked
   * deleted: its content vanishes at once and its space closes smoothly
   * (MOD_DELETE_COLLAPSE_MS), so the rows above glide down instead of
   * jumping, and no gap is left behind. Once closed it is taken out of the
   * list, which moves nothing because it has no height left. A message that
   * has not been shown yet is simply dropped.
   */
  const deleteCollapseTimers = new Set<ReturnType<typeof setTimeout>>();
  cleanups.push(() => {
    for (const timer of deleteCollapseTimers) clearTimeout(timer);
    deleteCollapseTimers.clear();
  });

  function dropCollapsedRows(ids: readonly string[]) {
    const gone = new Set(ids);
    const before = s.messages.length;
    s.messages = s.messages.filter((m) => !gone.has(m.id));
    for (const id of ids) shownAtById.delete(id);
    if (s.messages.length === before) return;
    scheduleMessagePersistence();
    markDirty();
    fadeScheduler?.wake();
  }

  function removeMessages(platform: string, opts: { id?: string; username?: string; senderId?: string }) {
    if (!cfg.modAction) return;
    const matches = (m: ParsedMessage) => {
      if (opts.id) return m.id === `${platform}:${opts.id}`;
      if (opts.senderId) return m.platform === platform && m.senderId === opts.senderId;
      if (opts.username) return m.platform === platform && m.identity.username.toLowerCase() === opts.username.toLowerCase();
      return m.platform === platform;
    };
    const onScreen = new Set(queues.presented.map((m) => m.id));
    const collapsing: string[] = [];
    let changed = false;
    s.messages = s.messages.flatMap((m) => {
      if (!matches(m)) return [m];
      changed = true;
      if (!onScreen.has(m.id)) return [];
      if (m.deleted) return [m];
      collapsing.push(m.id);
      return [{ ...m, deleted: true }];
    });
    if (!changed) return;
    scheduleMessagePersistence();
    markDirty();
    if (!collapsing.length) return;
    /* The flag reaches the screen on the next presentation tick; allow for
       that plus the full collapse before the row is removed. */
    const timer = setTimeout(() => {
      deleteCollapseTimers.delete(timer);
      dropCollapsedRows(collapsing);
    }, BURST_PRESENT_INTERVAL_MS + MOD_DELETE_COLLAPSE_MS + 50);
    deleteCollapseTimers.add(timer);
  }

  if (kickChannel) {
    const kick = createKickConnector({
      channel: kickChannel,
      onMessage: addMessage,
      onDelete: o => removeMessages('kick', o),
      onStatus: (status, detail) => {
        if (status === 'connected') {
          settle('kick');
          if (kickUsageChannel) usageReporter.resolved('kick', kickUsageChannel);
        }
        if (status === 'error') settle('kick');
        showOnlyPlatformError(status, detail ?? 'Kick connection error');
      },
      onChannelInfo: async channel => {
        s.channel = channel;
        kickUsageChannel = channel.slug;
        if (!anyEmoteService(services) && !cfg.sevenTVCosmeticsEnabled) return;

        if (applyStoredEmotes('kick', channel.user_id.toString())) streamerEmotes.hold('kick');
        const channelLoad = await loadSevenTVChannelEmotes(channel.user_id.toString(), 'kick');
        const { setId, stvUserId } = channelLoad;
        /* When 7TV didn't answer, the list kept from the last time it did
           beats one without the channel's emotes. */
        if (!channelLoad.failed) learnSevenTV('kick', channel.user_id.toString(), channelLoad);

        if (cfg.sevenTVCosmeticsEnabled || cfg.sevenTVEmotesEnabled) {
          const eventChannelId = channel.user.id.toString();
          const connectionId = channel.user_id.toString();
          const sseUrl = buildSevenTVEventUrl('kick', eventChannelId, stvUserId, setId);

          const events = open7TVEvents(
            sseUrl,
            'kick',
            stvUserId,
            setId,
            eventChannelId,
            async () => {
              clearSevenTVEmoteSetCache();
              const latest = await getSevenTVChannelEmotes(connectionId, 'kick', true);
              if (cfg.sevenTVEmotesEnabled) await streamerEmotes.loadGlobal(await getSevenTVGlobalEmotes(true));
              learnSevenTV('kick', connectionId, latest);

              return {
                sseUrl: buildSevenTVEventUrl(
                  'kick',
                  eventChannelId,
                  latest.stvUserId,
                  latest.setId,
                ),
                stvUserId: latest.stvUserId,
                setId: latest.setId,
              };
            },
          );
          if (channelLoad.failed) retrySevenTV(events.resync);
        }
      },
    });
    connectors.push(kick);
  }

  /* ── Twitch (anonymous IRC; 7TV emotes via room-id) ── */
  if (cfg.twitch) {
    connectors.push(createTwitchConnector({
      channel: cfg.twitch,
      /* No JilTV paint lookups at all with JilTV Cosmetics off. */
      jiltvCosmetics: jiltvPaints,
      solrinoPaints: cfg.solrinoPaintsEnabled,
      chatterinoPlusPaints: cfg.chatterinoPlusPaintsEnabled,
      pronouns: cfg.pronouns && !cfg.hideBadges,
      rewards: cfg.showRedeems,
      communityBadgeRenderOptions: {
        slotSizePx: multichatBadgeSlotSizePx(cfg.textSize, cfg.textSizePx),
        displayScale: window.devicePixelRatio || 1,
        reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
      },
      onMessage: addMessage,
      shouldEnrichSourceChannel: () => sharedChatRuntime,
      onMessageUpdate: updated => {
        let touched = false;
        s.messages = s.messages.map(message => {
          if (message.id !== `twitch:${updated.id}` || message.platform !== 'twitch' || !message.raw) return message;
          const raw = message.raw as UnifiedMessage;
          if (raw.sourceChannel?.roomId !== updated.sourceChannel?.roomId) return message;
          touched = true;
          return rebuildParsed(message, updated);
        });
        if (touched) {
          scheduleMessagePersistence();
          markDirty();
        }
      },
      onDelete: o => removeMessages('twitch', o),
      onBadgeMap: (badgeMap) => {
        let touched = false;
        s.messages = s.messages.map((message) => {
          if (message.platform !== 'twitch' || !message.raw) return message;
          const raw = message.raw as UnifiedMessage;
          const badges = raw.badges.map((badge) => {
            const version = badge.version ?? (badge.count ? String(badge.count) : '1');
            const url = badgeMap[`${badge.type}/${version}`] ?? badgeMap[`${badge.type}/1`];
            return url ? { ...badge, url } : badge;
          });
          touched = true;
          return rebuildParsed(message, { ...raw, badges });
        });
        if (touched) {
          scheduleMessagePersistence();
          markDirty();
        }

      },
      onStatus: (status, detail) => {
        if (status !== 'connecting') settle('twitch');
        showOnlyPlatformError(status, detail ?? 'Twitch connection error');
      },
      onRoomId: async roomId => {
        twitchRoomId = roomId;
        usageReporter.resolved('twitch', cfg.twitch);
        learnTwitchStreamer(roomId);

        /* One 7TV channel request (several MB on big channels) serves both
           the emote catalog and the event subscription below. */
        const sevenTVChannel = cfg.sevenTVEmotesEnabled || cfg.sevenTVCosmeticsEnabled
          ? loadSevenTVChannelEmotes(roomId, 'twitch')
          : null;

        streamerEmotes.channel('twitch', roomId);
        if (anyEmoteService(services)) {
          const usedStored = applyStoredEmotes('twitch', roomId);
          // FFZ → BTTV → JilTV → 7TV (later wins). The other chats have
          // lists of their own (streamerEmotes).
          const loaded = await loadOverlayTwitchEmotes(roomId, false, sevenTVChannel ?? undefined);
          /* 7TV didn't answer: the list kept from the last time it did beats
             one without the channel's 7TV emotes. */
          if (!(usedStored && (await sevenTVChannel)?.failed)) showEmotes('twitch', loaded);
        }

        /* Now that the list is in, BTTV's changes apply on top of it. */
        followBttvChanges(`twitch:${roomId}`);

        // The 7TV event connection maintains live emote sets and cosmetics independently.
        if (sevenTVChannel) {
          const initial = await sevenTVChannel;
          if (!initial.failed) streamerEmotes.learn('twitch', initial);
          /* Keep the list for next time, but only when 7TV answered: a list
             missing its 7TV half would be a poor stand-in. */
          if (cfg.sevenTVEmotesEnabled && (initial.setId || initial.emotes.length)) {
            storeEmotes('twitch', roomId, s.emotes.twitch);
          }
          const sseUrl = buildSevenTVEventUrl(
            'twitch',
            roomId,
            initial.stvUserId,
            initial.setId,
          );

          const events = open7TVEvents(
            sseUrl,
            'twitch',
            initial.stvUserId,
            initial.setId,
            roomId,
            async () => {
              clearSevenTVEmoteSetCache();
              const latest = await getSevenTVChannelEmotes(roomId, 'twitch', true);
              streamerEmotes.learn('twitch', latest);

              if (cfg.sevenTVEmotesEnabled) {
                showEmotes('twitch', await loadOverlayTwitchEmotes(roomId, true, latest));
                if (latest.setId || latest.emotes.length) storeEmotes('twitch', roomId, s.emotes.twitch);
              }

              return {
                sseUrl: buildSevenTVEventUrl(
                  'twitch',
                  roomId,
                  latest.stvUserId,
                  latest.setId,
                ),
                stvUserId: latest.stvUserId,
                setId: latest.setId,
              };
            },
          );
          if (initial.failed) retrySevenTV(events.resync);
        }
      },
    }));
  }

  /* ── YouTube ── */
  if (cfg.youtube) {
    connectors.push(createYouTubeConnector({
      channel: cfg.youtube,
      onMessage: addMessage,
      onDelete: o => removeMessages('youtube', o),
      onChannelInfo: async ({ channelId }) => {
        youtubeChannelId = channelId;
        usageReporter.resolved('youtube', cfg.youtube);
        if (bttvPaints) followBttvChanges(`youtube:${channelId}`);
        if (!anyEmoteService(services)) return;
        if (applyStoredEmotes('youtube', channelId)) streamerEmotes.hold('youtube');
        streamerEmotes.channel('youtube', channelId);
        const channelLoad = await loadSevenTVChannelEmotes(channelId, 'youtube');
        /* When 7TV didn't answer, the list kept from the last time it did
           beats one without the channel's emotes. */
        if (!channelLoad.failed) {
          learnSevenTV('youtube', channelId, channelLoad);
        } else {
          retrySevenTV(async () => {
            learnSevenTV('youtube', channelId, await getSevenTVChannelEmotes(channelId, 'youtube', true));
            return true;
          });
        }
      },
      onStatus: (status, detail) => {
        if (status !== 'connecting') settle('youtube');
        showOnlyPlatformError(status, detail ?? 'YouTube connection error');
      },
    }));
  }

  /** Where a chat hub's messages, removals and status go. */
  const hubCallbacks = (platform: Platform, name: string, channel: string): ConnectorCallbacks => ({
    onMessage: addMessage,
    onDelete: o => removeMessages(platform, o),
    onStatus: (status, detail) => {
      if (status !== 'connecting') settle(platform);
      if (status === 'connected') usageReporter.resolved(platform, channel);
      showOnlyPlatformError(status, detail ?? `${name} connection error`);
    },
  });

  /* ── TikTok ── */
  if (cfg.tiktok) connectors.push(createTikTokConnector({ channel: cfg.tiktok, ...hubCallbacks('tiktok', 'TikTok', cfg.tiktok) }));

  /* ── Rumble ── */
  if (cfg.rumble) connectors.push(createRumbleConnector({ channel: cfg.rumble, ...hubCallbacks('rumble', 'Rumble', cfg.rumble) }));

  /* ── Facebook ── */
  if (cfg.facebook) connectors.push(createFacebookConnector({ page: cfg.facebook, ...hubCallbacks('facebook', 'Facebook', cfg.facebook) }));

  /* ── Instagram ── */
  if (cfg.instagram) connectors.push(createInstagramConnector({ account: cfg.instagram, ...hubCallbacks('instagram', 'Instagram', cfg.instagram) }));

  /* ── X ── */
  if (cfg.x) {
    let xAccountId = '';
    connectors.push(createXConnector({
      channel: cfg.x,
      onAccount: async (accountId) => {
        if (accountId === xAccountId || (!anyEmoteService(services) && !cfg.sevenTVCosmeticsEnabled)) return;
        xAccountId = accountId;
        const initial = await loadSevenTVChannelEmotes(accountId, 'x');
        if (!initial.failed) learnSevenTV('x', accountId, initial);
        const events = open7TVEvents(
          buildSevenTVEventUrl('x', accountId, initial.stvUserId, initial.setId),
          'x',
          initial.stvUserId,
          initial.setId,
          accountId,
          async () => {
            clearSevenTVEmoteSetCache();
            const latest = await getSevenTVChannelEmotes(accountId, 'x', true);
            const { stvUserId, setId } = latest;
            learnSevenTV('x', accountId, latest);
            return { sseUrl: buildSevenTVEventUrl('x', accountId, stvUserId, setId), stvUserId, setId };
          },
        );
        if (initial.failed) retrySevenTV(events.resync);
      },
      ...hubCallbacks('x', 'X', cfg.x),
    }));
  }

  const floats: { [id: number]: { el: HTMLElement; timer: ReturnType<typeof setTimeout> | null } } = {};
  function showFloat(id: number, msg: string, timeoutMs = 5000, alpha = 0.3) {
    removeFloat(id);
    const el = document.createElement('pre');
    el.style.cssText = [
      'position:fixed','left:50%','bottom:1%','max-width:99%','white-space:pre-wrap',
      'margin:0','padding:2px',`background:rgba(0,0,0,${alpha})`,'color:#fff',
      'font-weight:800','font-size:18px','z-index:9999','transform:translate(-50%,0)',
      'pointer-events:none','font-family:inherit',
    ].join(';');
    el.textContent = msg;
    document.body.appendChild(el);
    floats[id] = { el, timer: timeoutMs > 0 ? setTimeout(() => removeFloat(id), timeoutMs) : null };
  }
  function removeFloat(id: number) {
    if (floats[id]) {
      if (floats[id].timer) clearTimeout(floats[id].timer!);
      floats[id].el.remove();
      delete floats[id];
    }
  }
  function removeAllFloats() { Object.keys(floats).forEach(id => removeFloat(Number(id))); }

  function setChatVisible(v: boolean) {
    const el = document.getElementById('chat_container');
    if (el) el.style.display = v ? '' : 'none';
  }

  /* ── !multichat commands ──
     The dispatcher is lib/multichatCommandRuntime: platform-neutral, and driven
     in tests through the real connectors. Everything platform-specific or
     effect-local is supplied here as the host.

     Audio and speech are tracked so `stop`, a further `tts`, and unmount can all
     silence them. Previously each `tts` created an Audio nobody held a reference
     to, so two commands talked over each other and neither stopped. */
  let activeAudio: HTMLAudioElement | null = null;
  let activeAudioUrl = '';

  function stopSpeaking() {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.src = '';
      activeAudio = null;
    }
    if (activeAudioUrl) {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = '';
    }
    window.speechSynthesis?.cancel();
  }
  cleanups.push(stopSpeaking);

  /** Browser voice, used when the server proxy fails. */
  function speakFallback(t: string) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(t);
    utt.volume = 1.0;
    const go = () => {
      const voices = window.speechSynthesis.getVoices();
      const v = voices.find(v => v.name === 'Google UK English Male')
        || voices.find(v => v.lang === 'en-GB')
        || voices.find(v => v.lang.startsWith('en')) || null;
      if (v) utt.voice = v;
      window.speechSynthesis.speak(utt);
    };
    window.speechSynthesis.getVoices().length
      ? go()
      : window.speechSynthesis.addEventListener('voiceschanged', go, { once: true });
  }

  const commandRunner = createMultichatCommandRunner({
    channels: {
      kick: kickChannel,
      twitch: cfg.twitch ?? '',
      youtube: cfg.youtube ?? '',
      tiktok: cfg.tiktok ?? '',
      rumble: cfg.rumble ?? '',
    },
    getBroadcasterId: platform => (
      platform === 'youtube' ? youtubeChannelId ?? undefined : undefined
    ),
    showFloat,
    removeFloat,
    removeAllFloats,
    clearChatMessages: clearOrdinaryChatMessages,
    choosePaint(key, choice) {
      if (paintChoices.choose(key, choice)) rebuildSenders([key]);
    },
    setChatPresentationPaused(paused) {
      if (paused) pauseChatPresentation();
      else resumeChatPresentation();
    },
    toggleChatPresentationPaused: toggleChatPresentation,
    mountFloat(slot, el, timeoutMs) {
      removeFloat(slot);
      document.body.appendChild(el);
      floats[slot] = { el, timer: setTimeout(() => removeFloat(slot), timeoutMs) };
    },
    createElement: (tag) => document.createElement(tag),
    setChatVisible,
    setPlatformChatVisible,
    setSharedChatVisible,
    setCounterBackground(visible) {
      publishCounterBackgroundControl({
        kick: kickChannel,
        twitch: cfg.twitch ?? '',
        youtube: cfg.youtube ?? '',
        tiktok: cfg.tiktok ?? '',
      }, visible);
    },
    reload: () => window.location.reload(),
    async refreshEmotes() {
      // A manual refresh means "go get the current sets now", so drop the
      // by-id cache first — otherwise a set fetched under the TTL would be
      // served from memory and the command would be a silent no-op.
      clearSevenTVEmoteSetCache();
      clearTwitchEmoteResourceCache();
      const global = await getSevenTVGlobalEmotes(true);
      const kickId = s.channel?.user_id.toString();
      const [kick, twitchChannel, youtube] = await Promise.all([
        kickId ? getSevenTVChannelEmotes(kickId, 'kick', true) : null,
        twitchRoomId ? getSevenTVChannelEmotes(twitchRoomId, 'twitch', true) : null,
        youtubeChannelId ? getSevenTVChannelEmotes(youtubeChannelId, 'youtube', true) : null,
      ]);
      const twitch = twitchRoomId ? await loadOverlayTwitchEmotes(twitchRoomId, true, twitchChannel ?? undefined) : [];
      // Commit a complete refresh only after all required fetches succeed.
      s.emotes.twitch = twitch;
      if (kick && kickId) learnSevenTV('kick', kickId, kick);
      if (twitchChannel) streamerEmotes.learn('twitch', twitchChannel);
      if (youtube && youtubeChannelId) learnSevenTV('youtube', youtubeChannelId, youtube);
      await streamerEmotes.loadGlobal(global);
      await streamerEmotes.reload();
      s.messages = s.messages.map((message) => rebuildParsed(message));
      markDirty();
    },
    findEmoteUrl: (name) => {
      if (!name) return null;
      for (const emotes of Object.values(s.emotes)) {
        const found = emotes.find((emote) => emote.name === name);
        if (found) return found.image;
      }
      return null;
    },
    speak(t) {
      stopSpeaking();
      fetch(`/api/tts?voice=Brian&text=${encodeURIComponent(t)}`)
        .then(r => { if (!r.ok) throw new Error('proxy failed'); return r.blob(); })
        .then(blob => {
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audio.volume = 1.0;
          activeAudio = audio;
          activeAudioUrl = url;
          audio.addEventListener('canplaythrough', () => audio.play().catch(() => {}));
          audio.addEventListener('ended', () => {
            if (activeAudio === audio) stopSpeaking();
          });
          audio.load();
        })
        .catch(() => speakFallback(t));
    },
    stopSpeaking,
    readReloadStamp() {
      const raw = window.sessionStorage?.getItem(RELOAD_STAMP_KEY);
      const at = raw === null || raw === undefined ? NaN : Number(raw);
      return Number.isFinite(at) ? at : null;
    },
    writeReloadStamp(at) {
      try { window.sessionStorage?.setItem(RELOAD_STAMP_KEY, String(at)); }
      catch { /* private mode: the cooldown degrades, the command still works */ }
    },
    now: () => Date.now(),
  });

  function handleCommand(um: UnifiedMessage) {
    return commandRunner.handle(um);
  }

  /* A command sent from Owner tools for this channel: run it exactly as if
     the streamer had typed it in chat. */
  let ownerCommandCount = 0;
  function runOwnerCommand(text: string) {
    ownerCommandCount += 1;
    handleCommand({
      platform: shownChannels[0]?.platform ?? 'twitch',
      id: `flosschat-owner-${Date.now()}-${ownerCommandCount}`,
      senderId: 'flosschat-owner',
      username: 'FlossChat',
      color: '',
      badges: [{ type: 'broadcaster' }],
      text: `!flosschat ${text}`,
      emotes: [],
      timestamp: Date.now(),
      kind: 'chat',
    });
  }

  /** Everything on screen or in the speakers, gone on unmount. */
  cleanups.push(removeAllFloats);

  /* Owner's "refresh all overlays" / "refresh one channel": reload the
     moment the server says so (see lib/overlayRefreshWatcher). */
  const shownChannels: OverlayChannel[] = [
    { platform: 'kick' as const, channel: kickChannel },
    { platform: 'twitch' as const, channel: cfg.twitch ?? '' },
    { platform: 'youtube' as const, channel: cfg.youtube ?? '' },
    { platform: 'tiktok' as const, channel: cfg.tiktok ?? '' },
    { platform: 'rumble' as const, channel: cfg.rumble ?? '' },
    { platform: 'facebook' as const, channel: cfg.facebook ?? '' },
    { platform: 'instagram' as const, channel: cfg.instagram ?? '' },
    { platform: 'x' as const, channel: cfg.x ?? '' },
  ].filter((shown) => Boolean(shown.channel));
  cleanups.push(startOverlayRefreshWatcher({
    channels: () => shownChannels,
    onRefresh: () => window.location.reload(),
    onCommand: runOwnerCommand,
    /* Twitch chat shows Limerino and FlossChat badges: take their changes
       live (FlossChat's include each chatter's order & visibility). */
    onLimerino: cfg.twitch ? applyLimerinoLiveUpdate : undefined,
    onFlossChat: cfg.twitch || linkedLooks ? applyFlossChatLiveUpdate : undefined,
    /* And JilTV paints, when shown: a chatter who changes theirs shows the
       new one with their next message. */
    onJilTV: jiltvPaints ? applyJilTVLiveUpdate : undefined,
  }));


  /** Changes the paint or badge an event's chatter wears, on their rows already shown too. */
  function wear(object: any, platform: SevenTVPlatform, next: (worn: string | undefined) => string | undefined) {
    const item = object.kind === 'BADGE' ? 'badge' : 'paint';
    const changed: string[] = [];
    for (const conn of (object.user?.connections ?? [])) {
      if (conn.platform !== platform.toUpperCase()) continue;
      const key = `${platform}:${conn.id}`;
      const worn = s.entitlements[key]?.[item];
      const now = next(worn);
      if (now === worn) continue;
      s.entitlements[key] = { ...s.entitlements[key], [item]: now };
      changed.push(key);
    }
    rebuildSenders(changed);
  }

  function handle7TVDispatch(data: any, platform: SevenTVPlatform) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const eventObject = data?.body && typeof data.body.object === 'object'
      && data.body.object !== null && !Array.isArray(data.body.object)
      ? data.body.object
      : null;
    if (data.type === 'cosmetic.create') {
      if (!eventObject) return;
      // cosmetic id lives on body.object.id (body.id is the event id —
      // storing that orphaned every entitlement lookup)
      const obj = eventObject;
      const id = obj?.id ?? data.body.id;
      if (obj.kind === 'BADGE') {
        const badge = createSevenTVBadgeFromEvent(id, obj.data?.host?.url);
        if (badge) s.badges = [...s.badges.filter((known) => known.id !== badge.id), badge];
      }
      if (obj.kind === 'PAINT') {
        const d = obj.data;
        const paint = parseSevenTVPaint({ ...d, id });
        if (paint) s.paints = [...s.paints.filter((known) => known.id !== paint.id), paint];
      }
    }
    if (data.type === 'entitlement.create') {
      if (!eventObject) return;
      const kind = eventObject.kind;

      // Personal emote sets are tracked separately; they must never be
      // stored as badge/paint refs (that clobbered every real paint ref).
      if (kind === 'EMOTE_SET') {
        if (cfg.sevenTVEmotesEnabled) rebuildSenders(personalEmoteStore.entitlement(true, eventObject, platform));
        return;
      }
      if (kind !== 'BADGE' && kind !== 'PAINT') return;
      /* One 7TV never described can't be drawn: what they wore stays until
         their look is asked for again. */
      if (!(kind === 'BADGE' ? s.badges : s.paints).some(({ id }) => id === eventObject.ref_id)) return;
      wear(eventObject, platform, () => eventObject.ref_id);
    }
    if (data.type === 'entitlement.delete') {
      if (!eventObject) return;
      const kind = eventObject.kind;
      if (kind === 'EMOTE_SET') {
        if (cfg.sevenTVEmotesEnabled) rebuildSenders(personalEmoteStore.entitlement(false, eventObject, platform));
        return;
      }
      if (kind !== 'BADGE' && kind !== 'PAINT') return;
      wear(eventObject, platform, (worn) => (worn === eventObject.ref_id ? undefined : worn));
    }
    if (data.type === 'cosmetic.delete') {
      const obj = eventObject;
      if (obj?.kind === 'BADGE') s.badges = s.badges.filter(b => b.id !== obj.id);
      if (obj?.kind === 'PAINT') s.paints = s.paints.filter(p => p.id !== obj.id);
    }


  }


  function open7TVEvents(
    initialUrl: string,
    platform: SevenTVPlatform,
    initialStvUserId: string | null,
    initialSetId: string | null,
    channelId: string,
    refreshState: () => Promise<{ sseUrl: string; stvUserId: string | null; setId: string | null }>,
  ) {
    let sseUrl = initialUrl;
    let stvUserId = initialStvUserId;
    let activeSetId = initialSetId;
    let sse = new EventSource(sseUrl);
    let closed = false;
    let reconnecting = false;

    const reconnectWithAuthoritativeState = async () => {
      if (closed || reconnecting) return;
      reconnecting = true;

      try {
        const next = await refreshState();
        if (next?.sseUrl) sseUrl = next.sseUrl;
        stvUserId = next?.stvUserId ?? null;
        activeSetId = next?.setId ?? null;
      } catch {
        // Keep the last known subscription URL when the provider is transiently unavailable.
      }

      if (!closed) {
        sse.close();
        sse = new EventSource(sseUrl);
        attach();
      }

      reconnecting = false;
    };

    let catalogRefreshRunning = false;
    let catalogRefreshNeeded = false;
    const refreshCatalogFromActiveSet = async () => {
      catalogRefreshNeeded = true;
      if (catalogRefreshRunning) return;
      catalogRefreshRunning = true;
      try {
        while (!closed && catalogRefreshNeeded) {
          catalogRefreshNeeded = false;
          try {
            const next = await refreshState();
            if (next) activeSetId = next.setId ?? null;
          } catch { /* Retain the last complete catalog. */ }
        }
      } finally {
        catalogRefreshRunning = false;
      }
    };

    const onDispatch = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const route = routeSevenTVDispatch(data, { activeSetId, stvUserId });
        if (route === 'channel-set') {
          void refreshCatalogFromActiveSet();
          return;
        }
        if (route === 'personal-set') {
          if (!cfg.sevenTVEmotesEnabled) return;
          if (data.type === 'emote_set.create') rebuildSenders(personalEmoteStore.createSet(data.body));
          else if (data.type === 'emote_set.update') rebuildSenders(personalEmoteStore.updateSet(data.body));
          else if (data.type === 'emote_set.delete') rebuildSenders(personalEmoteStore.deleteSet(data.body));
          return;
        }
        handle7TVDispatch(data, platform);

        // A user update can switch the broadcaster's active emote set.
        // Re-resolve the connection and rebuild the subscription so the old
        // set cannot remain active in this overlay session.
        if (route === 'broadcaster-user') {
          void reconnectWithAuthoritativeState();
        }
      } catch { /* malformed provider events are ignored locally */ }
    };

    const onHello = (e: MessageEvent) => {
      if (!stvUserId) return;
      try {
        const sessionId = JSON.parse(e.data)?.session_id;
        if (!sessionId) return;
        fetch(`https://7tv.io/v3/users/${stvUserId}/presences`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 1,
            passive: true,
            session_id: sessionId,
            data: { platform: platform.toUpperCase(), id: channelId },
          }),
        }).catch(() => { /* cosmetics degrade to delta-only */ });
      } catch { /* malformed hello */ }
    };

    const attach = () => {
      sse.addEventListener('dispatch', onDispatch);
      sse.addEventListener('hello', onHello);
      sse.onerror = () => {
        sse.close();
        if (closed) return;

        setTimeout(() => {
          if (closed) return;
          void reconnectWithAuthoritativeState();
        }, 3000);
      };
    };

    attach();
    cleanups.push(() => { closed = true; sse.close(); });

    return {
      /** Asks 7TV for the channel again (refreshState replaces the catalog)
       *  and moves the subscription to what it says. False while 7TV still
       *  doesn't answer. */
      resync: async (): Promise<boolean> => {
        if (closed) return true;
        let next: Awaited<ReturnType<typeof refreshState>>;
        try {
          next = await refreshState();
        } catch {
          return false;
        }
        if (closed) return true;
        stvUserId = next.stvUserId ?? null;
        activeSetId = next.setId ?? null;
        if (next.sseUrl && next.sseUrl !== sseUrl) {
          sseUrl = next.sseUrl;
          sse.close();
          sse = new EventSource(sseUrl);
          attach();
        }
        return true;
      },
    };
  }

  connectors.forEach(c => c.start());

  if (cfg.twitch) {
    hypeTrainPoller =
      startTwitchHypeTrainPoller({
        channel: cfg.twitch,
        onEvent:
          upsertHypeTrainEvent,
      });

    cleanups.push(
      hypeTrainPoller,
    );
  }

  if (cfg.fade !== false) {
    fadeScheduler = createMessageFadeScheduler({
      /* Screen order (oldest first); rows that have not been shown yet are
         not on screen, so they cannot be the one to fade next. */
      getMessages: () => {
        const onScreen = new Set(queues.presented.map((message) => message.id));
        return s.messages
          .filter((message) => message.category !== 'hypetrain' && onScreen.has(message.id))
          .map((message) => ({ id: message.id, timestamp: message.timestamp, shownAt: shownAtById.get(message.id) }));
      },
      fadeMs: (cfg.fade as number) * 1000,
      onFadingChange: (ids) => host.onFadingIds(ids),
      onRemove: (id) => {
        shownAtById.delete(id);
        s.messages = s.messages.filter((message) => message.id !== id);
        scheduleMessagePersistence();
        markDirty(); // removal uses the active flush policy
      },
    });
    // A connector may synchronously seed messages during start(). Arm the
    // first deadline once here even when addMessage ran before the scheduler
    // existed; later arrivals call wake() themselves.
    fadeScheduler.wake();
  }

  return () => {
    if (loaderMinimumTimer) clearTimeout(loaderMinimumTimer);
    if (loaderFadeTimer) clearTimeout(loaderFadeTimer);
    if (loaderMaximumTimer) clearTimeout(loaderMaximumTimer);
    if (flushInterval) clearInterval(flushInterval);
    if (flushFrame !== null) cancelAnimationFrame(flushFrame);
    if (flushFallback !== null) clearTimeout(flushFallback);
    stopBurstPresentationTicker();
    fadeScheduler?.stop();
    connectors.forEach(c => c.stop());
    cleanups.forEach(fn => fn());
    stopStreamMux();
  };
}
