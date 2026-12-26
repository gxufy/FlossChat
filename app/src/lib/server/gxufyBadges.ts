import { createHash } from 'crypto';
import { isOwner, OWNER_TWITCH_IDS } from './owner';
import { openSupporterStore, type PaidTotal } from './supporterStore';
import {
  FOUNDER_LIMIT,
  isSupporterTierId,
  SUPPORTER_TIERS,
  supporterTier,
  tierForCents,
  tierPrices,
  WOO_MIN_CENTS,
  wooPriceCents,
  type SupporterStanding,
  type WooHolder,
} from '../supporterTiers';

import type { LimerinoBadgeFile } from '../limerinoBadges';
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
 * FlossChat's own badges: WOO (the top donor's, and the owner's), Founder,
 * then the supporter tiers (supporterTiers.ts). All of them are the owner's
 * hand art: Sanctioned is the original, the others are its versions.
 */
const definition = (id: string, title: string, url: string): GxufyBadgeDefinition => ({
  id,
  title,
  url,
  host: `/badges/gxufy/${id}`,
  files: SIZED_FILES(96),
  userIds: [],
});

const GXUFY_BADGES: readonly GxufyBadgeDefinition[] = [
  definition('woo', 'WOO', '/badges/gxufy/woo-hand.webp'),
  definition('founder', 'Founder', '/badges/gxufy/founder-hand.webp'),
  definition('top-suvy', supporterTier('top-suvy').name, '/badges/gxufy/top-suvy-hand.webp'),
  definition('suvy', supporterTier('suvy').name, '/badges/gxufy/suvy-hand.webp'),
  definition('supporter', supporterTier('supporter').name, '/badges/gxufy/supporter-hand.webp'),
];

/** The top tier: the owner's account holds it, and so every tier below it. */
const TOP_TIER = SUPPORTER_TIERS[SUPPORTER_TIERS.length - 1]!.id;

type Holdings = Pick<SupporterStanding, 'owner' | 'tier' | 'founder' | 'woo'>;

/**
 * What an account holds. The owner's account holds every FlossChat badge
 * (WOO, Founder and each tier) without paying. That takes none of the
 * Founder spots, which count paid badges only, and isn't the top donor's
 * WOO (that still goes to the donor); with every badge held, there is
 * nothing left to buy for it.
 */
function holdingsFor(twitchId: string, credit: number, founder: boolean, woo = false): Holdings {
  return isOwner(twitchId)
    ? { owner: true, tier: TOP_TIER, founder: true, woo: true }
    : { owner: false, tier: tierForCents(credit), founder, woo };
}

/**
 * The top donor, who holds WOO: the most paid (at least WOO_MIN_CENTS), the
 * owner's account left out (it has WOO anyway); on equal totals, whoever
 * reached theirs first.
 */
export function pickWooHolder(totals: Iterable<PaidTotal>): PaidTotal | null {
  let best: PaidTotal | null = null;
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

async function readPaidTotals(store: ReturnType<typeof openSupporterStore>): Promise<Map<string, PaidTotal>> {
  try {
    return store ? await store.paidTotals() : new Map();
  } catch {
    return new Map();
  }
}

/** The top donor holding WOO right now, and their total (null: nobody yet). */
export async function wooHolder(
  store = openSupporterStore(),
): Promise<(WooHolder & { id: string }) | null> {
  const holder = pickWooHolder((await readPaidTotals(store)).values());
  return holder ? { id: holder.id, login: holder.login, displayName: holder.displayName, totalCents: holder.paidCents } : null;
}

/**
 * Whether a completed payment of `amountCents` for this account is what made
 * it the WOO holder (it holds WOO now, and would not without that payment).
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

/** Whether this Twitch account is the top donor holding WOO right now. */
export async function holdsWoo(twitchId: string | null | undefined, store = openSupporterStore()): Promise<boolean> {
  return Boolean(twitchId) && (await wooHolder(store))?.id === twitchId;
}

/** What one Twitch account holds (tier, Founder, WOO) and what moving up costs. */
export async function supporterStanding(
  twitchId: string,
  store = openSupporterStore(),
): Promise<SupporterStanding> {
  if (isOwner(twitchId)) {
    return { ...holdingsFor(twitchId, 0, true), prices: tierPrices(supporterTier(TOP_TIER).priceCents), wooPrice: null };
  }
  let credit = 0;
  let founder = false;
  try {
    if (store) {
      credit = await store.creditFor(twitchId);
      founder = (await store.founderIds(FOUNDER_LIMIT)).includes(twitchId);
    }
  } catch {
    credit = 0;
    founder = false;
  }
  const totals = await readPaidTotals(store);
  const holder = pickWooHolder(totals.values());
  const woo = holder?.id === twitchId;
  return {
    ...holdingsFor(twitchId, credit, founder, woo),
    prices: tierPrices(credit),
    wooPrice: wooPriceCents(totals.get(twitchId)?.paidCents ?? 0, holder?.paidCents ?? null, woo),
  };
}

/** Whether this Twitch id holds any FlossChat badge (a tier, Founder or WOO). */
export async function ownsSupporterBadge(
  twitchId: string,
  store = openSupporterStore(),
): Promise<boolean> {
  const standing = await supporterStanding(twitchId, store);
  return standing.tier !== null || standing.founder || standing.owner;
}

/** A badge id someone can pick to wear: WOO, Founder or a tier. */
export function isWearableBadgeId(value: unknown): value is string {
  return value === 'woo' || value === 'founder' || isSupporterTierId(value);
}

/** The FlossChat badges an account holds, in the order one is shown when
    they haven't picked: WOO, then their tier, then Founder, then the tiers
    below theirs (reaching a tier keeps the ones before it: a Top Suvy can
    wear Suvy or Sanctioned too). */
export function heldBadgeIds(standing: Pick<SupporterStanding, 'owner' | 'tier' | 'founder' | 'woo'>): string[] {
  const reached = standing.tier
    ? SUPPORTER_TIERS.slice(0, SUPPORTER_TIERS.findIndex((tier) => tier.id === standing.tier) + 1).map((tier) => tier.id).reverse()
    : [];
  return [
    ...(standing.woo ? ['woo'] : []),
    ...reached.slice(0, 1),
    ...(standing.founder ? ['founder'] : []),
    ...reached.slice(1),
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
  p?: { s: '7tv' | 'jiltv' | 'solrino' | 'bttv' | 'none' };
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

async function build(store: ReturnType<typeof openSupporterStore>): Promise<Omit<Cached, 'revision' | 'at' | 'version' | 'layouts'>> {
  let credits = new Map<string, number>();
  let founders: string[] = [];
  let hidden: string[] = [];
  let picks = new Map<string, string>();
  let totals = new Map<string, PaidTotal>();
  try {
    if (store) {
      [credits, founders, hidden, picks, totals] = await Promise.all([
        store.credits(), store.founderIds(FOUNDER_LIMIT), store.hiddenIds(), store.selections(), store.paidTotals(),
      ]);
    }
  } catch {
    credits = new Map();
    founders = [];
    hidden = [];
    picks = new Map();
    totals = new Map();
  }
  const founderSet = new Set(founders);
  const off = new Set(hidden);
  const wooId = pickWooHolder(totals.values())?.id ?? null;
  const accounts = new Set<string>([...OWNER_TWITCH_IDS, ...founders, ...credits.keys()]);
  const holders: Record<string, string[]> = Object.fromEntries(GXUFY_BADGES.map((badge) => [badge.id, [] as string[]]));
  const shown: Record<string, string[]> = Object.fromEntries(GXUFY_BADGES.map((badge) => [badge.id, [] as string[]]));
  for (const id of accounts) {
    const held = heldBadgeIds(holdingsFor(id, credits.get(id) ?? 0, founderSet.has(id), id === wooId));
    for (const badge of held) holders[badge].push(id);
    const wears = shownBadgeId(held, picks.get(id), off.has(id));
    if (wears) shown[wears].push(id);
  }
  return {
    badges: GXUFY_BADGES.map((badge) => ({ ...badge, userIds: [...new Set(shown[badge.id])].sort() })),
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
 * Founder in that order; none for anyone who took it off. Holding is WOO (the
 * top donor), Founder (the first FOUNDER_LIMIT paid supporters) and each tier
 * by what was paid (plus tiers given free); the owner's account holds them
 * all. Re-read only when the store file changes. If the store can't be read,
 * the owner's account still shows WOO.
 */
export async function getGxufyBadges(
  store = openSupporterStore(),
): Promise<GxufyBadgeDefinition[]> {
  return (await current(store)).badges;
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
}
