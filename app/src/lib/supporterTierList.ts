/*
 * The supporter tiers, lowest first. `released: false` keeps one off the whole
 * site (not sold, given, worn or listed) until its pictures are in
 * public/badges/gxufy. Ids are stored with every badge: never change one.
 */
export const SUPPORTER_TIER_LIST = [
  { id: 'supporter', name: 'Sanctioned', priceCents: 500, released: true },
  { id: 'suvy', name: 'Suvy', priceCents: 1000, released: true },
  { id: 'top-suvy', name: 'Top Suvy', priceCents: 2000, released: true },
  { id: 'ice', name: 'Ice', priceCents: 5000, released: true },
  { id: 'grandfather', name: 'Grandfather', priceCents: 10_000, released: true },
] as const;
