import { describe, expect, it } from 'vitest';
import { GROUND, GROVE_HEADROOM, GROVE_HEIGHT, GROVE_WIDTH, LEFT_GROVE, RIGHT_GROVE, tree, type Grove } from './winterForest.ts';

function points(path: string): [number, number][] {
	const values = (path.replace(/[MQLZ]/g, ' ').match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
	const pairs: [number, number][] = [];
	for (let i = 0; i < values.length; i += 2) pairs.push([values[i], values[i + 1]]);
	return pairs;
}

function paths(grove: Grove): string[] {
	return [...grove.back, ...grove.front].flatMap((item) => [
		item.outline,
		...(item.halves ? [item.halves.lit, item.halves.shaded] : []),
		...(item.frost ? [item.frost] : []),
		...item.strands.map((strand) => strand.d),
		...(item.star ? [item.star.path] : [])
	]);
}

describe('winter forest', () => {
	it('draws the same trees every time', () => {
		for (const kind of ['cone', 'spiral'] as const) {
			const spec = { kind, x: 100, height: 90, width: 50, layer: 'front' as const, seed: 7 };
			expect(tree(spec)).toEqual(tree(spec));
		}
	});

	it('keeps every tree inside its grove', () => {
		for (const grove of [LEFT_GROVE, RIGHT_GROVE]) {
			for (const path of paths(grove)) {
				const pairs = points(path);
				expect(pairs.length).toBeGreaterThan(1);
				for (const [x, y] of pairs) {
					expect(x).toBeGreaterThanOrEqual(-4);
					expect(x).toBeLessThanOrEqual(GROVE_WIDTH + 4);
					expect(y).toBeGreaterThanOrEqual(-GROVE_HEADROOM);
					expect(y).toBeLessThanOrEqual(GROVE_HEIGHT);
				}
			}
		}
	});

	it('splits each cone into a lit half and a shaded half that meet down the middle', () => {
		const cone = tree({ kind: 'cone', x: 100, height: 70, width: 36, layer: 'front', seed: 3 });
		const lit = points(cone.halves!.lit);
		const shaded = points(cone.halves!.shaded);
		expect(lit.every(([x]) => x >= 100)).toBe(true);
		expect(shaded.every(([x]) => x <= 100)).toBe(true);
		expect(lit[0]).toEqual(shaded[0]);
		expect(cone.frost).not.toBeNull();
		expect(cone.bulbs).toHaveLength(0);
	});

	it('winds the spiral tree’s lights from its foot to a star, fainter behind the tree', () => {
		for (const grove of [LEFT_GROVE, RIGHT_GROVE]) {
			const lit = [...grove.back, ...grove.front].filter((item) => item.spec.kind === 'spiral');
			expect(lit).toHaveLength(1);
			const [spiral] = lit;
			for (const item of grove.front) expect(spiral.spec.height).toBeGreaterThanOrEqual(item.spec.height);
			expect(spiral.star).not.toBeNull();
			expect(spiral.halves).toBeNull();
			expect(spiral.strands.some((strand) => strand.near)).toBe(true);
			expect(spiral.strands.some((strand) => !strand.near)).toBe(true);
			expect(spiral.bulbs.length).toBeGreaterThanOrEqual(24);
			expect(new Set(spiral.bulbs.map((bulb) => bulb.color)).size).toBe(5);
			expect(new Set(spiral.bulbs.map((bulb) => bulb.delay)).size).toBeGreaterThan(spiral.bulbs.length / 2);
			/* Climbing: the first bulb is near the foot, the last near the star. */
			expect(spiral.bulbs[0].y).toBeGreaterThan(spiral.bulbs.at(-1)!.y + spiral.spec.height * 0.6);
			expect(spiral.bulbs.at(-1)!.y).toBeGreaterThan(spiral.star!.y);
		}
	});

	it('keeps the trees under the Home button low', () => {
		/* Home sits over the left grove's first 90 or so units. */
		for (const item of [...LEFT_GROVE.back, ...LEFT_GROVE.front].filter((item) => item.spec.x - item.spec.width / 2 < 90)) {
			expect(item.spec.height).toBeLessThanOrEqual(66);
		}
	});

	it('stands the trees, presents and snowman on the snow', () => {
		for (const item of [...LEFT_GROVE.front, ...RIGHT_GROVE.front]) {
			expect(item.trunk.y + item.trunk.height).toBeGreaterThanOrEqual(GROUND);
		}
		expect(LEFT_GROVE.gifts.length).toBeGreaterThan(0);
		expect(RIGHT_GROVE.snowman).not.toBeNull();
	});
});
