/*
 * Seasonal badges: anyone with a paid badge can unlock one on /badges until it
 * closes, and keeps it after that. Not sold on their own.
 */

export type SeasonalBadge = {
  readonly id: string;
  readonly title: string;
  /** The last day to unlock it, as the page says it. */
  readonly until: string;
  /** When unlocking ends: once that day is over in every time zone. */
  readonly closesAt: string;
  /** False until its pictures are in public/badges/gxufy: the badge is then
      nowhere on the site or in the badge list. */
  readonly released: boolean;
};

export const SEASONAL_BADGES: readonly SeasonalBadge[] = [
  { id: 'new-year-2027', title: 'New Years 2027', until: 'Jan 14', closesAt: '2027-01-15T12:00:00.000Z', released: true },
];

export function releasedSeasonalBadges(): SeasonalBadge[] {
  return SEASONAL_BADGES.filter((badge) => badge.released);
}

/** The ones that can be unlocked now. */
export function openSeasonalBadges(now = Date.now()): SeasonalBadge[] {
  return releasedSeasonalBadges().filter((badge) => now < Date.parse(badge.closesAt));
}
