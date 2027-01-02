import { createHash } from 'crypto';
import { isOwner, OWNER_TWITCH_IDS } from './owner';
import { openSupporterStore, type PaidTotal, type WooPayment } from './supporterStore';
import {
  isSupporterTierId,
  SUPPORTER_TIERS,
  supporterTier,
  tierForCents,
  tierPrices,
  WOO_MIN_CENTS,
  wooPriceCents,
  type PastWooHolder,
  type SupporterStanding,
  type WooHolder,
} from '../supporterTiers';

import { OWNER_FOUNDER_NUMBER } from '../founders';
import type { LimerinoBadgeFile } from '../limerinoBadges';
import { isPrivateBadgeId, PRIVATE_BADGES } from '../privateBadges';
import { releasedSeasonalBadges } from '../seasonalBadges';
import { flosschatBadgeLayoutFrom } from '../viewerBadgeLayout';

export type GxufyBadgeDefinition = {
  id: string;
  title: string;
  /** Single large image (support page, previews). */
  url: string;
  /**
   * Sized set, same shape as Limerino's: `${host}/${file.name}`. The overlay
   * picks the size that fits the badge slot and screen, like Limerino badges.
   */
  host?: string;
  files?: LimerinoBadgeFile[];
  userIds: string[];
};

const SIZED_FILES = (frames: number): LimerinoBadgeFile[] => ([18, 36, 54, 72] as const).flatMap((width, index) => [
  { name: `${index + 1}x.webp`, staticName: `${index + 1}x.png`, width, height: width, frameCount: frames, format: 'WEBP' as const },
  { name: `${index + 1}x.png`, width, height: width, frameCount: 1, format: 'PNG' as const },
]);

/*
 * FlossChat's own badges: WOO (past and present leaders, plus the owner), Founder,
 * then the supporter tiers (supporterTiers.ts). All of them are 36 px pixel art
 * with a silver star that orbits, then rests: 152 frames, enlarged by whole pixels.
 */
const definition = (id: string, title: string, url: string): GxufyBadgeDefinition => ({
  id,
  title,
  url,
  host: `/badges/gxufy/${id}`,
  files: SIZED_FILES(152),
  userIds: [],
});

const GXUFY_BADGES: readonly GxufyBadgeDefinition[] = [
  definition('woo', 'WOO', '/badges/gxufy/woo-hand.webp'),
  definition('founder', 'Founder', '/badges/gxufy/founder-hand.webp'),
  ...[...SUPPORTER_TIERS].reverse().map(({ id, name }) => definition(id, name, `/badges/gxufy/${id}-hand.webp`)),
];

/** One Founder's own badge: the same globe with their number, in one size that chat scales down. */
function founderBadge(number: number, userIds: string[] = []): GxufyBadgeDefinition {
  const host = `/badges/gxufy/founder-${number}`;
  return {
    id: `founder-${number}`,
    title: `Founder #${number}`,
    url: `${host}/4x.webp`,
    host,
    files: SIZED_FILES(152).filter((file) => file.width === 72),
    userIds,
  };
}

/** A badge as the account that holds it sees it: Founder with their number on it. */
export function ownBadge(badge: GxufyBadgeDefinition, founderNumber: number | undefined): Pick<GxufyBadgeDefinition, 'id' | 'title' | 'url'> {
  const { title, url } = badge.id === 'founder' && founderNumber !== undefined ? founderBadge(founderNumber) : badge;
  return { id: badge.id, title, url };
}

/** All of them, with the seasonal ones that are out and the private ones. */
const allBadges = (): GxufyBadgeDefinition[] => [
  ...GXUFY_BADGES,
  ...[...releasedSeasonalBadges(), ...PRIVATE_BADGES].map(({ id, title }) => definition(id, title, `/badges/gxufy/${id}-hand.webp`)),
];

/** The top tier: the owner's account holds it, and so every tier below it. */
const TOP_TIER = SUPPORTER_TIERS[SUPPORTER_TIERS.length - 1]!.id;

type Holdings = Pick<SupporterStanding, 'owner' | 'tier' | 'founder' | 'founderNumber' | 'woo' | 'seasonal' | 'privates'>;

/**
 * What an account holds. The owner's account holds every FlossChat badge
 * (WOO, Founder #0, each tier, the seasonal and the private ones) without paying. That takes
 * nobody's Founder number and never competes for first place.
 */
function holdingsFor(
  twitchId: string,
  credit: number,
  founderNumber: number | undefined,
  woo = false,
  unlocked: readonly string[] = [],
  given: readonly string[] = [],
): Holdings {
  const seasonal = releasedSeasonalBadges().map((badge) => badge.id).filter((id) => isOwner(twitchId) || unlocked.includes(id) || given.includes(id));
  const privates = PRIVATE_BADGES.map((badge) => badge.id).filter((id) => isOwner(twitchId) || given.includes(id));
  return {
    ...(isOwner(twitchId)
      ? { owner: true, tier: TOP_TIER, founder: true, founderNumber: OWNER_FOUNDER_NUMBER, woo: true }
      : {
        owner: false,
        tier: tierForCents(credit),
        founder: founderNumber !== undefined,
        ...(founderNumber === undefined ? {} : { founderNumber }),
        woo: woo || given.includes('woo'),
      }),
    ...(seasonal.length ? { seasonal } : {}),
    ...(privates.length ? { privates } : {}),
  };
}

type WooRank = Pick<PaidTotal, 'id' | 'paidCents' | 'reachedAt'>;

/**
 * The current leader: the most paid (at least WOO_MIN_CENTS), the
 * owner's account left out (it has WOO anyway); on equal totals, whoever
 * reached theirs first.
 */
export function pickWooHolder<T extends WooRank>(totals: Iterable<T>): T | null {
  let best: T | null = null;
  for (const total of totals) {
    if (isOwner(total.id) || total.paidCents < WOO_MIN_CENTS) continue;
    if (
      !best
      || total.paidCents > best.paidCents
      || (total.paidCents === best.paidCents && (total.reachedAt < best.reachedAt || (total.reachedAt === best.reachedAt && total.id < best.id)))
    ) {
      best = total;
    }
  }
  return best;
}

/**
 * Replay confirmed payments so a former leader can still wear WOO, including
 * leaders from before this rule shipped. Payments with identical timestamps
 * form one round and use the same tie-break as the live leaderboard.
 *
 * A reversed payment cannot earn its recipient a badge. It did, however,
 * block other donors until it was reversed. Ignoring it altogether could
 * award WOO to someone who never led. Only these temporary competitors need
 * checking against the leader of the non-reversed totals.
 */
export function wooEarners(payments: WooPayment[]): Set<string> {
  const events = payments.flatMap((payment) => {
    const paid = { at: payment.paidAt, payment, refund: false };
    return payment.reversedAt === null ? [paid] : [paid, { at: payment.reversedAt, payment, refund: true }];
  }).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  const earned = new Set<string>();
  const totals = new Map<string, WooRank>();
  const pending = new Set<WooPayment>();
  let best: WooRank | null = null;
  for (let i = 0; i < events.length; i++) {
    const { at, payment, refund } = events[i]!;
    const { id, cents } = payment;
    if (refund) pending.delete(payment);
    else if (payment.reversedAt !== null) pending.add(payment);
    else {
      const next = { id, paidCents: (totals.get(id)?.paidCents ?? 0) + cents, reachedAt: at };
      totals.set(id, next);
      best = pickWooHolder<WooRank>(best ? [best, next] : [next]);
    }
    if (events[i + 1]?.at === at || !best || earned.has(best.id)) continue;
    const rivals = new Map<string, WooRank>();
    for (const other of pending) {
      if (other.id === best.id) continue;
      const prior = rivals.get(other.id) ?? totals.get(other.id);
      rivals.set(other.id, {
        id: other.id,
        paidCents: (prior?.paidCents ?? 0) + other.cents,
        reachedAt: prior && prior.reachedAt > other.paidAt ? prior.reachedAt : other.paidAt,
      });
    }
    if (!rivals.size || pickWooHolder([best, ...rivals.values()])?.id === best.id) earned.add(best.id);
  }
  return earned;
}

let wooCache: { revision: string; at: number; ids: Set<string> } | null = null;

async function earnedWooIds(store: ReturnType<typeof openSupporterStore>): Promise<ReadonlySet<string>> {
  if (!store) return new Set();
  const revision = await store.revision();
  if (wooCache?.revision === revision && Date.now() - wooCache.at < MAX_CACHE_MS) return wooCache.ids;
  const ids = wooEarners(await store.wooPayments());
  wooCache = { revision, at: Date.now(), ids };
  return ids;
}

async function readPaidTotals(store: ReturnType<typeof openSupporterStore>): Promise<Map<string, PaidTotal>> {
  try {
    return store ? await store.paidTotals() : new Map();
  } catch {
    return new Map();
  }
}

/** The leaderboard has one top donor at a time (null: nobody yet). */
export async function wooHolder(
  store = openSupporterStore(),
): Promise<WooHolder | null> {
  const holder = pickWooHolder((await readPaidTotals(store)).values());
  return holder ? { id: holder.id, login: holder.login, displayName: holder.displayName, totalCents: holder.paidCents } : null;
}

/** Everyone who was #1 before and keeps WOO for it, the newest leader first. */
export async function pastWooHolders(store = openSupporterStore()): Promise<PastWooHolder[]> {
  const totals = await readPaidTotals(store);
  const leader = pickWooHolder(totals.values())?.id;
  /* earnedWooIds is in the order they first led. */
  return [...(await earnedWooIds(store))].reverse().flatMap((id) => {
    const total = totals.get(id);
    return id !== leader && total && total.paidCents >= WOO_MIN_CENTS ? [{ login: total.login, displayName: total.displayName }] : [];
  });
}

/**
 * Whether a completed payment of `amountCents` for this account is what made
 * it the current leader (independent of previously earning the badge).
 */
export async function tookWooWith(
  twitchId: string | null | undefined,
  amountCents: number,
  store = openSupporterStore(),
): Promise<boolean> {
  if (!twitchId) return false;
  const totals = await readPaidTotals(store);
  if (pickWooHolder(totals.values())?.id !== twitchId) return false;
  const mine = totals.get(twitchId)!;
  const before = new Map(totals);
  before.set(twitchId, { ...mine, paidCents: mine.paidCents - Math.max(0, amountCents) });
  return pickWooHolder(before.values())?.id !== twitchId;
}

/** Checkout confirmations report current first place, not badge ownership. */
export async function isTopDonor(twitchId: string | null | undefined, store = openSupporterStore()): Promise<boolean> {
  return Boolean(twitchId) && (await wooHolder(store))?.id === twitchId;
}

/** What one Twitch account holds (tier, Founder, WOO) and what moving up costs. */
export async function supporterStanding(
  twitchId: string,
  store = openSupporterStore(),
): Promise<SupporterStanding> {
  if (isOwner(twitchId)) {
    return { ...holdingsFor(twitchId, 0, OWNER_FOUNDER_NUMBER), prices: tierPrices(supporterTier(TOP_TIER).priceCents), wooPrice: null };
  }
  let credit = 0;
  let founderNumber: number | undefined;
  let unlocked: string[] = [];
  let given: string[] = [];
  try {
    if (store) {
      credit = await store.creditFor(twitchId);
      founderNumber = (await store.founders()).find((founder) => founder.id === twitchId)?.number;
      unlocked = (await store.seasonalUnlocks(twitchId)).get(twitchId) ?? [];
      given = (await store.extraBadges(twitchId)).get(twitchId) ?? [];
    }
  } catch {
    credit = 0;
    founderNumber = undefined;
    unlocked = [];
    given = [];
  }
  const totals = await readPaidTotals(store);
  const holder = pickWooHolder(totals.values());
  const leads = holder?.id === twitchId;
  const paid = totals.get(twitchId)?.paidCents ?? 0;
  const woo = leads || (paid >= WOO_MIN_CENTS && (await earnedWooIds(store)).has(twitchId));
  return {
    ...holdingsFor(twitchId, credit, founderNumber, woo, unlocked, given),
    prices: tierPrices(credit),
    wooPrice: wooPriceCents(paid, holder?.paidCents ?? null, leads),
  };
}

/** Whether this Twitch id holds any FlossChat badge. */
export async function ownsSupporterBadge(
  twitchId: string,
  store = openSupporterStore(),
): Promise<boolean> {
  return heldBadgeIds(await supporterStanding(twitchId, store)).length > 0;
}

/** A badge id someone can pick to wear: WOO, Founder, a tier, a seasonal or a private one. */
export function isWearableBadgeId(value: unknown): value is string {
  return value === 'woo' || value === 'founder' || isSupporterTierId(value) || isPrivateBadgeId(value) || releasedSeasonalBadges().some((badge) => badge.id === value);
}

/** The FlossChat badges an account holds, in the order one is shown when
    they haven't picked: WOO, then a private one, their tier, Founder, the tiers
    below theirs (reaching a tier keeps the ones before it: a Top Suvy can
    wear Suvy or Sanctioned too), then seasonal ones. */
export function heldBadgeIds(standing: Holdings): string[] {
  const reached = standing.tier
    ? SUPPORTER_TIERS.slice(0, SUPPORTER_TIERS.findIndex((tier) => tier.id === standing.tier) + 1).map((tier) => tier.id).reverse()
    : [];
  return [
    ...(standing.woo ? ['woo'] : []),
    ...(standing.privates ?? []),
    ...reached.slice(0, 1),
    ...(standing.founder ? ['founder'] : []),
    ...reached.slice(1),
    ...(standing.seasonal ?? []),
  ];
}

/** One badge at a time: the one they picked (if they still hold it), else the
    first they hold; none when they took it off. */
export function shownBadgeId(held: readonly string[], picked: string | undefined, takenOff: boolean): string | null {
  if (takenOff || !held.length) return null;
  return picked && held.includes(picked) ? picked : held[0];
}

/** The badge this account shows in chat right now (or null). */
export async function wornBadgeId(
  twitchId: string,
  store = openSupporterStore(),
): Promise<string | null> {
  const held = heldBadgeIds(await supporterStanding(twitchId, store));
  let picked: string | undefined;
  let off = false;
  try {
    if (store) {
      picked = (await store.selections()).get(twitchId);
      off = (await store.hiddenIds()).includes(twitchId);
    }
  } catch {
    picked = undefined;
    off = false;
  }
  return shownBadgeId(held, picked, off);
}

type Cached = {
  revision: string;
  at: number;
  /** What overlays show: each account under the one badge it wears. */
  badges: GxufyBadgeDefinition[];
  /** Who holds each badge, worn or not. */
  holders: Record<string, string[]>;
  /** What chatters set on /badges (Twitch id -> badge order `o` and hidden
      kinds `h`, and the paint `p` and badge `b` they picked). */
  layouts: Record<string, FlossChatLook>;
  version: string;
};

/** One chatter's FlossChat look: their badge order (`o`) and hidden kinds
 *  (`h`), whose paint their name shows (`p`: source `s`), and whose badge
 *  shows when they wear both a 7TV and a JilTV one (`b`: source `s`). */
export type FlossChatLook = {
  o: string[];
  h: string[];
  p?: { s: '7tv' | 'jiltv' | 'solrino' | 'bttv' | 'chatterinoplus' | 'none' };
  b?: { s: '7tv' | 'jiltv' | 'none' };
};
/* Rebuilt anyway after this long, in case two writes ever share a timestamp. */
const MAX_CACHE_MS = 30_000;
let cached: Cached | null = null;

function versionOf(badges: GxufyBadgeDefinition[], layouts: Cached['layouts']): string {
  /* Nothing set by anyone: the fingerprint is the badge list's alone. */
  const layoutPart = Object.keys(layouts).length ? JSON.stringify(layouts) : '';
  return createHash('sha256').update(JSON.stringify(badges) + layoutPart).digest('base64url').slice(0, 16);
}

/* The saved layouts and paint choices, checked again on the way out. */
async function readLooks(store: ReturnType<typeof openSupporterStore>): Promise<Cached['layouts']> {
  const layouts: Cached['layouts'] = {};
  if (!store) return layouts;
  try {
    for (const [id, saved] of await store.badgeLayouts()) {
      if (!/^\d{1,20}$/.test(id)) continue;
      const layout = flosschatBadgeLayoutFrom(saved.order, saved.hidden);
      if (layout) layouts[id] = { o: [...layout.order], h: [...layout.hidden] };
      if (saved.badge) layouts[id] = { ...(layouts[id] ?? { o: [], h: [] }), b: { s: saved.badge } };
    }
    for (const [id, choice] of await store.paintChoices()) {
      if (!/^\d{1,20}$/.test(id)) continue;
      layouts[id] = { ...(layouts[id] ?? { o: [], h: [] }), p: { s: choice.source } };
    }
  } catch {
    return {};
  }
  return layouts;
}

/** Each Founder wears their own number, so Founder is listed once per wearer, after the plain entry. */
function withFounderNumbers(badges: GxufyBadgeDefinition[], numbers: ReadonlyMap<string, number>): GxufyBadgeDefinition[] {
  return badges.flatMap((badge) => badge.id !== 'founder' ? [badge] : [
    { ...badge, userIds: [] },
    ...badge.userIds.map((id) => founderBadge(numbers.get(id) ?? OWNER_FOUNDER_NUMBER, [id])).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })),
  ]);
}

/**
 * Whoever paid the most in total reads "Top Donor", whichever badge they wear:
 * the same picture as an entry of its own, so everyone else's keeps its name.
 */
function withTopDonor(badges: GxufyBadgeDefinition[], leader: string | undefined): GxufyBadgeDefinition[] {
  const worn = leader && badges.find((badge) => badge.userIds.includes(leader));
  if (!worn) return badges;
  return [
    { ...worn, id: 'top-donor', title: 'Top Donor', userIds: [leader] },
    ...badges
      .map((badge) => (badge === worn ? { ...badge, userIds: badge.userIds.filter((id) => id !== leader) } : badge))
      /* Nobody else has the leader's own Founder number. */
      .filter((badge) => badge.userIds.length > 0 || !badge.id.startsWith('founder-')),
  ];
}

async function build(store: ReturnType<typeof openSupporterStore>): Promise<Omit<Cached, 'revision' | 'at' | 'version' | 'layouts'>> {
  let credits = new Map<string, number>();
  let founders = new Map<string, number>();
  let hidden: string[] = [];
  let picks = new Map<string, string>();
  let earners: ReadonlySet<string> = new Set();
  let unlocks = new Map<string, string[]>();
  let given = new Map<string, string[]>();
  try {
    if (store) {
      [credits, founders, hidden, picks, earners, unlocks, given] = await Promise.all([
        store.credits(), store.founders().then((list) => new Map(list.map(({ id, number }) => [id, number]))), store.hiddenIds(), store.selections(), earnedWooIds(store), store.seasonalUnlocks(),
        store.extraBadges(),
      ]);
    }
  } catch {
    credits = new Map();
    founders = new Map();
    hidden = [];
    picks = new Map();
    earners = new Set();
    unlocks = new Map();
    given = new Map();
  }
  const leader = pickWooHolder((await readPaidTotals(store)).values())?.id;
  const definitions = allBadges();
  const off = new Set(hidden);
  const accounts = new Set<string>([...OWNER_TWITCH_IDS, ...founders.keys(), ...credits.keys(), ...given.keys()]);
  const holders: Record<string, string[]> = Object.fromEntries(definitions.map((badge) => [badge.id, [] as string[]]));
  const shown: Record<string, string[]> = Object.fromEntries(definitions.map((badge) => [badge.id, [] as string[]]));
  for (const id of accounts) {
    const held = heldBadgeIds(holdingsFor(id, credits.get(id) ?? 0, founders.get(id), earners.has(id), unlocks.get(id), given.get(id)));
    for (const badge of held) holders[badge].push(id);
    const wears = shownBadgeId(held, picks.get(id), off.has(id));
    if (wears) shown[wears].push(id);
  }
  return {
    badges: withTopDonor(withFounderNumbers(definitions.map((badge) => ({ ...badge, userIds: [...new Set(shown[badge.id])].sort() })), founders), leader),
    holders: Object.fromEntries(Object.entries(holders).map(([id, ids]) => [id, [...new Set(ids)].sort()])),
  };
}

async function current(store = openSupporterStore()): Promise<Cached> {
  let revision = 'none';
  try {
    revision = store ? await store.revision() : 'none';
  } catch {
    revision = `error:${Date.now()}`;
  }
  if (cached && cached.revision === revision && Date.now() - cached.at < MAX_CACHE_MS) return cached;
  const [{ badges, holders }, layouts] = await Promise.all([build(store), readLooks(store)]);
  cached = { revision, at: Date.now(), badges, holders, layouts, version: versionOf(badges, layouts) };
  return cached;
}

/** Every chatter's look from /badges (Twitch id -> `o` order, `h` hidden
 *  kinds, `p` paint); only those who changed something. */
export async function getFlossChatBadgeLayouts(
  store = openSupporterStore(),
): Promise<Cached['layouts']> {
  return (await current(store)).layouts;
}

/**
 * Every FlossChat badge with the accounts that show it in chat. One badge per
 * account at a time: the one they picked on /badges, else WOO, their tier,
 * Founder in that order; none for anyone who took it off. Holding is WOO (any
 * qualifying leader), Founder (lib/founders; each listed with their own number) and each tier
 * by what was paid (plus tiers given free); the owner's account holds them
 * all. The current #1 is listed as "Top Donor" with the badge they wear.
 * Re-read only when the store file changes. If the store can't be read,
 * the owner's account still shows WOO.
 */
export async function getGxufyBadges(
  store = openSupporterStore(),
): Promise<GxufyBadgeDefinition[]> {
  return (await current(store)).badges;
}

/** The list as anyone can read it: a private badge only while someone wears it. */
export async function getPublicGxufyBadges(
  store = openSupporterStore(),
): Promise<GxufyBadgeDefinition[]> {
  return (await getGxufyBadges(store)).filter((badge) => !isPrivateBadgeId(badge.id) || badge.userIds.length > 0);
}

/** Who holds each badge, worn or not (badge id -> Twitch ids). */
export async function getGxufyHolders(
  store = openSupporterStore(),
): Promise<Record<string, string[]>> {
  return (await current(store)).holders;
}

/** A short fingerprint of the list; overlays poll it to notice changes fast. */
export async function getGxufyBadgesVersion(
  store = openSupporterStore(),
): Promise<string> {
  return (await current(store)).version;
}

export function __resetGxufyBadgesCacheForTests(): void {
  cached = null;
  wooCache = null;
}
