import { describe, expect, it } from 'vitest';
import { CITY_HEADROOM, CITY_HEIGHT, CITY_WIDTH, LEFT_CITY, RIGHT_CITY } from './citySkyline.ts';

const SIDES = [['left', LEFT_CITY], ['right', RIGHT_CITY]] as const;

describe('New Year skyline', () => {
	it.each(SIDES)('keeps every %s building inside its picture', (_side, city) => {
		for (const { x, spec, beacon } of [...city.back, ...city.front]) {
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x + spec.width).toBeLessThanOrEqual(CITY_WIDTH);
			expect(spec.height).toBeLessThan(CITY_HEIGHT);
			if (beacon) expect(beacon.y - 5).toBeGreaterThan(-CITY_HEADROOM);
		}
	});

	it.each(SIDES)('never overlaps two front buildings on the %s', (_side, city) => {
		const walls = city.front.map(({ x, spec }) => [x, x + spec.width]).sort((a, b) => a[0] - b[0]);
		for (let i = 1; i < walls.length; i += 1) expect(walls[i][0]).toBeGreaterThanOrEqual(walls[i - 1][1]);
	});

	it.each(SIDES)('gets lower toward the logo on the %s', (_side, city) => {
		const outer = city.front.filter(({ spec }) => spec.edge < CITY_WIDTH / 2).map(({ spec }) => spec.height);
		const inner = city.front.filter(({ spec }) => spec.edge > 200).map(({ spec }) => spec.height);
		expect(Math.max(...inner)).toBeLessThan(Math.max(...outer));
	});

	it('stands the clock on its tower, at five to midnight', () => {
		const clock = LEFT_CITY.clock!;
		const tower = LEFT_CITY.front.find(({ spec }) => spec.roof === 'point')!;
		expect(clock.x).toBe(tower.x + tower.spec.width / 2);
		expect(clock.radius * 2).toBeLessThan(tower.spec.width);
		for (const hand of [clock.hour, clock.minute]) {
			expect(hand.y).toBeLessThan(clock.y);
			expect(hand.x).toBeLessThan(clock.x);
		}
		/* No window shows through its face. */
		for (const [, y] of `${tower.warm}${tower.cool}`.matchAll(/M[\d.]+ ([\d.]+)/g)) expect(Number(y)).toBeGreaterThan(clock.y + clock.radius);
	});

	it('stands the year on its own roof', () => {
		const sign = RIGHT_CITY.sign!;
		const under = RIGHT_CITY.front.find(({ x, spec }) => sign.x === x + spec.width / 2)!;
		expect(sign.roof).toBe(CITY_HEIGHT - under.spec.height);
		expect(sign.width).toBeLessThan(under.spec.width);
		expect(sign.y).toBeLessThan(sign.roof);
	});
});
