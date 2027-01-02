/*
 * The badges the owner can give from Owner tools besides a tier or Founder:
 * WOO, the seasonal ones and the private ones, each given and taken back by
 * itself. A given WOO is only the badge; first place still goes by what was
 * paid. A given seasonal badge needs no payment and no open season.
 */
import { PRIVATE_BADGES } from './privateBadges';
import { releasedSeasonalBadges } from './seasonalBadges';

export const EXTRA_BADGES: readonly { id: string; title: string }[] = [
  { id: 'woo', title: 'WOO' },
  ...releasedSeasonalBadges().map(({ id, title }) => ({ id, title })),
  ...PRIVATE_BADGES,
];

export function isExtraBadgeId(value: unknown): value is string {
  return EXTRA_BADGES.some((badge) => badge.id === value);
}

export function extraBadgeTitle(id: string): string {
  return EXTRA_BADGES.find((badge) => badge.id === id)?.title ?? id;
}
