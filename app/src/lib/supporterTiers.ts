/*
 * FlossChat supporter tiers. Browser-safe: shared by the server (prices,
 * grants) and the support page (labels, prices shown).
 *
 * A tier comes from everything paid for a Twitch account, minus refunds; the
 * tiers and their prices are in supporterTierList.ts.
 * Payments add up: moving up costs the difference to the next tier. A badge
 * the owner gave for free counts as if its tier's price had been paid.
 * Early supporters also get a numbered Founder badge (founders.ts); the
 * owner's account has every badge, free, WOO too.
 * Badges that are never sold are in privateBadges.ts.
 */

import type { PrivateBadgeId } from './privateBadges';
import { SUPPORTER_TIER_LIST } from './supporterTierList';

export type SupporterTierId = (typeof SUPPORTER_TIER_LIST)[number]['id'];

export type SupporterTier = {
  readonly id: SupporterTierId;
  /** The name people see ("Sanctioned", "Suvy", "Top Suvy"). */
  readonly name: string;
  /** Total paid (USD cents) that reaches this tier. */
  readonly priceCents: number;
};

/** Every tier, the ones not released yet too. */
export const ALL_SUPPORTER_TIERS: readonly SupporterTier[] = SUPPORTER_TIER_LIST;

/** The tiers that are out, lowest first. */
export const SUPPORTER_TIERS: readonly SupporterTier[] = SUPPORTER_TIER_LIST.filter((tier) => tier.released);
export const SUPPORTER_TIER_IDS: readonly SupporterTierId[] = SUPPORTER_TIERS.map((tier) => tier.id);

/** The first this many supporters also get the Founder badge (see founders.ts). */
export const FOUNDER_LIMIT = 25;

/** Never charge less than this for a step up (PayPal and Stripe minimums). */
export const MIN_TIER_STEP_CENTS = 100;

export function isSupporterTierId(value: unknown): value is SupporterTierId {
  return typeof value === 'string' && (SUPPORTER_TIER_IDS as readonly string[]).includes(value);
}

export function supporterTier(id: SupporterTierId): SupporterTier {
  return ALL_SUPPORTER_TIERS.find((tier) => tier.id === id)!;
}

/** 0, 1, 2… for the tiers in order; -1 for none. */
export function tierRank(id: SupporterTierId | null | undefined): number {
  return id ? SUPPORTER_TIER_IDS.indexOf(id) : -1;
}

/** The tier a total (paid plus free credit) reaches, or null under $5. */
export function tierForCents(cents: number): SupporterTierId | null {
  let reached: SupporterTierId | null = null;
  for (const tier of SUPPORTER_TIERS) if (cents >= tier.priceCents) reached = tier.id;
  return reached;
}

/** The higher of two tiers. */
export function higherTier(a: SupporterTierId | null, b: SupporterTierId | null): SupporterTierId | null {
  return tierRank(a) >= tierRank(b) ? a : b;
}

/**
 * What it costs to reach `target` from `creditCents` (paid, plus the price of
 * a tier given for free), or null when that tier (or a higher one) is
 * already reached. Never under MIN_TIER_STEP_CENTS.
 */
export function tierStepCents(target: SupporterTierId, creditCents: number): number | null {
  const price = supporterTier(target).priceCents;
  if (creditCents >= price) return null;
  return Math.max(MIN_TIER_STEP_CENTS, price - Math.max(0, Math.floor(creditCents)));
}

/** Prices to reach each tier that is out from this credit (null = already have it). */
export type SupporterTierPrices = Readonly<Record<SupporterTierId, number | null>>;

export function tierPrices(creditCents: number, tiers = SUPPORTER_TIERS): SupporterTierPrices {
  return Object.fromEntries(tiers.map(({ id }) => [id, tierStepCents(id, creditCents)])) as SupporterTierPrices;
}

/*
 * WOO stays with everyone who has led on qualifying payments. Only one
 * account leads now. Paid gifts count for the recipient, free tiers don't.
 * First to reach a tied total wins. The WOO checkout targets WOO_LEAD_CENTS
 * above the leader. Custom payments count at their actual value. The owner
 * always has the badge and is excluded from the ranking.
 */
export const WOO_MIN_CENTS = 2000;
export const WOO_LEAD_CENTS = 100;

/** Checkout target for first place (null: no leader yet). */
export function wooTargetCents(holderPaidCents: number | null): number {
  return Math.max(WOO_MIN_CENTS, (holderPaidCents ?? 0) + WOO_LEAD_CENTS);
}

/** What reaching #1 costs from `paidCents`, including for returning leaders. */
export function wooPriceCents(paidCents: number, holderPaidCents: number | null, leads: boolean): number | null {
  if (leads) return null;
  return Math.max(MIN_TIER_STEP_CENTS, wooTargetCents(holderPaidCents) - Math.max(0, Math.floor(paidCents)));
}

/** Current #1 on the support page. */
export type WooHolder = {
  /** Their Twitch id, for the picture beside their name. */
  readonly id: string;
  readonly login: string;
  readonly displayName: string;
  /** Everything paid for them (USD cents). */
  readonly totalCents: number;
};

/** Someone who was #1 before, as the support page lists them. */
export type PastWooHolder = Pick<WooHolder, 'login' | 'displayName'>;

/** What a Twitch account holds, as the support page and /badges show it. */
export type SupporterStanding = {
  readonly tier: SupporterTierId | null;
  readonly founder: boolean;
  /** The number on their Founder badge (left out when they have none). */
  readonly founderNumber?: number;
  readonly owner: boolean;
  /** They can wear WOO, even after losing first place. */
  readonly woo?: boolean;
  /** Seasonal badges they unlocked (left out when there are none). */
  readonly seasonal?: readonly string[];
  /** Private badges they have (left out when there are none). */
  readonly privates?: readonly PrivateBadgeId[];
  /** Prices to reach each tier from here (null = already have it). */
  readonly prices: SupporterTierPrices;
  /** Price to reach #1 (null for the leader and owner, absent if unknown). */
  readonly wooPrice?: number | null;
};
