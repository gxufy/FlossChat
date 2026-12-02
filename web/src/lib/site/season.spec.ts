import { describe, expect, it } from 'vitest';
import { activeSeason, seasonFor } from './season.ts';

const day = (month: number, date = 15) => new Date(2026, month, date, 12);

describe('site seasons', () => {
	it('is Christmas through December, by the visitor’s own date', () => {
		expect(seasonFor(new Date(2026, 11, 1, 0, 0))).toBe('christmas');
		expect(seasonFor(new Date(2026, 11, 31, 23, 59))).toBe('christmas');
		expect(seasonFor(new Date(2026, 10, 30, 23, 59))).toBeNull();
		expect(seasonFor(new Date(2027, 0, 1, 0, 0))).toBeNull();
	});

	it('is nothing in the other months', () => {
		for (let month = 0; month < 11; month += 1) expect(seasonFor(day(month))).toBeNull();
	});

	it('takes ?season= to show a season early or to switch it off', () => {
		expect(activeSeason(day(10), '?season=christmas')).toBe('christmas');
		expect(activeSeason(day(10), '?tab=counter&season=Christmas')).toBe('christmas');
		expect(activeSeason(day(11), '?season=off')).toBeNull();
		expect(activeSeason(day(11), '?season=none')).toBeNull();
		/* Anything else leaves the date to decide. */
		expect(activeSeason(day(11), '?season=easter')).toBe('christmas');
		expect(activeSeason(day(10), '?season=easter')).toBeNull();
		expect(activeSeason(day(11), '')).toBe('christmas');
	});
});
