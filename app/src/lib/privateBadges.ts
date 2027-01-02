/*
 * Badges that are never sold and shown on no page: the owner hands them out
 * from Owner tools. Whoever has one wears it like any other badge. Ids are
 * stored with every badge: never change one.
 */
export const PRIVATE_BADGES = [
  { id: 'muddys', title: "Muddy's" },
  { id: 'owner', title: 'Owner' },
] as const;

export type PrivateBadgeId = (typeof PRIVATE_BADGES)[number]['id'];

export function isPrivateBadgeId(value: unknown): value is PrivateBadgeId {
  return PRIVATE_BADGES.some((badge) => badge.id === value);
}
