/*
 * The badge order and visibility card on /badges: which kinds of badge the
 * signed-in chatter has (one chip per kind, with a badge of theirs as its
 * picture), their order with the chatter's changes, and the layout to save.
 *
 * Kinds are FlossChat's own (lib/viewerBadgeLayout FLOSSCHAT_BADGE_KINDS);
 * the overlays apply the saved layout the same way. Browser-safe.
 */
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { twitchFallbackBadgeSrc } from '@/lib/twitchBadgeArt';
import { isRetiredBadgeArt } from '@/lib/retiredBadges';
import {
  FLOSSCHAT_BADGE_KINDS,
  FLOSSCHAT_BADGE_KIND_LABEL,
  flosschatBadgeLayoutFrom,
  twitchBadgeSlot,
  viewerBadgeSlot,
  type FlossChatBadgeKind,
} from '@/lib/viewerBadgeLayout';

/** One badge of theirs, with its kind. */
export type LayoutBadge = { key: string; kind: FlossChatBadgeKind; title: string; url: string };

/** One chip on the card: a kind they have (or may have, for Twitch's role
 *  and sub badges, which depend on the channel). */
export type LayoutKind = {
  kind: FlossChatBadgeKind;
  label: string;
  /** A badge of theirs of this kind (else Twitch's usual art). */
  url: string;
  /** True for Twitch role/sub: shown only in channels where they have one. */
  perChannel: boolean;
};

/** What they set: kinds in their order, and the kinds they hid. */
export type BadgeLayoutDraft = { order: FlossChatBadgeKind[]; hidden: FlossChatBadgeKind[] };

const KIND_RANK = new Map<string, number>(FLOSSCHAT_BADGE_KINDS.map((kind, index) => [kind, index]));
const PER_CHANNEL: readonly FlossChatBadgeKind[] = ['ta', 'ts'];

function isKind(value: string | null): value is FlossChatBadgeKind {
  return value !== null && KIND_RANK.has(value);
}

/** A readable name for a community badge sent without one. */
function communityTitle(type: string, kind: FlossChatBadgeKind): string {
  const id = type.split(':').slice(2).join(' ').replace(/[-_]+/g, ' ').trim();
  const label = FLOSSCHAT_BADGE_KIND_LABEL[kind];
  return id ? `${label} ${id.charAt(0).toUpperCase()}${id.slice(1)}` : label;
}

/**
 * Their badges as FlossChat shows them by default, each with its kind: their
 * Twitch, FFZ, BTTV and 7TV badges and community badges from the identity,
 * and the FlossChat badge they wear. Duplicated pictures show once.
 */
export function layoutBadges(
  identity: PreviewIdentityResponse | null,
  flosschat: { id: string; title: string; url: string } | null,
): LayoutBadge[] {
  const out: LayoutBadge[] = [];
  const seen = new Set<string>();
  const push = (key: string, kind: FlossChatBadgeKind | null, title: string, url: string | null | undefined) => {
    if (!kind || !url || seen.has(url) || isRetiredBadgeArt(url)) return;
    seen.add(url);
    out.push({ key: `${key}:${url}`, kind, title, url });
  };
  if (identity) {
    for (const badge of identity.providers.Twitch?.resources.ownedBadges ?? []) {
      push(`twitch:${badge.type}`, twitchBadgeSlot(badge.type) as FlossChatBadgeKind, badge.title ?? `Twitch ${badge.type}`, badge.url ?? badge.fallbackUrl);
    }
    for (const badge of identity.providers.FFZ?.resources.ownedBadges ?? []) {
      push(`ffz:${badge.id}`, 'ff', `FFZ ${badge.name ?? 'badge'}`, badge.image);
    }
    for (const badge of identity.providers.BTTV?.resources.ownedBadges ?? []) {
      push(`bttv:${badge.id}`, 'bt', badge.name ? `BTTV ${badge.name}` : communityTitle(`community:bttv:${badge.id.replace(/^bttv-/, '')}`, 'bt'), badge.image);
    }
    const sevenTV = identity.providers['7TV']?.resources.badge;
    if (sevenTV) push(`7tv:${sevenTV.id}`, '7', `7TV ${sevenTV.name ?? sevenTV.id}`, sevenTV.image);
    for (const badge of identity.communityBadges ?? []) {
      if (/^community:gxufy:/i.test(badge.type)) continue;
      const kind = viewerBadgeSlot(badge, 'flosschat');
      if (!isKind(kind)) continue;
      push(`community:${badge.type}`, kind, badge.title ?? communityTitle(badge.type, kind), badge.url ?? badge.fallbackUrl);
    }
  }
  if (flosschat) push(`gxufy:${flosschat.id}`, 'fc', `FlossChat ${flosschat.title}`, flosschat.url);
  return out;
}

/** One chip per kind they have, plus Twitch role and sub, in FlossChat's
 *  default order. */
export function layoutKinds(badges: readonly LayoutBadge[]): LayoutKind[] {
  const kinds = new Map<FlossChatBadgeKind, LayoutKind>();
  for (const badge of badges) {
    if (!kinds.has(badge.kind)) {
      kinds.set(badge.kind, {
        kind: badge.kind,
        label: FLOSSCHAT_BADGE_KIND_LABEL[badge.kind],
        url: badge.url,
        perChannel: PER_CHANNEL.includes(badge.kind),
      });
    }
  }
  for (const kind of PER_CHANNEL) {
    if (kinds.has(kind)) continue;
    const url = twitchFallbackBadgeSrc(kind === 'ta' ? 'moderator' : 'subscriber');
    if (url) kinds.set(kind, { kind, label: FLOSSCHAT_BADGE_KIND_LABEL[kind], url, perChannel: true });
  }
  return [...kinds.values()].sort((a, b) => KIND_RANK.get(a.kind)! - KIND_RANK.get(b.kind)!);
}

/** The chips in the chatter's order: the kinds they placed first, the rest
 *  after in the default order (as the overlay sorts them). */
export function orderedKinds(kinds: readonly LayoutKind[], draft: BadgeLayoutDraft): LayoutKind[] {
  const rank = (kind: FlossChatBadgeKind) => {
    const chosen = draft.order.indexOf(kind);
    return chosen >= 0 ? chosen : draft.order.length + KIND_RANK.get(kind)!;
  };
  return [...kinds].sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Their badges for the preview line: hidden kinds left out, sorted by kind
 *  as the overlay sorts them (equal kinds keep their order). */
export function previewBadges(badges: readonly LayoutBadge[], draft: BadgeLayoutDraft): LayoutBadge[] {
  const hidden = new Set(draft.hidden);
  const rank = (kind: FlossChatBadgeKind) => {
    const chosen = draft.order.indexOf(kind);
    return chosen >= 0 ? chosen : draft.order.length + KIND_RANK.get(kind)!;
  };
  return badges
    .filter((badge) => !hidden.has(badge.kind))
    .map((badge, index) => ({ badge, index }))
    .sort((a, b) => rank(a.badge.kind) - rank(b.badge.kind) || a.index - b.index)
    .map(({ badge }) => badge);
}

/** Move one kind to another place in the chips' order (the order saved is
 *  every chip's kind, so it stays exact). */
export function moveKind(chips: readonly LayoutKind[], kind: FlossChatBadgeKind, to: number): FlossChatBadgeKind[] {
  const order = chips.map((chip) => chip.kind).filter((item) => item !== kind);
  order.splice(Math.max(0, Math.min(to, order.length)), 0, kind);
  return order;
}

/** True when the draft changes nothing: no kind hidden, and the chips are in
 *  the default order. */
export function isDefaultLayout(chips: readonly LayoutKind[], draft: BadgeLayoutDraft): boolean {
  if (draft.hidden.some((kind) => chips.some((chip) => chip.kind === kind))) return false;
  const shown = orderedKinds(chips, draft).map((chip) => chip.kind);
  const defaults = [...chips].sort((a, b) => KIND_RANK.get(a.kind)! - KIND_RANK.get(b.kind)!).map((chip) => chip.kind);
  return shown.every((kind, index) => kind === defaults[index]);
}

/** The draft from a saved layout (unknown kinds dropped). */
export function draftFrom(saved: unknown): BadgeLayoutDraft {
  const raw = saved && typeof saved === 'object' ? saved as { order?: unknown; hidden?: unknown } : {};
  const layout = flosschatBadgeLayoutFrom(raw.order, raw.hidden);
  return {
    order: (layout?.order ?? []) as FlossChatBadgeKind[],
    hidden: (layout?.hidden ?? []) as FlossChatBadgeKind[],
  };
}
