import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import WinterForest from './WinterForest.svelte';

describe('WinterForest', () => {
	it('is decoration only: hidden from screen readers and never in the way of a click', async () => {
		const { container } = await render(WinterForest);
		const forest = container.querySelector<HTMLElement>('.winter-forest')!;
		expect(forest.getAttribute('aria-hidden')).toBe('true');
		expect(getComputedStyle(forest).pointerEvents).toBe('none');
		expect(getComputedStyle(forest).zIndex).toBe('-1');
		expect(container.querySelectorAll('svg.grove')).toHaveLength(2);
	});

	it('mirrors the right grove onto the right corner', async () => {
		const { container } = await render(WinterForest);
		const right = container.querySelector<SVGElement>('.grove[data-side=right]')!;
		expect(getComputedStyle(right).scale).toBe('-1 1');
	});

	it('points every fill at its own grove’s paints, with no id shared on the page', async () => {
		const { container } = await render(WinterForest);
		const second = await render(WinterForest);
		const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const root of [container, second.container]) {
			for (const svg of root.querySelectorAll('svg.grove')) {
				for (const node of svg.querySelectorAll('[fill^="url("], [mask^="url("]')) {
					const ref = (node.getAttribute('fill') ?? node.getAttribute('mask'))!.match(/^url\(#(.+)\)$/)![1];
					expect(svg.querySelector(`[id="${ref}"]`), ref).not.toBeNull();
				}
			}
		}
	});

	it('draws a spiral tree of lights with a star, and two-tone cones', async () => {
		const { container } = await render(WinterForest);
		for (const side of ['left', 'right']) {
			const grove = container.querySelector(`.grove[data-side=${side}]`)!;
			expect(grove.querySelectorAll('.bulb').length).toBeGreaterThanOrEqual(24);
			expect(grove.querySelectorAll('.tree[data-kind=cone] .cone-lit').length).toBeGreaterThanOrEqual(5);
			expect(grove.querySelectorAll('.star')).toHaveLength(1);
		}
	});
});
