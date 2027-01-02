/* The tiers on the site, and one that isn't out yet. */
import type { ApiRequest } from '@/lib/server/apiTypes';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/session')>()),
  readSession: () => ({ id: '777', login: 'testviewer', displayName: 'TestViewer' }),
}));

import { existsSync } from 'fs';
import path from 'path';
import { readSupportOrderRequest } from '@/lib/server/supportOrderRequest';
import { ALL_SUPPORTER_TIERS, SUPPORTER_TIERS, isSupporterTierId, tierForCents, tierPrices } from '@/lib/supporterTiers';
import { releasedSeasonalBadges } from '@/lib/seasonalBadges';

const waiting = ALL_SUPPORTER_TIERS.filter((tier) => !SUPPORTER_TIERS.includes(tier));

describe('supporter tiers', () => {
  it('rise in price', () => {
    const prices = ALL_SUPPORTER_TIERS.map((tier) => tier.priceCents);
    expect(prices).toEqual([...new Set(prices)].sort((a, b) => a - b));
  });

  it('have their pictures before they are released, like seasonal badges', () => {
    for (const { id } of [...SUPPORTER_TIERS, ...releasedSeasonalBadges()]) {
      const art = path.resolve(__dirname, '../../../web/public/badges/gxufy');
      for (const file of [`${id}-hand.webp`, ...['1x', '2x', '3x', '4x'].flatMap((size) => [`${id}/${size}.webp`, `${id}/${size}.png`])]) {
        expect(existsSync(path.join(art, file)), file).toBe(true);
      }
    }
  });

  it('can’t be bought, reached or named before they are released', async () => {
    expect(Object.keys(tierPrices(0))).toEqual(SUPPORTER_TIERS.map((tier) => tier.id));
    expect(tierForCents(50_000)).toBe(SUPPORTER_TIERS[SUPPORTER_TIERS.length - 1]!.id);
    for (const { id } of waiting) {
      expect(isSupporterTierId(id)).toBe(false);
      const req = { method: 'POST', query: {}, headers: {}, body: { forSelf: true, tier: id } } as unknown as ApiRequest;
      expect(await readSupportOrderRequest(req, {} as never)).toEqual({ ok: false, status: 400, error: 'Pick a badge tier.' });
    }
  });
});
