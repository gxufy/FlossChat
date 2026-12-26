import { describe, expect, it } from 'vitest';
import { seeded } from '../seeded.ts';
import { SPARKS, burst, makeRocket, moveSpark, pauseBetween, rocketY, sparkAlpha, sparkTail } from './fireworks.ts';

const SKIES = [[281, 140], [150, 140], [136, 58], [48, 58]] as const;

describe('New Year fireworks', () => {
	it('go up one every few seconds', () => {
		const rand = seeded(1);
		for (let i = 0; i < 100; i += 1) {
			const pause = pauseBetween(rand);
			expect(pause).toBeGreaterThanOrEqual(1.7);
			expect(pause).toBeLessThanOrEqual(4);
		}
	});

	it('burst in the upper part of any sky, clear of its sides where there is room', () => {
		const rand = seeded(2);
		for (const [width, height] of SKIES) {
			for (let i = 0; i < 100; i += 1) {
				const rocket = makeRocket(rand, width, height);
				expect(rocket.x).toBeGreaterThanOrEqual(Math.min(rocket.reach, width / 2 - 0.01));
				expect(rocket.x).toBeLessThanOrEqual(Math.max(width - rocket.reach, width / 2 + 0.01));
				expect(rocket.to - rocket.reach).toBeGreaterThanOrEqual(0);
				expect(rocket.to).toBeLessThan(height * 0.5);
			}
		}
	});

	it('climb from behind the roofs to the burst', () => {
		const rocket = makeRocket(seeded(3), 281, 120);
		expect(rocketY(rocket)).toBeCloseTo(rocket.from);
		let above = rocketY(rocket);
		for (rocket.age = 0.05; rocket.age < rocket.climb; rocket.age += 0.05) {
			expect(rocketY(rocket)).toBeLessThan(above);
			above = rocketY(rocket);
		}
		rocket.age = rocket.climb * 2;
		expect(rocketY(rocket)).toBeCloseTo(rocket.to);
	});

	it('spread into sparks that stay near their reach, fade and go out', () => {
		const rand = seeded(4);
		const rocket = makeRocket(rand, 281, 120);
		const sparks = burst(rand, rocket);
		expect(sparks).toHaveLength(SPARKS);
		for (const spark of sparks) {
			expect(sparkAlpha(spark)).toBe(1);
			let steps = 0;
			while (moveSpark(spark, 1 / 60, 120)) {
				steps += 1;
				expect(Math.abs(spark.x - rocket.x)).toBeLessThanOrEqual(rocket.reach);
				/* The streak lies between the spark and where it burst. */
				expect(Math.abs(sparkTail(spark).x - rocket.x)).toBeLessThanOrEqual(Math.abs(spark.x - rocket.x) + 1e-9);
			}
			expect(steps).toBeGreaterThan(50);
			expect(steps).toBeLessThan(100);
			expect(sparkAlpha(spark)).toBe(0);
		}
	});
});
