/*
 * Founder badges, each with its own number. Browser-safe.
 *
 * The first FOUNDER_LIMIT people with a standing paid tier get one (gifts
 * count), then everyone who pays before FOUNDER_EXTENSION closes, and anyone
 * the owner gives one to. A number belongs to one account at a time: it keeps
 * it, the owner can change it, and once a Founder is taken back or refunded
 * the next one gets that number. The owner's account is #0.
 * Each number has its picture in public/badges/gxufy/founder-<number>.
 */
import { SEASONAL_BADGES } from './seasonalBadges';
import { FOUNDER_LIMIT } from './supporterTiers';

export const OWNER_FOUNDER_NUMBER = 0;
/** The highest number there is a picture for, and so how many there can be. */
export const FOUNDER_MAX = 99;

/** Founder stays open for as long as this seasonal badge can be claimed. */
export const FOUNDER_EXTENSION = SEASONAL_BADGES.find((badge) => badge.id === 'new-year-2027')!;

/** Someone who holds Founder. `since`: their first payment, or when it was
    given to them. `given`: from Owner tools, so it can be taken back there. */
export type Founder = { id: string; login: string; displayName: string; number: number; since: string; given: boolean };

/** How Founder stands, for the support page. */
export type FounderStatus = {
  /** How many of the first FOUNDER_LIMIT are left. */
  readonly left: number;
  /** The number the next one gets (null: nobody can get one any more). */
  readonly next: number | null;
  /** The last day to get one, once the first FOUNDER_LIMIT are gone. */
  readonly until?: string;
};

/** A number the owner can give: 1 to FOUNDER_MAX. */
export function isFounderNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= FOUNDER_MAX;
}

/** The lowest number nobody has, or null when all are taken. */
export function nextFounderNumber(taken: Iterable<number>): number | null {
  const used = new Set(taken);
  for (let number = 1; number <= FOUNDER_MAX; number += 1) if (!used.has(number)) return number;
  return null;
}

export function founderStatus(founders: readonly Founder[], now = Date.now()): FounderStatus {
  const left = Math.max(0, FOUNDER_LIMIT - founders.length);
  const extended = left === 0 && now < Date.parse(FOUNDER_EXTENSION.closesAt);
  const next = left || extended ? nextFounderNumber(founders.map((founder) => founder.number)) : null;
  return { left, next, ...(extended && next !== null ? { until: FOUNDER_EXTENSION.until } : {}) };
}
