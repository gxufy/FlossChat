import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Snowfall from './Snowfall.svelte';

function prefersReducedMotion(reduce: boolean) {
	const real = window.matchMedia.bind(window);
	vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
		query.includes('prefers-reduced-motion') ? ({ matches: reduce && query.includes('reduce') } as MediaQueryList) : real(query)
	);
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Snowfall', () => {
	it('falls behind the page across the whole window, out of the way of clicks', async () => {
		prefersReducedMotion(false);
		const { container } = await render(Snowfall);
		await frame();
		const canvas = container.querySelector<HTMLCanvasElement>('canvas.snowfall')!;
		expect(canvas.getAttribute('aria-hidden')).toBe('true');
		const style = getComputedStyle(canvas);
		expect(style.position).toBe('fixed');
		expect(style.zIndex).toBe('-1');
		expect(style.pointerEvents).toBe('none');
		expect(canvas.width).toBeGreaterThanOrEqual(window.innerWidth);
		expect(canvas.height).toBeGreaterThanOrEqual(window.innerHeight);
	});

	it('draws flakes, and stops when it leaves the page', async () => {
		prefersReducedMotion(false);
		const cancel = vi.spyOn(window, 'cancelAnimationFrame');
		const { container, unmount } = await render(Snowfall);
		await frame();
		await frame();
		const canvas = container.querySelector<HTMLCanvasElement>('canvas.snowfall')!;
		const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
		let lit = 0;
		for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) lit += 1;
		expect(lit).toBeGreaterThan(0);
		unmount();
		expect(cancel).toHaveBeenCalled();
	});

	it('shows no snow under reduced motion', async () => {
		prefersReducedMotion(true);
		const { container } = await render(Snowfall);
		await frame();
		expect(container.querySelector('canvas')).toBeNull();
	});
});
