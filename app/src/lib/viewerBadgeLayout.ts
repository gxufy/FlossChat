/*
 * A chatter's own badge layout (Moltorino v2): which kinds of badges they hid
 * and the order they put them in, applied to their badges on every overlay.
 * The streamer's own badge layout still comes first: a kind the streamer hid
 * stays hidden, and a chatter without a layout keeps the overlay's order.
 *
 * Kinds are Moltorino's slot keys (see ViewerBadgeLayout in ./types). Twitch's
 * own badges split into four kinds by badge set: roles (`ta`), subscriber
 * (`ts`), predictions (`tp`) and every other Twitch badge (`tv`). A badge with
 * no kind (a provider Moltorino has no slot for) is never hidden by a layout
 * and keeps its place in front of the sorted ones, as Moltorino draws it.
 */
import type { UnifiedBadge, ViewerBadgeLayout } from './types';

/** Every badge kind a layout can name, in Moltorino's default order. */
export const VIEWER_BADGE_SLOTS = [
  'ta', 'ts', 'tv', 'tp', 'c', 'ff', 'fa', 'bt', 'bl', 'jc', 'wy', 'bh', 'm', '7', 'hc', 'hs',
] as const;
export type ViewerBadgeSlot = (typeof VIEWER_BADGE_SLOTS)[number];

const SLOTS = new Set<string>(VIEWER_BADGE_SLOTS);
const TWITCH_ROLE_SETS = new Set(['staff', 'admin', 'global_mod', 'lead_moderator', 'moderator', 'vip', 'broadcaster']);
const TWITCH_SUBSCRIBER_SETS = new Set(['subscriber', 'founder']);
const TWITCH_PREDICTION_SETS = new Set(['predictions']);

/** Our community-badge providers (`community:<provider>:…`) that have a kind. */
const PROVIDER_SLOT: Readonly<Record<string, ViewerBadgeSlot>> = {
  chatterino: 'c',
  ffz: 'ff',
  ffzap: 'fa',
  bttv: 'bt',
  bluzyrino: 'bl',
  jilchat: 'jc',
  wydios: 'wy',
  badgehq: 'bh',
  moltorino: 'm',
  '7tv': '7',
  'custom-homies': 'hc',
  homies: 'hs',
};

/** Whether a Twitch badge set is the channel's subscriber badge (subscriber, founder). */
export function isTwitchSubscriberSet(setId: string): boolean {
  return TWITCH_SUBSCRIBER_SETS.has(setId.trim().toLowerCase());
}

/** The kind of one of Twitch's own badges, by badge set id. */
export function twitchBadgeSlot(setId: string): ViewerBadgeSlot {
  const set = setId.trim().toLowerCase();
  if (TWITCH_ROLE_SETS.has(set)) return 'ta';
  if (TWITCH_SUBSCRIBER_SETS.has(set)) return 'ts';
  if (TWITCH_PREDICTION_SETS.has(set)) return 'tp';
  return 'tv';
}

/*
 * FlossChat's own layouts (set on /badges, scheme 'flosschat') name a kind for
 * every badge source the overlay draws, not only Moltorino's. In the order an
 * overlay shows them by default: Twitch's own badges and the sources the
 * streamer's layout files under "Platform" (FlossChat, Limerino, …), then the
 * streamer layout's groups in its default order, 7TV last.
 */
export const FLOSSCHAT_BADGE_KINDS = [
  'ta', 'ts', 'tp', 'tv', 'fc', 'li', 'sn', 'en', 'pv', 'cl', 'uc', 'ya', '7o',
  'c', 'hs', 'hc', 'm', 'bl', 'so', 'ff', 'fa', 'bt', 'tu', 'pb', 'bc', 'bh', 'fo', 'dk', 'cy', 'cs', 'jc', 'ps', 'wy', 'mx', 'sa', 'po', 'tw', 'ew', 'cx', 'be', 'cp', 'jt', '7',
] as const;
export type FlossChatBadgeKind = (typeof FLOSSCHAT_BADGE_KINDS)[number];

/** What /badges calls each kind. */
export const FLOSSCHAT_BADGE_KIND_LABEL: Readonly<Record<FlossChatBadgeKind, string>> = {
  ta: 'Twitch role',
  ts: 'Twitch sub',
  tp: 'Predictions',
  tv: 'Twitch badge',
  fc: 'FlossChat',
  li: 'Limerino',
  sn: 'StreamNook',
  en: 'Enhancer',
  pv: 'Previews',
  cl: 'Chatlee',
  uc: 'UChat',
  ya: 'YAUTC',
  '7o': '7Overlay',
  c: 'Chatterino',
  hs: 'Homies',
  hc: 'Homies custom',
  m: 'Moltorino',
  bl: 'Bluzyrino',
  so: 'Solrino',
  ff: 'FFZ',
  fa: 'FFZ:AP',
  bt: 'BTTV',
  tu: 'Turteg',
  pb: 'PolandBOT',
  bc: 'bChat',
  bh: 'BadgeHQ',
  fo: 'Folhinha+',
  dk: 'DankChat',
  cy: 'Chatty',
  cs: 'Chatsen',
  jc: 'JilChat',
  ps: 'Pears',
  wy: 'Wydios',
  mx: 'Moddex',
  sa: 'Satorino',
  po: 'Polita',
  tw: 'Twir',
  ew: 'EloWard',
  cx: 'Cyex',
  be: 'Betterino',
  cp: 'Chatterino+',
  jt: 'JilTV',
  '7': '7TV',
};

const FLOSSCHAT_KINDS = new Set<string>(FLOSSCHAT_BADGE_KINDS);

/** Our community-badge providers' kinds in FlossChat's own layouts. */
export const FLOSSCHAT_PROVIDER_KIND: Readonly<Record<string, FlossChatBadgeKind>> = {
  gxufy: 'fc',
  limerino: 'li',
  streamnook: 'sn',
  enhancer: 'en',
  previews: 'pv',
  chatlee: 'cl',
  uchat: 'uc',
  yautc: 'ya',
  '7overlay': '7o',
  chatterino: 'c',
  homies: 'hs',
  'custom-homies': 'hc',
  moltorino: 'm',
  bluzyrino: 'bl',
  solrino: 'so',
  ffz: 'ff',
  ffzap: 'fa',
  bttv: 'bt',
  turteg: 'tu',
  polandbot: 'pb',
  bchat: 'bc',
  badgehq: 'bh',
  folhinha: 'fo',
  dankchat: 'dk',
  chatty: 'cy',
  chatsen: 'cs',
  jilchat: 'jc',
  pears: 'ps',
  wydios: 'wy',
  moddex: 'mx',
  satorino: 'sa',
  polita: 'po',
  twir: 'tw',
  eloward: 'ew',
  cyex: 'cx',
  betterino: 'be',
  chatterinoplus: 'cp',
  jiltv: 'jt',
  '7tv': '7',
};

/**
 * Kinds that stay hidden until the chatter shows them on /badges: one shows
 * only when their FlossChat layout places it and doesn't hide it, so no
 * layout, or one saved before they showed it, keeps it hidden.
 */
export const OFF_UNTIL_SHOWN_KINDS: ReadonlySet<FlossChatBadgeKind> = new Set<FlossChatBadgeKind>(['bc']);

/** Whether a chatter's layout lets this badge of theirs show at all: false
 *  only for a kind that is off until shown, while they haven't shown it. */
export function viewerShowsBadge(badge: Pick<UnifiedBadge, 'type'>, layout: ViewerBadgeLayout | null | undefined): boolean {
  const kind = viewerBadgeSlot(badge, 'flosschat');
  if (!kind || !OFF_UNTIL_SHOWN_KINDS.has(kind as FlossChatBadgeKind)) return true;
  return layout?.scheme === 'flosschat' && layout.order.includes(kind) && !layout.hidden.includes(kind);
}

/** The kind of a badge on a Twitch message, or null for a badge with none.
 *  Moltorino's slot keys unless the layout is one of FlossChat's own. */
export function viewerBadgeSlot(
  badge: Pick<UnifiedBadge, 'type'>,
  scheme?: ViewerBadgeLayout['scheme'],
): string | null {
  const type = badge.type.trim().toLowerCase();
  if (type.startsWith('community:')) {
    const provider = type.split(':', 3)[1] ?? '';
    return (scheme === 'flosschat' ? FLOSSCHAT_PROVIDER_KIND[provider] : PROVIDER_SLOT[provider]) ?? null;
  }
  return twitchBadgeSlot(type);
}

const FLOSSCHAT_MAX_KINDS = FLOSSCHAT_BADGE_KINDS.length;

function flosschatKinds(raw: unknown): FlossChatBadgeKind[] {
  if (!Array.isArray(raw)) return [];
  const out: FlossChatBadgeKind[] = [];
  for (const value of raw.slice(0, FLOSSCHAT_MAX_KINDS * 2)) {
    if (typeof value !== 'string') continue;
    const kind = value.trim().toLowerCase();
    if (FLOSSCHAT_KINDS.has(kind) && !out.includes(kind as FlossChatBadgeKind)) out.push(kind as FlossChatBadgeKind);
  }
  return out;
}

/** A FlossChat layout from its `order` / `hidden` lists (unknown kinds are
 *  dropped), or null when it changes nothing. */
export function flosschatBadgeLayoutFrom(order: unknown, hidden: unknown): ViewerBadgeLayout | null {
  const layout = { order: flosschatKinds(order), hidden: flosschatKinds(hidden) };
  return layout.order.length || layout.hidden.length ? { ...layout, scheme: 'flosschat' } : null;
}

/** One key as a kind: a slot key, or a legacy `t:<set>` key as its Twitch kind. */
function slotOf(raw: unknown): ViewerBadgeSlot | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (SLOTS.has(key)) return key as ViewerBadgeSlot;
  const twitchSet = /^t:([a-z0-9_-]{1,48})$/.exec(key)?.[1];
  return twitchSet ? twitchBadgeSlot(twitchSet) : null;
}

const MAX_KEYS = 64;

function slots(raw: unknown): ViewerBadgeSlot[] {
  if (!Array.isArray(raw)) return [];
  const out: ViewerBadgeSlot[] = [];
  for (const value of raw.slice(0, MAX_KEYS)) {
    const slot = slotOf(value);
    if (slot && !out.includes(slot)) out.push(slot);
  }
  return out;
}

/** A layout from a provider's `order` / `hidden` lists, or null when it
 * changes nothing (no valid order and nothing hidden). */
export function viewerBadgeLayoutFrom(order: unknown, hidden: unknown): ViewerBadgeLayout | null {
  const layout = { order: slots(order), hidden: slots(hidden) };
  return layout.order.length || layout.hidden.length ? layout : null;
}

/**
 * The chatter's badges after their layout: kinds they hid are left out; when
 * they chose an order, badges without a kind come first (in the overlay's
 * order), then the rest in the chatter's order, kinds they did not place
 * after those in the default order. Equal kinds keep the overlay's order.
 */
export function applyViewerBadgeLayout<T>(
  items: readonly { slot: string | null; value: T }[],
  layout: ViewerBadgeLayout,
): T[] {
  const hidden = new Set(layout.hidden);
  const shown = items.filter((item) => item.slot === null || !hidden.has(item.slot));
  if (!layout.order.length) return shown.map((item) => item.value);
  const defaults: readonly string[] = layout.scheme === 'flosschat' ? FLOSSCHAT_BADGE_KINDS : VIEWER_BADGE_SLOTS;
  const rank = (slot: string | null): number => {
    if (slot === null) return -1;
    const chosen = layout.order.indexOf(slot);
    return chosen >= 0 ? chosen : layout.order.length + defaults.indexOf(slot);
  };
  return shown
    .map((item, index) => ({ item, index, rank: rank(item.slot) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item.value);
}
