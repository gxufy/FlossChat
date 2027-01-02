import { afterEach, describe, expect, it, vi } from 'vitest';
import { SEASONAL_BADGES } from '@/lib/seasonalBadges';
import { claimBadge, claimEnds } from './claim.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe('claiming a seasonal badge', () => {
	const zone = process.env.TZ;
	afterEach(() => {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	});

	it.each([
		['America/New_York', '2027-01-15T05:00:00.000Z'],
		['Asia/Tokyo', '2027-01-14T15:00:00.000Z'],
		['Etc/GMT+12', '2027-01-15T12:00:00.000Z']
	])('counts down to the end of its last day in %s', (place, end) => {
		process.env.TZ = place;
		expect(claimEnds({ closesAt: '2027-01-15T12:00:00.000Z' }).toISOString()).toBe(end);
	});

	it('never counts past the moment the server closes it, and ends after the day the page names', () => {
		for (const badge of SEASONAL_BADGES) {
			for (const place of ['Etc/GMT+12', 'UTC', 'Pacific/Kiritimati']) {
				process.env.TZ = place;
				const end = claimEnds(badge);
				expect(end.getTime()).toBeLessThanOrEqual(Date.parse(badge.closesAt));
				expect(new Date(end.getTime() - 1).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })).toBe(badge.until);
			}
		}
	});

	it('says whether it worked, and why not', async () => {
		const fetched = vi.fn(async () => json({ unlocked: true }));
		vi.stubGlobal('fetch', fetched);
		expect(await claimBadge('new-year-2027')).toEqual({ ok: true });
		expect(fetched).toHaveBeenCalledWith('/api/badges/unlock', expect.objectContaining({ method: 'POST', body: '{"badgeId":"new-year-2027"}' }));
		vi.stubGlobal('fetch', async () => json({ error: 'Buy any badge to claim it.' }, 403));
		expect(await claimBadge('x')).toEqual({ ok: false, signedOut: false, error: 'Buy any badge to claim it.' });
		vi.stubGlobal('fetch', async () => json({ error: 'Sign in again.' }, 401));
		expect(await claimBadge('x')).toMatchObject({ ok: false, signedOut: true });
		vi.stubGlobal('fetch', async () => {
			throw new Error('offline');
		});
		expect(await claimBadge('x')).toEqual({ ok: false, signedOut: false, error: null });
	});
});
