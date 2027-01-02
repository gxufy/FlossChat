/* Authoritative MultiChat configuration module.
 *
 * Two responsibilities:
 *
 *   1. Parsing — the overlay query schema. Every parameter, numeric alias,
 *      boolean coercion, and transform stays centralized here.
 *   2. Serialization — buildMultichatQuery.
 *
 * CRISP CHAT DEFAULT
 *
 * New overlays use Open Sans, the compact medium preset, and no shadow or
 * stroke by default. Message text starts semibold while the existing Bold
 * messages control remains available as an explicit heavier option.
 *
 * RETIRED PIN PARAMETERS
 *
 * showPinEnabled and pinPlatforms remain accepted in the schema and retained in
 * the public style types so old links and callers do not fail validation, but
 * they normalize to disabled values and are no longer serialized by the site.
 * This makes old `showPinEnabled=true` URLs harmless instead of leaving a hidden
 * path that can turn pins back on.
 *
 * Browser-safe — no server-only imports, no secrets.
 */
import * as z from 'zod/mini';
import { googleFontValue } from './overlayFonts';
import { DEFAULT_TWITCH_GIF_SIZE_PX, normalizeTwitchGifSize } from './twitchGifConfig';
import { normalizeBadgeLayout } from './badgeLayout';
import { lastQueryValues } from './lastQueryValue';
import { facebookPageName } from './facebookPageName';
import { instagramName } from './instagramName';
import { rumbleTarget } from './rumbleStream';
import { xTarget } from './xBroadcast';

/** Supported chat platforms. */
export const MULTICHAT_PLATFORMS = ['kick', 'twitch', 'youtube', 'tiktok', 'rumble', 'facebook', 'instagram', 'x'] as const;

export type MultichatPlatform = (typeof MULTICHAT_PLATFORMS)[number];

/* ------------------------------------------------------------------ */
/* Authoritative enum tuples                                           */
/* ------------------------------------------------------------------ */

/*
 * The value sets the parser accepts, extracted from the schema transforms
 * below so a workspace catalog can reference them instead of restating them.
 *
 * Order is load-bearing twice over: it is the order the legacy numeric aliases
 * map to (1-based index), and it is the order the generator's own <select>
 * elements list. Both were already true of the inline arrays these replace, so
 * nothing about parsing changed — only where the values live.
 */

/** `textShadow=` values. Legacy aliases 1–4. */
export const MULTICHAT_TEXT_SHADOWS = ['none', 'small', 'medium', 'large'] as const;

/** `textSize=` values. Legacy aliases 1–3. */
export const MULTICHAT_TEXT_SIZES = ['small', 'medium', 'large'] as const;

/** Optional pixel override layered over the three legacy text-size presets. */
export const MULTICHAT_TEXT_SIZE_PX_MIN = 24;
export const MULTICHAT_TEXT_SIZE_PX_MAX = 64;
export const MULTICHAT_TEXT_SIZE_PX_BY_PRESET = {
  small: 24,
  medium: 34,
  large: 48,
} as const;

/** CSS font weights exposed by the Typography Style control. */
export const MULTICHAT_FONT_WEIGHTS = [
  '100', '200', '300', '400', '500', '600', '700', '800', '900',
] as const;

/** Text transforms exposed by the Typography segmented control. */
export const MULTICHAT_TEXT_TRANSFORMS = [
  'none', 'uppercase', 'lowercase', 'capitalize',
] as const;

/** `animation=` values. Legacy aliases 1–3. */
export const MULTICHAT_ANIMATIONS = ['none', 'slide', 'fade'] as const;

/** Optional horizontal entrance applied independently of the main animation. */
export const MULTICHAT_ENTRY_ANIMATIONS = ['none', 'slideRight', 'slideLeft'] as const;

/** `stroke=` values. Legacy aliases 1–5. */
export const MULTICHAT_STROKES = ['none', 'thin', 'medium', 'thick', 'thicker'] as const;

/**
 * `sourceTag=` values, in parser order.
 *
 * All four are implemented by the overlay, and the generator reaches all four
 * through MultichatWorkspaceStyle. MULTICHAT_GENERATOR_DEFAULTS still holds the
 * legacy boolean, which can only express `icon` (by omitting the parameter) and
 * `none`; it is kept so already-copied URLs keep serializing identically.
 */
export const MULTICHAT_SOURCE_TAGS = ['none', 'dot', 'label', 'icon'] as const;

/**
 * The same four values in workspace display order, strongest tag first.
 *
 * Separate from MULTICHAT_SOURCE_TAGS because that tuple's order is the
 * parser's and carries no legacy numeric aliases to preserve. A test asserts
 * the two hold exactly the same set, so this cannot drift into a different
 * vocabulary.
 */
export const MULTICHAT_SOURCE_TAG_ORDER = ['icon', 'dot', 'label', 'none'] as const;

/**
 * Per-platform badge choices (`twitchBadges=`, `youtubeBadges=`, `kickBadges=`,
 * `tiktokBadges=`, `rumbleBadges=`, `xBadges=`): every badge the other settings
 * allow, none, or only the platform's own subscriber or membership badge. `all` is the default and is
 * never written into a URL, so links made before these existed are unchanged.
 */
export const MULTICHAT_BADGE_MODES = ['all', 'none', 'subs'] as const;

/** The badge-choice parameter for each platform, in generator display order. */
export const MULTICHAT_BADGE_MODE_PARAMS = {
  twitch: 'twitchBadges',
  youtube: 'youtubeBadges',
  kick: 'kickBadges',
  tiktok: 'tiktokBadges',
  rumble: 'rumbleBadges',
  x: 'xBadges',
} as const;

/** `replyStyle=` values. `full` preserves the existing GXUFY reply layout. */
export const MULTICHAT_REPLY_STYLES = ['full', 'mention', 'off'] as const;

/** Restore-history limits. Live chat keeps its existing independent safety cap. */
export const MULTICHAT_MAX_MESSAGE_LINES = 100;

export function normalizeMaxMessageLines(value: unknown): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return MULTICHAT_MAX_MESSAGE_LINES;
  return Math.min(MULTICHAT_MAX_MESSAGE_LINES, Math.max(1, parsed));
}

export function normalizeMaxMessageAge(value: unknown): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** `font=` values, in generator display order. Legacy aliases 1–12 stay pinned. */
export const MULTICHAT_FONTS = [
  'baloo',
  'segoe',
  'roboto',
  'lato',
  'noto',
  'sourcecode',
  'impact',
  'comfortaa',
  'dancing',
  'indieflower',
  'opensans',
  'alsina',
  'geist',
] as const;

export type MultichatTextShadow = (typeof MULTICHAT_TEXT_SHADOWS)[number];
export type MultichatTextSize = (typeof MULTICHAT_TEXT_SIZES)[number];
export type MultichatFontWeight = (typeof MULTICHAT_FONT_WEIGHTS)[number];
export type MultichatTextTransform = (typeof MULTICHAT_TEXT_TRANSFORMS)[number];
export type MultichatAnimation = (typeof MULTICHAT_ANIMATIONS)[number];
export type MultichatEntryAnimation = (typeof MULTICHAT_ENTRY_ANIMATIONS)[number];
export type MultichatStroke = (typeof MULTICHAT_STROKES)[number];
export type MultichatSourceTag = (typeof MULTICHAT_SOURCE_TAGS)[number];
export type MultichatFont = (typeof MULTICHAT_FONTS)[number];
export type MultichatBadgeMode = (typeof MULTICHAT_BADGE_MODES)[number];
export type MultichatBadgeModeParam =
  (typeof MULTICHAT_BADGE_MODE_PARAMS)[keyof typeof MULTICHAT_BADGE_MODE_PARAMS];

/** A badge choice from a URL or saved state; anything else is `all`. */
export function normalizeMultichatBadgeMode(value: unknown): MultichatBadgeMode {
  return (MULTICHAT_BADGE_MODES as readonly unknown[]).includes(value)
    ? value as MultichatBadgeMode
    : 'all';
}

/** Parse and clamp a pixel text-size override; malformed values stay unset. */
export function normalizeMultichatTextSizePx(value: unknown): number | null {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) return null;
  return Math.min(
    MULTICHAT_TEXT_SIZE_PX_MAX,
    Math.max(MULTICHAT_TEXT_SIZE_PX_MIN, parsed),
  );
}

/** Pixel value represented by an old small/medium/large URL. */
export function legacyMultichatTextSizePx(value: unknown): number {
  const preset = (MULTICHAT_TEXT_SIZES as readonly unknown[]).includes(value)
    ? value as MultichatTextSize
    : 'medium';
  return MULTICHAT_TEXT_SIZE_PX_BY_PRESET[preset];
}

/**
 * The legacy numeric alias map for a tuple: '1' → first value, and so on.
 *
 * Derived rather than written out, which is what keeps an alias from ever
 * pointing at the wrong value. Produces exactly the maps that were inline here
 * before.
 */
function numericAliases(values: readonly string[]): Record<string, string> {
  return Object.fromEntries(values.map((value, index) => [String(index + 1), value]));
}

/** Resolve a raw parameter through its aliases, then its value set. */
function fromEnum<T extends string>(
  raw: string | undefined,
  values: readonly T[],
  fallback: T,
): T {
  const aliased = numericAliases(values)[raw ?? ''];
  if (aliased !== undefined) return aliased as T;
  return (values as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
}

/* ------------------------------------------------------------------ */
/* Parser                                                             */
/* ------------------------------------------------------------------ */

/* zod's small build: the overlay loads this file, and the full one is several
   times larger. */
const text = z.optional(z.string());
/** A parameter read from its text, or from undefined when the link leaves it out. */
function param<T>(read: (value: string | undefined) => T) {
  return z.pipe(text, z.transform(read));
}

const MultichatQuerySchemaBase = z.object({
  /** legacy param — same as kick= */
  channel: text,
  kick: text,
  twitch: text,
  youtube: text,
  tiktok: text,
  /** A connected Rumble channel's name, or one live stream by its video's number (rumble.com/chat/popup/<number>). */
  rumble: text,
  /** A Facebook Page its owner connected, by its username or id (facebook.com/<name>). */
  facebook: text,
  /** An Instagram account its owner connected, by its username. */
  instagram: text,
  /** A connected X account's username, or one live stream by its id (x.com/i/broadcasts/<id>). */
  x: text,
  sevenTVCosmeticsEnabled: param(v => v !== 'false'),
  sevenTVEmotesEnabled: param(v => v !== 'false'),
  /* BTTV's and FFZ's emotes. Left out they follow 7TV's switch, which covered
     them before they had their own. */
  bttvEmotesEnabled: param(v => v === undefined ? undefined : v !== 'false'),
  ffzEmotesEnabled: param(v => v === undefined ? undefined : v !== 'false'),
  /* JilTV's emotes. Off unless the link turns them on. */
  jiltvEmotesEnabled: param(v => v === 'true'),
  /* JilTV name paints (where the build has them). On unless turned off. */
  jiltvCosmeticsEnabled: param(v => v !== 'false'),
  /* Solrino name paints. On unless turned off. */
  solrinoPaintsEnabled: param(v => v !== 'false'),
  /* BTTV Pro name effects. On unless turned off. */
  bttvPaintsEnabled: param(v => v !== 'false'),
  /* Chatterino+ name paints. On unless turned off. */
  chatterinoPlusPaintsEnabled: param(v => v !== 'false'),
  /* Community/community badges (Chatterino, FFZ community, Homies, etc.). */
  showCommunityBadges: param(v => v !== 'false'),
  /* Twitch chatters' pronouns from pr.alejo.io. */
  pronouns: param(v => v === 'true'),
  /* Usernames only: no badges at all, from any platform or provider. */
  hideBadges: param(v => v === 'true'),
  /* Badges per platform, by the platform the message came from. */
  twitchBadges: param(normalizeMultichatBadgeMode),
  youtubeBadges: param(normalizeMultichatBadgeMode),
  kickBadges: param(normalizeMultichatBadgeMode),
  tiktokBadges: param(normalizeMultichatBadgeMode),
  rumbleBadges: param(normalizeMultichatBadgeMode),
  xBadges: param(normalizeMultichatBadgeMode),
  badgeLayout: text,
  textShadow: param(v =>
    fromEnum(v, MULTICHAT_TEXT_SHADOWS, 'large')),
  textSize: param(v =>
    fromEnum(v, MULTICHAT_TEXT_SIZES, 'medium')),
  textSizePx: param(v =>
    v === undefined ? undefined : normalizeMultichatTextSizePx(v) ?? undefined),
  /** Kept raw until the outer transform resolves numeric aliases. */
  animation: text,
  /** Optional horizontal entrance, resolved separately from `animation`. */
  entryAnimation: text,
  /* Retired compatibility parameter: pins can no longer be enabled by a URL. */
  showPinEnabled: param(() => false),
  /* Platform event cards/popups. Omitted means ON for backward compatibility. */
  showSystemMsgs: param(v => v !== 'false'),
  
  mentionColor: param(v => v !== 'false'),
  /* chat background: 'transparent' (default) or a hex color like 191919 */
  bgColor: param(v =>
    /^[0-9a-fA-F]{6}$/.test(v ?? '') ? `#${v}` : ''),
  /* Event visibility controls. Omitted means ON for backward compatibility. */
  showFirstMessages: param(v => v !== 'false'),
  /* Channel-point / reward redeems (currently Twitch + Kick). */
  showRedeems: param(v => v !== 'false'),
  
  sourceTag: param(v =>
    ((MULTICHAT_SOURCE_TAGS as readonly string[]).includes(v ?? '')
      ? v!
      : 'icon') as MultichatSourceTag),
  /* profile pictures (yt/tiktok) — off by default */
  showAvatars: param(v => v === 'true'),
  /* Preset aliases remain accepted, while a custom family passes through to
     the safe Google Fonts resolver in overlayFonts.ts. */
  font: param(v =>
    (numericAliases(MULTICHAT_FONTS.slice(0, 12))[v ?? ''] ?? v?.trim()) || 'opensans'),
  stroke: param(v =>
    fromEnum(v, MULTICHAT_STROKES, 'none')),
  emoteScale: param(v => { const n = parseFloat(v ?? ''); return isNaN(n) ? 1 : n; }),
  /* Retained only so old bookmarked URLs continue to parse. Rendering is always on. */
  gifs: param(v => v === '1' || v === 'true'),
  gifSize: param(v => normalizeTwitchGifSize(v)),
  fade: param(v => { const n = parseInt(v ?? ''); return isNaN(n) ? (false as const) : n; }),
  
  msgBold: param(v => v !== 'false'),
  msgCaps: param(v => v === 'true'),
  /* Undefined preserves legacy msgBold/name weights. An explicit modern
     weight is authoritative all the way through the renderer. */
  fontWeight: param(v =>
    v !== undefined && (MULTICHAT_FONT_WEIGHTS as readonly string[]).includes(v)
      ? v as MultichatFontWeight
      : undefined),
  textTransform: param(v =>
    fromEnum(v, MULTICHAT_TEXT_TRANSFORMS, 'none')),
  fontItalic: param(v => v === 'true'),
  
  /** Legacy right-entrance alias retained for bookmarked OBS URLs. */
  msgSlideIn: text,
  
  smoothScroll: param(v => v === '1' || v === 'true'),
  /* Twitch Shared Chat partner messages + source-streamer avatars. Default ON; explicit false/0 disables it. */
  sharedChatEnabled: param(v => v !== '0' && v !== 'false'),
  replyStyle: param(v => fromEnum(v, MULTICHAT_REPLY_STYLES, 'full')),
  restoreOnReload: param(v => v === '1' || v === 'true'),
  maxMessageLines: param(normalizeMaxMessageLines),
  maxMessageAge: param(normalizeMaxMessageAge),
  fontColor: param(v =>
    /^[0-9a-fA-F]{6}$/.test(v ?? '') ? `#${v}` : ''),
  paintShadows: param(v => v !== 'false'),
  /* Shadows on JilTV paints; paintShadows is 7TV's. */
  jiltvPaintShadows: param(v => v !== 'false'),
  solrinoPaintShadows: param(v => v !== 'false'),
  bttvPaintShadows: param(v => v !== 'false'),
  chatterinoPlusPaintShadows: param(v => v !== 'false'),
  modAction: param(v => v !== 'false'),
  userBL: param(v => v ?? ''),
  prefixBL: param(v => v ?? ''),
  /* Retired compatibility parameter: platform pin selections are ignored. */
  pinPlatforms: param(() => [] as string[]),
  hideNames: param(v => v === 'true'),
  botNames: param(v => v ?? ''),
  permittedBots: param(v => v ?? ''),
  /* compatibility-only: parsed, read by no runtime code */
  ttsEnabled: param(v => v !== 'false'),
});

export const MultichatQuerySchema = z.pipe(MultichatQuerySchemaBase, z.transform(({
  animation,
  entryAnimation,
  msgSlideIn,
  ...config
}: z.output<typeof MultichatQuerySchemaBase>) => {
  const explicitEntry = (MULTICHAT_ENTRY_ANIMATIONS as readonly string[]).includes(
    entryAnimation ?? '',
  )
    ? entryAnimation as MultichatEntryAnimation
    : undefined;
  return {
    ...config,
    bttvEmotesEnabled: config.bttvEmotesEnabled ?? config.sevenTVEmotesEnabled,
    ffzEmotesEnabled: config.ffzEmotesEnabled ?? config.sevenTVEmotesEnabled,
    fontWeight: config.fontWeight,
    animation: fromEnum(animation, MULTICHAT_ANIMATIONS, 'slide'),
    entryAnimation: explicitEntry
      ?? (msgSlideIn === '1' || msgSlideIn === 'true' ? 'slideRight' : 'none'),
  };
}));

/** A fully parsed MultiChat overlay configuration. */
export type MultichatConfig = z.infer<typeof MultichatQuerySchema>;

/**
 * Parameters that are parsed purely for URL compatibility and read by no
 * runtime code at HEAD. Kept so existing URLs carrying them still parse.
 */
export const MULTICHAT_UNREAD_PARAMS = [
  'ttsEnabled',
] as const;

/**
 * Parse a `router.query`-shaped object into a MultiChat configuration.
 *
 * Returns zod's discriminated result. A repeated parameter counts with its
 * last value (lib/lastQueryValue; it used to fail the whole address, leaving
 * a blank overlay), and unknown keys are stripped rather than rejected.
 */
export function safeParseMultichatConfig(query: unknown) {
  return MultichatQuerySchema.safeParse(lastQueryValues(query));
}

/** The kick channel, honouring the legacy `channel=` alias. */
export function multichatKickChannel(config: MultichatConfig): string {
  return config.kick || config.channel || '';
}

/**
 * How many platforms a parsed configuration actually names.
 *
 * This is the overlay/generator mode switch: zero means the route renders the
 * generator, one or more means it renders the overlay.
 */
export function multichatPlatformCount(config: MultichatConfig): number {
  return [
    multichatKickChannel(config),
    config.twitch,
    config.youtube,
    config.tiktok,
    config.rumble,
    config.facebook,
    config.instagram,
    config.x,
  ].filter(Boolean).length;
}

/** True when a parsed configuration names at least one platform channel. */
export function hasConfiguredMultichatChannel(config: MultichatConfig): boolean {
  return multichatPlatformCount(config) > 0;
}

/**
 * What an omitted parameter resolves to on a /multichat overlay URL.
 *
 * Derived from the schema itself rather than restated, so it can never drift.
 * `textShadow` is 'large' here, matching the legacy default.
 */
export const MULTICHAT_OVERLAY_DEFAULTS: MultichatConfig =
  MultichatQuerySchema.parse({});

/* ------------------------------------------------------------------ */
/* Serializer                                                         */
/* ------------------------------------------------------------------ */

/** Raw channel inputs, exactly as typed into the generator. */
export type MultichatChannels = {
  /** The Kick channel. Serialized as `kick=`. */
  kick: string;
  twitch: string;
  youtube: string;
  tiktok: string;
  /** A Rumble channel's name, or a live stream's chat link or number. */
  rumble?: string;
  /** A Facebook Page: its username, id or link. */
  facebook?: string;
  /** An Instagram account: its username or link. */
  instagram?: string;
  /** A live stream on X: its link or id. */
  x?: string;
};

/**
 * The generator's style state, in the same shapes the controls hold it.
 *
 * Strings stay strings (`fade`, `emoteScale`, `gifSize`) because the generator
 * stores them as raw input text and its emptiness is meaningful when deciding
 * whether to emit the parameter at all.
 */
export type MultichatGeneratorStyle = {
  sevenTVEmotesEnabled: boolean;
  sevenTVCosmeticsEnabled: boolean;
  /** BTTV and FFZ emotes. */
  bttvEmotesEnabled: boolean;
  ffzEmotesEnabled: boolean;
  /** Twitch emotes from JilTV; off by default. */
  jiltvEmotesEnabled: boolean;
  /** JilTV name paints; on by default. */
  jiltvCosmeticsEnabled: boolean;
  /** Solrino name paints; on by default. */
  solrinoPaintsEnabled: boolean;
  /** BTTV Pro name effects; on by default. */
  bttvPaintsEnabled: boolean;
  /** Chatterino+ name paints; on by default. */
  chatterinoPlusPaintsEnabled: boolean;
  /** Show community badges while preserving native platform badges. */
  showCommunityBadges: boolean;
  /** Twitch chatters' pronouns next to their badges; off by default. */
  pronouns: boolean;
  /** Usernames only: no badges at all (platform, community, 7TV, FlossChat). */
  hideBadges: boolean;
  /** Badges on Twitch messages: all, none, or subscriber badges only. */
  twitchBadges: MultichatBadgeMode;
  /** Badges on YouTube messages: all, none, or membership badges only. */
  youtubeBadges: MultichatBadgeMode;
  /** Badges on Kick messages: all, none, or subscriber badges only. */
  kickBadges: MultichatBadgeMode;
  /** Badges on TikTok messages: all, none, or subscriber badges only. */
  tiktokBadges: MultichatBadgeMode;
  /** Badges on Rumble messages: all, none, or subscriber badges only. */
  rumbleBadges: MultichatBadgeMode;
  /** Badges on X messages: all or none. Only a connected account's chat says who subscribes. */
  xBadges: MultichatBadgeMode;
  /** Ordered badge providers; !provider means hidden. Empty is the default layout. */
  badgeLayout?: string;
  textSize: string;
  /** Optional bounded pixel override; blank preserves the legacy preset. */
  textSizePx: string;
  font: string;
  /** Optional Google Fonts family; when non-empty it overrides the preset font. */
  googleFont: string;
  textShadow: string;
  stroke: string;
  animation: string;
  /** Optional horizontal new-row entrance, independent of the main animation. */
  entryAnimation: MultichatEntryAnimation;
  /** Raw seconds input. Emitted only when `fadeEnabled` and non-empty. */
  fade: string;
  fadeEnabled: boolean;
  /** Retired compatibility field. Always false in current defaults/output. */
  showPinEnabled: boolean;
  /** False emits `sourceTag=none`; true emits nothing. */
  platformIcons: boolean;
  mentionColor: boolean;
  /** '' means transparent. A leading '#' is stripped when emitted. */
  bgColor: string;
  /** Raw input. Emitted only when non-empty. */
  emoteScale: string;
  /** Retired compatibility field; new URLs never serialize it. */
  gifs: boolean;
  /** Raw GIF maximum height in pixels. */
  gifSize: string;
  msgBold: boolean;
  /** Explicit Typography weight; 800 is the generator's legacy-compatible default. */
  fontWeight: MultichatFontWeight;
  msgCaps: boolean;
  /** Modern transform; uppercase continues to serialize through msgCaps. */
  textTransform: MultichatTextTransform;
  fontItalic: boolean;
  /** Smoothly scroll the message stack as new rows arrive. */
  smoothScroll: boolean;
  /** Include Twitch Shared Chat partner rows and show source-streamer avatars. */
  sharedChatEnabled: boolean;
  /** Reply presentation: existing context line, @username prefix, or no reply indicator. */
  replyStyle: (typeof MULTICHAT_REPLY_STYLES)[number];
  /** Restore this channel set's recent messages after a browser-source reload. */
  restoreOnReload: boolean;
  /** Raw restore-history message limit. Runtime clamps it to 1-100. */
  maxMessageLines: string;
  /** Raw restore-history age in seconds. Blank/0 means unlimited. */
  maxMessageAge: string;
  /** Show normalized platform event cards/popups across every provider. */
  showSystemMsgs: boolean;
  /** Show provider-tagged first-message / first-time-chatter messages. */
  showFirstMessages: boolean;
  /** Show channel-point / reward redemption messages where supported. */
  showRedeems: boolean;
  modAction: boolean;
  /** Shadows on 7TV paints. */
  paintShadows: boolean;
  /** Shadows on JilTV paints. */
  jiltvPaintShadows: boolean;
  /** Shadows on Solrino paints. */
  solrinoPaintShadows: boolean;
  /** Glow and outlines on BTTV name effects. */
  bttvPaintShadows: boolean;
  /** Shadows on Chatterino+ paints. */
  chatterinoPlusPaintShadows: boolean;
  /** '' means unset. A leading '#' is stripped when emitted. */
  fontColor: string;
  /** Retired compatibility field. Always empty in current defaults/output. */
  pinPlatforms: readonly string[];
  hideNames: boolean;
  botNames: string;
  permittedBots: string;
  userBL: string;
  prefixBL: string;
};

/**
 * Where the generator's controls begin. The site and overlay both start
 * with the original Open Sans presentation.
 */
export const MULTICHAT_GENERATOR_DEFAULTS: MultichatGeneratorStyle = {
  sevenTVEmotesEnabled: true,
  sevenTVCosmeticsEnabled: true,
  bttvEmotesEnabled: true,
  ffzEmotesEnabled: true,
  jiltvEmotesEnabled: false,
  jiltvCosmeticsEnabled: true,
  solrinoPaintsEnabled: true,
  bttvPaintsEnabled: true,
  chatterinoPlusPaintsEnabled: true,
  showCommunityBadges: true,
  pronouns: false,
  hideBadges: false,
  twitchBadges: 'all',
  youtubeBadges: 'all',
  kickBadges: 'all',
  tiktokBadges: 'all',
  rumbleBadges: 'all',
  xBadges: 'all',
  textSize: 'medium',
  /* New links draw Medium at 38px: Medium's proportions, letters as tall as
     40px Roboto, so the chat reads well at a glance on stream. Links that say
     only textSize=medium keep the original 34px. */
  textSizePx: '38',
  font: 'opensans',
  googleFont: '',
  textShadow: 'large',
  stroke: 'none',
  animation: 'slide',
  entryAnimation: 'none',
  fade: '30',
  fadeEnabled: true,
  showPinEnabled: false,
  platformIcons: true,
  mentionColor: true,
  bgColor: '',
  emoteScale: '',
  gifs: false,
  gifSize: String(DEFAULT_TWITCH_GIF_SIZE_PX),
  msgBold: true,
  /* 800 is the existing default message-body appearance. The serializer omits
     it so old and newly generated default URLs remain byte-for-byte stable. */
  fontWeight: '800',
  msgCaps: false,
  textTransform: 'none',
  fontItalic: false,
  smoothScroll: false,
  sharedChatEnabled: true,
  replyStyle: 'full',
  restoreOnReload: false,
  maxMessageLines: String(MULTICHAT_MAX_MESSAGE_LINES),
  maxMessageAge: '',
  showSystemMsgs: true,
  showFirstMessages: true,
  showRedeems: true,
  modAction: true,
  paintShadows: true,
  jiltvPaintShadows: true,
  solrinoPaintShadows: true,
  bttvPaintShadows: true,
  chatterinoPlusPaintShadows: true,
  fontColor: '',
  pinPlatforms: [],
  hideNames: false,
  botNames: '',
  permittedBots: '',
  userBL: '',
  prefixBL: '',
};

/* ------------------------------------------------------------------ */
/* Workspace style — the generator state, with the full sourceTag enum  */
/* ------------------------------------------------------------------ */

/**
 * What the generator workspace holds, as an explicit adapter over the legacy
 * state.
 *
 * Identical to MultichatGeneratorStyle except that `platformIcons: boolean` is
 * replaced by the full `sourceTag` enum. This is the shape the generator holds.
 */
export type MultichatWorkspaceStyle = Omit<MultichatGeneratorStyle, 'platformIcons'> & {
  /** 'icon' omits the parameter, matching the overlay's own default. */
  sourceTag: MultichatSourceTag;
};

/** Either style shape the authoritative serializer accepts. */
export type MultichatSerializableStyle =
  | MultichatGeneratorStyle
  | MultichatWorkspaceStyle;

/**
 * Which sourceTag a style of either shape means.
 *
 * The legacy mapping is exactly what buildMultichatQuery has always encoded:
 * platformIcons true means the parameter is omitted, and an omitted parameter
 * parses as 'icon'; false means 'none'.
 */
export function multichatSourceTagOf(
  style: MultichatSerializableStyle,
): MultichatSourceTag {
  if ('sourceTag' in style) return style.sourceTag;
  return style.platformIcons ? 'icon' : 'none';
}

/**
 * Where the workspace controls begin. It inherits the original legacy default
 * and retired pin values from MULTICHAT_GENERATOR_DEFAULTS; only smooth scrolling and the
 * source-tag representation differ.
 */
export const MULTICHAT_WORKSPACE_DEFAULTS: MultichatWorkspaceStyle = (() => {
  const { platformIcons, ...shared } = MULTICHAT_GENERATOR_DEFAULTS;
  return {
    ...shared,
    smoothScroll: true,
    sourceTag: platformIcons ? 'icon' : 'none',
  };
})();

/** Channel state matching MULTICHAT_GENERATOR_DEFAULTS — all empty. */
export const MULTICHAT_GENERATOR_DEFAULT_CHANNELS: MultichatChannels = {
  kick: '',
  twitch: '',
  youtube: '',
  tiktok: '',
  rumble: '',
  facebook: '',
  instagram: '',
  x: '',
};

/** The per-platform badge parameters that differ from `all`, in a fixed order. */
function badgeModeParams(
  modes: Record<MultichatBadgeModeParam, unknown>,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const param of Object.values(MULTICHAT_BADGE_MODE_PARAMS)) {
    const mode = normalizeMultichatBadgeMode(modes[param]);
    if (mode !== 'all') params[param] = mode;
  }
  return params;
}

/**
 * Build the MultiChat overlay query string the generator copies.
 *
 * Retired pin fields are intentionally ignored: new links do not carry pin
 * toggles or platform selections, while the parser still accepts old params.
 * The returned string carries no leading '?' and no fragment.
 */
export function buildMultichatQuery(
  channels: MultichatChannels,
  style: MultichatSerializableStyle,
): string {
  const { kick: channel, twitch, youtube, tiktok } = channels;
  const rumble = rumbleTarget(channels.rumble);
  const facebook = facebookPageName(channels.facebook);
  const instagram = instagramName(channels.instagram);
  const x = xTarget(channels.x);
  const {
    sevenTVEmotesEnabled: sevenTVE, sevenTVCosmeticsEnabled: sevenTVC,
    bttvEmotesEnabled, ffzEmotesEnabled,
    jiltvEmotesEnabled, jiltvCosmeticsEnabled, solrinoPaintsEnabled, bttvPaintsEnabled, chatterinoPlusPaintsEnabled,
    showCommunityBadges, pronouns, hideBadges, badgeLayout,
    twitchBadges, youtubeBadges, kickBadges, tiktokBadges, rumbleBadges, xBadges,
    textSize, textSizePx, font, googleFont, fontWeight, textTransform,
    fontItalic, textShadow, stroke, animation, entryAnimation,
    fade, fadeEnabled: fadeBool,
    mentionColor, bgColor, emoteScale, gifSize, msgBold, msgCaps, smoothScroll, sharedChatEnabled, replyStyle, restoreOnReload, maxMessageLines, maxMessageAge, showSystemMsgs, showFirstMessages, showRedeems, modAction,
    paintShadows, jiltvPaintShadows, solrinoPaintShadows, bttvPaintShadows, chatterinoPlusPaintShadows, fontColor, hideNames,
    botNames, permittedBots, userBL, prefixBL,
  } = style;
  /* Both shapes collapse to one tag. 'icon' omits the parameter, which is what
     the legacy platformIcons=true branch did, so legacy output is unchanged. */
  const sourceTag = multichatSourceTagOf(style);
  const workspaceStyle = 'sourceTag' in style;
  const selectedFont = googleFontValue(googleFont) ?? font;
  /* The generator's size sets how large Medium is drawn. Small and Large keep
     their presets, so a size is written only with Medium. */
  const normalizedTextSizePx = textSize === 'medium' ? normalizeMultichatTextSizePx(textSizePx) : null;
  const legacyTextSizePx = legacyMultichatTextSizePx(textSize);
  const effectiveTransform = textTransform === 'none' && msgCaps
    ? 'uppercase'
    : textTransform;
  const restoreMessageLimit = normalizeMaxMessageLines(maxMessageLines);
  const restoreMessageAge = normalizeMaxMessageAge(maxMessageAge);

  const params = new URLSearchParams({
    ...(channel.trim() ? { kick: channel.trim() } : {}),
    ...(twitch.trim()  ? { twitch: twitch.trim().replace(/^@/, '') } : {}),
    ...(youtube.trim() ? { youtube: youtube.trim().replace(/^@/, '') } : {}),
    ...(tiktok.trim()  ? { tiktok: tiktok.trim().replace(/^@/, '') } : {}),
    ...(rumble ? { rumble } : {}),
    ...(facebook ? { facebook } : {}),
    ...(instagram ? { instagram } : {}),
    ...(x ? { x } : {}),
    // no platform filled → placeholder so the URL preview stays valid
    ...(!channel.trim() && !twitch.trim() && !youtube.trim() && !tiktok.trim() && !rumble && !facebook && !instagram && !x ? { kick: 'yourchannel' } : {}),
    sevenTVEmotesEnabled:    String(sevenTVE),
    sevenTVCosmeticsEnabled: String(sevenTVC),
    /* Only where they differ from 7TV's, which they follow when left out. */
    ...(bttvEmotesEnabled === sevenTVE ? {} : { bttvEmotesEnabled: String(bttvEmotesEnabled) }),
    ...(ffzEmotesEnabled === sevenTVE ? {} : { ffzEmotesEnabled: String(ffzEmotesEnabled) }),
    ...(jiltvEmotesEnabled ? { jiltvEmotesEnabled: 'true' } : {}),
    ...(jiltvCosmeticsEnabled ? {} : { jiltvCosmeticsEnabled: 'false' }),
    ...(solrinoPaintsEnabled ? {} : { solrinoPaintsEnabled: 'false' }),
    ...(bttvPaintsEnabled ? {} : { bttvPaintsEnabled: 'false' }),
    ...(chatterinoPlusPaintsEnabled ? {} : { chatterinoPlusPaintsEnabled: 'false' }),
    ...(showCommunityBadges ? {} : { showCommunityBadges: 'false' }),
    ...(pronouns ? { pronouns: 'true' } : {}),
    ...(hideBadges ? { hideBadges: 'true' } : {}),
    /* Only a platform whose badges differ from the default gets a parameter. */
    ...badgeModeParams({ twitchBadges, youtubeBadges, kickBadges, tiktokBadges, rumbleBadges, xBadges }),
    ...(normalizeBadgeLayout(badgeLayout) ? { badgeLayout: normalizeBadgeLayout(badgeLayout) } : {}),
    textSize,
    ...(normalizedTextSizePx !== null && normalizedTextSizePx !== legacyTextSizePx
      ? { textSizePx: String(normalizedTextSizePx) }
      : {}),
    font: selectedFont,
    textShadow, stroke, animation,
    ...(entryAnimation === 'none' ? {} : { entryAnimation }),
    ...(fadeBool && fade !== '' ? { fade } : {}),
    /* Same slot the legacy sourceTag=none occupied — position is part of the
       compatibility surface, so dot/label land here too rather than at the end. */
    ...(sourceTag === 'icon' ? {} : { sourceTag }),
    ...(mentionColor ? {} : { mentionColor: 'false' }),
    ...(bgColor ? { bgColor: bgColor.replace('#', '') } : {}),
    ...(emoteScale !== '' ? { emoteScale } : {}),
    ...(gifSize.trim() && normalizeTwitchGifSize(gifSize) !== DEFAULT_TWITCH_GIF_SIZE_PX
      ? { gifSize: String(normalizeTwitchGifSize(gifSize)) }
      : {}),
    ...(msgBold ? {} : { msgBold: 'false' }),
    ...(fontWeight !== '800' ? { fontWeight } : {}),
    ...(effectiveTransform === 'uppercase'
      ? { msgCaps: 'true' }
      : effectiveTransform !== 'none'
        ? { textTransform: effectiveTransform }
        : {}),
    ...(fontItalic ? { fontItalic: 'true' } : {}),

    ...(workspaceStyle
      ? (smoothScroll ? {} : { smoothScroll: '0' })
      : (smoothScroll ? { smoothScroll: '1' } : {})),
    ...(sharedChatEnabled ? {} : { sharedChatEnabled: 'false' }),
    ...(replyStyle === 'full' ? {} : { replyStyle }),
    ...(restoreOnReload ? {
      restoreOnReload: 'true',
      ...(restoreMessageLimit !== MULTICHAT_MAX_MESSAGE_LINES
        ? { maxMessageLines: String(restoreMessageLimit) }
        : {}),
      ...(restoreMessageAge !== 0
        ? { maxMessageAge: String(restoreMessageAge) }
        : {}),
    } : {}),
    ...(showSystemMsgs ? {} : { showSystemMsgs: 'false' }),
    ...(showFirstMessages ? {} : { showFirstMessages: 'false' }),
    ...(showRedeems ? {} : { showRedeems: 'false' }),
    ...(modAction ? {} : { modAction: 'false' }),
    ...(paintShadows ? {} : { paintShadows: 'false' }),
    ...(jiltvPaintShadows ? {} : { jiltvPaintShadows: 'false' }),
    ...(solrinoPaintShadows ? {} : { solrinoPaintShadows: 'false' }),
    ...(bttvPaintShadows ? {} : { bttvPaintShadows: 'false' }),
    ...(chatterinoPlusPaintShadows ? {} : { chatterinoPlusPaintShadows: 'false' }),
    ...(fontColor ? { fontColor: fontColor.replace('#', '') } : {}),
    hideNames:   String(hideNames),
    ...(botNames.trim() ? { botNames: botNames.trim() } : {}),
    ...(permittedBots.trim() ? { permittedBots: permittedBots.trim() } : {}),
    ...(userBL.trim() ? { userBL: userBL.trim() } : {}),
    ...(prefixBL.trim() ? { prefixBL: prefixBL.trim() } : {}),
  });

  return params.toString();
}
