import { afterEach, describe, expect, it } from 'vitest';
import { timeUntil } from './countdown.ts';

const text = (year: number, now: Date) => timeUntil(year, now)?.map(({ unit, value }) => `${value}${unit}`).join(' ') ?? null;

describe('the countdown to the new year', () => {
	const zone = process.env.TZ;
	afterEach(() => {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	});

	it('counts days, hours, minutes and seconds, from the largest still running', () => {
		expect(text(2027, new Date(2026, 11, 26, 8, 45, 19))).toBe('5d 15h 14m 41s');
		expect(text(2027, new Date(2026, 11, 31, 0, 0, 0))).toBe('1d 00h 00m 00s');
		expect(text(2027, new Date(2026, 11, 31, 0, 0, 1))).toBe('23h 59m 59s');
		expect(text(2027, new Date(2026, 11, 31, 23, 0, 1))).toBe('59m 59s');
		expect(text(2027, new Date(2026, 11, 31, 23, 59, 51))).toBe('9s');
	});

	it('shows a second until it is over, and ends exactly at midnight', () => {
		expect(text(2027, new Date(2026, 11, 31, 23, 59, 59, 4))).toBe('1s');
		expect(text(2027, new Date(2026, 11, 31, 23, 59, 59, 999))).toBe('1s');
		expect(text(2027, new Date(2027, 0, 1))).toBeNull();
		expect(text(2027, new Date(2027, 0, 5))).toBeNull();
	});

	it('goes by midnight where the visitor is', () => {
		const now = new Date('2026-12-31T12:00:00Z');
		const left = { 'Asia/Tokyo': '3h 00m 00s', UTC: '12h 00m 00s', 'America/New_York': '17h 00m 00s', 'America/Los_Angeles': '20h 00m 00s' };
		for (const [place, expected] of Object.entries(left)) {
			process.env.TZ = place;
			expect(text(2027, now), place).toBe(expected);
		}
	});
});
