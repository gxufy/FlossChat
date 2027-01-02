import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  describe,
  expect,
  it,
} from 'vitest';

import { toPublicBadge } from '@/api/v1/badges';
import { FOUNDER_MAX } from '@/lib/founders';
import {
  __resetGxufyBadgesCacheForTests,
  getGxufyBadges,
  heldBadgeIds,
  shownBadgeId,
} from '@/lib/server/gxufyBadges';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';

describe('GXUFY badge registry', () => {
  it('lists WOO, Founder, the tiers, the seasonal and the private ones, in chat order', async () => {
    const badges = await getGxufyBadges(null);
    /* Without the store, the owner's account still shows WOO. */
    expect(badges.map((badge) => [badge.id, badge.title, badge.url, badge.host, badge.userIds])).toEqual([
      ['woo', 'WOO', '/badges/gxufy/woo-hand.webp', '/badges/gxufy/woo', ['204219574']],
      ['founder', 'Founder', '/badges/gxufy/founder-hand.webp', '/badges/gxufy/founder', []],
      ['grandfather', 'Grandfather', '/badges/gxufy/grandfather-hand.webp', '/badges/gxufy/grandfather', []],
      ['ice', 'Ice', '/badges/gxufy/ice-hand.webp', '/badges/gxufy/ice', []],
      ['top-suvy', 'Top Suvy', '/badges/gxufy/top-suvy-hand.webp', '/badges/gxufy/top-suvy', []],
      ['suvy', 'Suvy', '/badges/gxufy/suvy-hand.webp', '/badges/gxufy/suvy', []],
      ['supporter', 'Sanctioned', '/badges/gxufy/supporter-hand.webp', '/badges/gxufy/supporter', []],
      ['new-year-2027', 'New Years 2027', '/badges/gxufy/new-year-2027-hand.webp', '/badges/gxufy/new-year-2027', []],
      ['muddys', "Muddy's", '/badges/gxufy/muddys-hand.webp', '/badges/gxufy/muddys', []],
      ['owner', 'Owner', '/badges/gxufy/owner-hand.webp', '/badges/gxufy/owner', []],
    ]);
    /* Same sized set as Limerino: 18/36/54/72, animated WebP + still PNG. */
    for (const badge of badges) {
      expect(badge.files!.map((file) => `${file.name} ${file.width}`)).toEqual([
        '1x.webp 18', '1x.png 18', '2x.webp 36', '2x.png 36',
        '3x.webp 54', '3x.png 54', '4x.webp 72', '4x.png 72',
      ]);
    }
  });

  it('each Founder wears their own number, in one large size that exists for every number', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fc-founders-'));
    try {
      const store = new SupporterStore(path.join(dir, 'supporters.db'));
      const at = new Date('2026-12-01T10:00:00.000Z');
      for (const [id, number] of [['100', 12], ['200', 7]] as const) await store.giveFounder({ id, login: `fan${id}`, displayName: `Fan${id}` }, number, at);
      __resetGxufyBadgesCacheForTests();
      const worn = (await getGxufyBadges(store)).filter((badge) => badge.id.startsWith('founder'));
      expect(worn.map(({ id, title, url, host, userIds }) => [id, title, url, host, userIds])).toEqual([
        ['founder', 'Founder', '/badges/gxufy/founder-hand.webp', '/badges/gxufy/founder', []],
        ['founder-7', 'Founder #7', '/badges/gxufy/founder-7/4x.webp', '/badges/gxufy/founder-7', ['200']],
        ['founder-12', 'Founder #12', '/badges/gxufy/founder-12/4x.webp', '/badges/gxufy/founder-12', ['100']],
      ]);
      expect(worn[1]!.files).toEqual([
        { name: '4x.webp', staticName: '4x.png', width: 72, height: 72, frameCount: 152, format: 'WEBP' },
        { name: '4x.png', width: 72, height: 72, frameCount: 1, format: 'PNG' },
      ]);
      const api = toPublicBadge(worn[1]!, ['200']);
      expect(api.urls['1x']).toBe('https://flosschat.app/badges/gxufy/founder-7/4x.webp');
      expect(Object.keys(api.urls)).toHaveLength(4);
      expect(api.staticUrls['2x']).toBe('https://flosschat.app/badges/gxufy/founder-7/4x.png');
    } finally {
      __closeSupporterStoresForTests();
      __resetGxufyBadgesCacheForTests();
      rmSync(dir, { recursive: true, force: true });
    }
    for (let number = 0; number <= FOUNDER_MAX; number += 1) {
      for (const file of ['4x.webp', '4x.png']) expect(existsSync(path.join(__dirname, `../../../web/public/badges/gxufy/founder-${number}/${file}`)), `#${number} ${file}`).toBe(true);
    }
  });

  it('a tier keeps the tiers below it; one shows, by default WOO, then the tier, then Founder', () => {
    expect(heldBadgeIds({ owner: false, tier: null, founder: false })).toEqual([]);
    expect(heldBadgeIds({ owner: false, tier: 'supporter', founder: true })).toEqual(['supporter', 'founder']);
    expect(heldBadgeIds({ owner: false, tier: 'suvy', founder: false })).toEqual(['suvy', 'supporter']);
    expect(heldBadgeIds({ owner: true, tier: 'top-suvy', founder: true, woo: true }))
      .toEqual(['woo', 'top-suvy', 'founder', 'suvy', 'supporter']);
    const held = heldBadgeIds({ owner: false, tier: 'top-suvy', founder: true });
    expect(shownBadgeId(held, undefined, false)).toBe('top-suvy');
    expect(shownBadgeId(held, 'suvy', false)).toBe('suvy');
    /* A pick of the retired Owner badge falls back to the default. */
    expect(shownBadgeId(held, 'owner', false)).toBe('top-suvy');
    expect(shownBadgeId(held, 'suvy', true)).toBeNull();
  });
});
