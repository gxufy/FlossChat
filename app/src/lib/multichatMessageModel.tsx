/* UnifiedMessage → ParsedMessage: the one place that conversion happens.
 *
 * This was previously a closure inside the overlay route's connect effect, which
 * meant nothing else could perform the conversion without reimplementing it.
 * Five appearance settings are applied *here* rather than in ChatOverlay:
 *
 *   sevenTVEmotesEnabled     decides whether community emotes are swapped into
 *                            the text at all (by passing an empty emote list)
 *   sevenTVCosmeticsEnabled  decides whether a paint or 7TV badge is attached
 *   showCommunityBadges      decides whether community badge nodes
 *                            are rendered while leaving native badges untouched
 *   hideBadges               drops every badge (usernames only); paints stay
 *   twitchBadges & co.       the same per platform, or only the platform's
 *                            own subscriber/membership badge
 *   paintShadows             decides whether a paint contributes drop-shadows
 *   mentionColor             decides whether @tokens become coloured strongs
 *
 * A caller that skipped this step and built ParsedMessage values by hand would
 * therefore be unable to respond to any of those settings, however faithfully it
 * copied the rest. That is why the generator's preview renders fixtures through
 * this function instead of shipping pre-rendered nodes: the settings have to pass
 * through the same code on the way to the screen.
 *
 * `timestamp` is a parameter rather than a `Date.now()` call, so a
 * deterministic caller can supply a fixed instant; the overlay passes
 * `Date.now()`.
 *
 * Browser-safe — no server-only imports, no secrets, no network.
 */
import { buildBttvPaintStyle } from './bttvPaints';
import { buildChatterinoPlusPaintStyle } from './chatterinoPlusPaints';
import { chatNameKey, isChatBot } from './chatBots';
import { buildJilTVPaintStyle } from './jiltvCosmeticsContract';
import { shownBadgeSourceFor, shownPaintSourceFor } from './paintChoice';
import { buildSolrinoPaintStyle } from './solrinoPaintsContract';
import {
  type ParsedMessage,
  type SevenTVBadge,
  type SevenTVEmote,
  type SevenTVPaint,
} from './kick';
import {
  badgeParts,
  fallbackColor,
  isYouTubeOwner,
  mentionedName,
  mentionPart,
  messageTextParts,
  readableColor,
  type MentionContext,
} from './renderCore';
import { el, fragment, type ChatElement, type ChatPart } from './render/elementTree';
import { runtimeEventMessageVisible } from './multichatEventRuntime';
import { ensureStartupDebugPanel, reportStartupAcceptedMessage } from './startupDebug';
import { DEFAULT_TWITCH_GIF_SIZE_PX, twitchGifPart } from './twitchGif';
import type { Platform, RedeemedReward, UnifiedBadge, UnifiedMessage } from './types';
import type { MultichatBadgeMode } from './multichatConfig';
import { badgeProviderFromType, parseBadgeLayout } from './badgeLayout';
import { applyViewerBadgeLayout, isTwitchSubscriberSet, viewerBadgeSlot, viewerShowsBadge } from './viewerBadgeLayout';
import { withPersonalEmotes } from './sevenTVPersonalEmotes';
import {
  NO_COSMETICS,
  buildPaintStyle,
  type MessageCosmetics,
  type ThirdPartyEmoteCatalog,
} from './messageCosmetics';
import { anyEmoteService, emoteServices } from './emoteServices';
import { isSevenTVPlatform } from './sevenTVPlatforms';

/* The cosmetics data and paint CSS live in messageCosmetics.ts, so
   pages that only need them do not load the overlay renderer. Re-exported here
   for existing callers. */
export { NO_COSMETICS, buildPaintStyle, type MessageCosmetics, type ThirdPartyEmoteCatalog };

/** The subset of overlay configuration that changes how a message is built. */
export type MessageStyleConfig = {
  sevenTVEmotesEnabled: boolean;
  sevenTVCosmeticsEnabled: boolean;
  /** BTTV's and FFZ's emotes. Omitted follows sevenTVEmotesEnabled. */
  bttvEmotesEnabled?: boolean;
  ffzEmotesEnabled?: boolean;
  /** JilTV's emotes. Omitted means off. */
  jiltvEmotesEnabled?: boolean;
  /** JilTV paints. Omitted means on. */
  jiltvCosmeticsEnabled?: boolean;
  /** Shadows on JilTV paints. Omitted means on. */
  jiltvPaintShadows?: boolean;
  /** Solrino paints and their shadows. Omitted means on. */
  solrinoPaintsEnabled?: boolean;
  solrinoPaintShadows?: boolean;
  /** BTTV name effects and their shadows. Omitted means on. */
  bttvPaintsEnabled?: boolean;
  bttvPaintShadows?: boolean;
  /** Chatterino+ paints and their shadows. Omitted means on. */
  chatterinoPlusPaintsEnabled?: boolean;
  chatterinoPlusPaintShadows?: boolean;
  /** Omitted means on, preserving existing callers and old overlay URLs. */
  showCommunityBadges?: boolean;
  /** Twitch chatters' pronouns after their badges. Omitted means off. */
  pronouns?: boolean;
  /** Usernames only: no badges at all. Omitted means off. */
  hideBadges?: boolean;
  /** Badges on each platform's messages: all, none, or subscriber/member
   *  badges only. Omitted means all. hideBadges overrides them. */
  twitchBadges?: MultichatBadgeMode;
  youtubeBadges?: MultichatBadgeMode;
  kickBadges?: MultichatBadgeMode;
  tiktokBadges?: MultichatBadgeMode;
  rumbleBadges?: MultichatBadgeMode;
  xBadges?: MultichatBadgeMode;
  badgeLayout?: string;
  paintShadows: boolean;
  /** Retired query compatibility field; Twitch-supplied GIF metadata is always rendered. */
  gifs?: boolean;
  /** Independent Twitch GIF cap in pixels. */
  gifSize?: number;
};

/** The subset of overlay configuration that decides whether a message is shown. */
export type MessageFilterConfig = {
  /** Comma- or space-separated extra bot names to hide. */
  botNames: string;
  /** Comma- or space-separated built-in/extra bot names to permit. */
  permittedBots?: string;
  /** Comma- or space-separated usernames to hide. */
  userBL: string;
  /** Space-separated text prefixes to hide. */
  prefixBL: string;
  showSystemMsgs: boolean;
  showFirstMessages: boolean;
  showRedeems: boolean;
};

/**
 * Build the "should this message be displayed" predicate for a configuration.
 *
 * Kept outside the overlay's connect effect for the same reason as the
 * conversion above: these four settings — botNames, userBL, prefixBL, and the
 * system/redeem toggles — are applied *before* ChatOverlay ever sees a message,
 * so a preview that rendered a fixture list directly could not respond to any of
 * them. It would show a blacklisted name happily sitting on screen.
 *
 * Returns a fresh predicate rather than filtering a list, because the overlay
 * applies it to one arriving message at a time while the preview applies it to a
 * fixture array. Parsing the blacklists once per configuration rather than once
 * per message is deliberate.
 */
export function buildMessageFilter(
  cfg: MessageFilterConfig,
): (um: UnifiedMessage) => boolean {
  ensureStartupDebugPanel();
  const extraBots = new Set(
    (cfg.botNames || '')
      .split(',')
      .flatMap((b) => b.trim().split(' '))
      .map(chatNameKey)
      .filter(Boolean),
  );
  const permittedBots = new Set(
    (cfg.permittedBots || '')
      .split(',')
      .flatMap((b) => b.trim().split(/\s+/))
      .map(chatNameKey)
      .filter(Boolean),
  );
  const userBlacklist = new Set(
    (cfg.userBL || '').split(/[\s,]+/).map(chatNameKey).filter(Boolean),
  );
  const prefixBlacklist = (cfg.prefixBL || '').split(/\s+/).filter(Boolean);

  return (um: UnifiedMessage): boolean => {
    const names = [...new Set([
      um.senderUsername,
      um.senderDisplayName,
      um.username,
    ].map((value) => chatNameKey(value ?? '')).filter(Boolean))];
    if (names.some((name) => userBlacklist.has(name))) return false;
    const permitted = names.some((name) => permittedBots.has(name));
    if (!permitted && (isChatBot(um, names) || names.some((name) => extraBots.has(name)))) return false;
    /* Prefixes apply to chat only: an event card's text is composed by the
       connector, not typed by the chatter, so blacklisting "!" should not hide a
       subscription. */
    if (um.kind === 'chat' && prefixBlacklist.some((p) => um.text.startsWith(p))) return false;
    if (!runtimeEventMessageVisible(um)) return false;
    if (um.kind === 'system' && !cfg.showSystemMsgs) return false;
    if (um.firstMessage && !cfg.showFirstMessages) return false;
    if (um.redeem && !cfg.showRedeems) return false;
    return true;
  };
}

/** "redeemed Hydrate · 500": the reward's name as it is, never as emotes or mentions. */
function rewardParts({ title, cost, bits }: RedeemedReward): ChatPart[] {
  return [
    'redeemed ',
    el('strong', { style: { fontWeight: 800 } }, [title], { key: 'reward' }),
    ...(cost > 0 ? [` · ${cost.toLocaleString('en-US')}${bits ? ' Bits' : ''}`] : []),
  ];
}

function renderTwitchMessageBody(
  message: UnifiedMessage,
  emotes: SevenTVEmote[],
  mentions: MentionContext,
  gifSize: number,
): ChatPart[] {
  if (message.reward) return rewardParts(message.reward);
  if (message.platform !== 'twitch' || message.kind !== 'chat') {
    return messageTextParts(message, emotes, mentions);
  }

  if (message.twitchGifs?.length) {
    const chars = Array.from(message.text);
    const nodes: ChatPart[] = [];
    let cursor = 0;
    const renderTextRange = (start: number, end: number, key: string) => {
      if (end <= start) return;
      const rangeMessage: UnifiedMessage = {
        ...message,
        text: chars.slice(start, end).join(''),
        emotes: message.emotes.flatMap((emote) => (
          emote.begin >= start && emote.end <= end
            ? [{ ...emote, begin: emote.begin - start, end: emote.end - start }]
            : []
        )),
        twitchGifs: undefined,
        gifUrl: undefined,
      };
      nodes.push(fragment(key, messageTextParts(rangeMessage, emotes, mentions)));
    };

    for (let index = 0; index < message.twitchGifs.length; index += 1) {
      const gif = message.twitchGifs[index];
      if (gif.start < cursor || gif.end <= gif.start || gif.end > chars.length) continue;
      renderTextRange(cursor, gif.start, `gif-text-${index}`);
      const image = twitchGifPart(gif.url, gifSize, `twitch-native-gif-${gif.id}-${index}`);
      if (image) nodes.push(image);
      else renderTextRange(gif.start, gif.end, `gif-fallback-${index}`);
      cursor = gif.end;
    }
    renderTextRange(cursor, chars.length, 'gif-text-tail');
    return nodes;
  }

  if (message.gifUrl) {
    const image = twitchGifPart(message.gifUrl, gifSize);
    if (image) return [image];
  }
  return messageTextParts(message, emotes, mentions);
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

const BADGES_BY_ID = new WeakMap<SevenTVBadge[], Map<string, SevenTVBadge>>();
const PAINTS_BY_ID = new WeakMap<SevenTVPaint[], Map<string, SevenTVPaint>>();
const READABLE_COLOR_CACHE_MAX = 256;
const READABLE_COLORS = new Map<string, string>();

function badgeById(badges: SevenTVBadge[], id: string): SevenTVBadge | undefined {
  let lookup = BADGES_BY_ID.get(badges);
  if (!lookup) {
    lookup = new Map<string, SevenTVBadge>();
    for (const badge of badges) if (!lookup.has(badge.id)) lookup.set(badge.id, badge);
    BADGES_BY_ID.set(badges, lookup);
  }
  return lookup.get(id);
}

function paintById(paints: SevenTVPaint[], id: string): SevenTVPaint | undefined {
  let lookup = PAINTS_BY_ID.get(paints);
  if (!lookup) {
    lookup = new Map<string, SevenTVPaint>();
    for (const paint of paints) if (!lookup.has(paint.id)) lookup.set(paint.id, paint);
    PAINTS_BY_ID.set(paints, lookup);
  }
  return lookup.get(id);
}

/**
 * Chatter colors repeat heavily, especially on Twitch. Keep a small bounded
 * validation cache keyed by the exact upstream string. readableColor preserves
 * valid provider hex colours and returns an empty string for malformed values,
 * allowing the deterministic provider fallback to take over safely.
 */
function cachedReadableColor(color: string): string {
  const cached = READABLE_COLORS.get(color);
  if (cached !== undefined) return cached;
  const resolved = readableColor(color);
  if (READABLE_COLORS.size >= READABLE_COLOR_CACHE_MAX) {
    const oldest = READABLE_COLORS.keys().next().value as string | undefined;
    if (oldest !== undefined) READABLE_COLORS.delete(oldest);
  }
  READABLE_COLORS.set(color, resolved);
  return resolved;
}

/**
 * The colour a streamer's own chat messages would have, for mentions of them
 * before they chat: the name colour they chose, else the one the platform
 * gives a name without one (on Twitch the room id is the streamer's user id).
 */
export function streamerMentionColor(platform: Platform, senderId: string, username: string, chatColor?: string): string {
  return (chatColor ? cachedReadableColor(chatColor) : '')
    || cachedReadableColor(fallbackColor(platform, username, senderId));
}

const BADGE_MODE_KEY = {
  twitch: 'twitchBadges',
  youtube: 'youtubeBadges',
  kick: 'kickBadges',
  tiktok: 'tiktokBadges',
  rumble: 'rumbleBadges',
  x: 'xBadges',
} as const satisfies Record<Exclude<Platform, 'facebook' | 'instagram'>, keyof MessageStyleConfig>;

/** Which badges a message from this platform keeps. Hide all wins. */
function badgeModeFor(cfg: MessageStyleConfig, platform: Platform): MultichatBadgeMode {
  if (cfg.hideBadges) return 'none';
  /* Facebook and Instagram comments carry no badges. */
  if (platform === 'facebook' || platform === 'instagram') return 'all';
  const mode = cfg[BADGE_MODE_KEY[platform]];
  return mode === 'none' || mode === 'subs' ? mode : 'all';
}

/**
 * The platform's own subscriber or membership badge, exactly as the platform
 * marks it: Twitch's subscriber and founder sets, YouTube's member badge,
 * Kick's, TikTok's, Rumble's and X's subscriber badge. Roles, VIP, gifter, donor and every
 * community badge are not.
 */
function isNativeSubscriberBadge(platform: Platform, badge: UnifiedBadge): boolean {
  if (badge.type.startsWith('community:')) return false;
  return platform === 'twitch' ? isTwitchSubscriberSet(badge.type) : badge.type === 'subscriber';
}

/** A message's badges for its badge mode (subscriber-only keeps only those). */
function badgesForMode(um: UnifiedMessage, mode: MultichatBadgeMode): UnifiedBadge[] {
  if (mode === 'none') return [];
  if (mode === 'all') return um.badges;
  const kept = um.badges.filter((badge) => isNativeSubscriberBadge(um.platform, badge));
  /* TikTok says who subscribes, but not which of its badge images is the
     subscriber one; those subscribers get the overlay's subscriber badge. */
  if (!kept.length && um.platform === 'tiktok' && um.subscriber) return [{ type: 'subscriber' }];
  return kept;
}

/**
 * Convert one normalized message into the renderable form ChatOverlay consumes.
 *
 * Side effect, and it is load-bearing: the author's resolved colour is recorded
 * in `mentions.colors` under their lowercased name. That is how mention colouring
 * works — a mention only takes a colour if that chatter has been seen already —
 * so callers must convert a list in display order and reuse one context across
 * it, exactly as the overlay does.
 */
export function buildParsedMessage(
  um: UnifiedMessage,
  cfg: MessageStyleConfig,
  cosmetics: MessageCosmetics,
  mentions: MentionContext,
  timestamp: number,
): ParsedMessage {
  reportStartupAcceptedMessage(um);
  const layout = parseBadgeLayout(cfg.badgeLayout);
  /* The badge choice for the platform the line shows as (preview lines can
     show as another platform). Hide all: nothing is visible, so no badge of
     any kind is kept or drawn, while names, colours and paints below are
     unchanged. Subscribers only: the platform's own subscriber or membership
     badge, where the streamer's layout shows platform badges. */
  const mode = badgeModeFor(cfg, um.displayPlatform ?? um.platform);
  const visible = new Set(mode === 'none'
    ? []
    : layout
        .filter((entry) => entry.visible && (mode === 'all' || entry.provider === 'platform'))
        .map((entry) => entry.provider));
  const grouped = new Map<string, UnifiedMessage['badges']>();
  for (const badge of badgesForMode(um, mode)) {
    if (cfg.showCommunityBadges === false && badge.type.startsWith('community:')) continue;
    /* JilTV's badge is one of its cosmetics: off with them. */
    if (cfg.jiltvCosmeticsEnabled === false && badge.type.startsWith('community:jiltv:')) continue;
    /* bChat's badges stay hidden until the chatter shows them on /badges. */
    if (!viewerShowsBadge(badge, um.viewerBadgeLayout)) continue;
    const provider = badgeProviderFromType(badge.type);
    if (!visible.has(provider)) continue;
    const bucket = grouped.get(provider) ?? [];
    bucket.push(badge);
    grouped.set(provider, bucket);
  }

  let background = '';
  let filter = '';
  let sevenTVPaint: { background: string; filter: string } | null = null;
  let sevenTVBadge: ChatElement | null = null;
  const senderKey = `${um.platform}:${um.senderId}`;
  /* Outside Twitch: what the chatter's linked accounts wear (linkedLooks). */
  const linked = um.platform === 'twitch' ? undefined : cosmetics.linkedLooks?.get(senderKey);
  const twitchKey = um.platform === 'twitch' ? senderKey : linked?.twitchId ? `twitch:${linked.twitchId}` : '';
  /* The paint the chatter picked for FlossChat on /badges. */
  const paintPick = um.platform === 'twitch' ? um.flosschatPaint : linked?.pick;

  if (
    isSevenTVPlatform(um.platform) &&
    cfg.sevenTVCosmeticsEnabled &&
    um.senderId
  ) {
    const entitlement = cosmetics.entitlements[senderKey];
    if (entitlement) {
      if (entitlement.badge && visible.has('7tv')) {
        const badge = badgeById(cosmetics.badges, entitlement.badge);
        if (badge) {
          sevenTVBadge = el('img', {
            class: 'ck-badge-img',
            src: badge.image,
            alt: '7tv badge',
            title: '7TV badge',
            width: 72,
            height: 72,
          }, undefined, { key: '7tv-badge', onError: 'hide' });
        }
      }
      if (entitlement.paint) {
        const paint = paintById(cosmetics.paints, entitlement.paint);
        if (paint) {
          const style = buildPaintStyle(paint, cfg.paintShadows);
          if (style.background) sevenTVPaint = style;
        }
      }
    }
  }

  const upstreamColor = um.color ? cachedReadableColor(um.color) : '';
  const fallback = upstreamColor
    ? ''
    : fallbackColor(um.platform, um.username, um.senderId);
  const displayColor = upstreamColor || cachedReadableColor(fallback);

  /* JilTV paint (its own release gate, set by the Twitch connector), while
     JilTV Cosmetics is on, with its own shadows setting; Solrino paint and
     BTTV effect the same way. A chatter wearing several shows 7TV's, then
     JilTV's, Solrino's, BTTV's, then Chatterino+'s, unless they asked for another here
     or on /badges; their pick on /badges can also be no paint (paintChoice.ts). */
  const jiltvPaint = um.platform === 'twitch' ? um.jiltvPaint : linked?.jiltvPaint;
  const jiltv = jiltvPaint && cfg.jiltvCosmeticsEnabled !== false
    ? buildJilTVPaintStyle(jiltvPaint, cfg.jiltvPaintShadows !== false, prefersReducedMotion())
    : null;
  const solrinoPaint = um.platform === 'twitch' ? um.solrinoPaint : linked?.solrinoPaint;
  const solrino = solrinoPaint && cfg.solrinoPaintsEnabled !== false
    ? buildSolrinoPaintStyle(solrinoPaint, cfg.solrinoPaintShadows !== false, prefersReducedMotion())
    : null;
  const bttvId = cfg.bttvPaintsEnabled !== false
    ? cosmetics.bttvPaints?.get(senderKey) ?? cosmetics.bttvPaints?.get(twitchKey)
    : undefined;
  const bttv = bttvId
    ? buildBttvPaintStyle(bttvId, displayColor, cfg.bttvPaintShadows !== false, prefersReducedMotion())
    : null;
  const plusPaint = um.platform === 'twitch' ? um.chatterinoPlusPaint : linked?.chatterinoPlusPaint;
  const plus = plusPaint && cfg.chatterinoPlusPaintsEnabled !== false
    ? buildChatterinoPlusPaintStyle(plusPaint, displayColor, cfg.chatterinoPlusPaintShadows !== false, prefersReducedMotion())
    : null;
  const shown = shownPaintSourceFor(
    {
      '7tv': Boolean(sevenTVPaint),
      jiltv: Boolean(jiltv?.background),
      solrino: Boolean(solrino?.background),
      bttv: Boolean(bttv?.background),
      chatterinoplus: Boolean(plus),
    },
    cosmetics.paintSources?.get(senderKey),
    paintPick,
  );
  const moving = shown === 'bttv' ? bttv : shown === 'chatterinoplus' ? plus : null;
  const sized = shown === 'jiltv' ? jiltv : shown === 'solrino' ? solrino : moving;
  if (sized) {
    ({ background, filter } = sized);
  } else if (shown === '7tv' && sevenTVPaint) {
    ({ background, filter } = sevenTVPaint);
  }
  const paintSizing = {
    ...(sized?.size ? { backgroundSize: sized.size } : {}),
    ...(sized?.repeat ? { backgroundRepeat: sized.repeat } : {}),
    ...(moving === plus && plus?.position ? { backgroundPosition: plus.position } : {}),
    ...(moving?.animation ? { animation: moving.animation } : {}),
  };

  const badgeNodes: ChatPart[] = [];
  /* A Twitch chatter's own badge layout (made on FlossChat's /badges, else
     Moltorino's) hides kinds they hid and puts theirs in their order, inside
     what the streamer's layout shows, while their line shows all badges. */
  const viewerLayout = um.platform === 'twitch' && mode === 'all' ? um.viewerBadgeLayout : undefined;
  /* Of the 7TV and JilTV badges still shown after both layouts, one shows:
     7TV's, unless the chatter picked JilTV's (or neither) on /badges, as
     with paints. */
  const viewerHidden: readonly string[] = viewerLayout?.hidden ?? [];
  const viewerHides = (slot: string | null) => slot !== null && viewerHidden.includes(slot);
  const jiltvBadges = (grouped.get('jiltv') ?? []).filter((badge) => (
    !viewerHides(viewerLayout ? viewerBadgeSlot(badge, viewerLayout.scheme) : null)
  ));
  const shownBadge = shownBadgeSourceFor(
    Boolean(sevenTVBadge) && !viewerHides('7'),
    jiltvBadges.length > 0,
    um.platform === 'twitch' ? um.flosschatBadge : undefined,
  );
  if (shownBadge !== '7tv') sevenTVBadge = null;
  if (shownBadge !== 'jiltv') grouped.delete('jiltv');
  const placed: { slot: string | null; value: ChatPart[] }[] = [];
  for (const entry of layout) {
    if (!entry.visible) continue;
    if (entry.provider === '7tv') {
      if (sevenTVBadge) placed.push({ slot: '7', value: [sevenTVBadge] });
      continue;
    }
    const badges = grouped.get(entry.provider);
    if (!badges?.length) continue;
    if (!viewerLayout) {
      placed.push({ slot: null, value: badgeParts({ ...um, badges }, cosmetics.channel?.subscriber_badges ?? []) });
      continue;
    }
    for (const badge of badges) {
      const index = placed.length;
      placed.push({
        slot: viewerBadgeSlot(badge, viewerLayout.scheme),
        /* One badge at a time, so keys get a per-badge prefix to stay unique. */
        value: badgeParts({ ...um, badges: [badge] }, cosmetics.channel?.subscriber_badges ?? [])
          .map((node) => ({ ...node, key: `v${index}-${node.key ?? ''}` })),
      });
    }
  }
  for (const nodes of viewerLayout ? applyViewerBadgeLayout(placed, viewerLayout) : placed.map((item) => item.value)) {
    badgeNodes.push(...nodes);
  }
  if (cfg.pronouns && !cfg.hideBadges && um.pronouns && um.platform === 'twitch') {
    badgeNodes.push(el('span', { class: 'ck-pronouns' }, [um.pronouns], { key: 'pronouns' }));
  }
  // YouTube may include @ in authorName; keep it in the normalized message for
  // commands/moderation, but do not show the handle marker as part of the name.
  const displayUsername = um.platform === 'youtube' ? um.username.replace(/^@/, '') : um.username;
  // mention map: remember every chatter's color under each name they can be
  // mentioned by: the shown name, its upstream spelling, and the account's
  // login and display name (a Twitch name shown as "login (Display)", and a
  // TikTok nickname, are mentioned by login).
  const mentionKeys: string[] = [];
  for (const name of [um.username, displayUsername, um.senderUsername, um.senderDisplayName]) {
    const key = name?.toLowerCase();
    if (key && !mentionKeys.includes(key)) mentionKeys.push(key);
  }
  for (const key of mentionKeys) mentions.colors.set(key, displayColor);
  /* Their paint goes with them: an @mention of a painted chatter shows the
     same paint. A chatter who took theirs off is shown in plain colour again. */
  if (mentions.paints) {
    for (const key of mentionKeys) {
      if (background) mentions.paints.set(key, { background, filter, ...paintSizing });
      else mentions.paints.delete(key);
    }
  }
  /* The list holds only the services switched on (multichatRuntime). */
  const services = emoteServices(cfg);
  const messageEmotes = anyEmoteService(services) ? cosmetics.emotes[um.platform] ?? [] : [];
  /* The sender's personal 7TV emotes (and their BTTV Pro ones) apply
     to their own words only (not to a quoted reply, which is someone else's
     message). On a shared name the channel's emote wins, then 7TV's. */
  const sevenTVPersonal = isSevenTVPlatform(um.platform) && services.sevenTV && um.senderId
    ? withPersonalEmotes(messageEmotes, cosmetics.personalEmotes?.[senderKey])
    : messageEmotes;
  const bttvPersonal = cosmetics.bttvPersonalEmotes?.[senderKey] ?? cosmetics.bttvPersonalEmotes?.[twitchKey];
  const senderEmotes = services.bttv && um.senderId
    ? withPersonalEmotes(sevenTVPersonal, bttvPersonal)
    : sevenTVPersonal;
  const message = renderTwitchMessageBody(
    um,
    senderEmotes,
    mentions,
    cfg.gifSize ?? DEFAULT_TWITCH_GIF_SIZE_PX,
  );

  const replyName = um.reply?.username.replace(/^@/, '') ?? '';
  const replyMention = um.reply ? mentionPart(`@${replyName}`, mentions, 'reply-mention') : null;
  const replyAuthor = um.reply ? mentionPart(`@${replyName}`, mentions, 'reply-author', replyName) : null;
  /* Twitch starts every reply's text with "@name"; then the "@mention"
     reply style must not add a second one. */
  const firstWord = um.reply ? um.text.trimStart().split(/\s/, 1)[0] ?? '' : '';
  const replyInText = Boolean(um.reply && firstWord.startsWith('@')
    && [um.reply.username, um.reply.login].some((name) => name && mentionedName(firstWord) === mentionedName(name)));
  const reply = um.reply
    ? {
        ...um.reply,
        /* The "@name" a reply starts with, coloured like any mention. */
        ...(replyMention ? { mention: replyMention } : {}),
        /* The same name at the start of the quoted line. */
        ...(replyAuthor ? { author: replyAuthor } : {}),
        ...(replyInText ? { inText: true } : {}),
        renderedText: um.reply.text
          ? messageTextParts(
              {
                ...um,
                text: um.reply.text,
                emotes: um.reply.emotes ?? [],
                reply: undefined,
                twitchGifs: undefined,
                gifUrl: undefined,
              },
              messageEmotes,
              mentions,
            )
          : [],
      }
    : undefined;

  return {
    id: `${um.platform}:${um.id}`,
    platform: um.platform,
    ...(um.displayPlatform ? { displayPlatform: um.displayPlatform } : {}),
    senderId: um.senderId,
    kind: um.kind,
    category: um.category,
    hypeTrain: um.hypeTrain,
    twitchCheer: um.twitchCheer,
    twitchSubscription: um.twitchSubscription,
    twitchSubscriptionTransition: um.twitchSubscriptionTransition,
    twitchGift: um.twitchGift,
    twitchRaid: um.twitchRaid,
    twitchAnnouncement: um.twitchAnnouncement,
    twitchMilestone: um.twitchMilestone,
    redeem: um.redeem,
    ...(um.reward ? { reward: true } : {}),
    ...(um.gigantifiedEmote ? { gigantifiedEmote: true } : {}),
    avatar: um.avatar,
    sourceChannel: um.sourceChannel,
    reply,
    raw: um,
    timestamp,
    identity: {
      username: displayUsername,
      color: displayColor,
      background,
      filter,
      ...paintSizing,
      badges: badgeNodes,

      ...(isYouTubeOwner(um) ? { namePill: '#ffd600|#111111' } : {}),
    },
    message,
  };
}
