/* MultiChat workspace control catalog.
 *
 * One entry per current user-adjustable field of MultichatWorkspaceStyle. Every
 * default is read from MULTICHAT_WORKSPACE_DEFAULTS rather than written out,
 * and every option list comes from a tuple lib/multichatConfig exports.
 *
 * `sourceTag` is a four-option select here, not the legacy `platformIcons`
 * boolean: generator state carries the full enum the overlay implements.
 *
 * RETIRED / HIDDEN:
 *   - Old pin URL fields are parser compatibility only and have no catalog controls.
 *   - ttsEnabled and showAvatars are parser compatibility fields and are not
 *     catalog settings.
 *   - gifs remains in parsed/workspace compatibility state, but native Twitch
 *     GIF metadata is always displayed and therefore has no catalog control.
 *   - Channel fields are platform descriptors, not settings.
 *
 * Browser-safe — no server-only imports, no secrets.
 */
import {
  MULTICHAT_ANIMATIONS,
  MULTICHAT_BADGE_MODES,
  MULTICHAT_ENTRY_ANIMATIONS,
  MULTICHAT_FONTS,
  MULTICHAT_FONT_WEIGHTS,
  MULTICHAT_REPLY_STYLES,
  MULTICHAT_SOURCE_TAG_ORDER,
  MULTICHAT_STROKES,
  MULTICHAT_TEXT_SHADOWS,
  MULTICHAT_TEXT_SIZES,
  MULTICHAT_TEXT_TRANSFORMS,
  MULTICHAT_WORKSPACE_DEFAULTS as D,
  type MultichatWorkspaceStyle,
} from '@/lib/multichatConfig';
import {
  optionsFrom,
  titleCase,
  type SettingCatalog,
  type SettingOption,
} from '@/lib/tools/settingTypes';
import {
  FONT_WEIGHT_LABELS,
  OVERLAY_FONT_LABELS,
  TEXT_TRANSFORM_LABELS,
} from '@/lib/overlayFonts';
import { TWITCH_GIF_SIZE_PRESETS } from '@/lib/twitchGifConfig';

const MULTICHAT_FONT_OPTIONS: readonly SettingOption[] = optionsFrom(
  MULTICHAT_FONTS,
  (value) => OVERLAY_FONT_LABELS[value] ?? titleCase(value),
);

/** Platform tag modes, in workspace display order: icon, dot, label, none. */
const SOURCE_TAG_LABEL: Record<string, string> = {
  icon: 'Platform icon',
  dot: 'Colored dot',
  label: 'Platform name',
  none: 'Off',
};

const SOURCE_TAG_OPTIONS: readonly SettingOption[] = optionsFrom(
  MULTICHAT_SOURCE_TAG_ORDER,
  (value) => SOURCE_TAG_LABEL[value] ?? titleCase(value),
);

const REPLY_STYLE_LABEL: Record<string, string> = {
  full: 'Full',
  mention: '@mention',
  off: 'Off',
};

const REPLY_STYLE_OPTIONS: readonly SettingOption[] = optionsFrom(
  MULTICHAT_REPLY_STYLES,
  (value) => REPLY_STYLE_LABEL[value] ?? titleCase(value),
);

const ENTRY_ANIMATION_LABEL: Record<string, string> = {
  none: 'Off',
  slideRight: 'From right',
  slideLeft: 'From left',
};

const ENTRY_ANIMATION_OPTIONS: readonly SettingOption[] = optionsFrom(
  MULTICHAT_ENTRY_ANIMATIONS,
  (value) => ENTRY_ANIMATION_LABEL[value] ?? titleCase(value),
);

/** GIF sizes by name; the value is still the px height gifSize= carries. */
const GIF_SIZE_OPTIONS: readonly SettingOption[] = TWITCH_GIF_SIZE_PRESETS.map(
  ({ label, px }) => ({ value: String(px), label }),
);

/** A platform's badge choice. YouTube calls its subscribers members. */
function badgeModeOptions(subscribers: string): readonly SettingOption[] {
  const label: Record<string, string> = { all: 'All', none: 'Hide all', subs: `${subscribers} only` };
  return optionsFrom(MULTICHAT_BADGE_MODES, (value) => label[value] ?? titleCase(value));
}

/** 'Off' reads better than 'None' on these two, matching the generator. */
const offFirst = (value: string) => (value === 'none' ? 'Off' : titleCase(value));

/** Appearance and behaviour controls, in display order. */
export const MULTICHAT_CATALOG: SettingCatalog<MultichatWorkspaceStyle> = [
  {
    key: 'textSize',
    param: 'textSize',
    type: 'select',
    label: 'Size',
    options: optionsFrom(MULTICHAT_TEXT_SIZES, titleCase),
    default: D.textSize,
  },
  {
    key: 'textSizePx',
    param: 'textSizePx',
    type: 'text',
    label: 'Text Size',
    description: 'Set chat text between 24 and 64 pixels. Legacy preset URLs keep their original geometry.',
    placeholder: '34',
    default: D.textSizePx,
    hidden: true,
  },
  {
    key: 'font',
    param: 'font',
    type: 'select',
    label: 'Font',
    options: MULTICHAT_FONT_OPTIONS,
    default: D.font,
  },
  {
    key: 'googleFont',
    param: 'googleFont',
    type: 'text',
    label: 'Google font',
    description: 'Optional Google Fonts family name. When set, this overrides the preset Font above.',
    placeholder: 'Press Start 2P',
    default: D.googleFont,
  },
  {
    key: 'fontWeight',
    param: 'fontWeight',
    type: 'select',
    label: 'Style',
    options: optionsFrom(
      MULTICHAT_FONT_WEIGHTS,
      (value) => FONT_WEIGHT_LABELS[value] ?? value,
    ),
    default: D.fontWeight,
  },
  {
    key: 'textTransform',
    param: 'textTransform',
    type: 'select',
    label: 'Transform',
    options: optionsFrom(
      MULTICHAT_TEXT_TRANSFORMS,
      (value) => TEXT_TRANSFORM_LABELS[value] ?? titleCase(value),
    ),
    default: D.textTransform,
  },
  {
    key: 'fontItalic',
    param: 'fontItalic',
    type: 'toggle',
    label: 'Enable Italic',
    description: 'Apply an italic or slanted style to chat text.',
    default: D.fontItalic,
  },
  {
    key: 'stroke',
    param: 'stroke',
    type: 'select',
    label: 'Stroke',
    options: optionsFrom(MULTICHAT_STROKES, offFirst),
    default: D.stroke,
  },
  {
    key: 'textShadow',
    param: 'textShadow',
    type: 'select',
    label: 'Shadow',
    options: optionsFrom(MULTICHAT_TEXT_SHADOWS, offFirst),
    default: D.textShadow,
  },
  {
    key: 'animation',
    param: 'animation',
    type: 'select',
    label: 'Animation',
    options: optionsFrom(MULTICHAT_ANIMATIONS, (value) =>
      value === 'fade' ? 'Fade in' : titleCase(value),
    ),
    default: D.animation,
  },
  {
    key: 'entryAnimation',
    param: 'entryAnimation',
    type: 'select',
    label: 'New message entrance',
    description: 'Optional full-width spring entrance applied separately from the main animation.',
    options: ENTRY_ANIMATION_OPTIONS,
    default: D.entryAnimation,
  },
  {
    key: 'emoteScale',
    param: 'emoteScale',
    type: 'text',
    label: 'Emote scale',
    description: 'Blank uses the overlay default.',
    placeholder: '1.0',
    default: D.emoteScale,
  },
  {
    key: 'gifSize',
    param: 'gifSize',
    type: 'select',
    label: 'GIF size',
    description: 'How tall GIFs sent in Twitch chat are drawn.',
    options: GIF_SIZE_OPTIONS,
    default: D.gifSize,
  },
  {
    key: 'sevenTVEmotesEnabled',
    param: 'sevenTVEmotesEnabled',
    type: 'toggle',
    label: '7TV Emotes',
    description: "In every chat: the streamer's 7TV emotes and 7TV's global ones.",
    default: D.sevenTVEmotesEnabled,
  },
  {
    key: 'sevenTVCosmeticsEnabled',
    param: 'sevenTVCosmeticsEnabled',
    type: 'toggle',
    label: '7TV Cosmetics',
    default: D.sevenTVCosmeticsEnabled,
  },
  {
    key: 'bttvEmotesEnabled',
    param: 'bttvEmotesEnabled',
    type: 'toggle',
    label: 'BTTV Emotes',
    description: "In every chat: the streamer's BTTV emotes, BTTV's global ones, and Pro chatters' own.",
    default: D.bttvEmotesEnabled,
  },
  {
    key: 'ffzEmotesEnabled',
    param: 'ffzEmotesEnabled',
    type: 'toggle',
    label: 'FFZ Emotes',
    description: "In every chat: the streamer's FrankerFaceZ emotes and its global ones.",
    default: D.ffzEmotesEnabled,
  },
  {
    key: 'jiltvEmotesEnabled',
    param: 'jiltvEmotesEnabled',
    type: 'toggle',
    label: 'JilTV Emotes',
    description: "In every chat: the streamer's JilTV emotes and JilTV's global ones. Where 7TV has an emote with the same name, 7TV's is shown.",
    default: D.jiltvEmotesEnabled,
  },
  {
    key: 'jiltvCosmeticsEnabled',
    param: 'jiltvCosmeticsEnabled',
    type: 'toggle',
    label: 'JilTV Cosmetics',
    description: 'JilTV name paints, as each chatter wears them in this channel. Outside Twitch, for accounts linked on 7TV (YouTube also without).',
    default: D.jiltvCosmeticsEnabled,
  },
  {
    key: 'solrinoPaintsEnabled',
    param: 'solrinoPaintsEnabled',
    type: 'toggle',
    label: 'Solrino Paints',
    description: 'The name paints chatters wear on Solrino. Outside Twitch, for accounts linked on 7TV.',
    default: D.solrinoPaintsEnabled,
  },
  {
    key: 'bttvPaintsEnabled',
    param: 'bttvPaintsEnabled',
    type: 'toggle',
    label: 'BTTV Paints',
    description: 'The name effects BetterTTV Pro chatters wear. Outside Twitch, for accounts linked on 7TV.',
    default: D.bttvPaintsEnabled,
  },
  {
    key: 'chatterinoPlusPaintsEnabled',
    param: 'chatterinoPlusPaintsEnabled',
    type: 'toggle',
    label: 'Chatterino+ Paints',
    description: 'The name paints chatters wear on Chatterino+. Outside Twitch, for accounts linked on 7TV.',
    default: D.chatterinoPlusPaintsEnabled,
  },
  {
    key: 'showCommunityBadges',
    param: 'showCommunityBadges',
    type: 'toggle',
    label: 'Show community badges',
    description: 'Show community badges from Chatterino, FFZ community badges, Chatterino Homies, Moltorino and similar registries. Native platform badges such as Moderator, VIP, Subscriber and Broadcaster are unaffected.',
    default: D.showCommunityBadges,
  },
  {
    key: 'pronouns',
    param: 'pronouns',
    type: 'toggle',
    label: 'Show pronouns',
    description: 'The pronouns Twitch chatters set on pr.alejo.io, next to their badges.',
    default: D.pronouns,
  },
  {
    key: 'hideBadges',
    param: 'hideBadges',
    type: 'toggle',
    label: 'Hide all badges',
    description: 'Usernames only: no badges at all on Twitch, Kick, YouTube, TikTok, Rumble or X, including platform, community, 7TV and FlossChat badges. Name colours and 7TV paints stay.',
    default: D.hideBadges,
  },
  {
    key: 'twitchBadges',
    param: 'twitchBadges',
    type: 'select',
    label: 'Twitch badges',
    description: 'Badges on Twitch messages. Subscribers only keeps just the Twitch subscriber or founder badge.',
    options: badgeModeOptions('Subscribers'),
    default: D.twitchBadges,
  },
  {
    key: 'youtubeBadges',
    param: 'youtubeBadges',
    type: 'select',
    label: 'YouTube badges',
    description: 'Badges on YouTube messages. Members only keeps just the channel membership badge.',
    options: badgeModeOptions('Members'),
    default: D.youtubeBadges,
  },
  {
    key: 'kickBadges',
    param: 'kickBadges',
    type: 'select',
    label: 'Kick badges',
    description: 'Badges on Kick messages. Subscribers only keeps just the Kick subscriber badge.',
    options: badgeModeOptions('Subscribers'),
    default: D.kickBadges,
  },
  {
    key: 'tiktokBadges',
    param: 'tiktokBadges',
    type: 'select',
    label: 'TikTok badges',
    description: 'Badges on TikTok messages. Subscribers only shows a subscriber badge for TikTok LIVE subscribers.',
    options: badgeModeOptions('Subscribers'),
    default: D.tiktokBadges,
  },
  {
    key: 'rumbleBadges',
    param: 'rumbleBadges',
    type: 'select',
    label: 'Rumble badges',
    description: 'Badges on Rumble messages. Subscribers only keeps just the Rumble subscriber or Locals supporter badge.',
    options: badgeModeOptions('Subscribers'),
    default: D.rumbleBadges,
  },
  {
    key: 'xBadges',
    param: 'xBadges',
    type: 'select',
    label: 'X badges',
    description: 'Badges on X messages, such as the check mark. X doesn’t say who subscribes.',
    options: badgeModeOptions('Subscribers').filter(({ value }) => value !== 'subs'),
    default: D.xBadges,
  },
  {
    key: 'fadeEnabled',
    param: 'fade',
    type: 'toggle',
    label: 'Fade out old messages',
    description: 'Off removes the parameter entirely.',
    default: D.fadeEnabled,
  },
  {
    key: 'fade',
    param: 'fade',
    type: 'text',
    label: 'Fade after',
    description: 'Only used while Fade out old messages is on.',
    placeholder: '30',
    default: D.fade,
  },
  {
    key: 'msgBold',
    param: 'msgBold',
    type: 'toggle',
    label: 'Bold messages',
    default: D.msgBold,
    /* Superseded by Typography Style (font weight); old links still parse. */
    hidden: true,
  },
  {
    key: 'msgCaps',
    param: 'msgCaps',
    type: 'toggle',
    label: 'UPPERCASE messages',
    default: D.msgCaps,
    hidden: true,
  },
  {
    key: 'smoothScroll',
    param: 'smoothScroll',
    type: 'toggle',
    label: 'Smooth message scroll',
    default: D.smoothScroll,
    /* Retired: Slide now glides on its own. Old links still parse; no effect. */
    hidden: true,
  },
  {
    key: 'sharedChatEnabled',
    param: 'sharedChatEnabled',
    type: 'toggle',
    label: 'Twitch Shared Chat',
    description: 'Off ignores partner Shared Chat messages. On includes them and identifies each Twitch source streamer by profile picture only.',
    default: D.sharedChatEnabled,
  },
  {
    key: 'replyStyle',
    param: 'replyStyle',
    type: 'select',
    label: 'Reply style',
    description: 'Full keeps the existing reply context line. @mention prefixes the replied-to username. Off hides reply context.',
    options: REPLY_STYLE_OPTIONS,
    default: D.replyStyle,
  },
  {
    key: 'restoreOnReload',
    param: 'restoreOnReload',
    type: 'toggle',
    label: 'Restore messages on reload',
    description: 'Keeps recent messages in this browser-source tab and restores them after a reload.',
    default: D.restoreOnReload,
  },
  {
    key: 'maxMessageLines',
    param: 'maxMessageLines',
    type: 'text',
    label: 'Restore message limit',
    description: 'Maximum number of recent messages kept for reload restoration (1-100).',
    placeholder: '100',
    default: D.maxMessageLines,
  },
  {
    key: 'maxMessageAge',
    param: 'maxMessageAge',
    type: 'text',
    label: 'Restore max age (seconds)',
    description: 'Only restore messages this recent. Blank or 0 means unlimited.',
    placeholder: 'Unlimited',
    default: D.maxMessageAge,
  },
  {
    key: 'showSystemMsgs',
    param: 'showSystemMsgs',
    type: 'toggle',
    label: 'Platform event popups',
    description: 'Show platform-generated event cards such as subscriptions, gifts, Super Chats, memberships, follows, shares, hosts and announcements. Applies across every connected platform that exposes those events. Twitch does not send follows to chat, so Twitch follows cannot appear.',
    default: D.showSystemMsgs,
  },
  {
    key: 'showFirstMessages',
    param: 'showFirstMessages',
    type: 'toggle',
    label: 'First messages',
    description: 'Twitch uses the provider’s real first-message flag. Kick, YouTube, TikTok and Rumble use the chatter’s first live message observed since this overlay loaded.',
    default: D.showFirstMessages,
  },
  {
    key: 'showRedeems',
    param: 'showRedeems',
    type: 'toggle',
    label: 'Channel point / reward redeems',
    description: 'Show channel-point and reward redemptions where supported (currently Twitch and Kick).',
    default: D.showRedeems,
  },
  {
    key: 'modAction',
    param: 'modAction',
    type: 'toggle',
    label: 'Moderation actions',
    description: 'Deletions, timeouts, bans and clears remove messages from the overlay.',
    default: D.modAction,
  },
  {
    key: 'paintShadows',
    param: 'paintShadows',
    type: 'toggle',
    label: '7TV paint shadows',
    description: 'Shadows on 7TV paints — may cost performance.',
    default: D.paintShadows,
  },
  {
    key: 'jiltvPaintShadows',
    param: 'jiltvPaintShadows',
    type: 'toggle',
    label: 'JilTV paint shadows',
    description: 'Shadows on JilTV paints — may cost performance.',
    default: D.jiltvPaintShadows,
  },
  {
    key: 'solrinoPaintShadows',
    param: 'solrinoPaintShadows',
    type: 'toggle',
    label: 'Solrino paint shadows',
    description: 'Shadows on Solrino paints — may cost performance.',
    default: D.solrinoPaintShadows,
  },
  {
    key: 'bttvPaintShadows',
    param: 'bttvPaintShadows',
    type: 'toggle',
    label: 'BTTV paint shadows',
    description: 'Glow and outlines on BTTV paints — may cost performance.',
    default: D.bttvPaintShadows,
  },
  {
    key: 'chatterinoPlusPaintShadows',
    param: 'chatterinoPlusPaintShadows',
    type: 'toggle',
    label: 'Chatterino+ paint shadows',
    description: 'Shadows on Chatterino+ paints — may cost performance.',
    default: D.chatterinoPlusPaintShadows,
  },
  {
    key: 'hideNames',
    param: 'hideNames',
    type: 'toggle',
    label: 'Hide usernames',
    default: D.hideNames,
  },
  {
    key: 'sourceTag',
    param: 'sourceTag',
    type: 'select',
    label: 'Platform tag',
    description: 'Colored dot, Platform name, and Off apply exactly as chosen. Platform icon keeps the original URL format, where a single configured platform shows no marker; with several platforms, icons identify each message’s source.',
    options: SOURCE_TAG_OPTIONS,
    default: D.sourceTag,
  },
  {
    key: 'mentionColor',
    param: 'mentionColor',
    type: 'toggle',
    label: 'Colored mentions',
    description: 'Highlight @mentions in the mentioned user’s name color, or their paint if they have one. Works for your Twitch name and anyone who has chatted since the overlay opened.',
    default: D.mentionColor,
  },
  {
    key: 'bgColor',
    param: 'bgColor',
    type: 'color',
    label: 'Background',
    description: 'Blank is transparent, the default.',
    allowTransparent: true,
    default: D.bgColor,
  },
  {
    key: 'fontColor',
    param: 'fontColor',
    type: 'color',
    label: 'Text Colour',
    description: 'Blank uses the overlay default.',
    allowTransparent: true,
    default: D.fontColor,
  },
  {
    key: 'botNames',
    param: 'botNames',
    type: 'text',
    label: 'Extra bots to hide (legacy)',
    default: D.botNames,
    hidden: true,
  },
  {
    key: 'permittedBots',
    param: 'permittedBots',
    type: 'text',
    label: 'Show these bots (hidden by default)',
    description: 'Chat bots stay hidden unless you name them here. Separate names with spaces or commas.',
    placeholder: 'None shown',
    default: D.permittedBots,
  },
  {
    key: 'userBL',
    param: 'userBL',
    type: 'text',
    label: 'Hide these users',
    description: 'Messages from the people you name here are hidden. Separate names with spaces or commas.',
    placeholder: 'None hidden',
    default: D.userBL,
  },
  {
    key: 'prefixBL',
    param: 'prefixBL',
    type: 'text',
    label: 'Hide messages starting with',
    description: 'Messages that begin with any of these are hidden. Separate them with spaces.',
    placeholder: 'e.g. ! https://',
    default: D.prefixBL,
  },
];
