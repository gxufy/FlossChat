import { describe, expect, it } from 'vitest';
import { breeze, flakeCount, flakeX, makeFlake, moveFlake } from './snowfall.ts';

/* A fixed run of numbers in [0, 1). */
function sequence(...values: number[]): () => number {
	let index = 0;
	return () => values[index++ % values.length];
}

describe('snowfall', () => {
	it('scales the number of flakes with the window, within limits', () => {
		expect(flakeCount(390, 800)).toBe(40);
		expect(flakeCount(1440, 900)).toBe(118);
		expect(flakeCount(3840, 2160)).toBe(170);
	});

	it('makes near flakes bigger, brighter and faster than far ones', () => {
		const far = makeFlake(sequence(0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5), 1000, 800, true);
		const near = makeFlake(sequence(0.99, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5), 1000, 800, true);
		expect(near.size).toBeGreaterThan(far.size);
		expect(near.alpha).toBeGreaterThan(far.alpha);
		expect(near.fall).toBeGreaterThan(far.fall);
		expect(near.size).toBeLessThanOrEqual(2.7);
		expect(near.alpha).toBeLessThanOrEqual(0.9);
	});

	it('starts flakes anywhere on the first fill, and above the window after', () => {
		const rand = sequence(0.3, 0.6, 0.7, 0.2, 0.4, 0.5, 0.9);
		expect(makeFlake(rand, 1000, 800, true).y).toBeGreaterThanOrEqual(0);
		for (let i = 0; i < 20; i += 1) expect(makeFlake(rand, 1000, 800, false).y).toBeLessThan(0);
	});

	it('falls, drifts with the breeze, and comes round again', () => {
		const rand = sequence(0.5);
		const flake = makeFlake(rand, 1000, 800, true);
		const { x, y } = flake;
		moveFlake(flake, 0.5, 10, 1000, 800, rand);
		expect(flake.y).toBeCloseTo(y + flake.fall * 0.5);
		expect(flake.x).toBeGreaterThan(x);

		flake.y = 800 + flake.size * 2 + 1;
		moveFlake(flake, 0, 0, 1000, 800, rand);
		expect(flake.y).toBeLessThan(0);

		flake.x = 1000 + flake.swing + flake.size * 2 + 1;
		moveFlake(flake, 0, 0, 1000, 800, rand);
		expect(flake.x).toBeLessThan(0);
	});

	it('keeps the breeze gentle and the swing within its width', () => {
		for (let seconds = 0; seconds < 600; seconds += 7) expect(Math.abs(breeze(seconds))).toBeLessThanOrEqual(13);
		const flake = makeFlake(sequence(0.5), 1000, 800, true);
		for (let seconds = 0; seconds < 30; seconds += 0.37) {
			expect(Math.abs(flakeX(flake, seconds) - flake.x)).toBeLessThanOrEqual(flake.swing + 1e-9);
		}
	});
});
