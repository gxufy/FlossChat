import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import CitySkyline from './CitySkyline.svelte';
import Confetti from './Confetti.svelte';

function prefersReducedMotion(reduce: boolean) {
	const real = window.matchMedia.bind(window);
	vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
		query.includes('prefers-reduced-motion') ? ({ matches: reduce && query.includes('reduce') } as MediaQueryList) : real(query)
	);
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function drawn(canvas: HTMLCanvasElement): number {
	const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
	let lit = 0;
	for (let i = 3; i < data.length; i += 4) if (data[i] > 0) lit += 1;
	return lit;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Confetti', () => {
	it('falls over the cards across the whole window, under open lists and pop-ups, out of the way of clicks', async () => {
		prefersReducedMotion(false);
		const cancel = vi.spyOn(window, 'cancelAnimationFrame');
		const { container, unmount } = await render(Confetti);
		await frame();
		await frame();
		const canvas = container.querySelector<HTMLCanvasElement>('canvas.confetti')!;
		expect(canvas.getAttribute('aria-hidden')).toBe('true');
		const style = getComputedStyle(canvas);
		expect([style.position, style.zIndex, style.pointerEvents]).toEqual(['fixed', '40', 'none']);
		expect(canvas.width).toBeGreaterThanOrEqual(window.innerWidth);
		expect(drawn(canvas)).toBeGreaterThan(0);
		unmount();
		expect(cancel).toHaveBeenCalled();
	});

	it('does not fall under reduced motion', async () => {
		prefersReducedMotion(true);
		const { container } = await render(Confetti);
		await frame();
		expect(container.querySelector('canvas')).toBeNull();
	});

	describe('at rest', () => {
		/* Boxes down the whole window, so something lands within a moment. */
		function boxes(): HTMLElement {
			const page = document.createElement('div');
			page.style.cssText = 'position:absolute;top:20px;left:10px;right:10px';
			page.innerHTML = '<div class="box" style="height:30px;margin-bottom:10px;border-radius:12px"></div>'.repeat(18);
			document.body.append(page);
			return page;
		}
		const resting = () => [...document.querySelectorAll<HTMLElement>('.confetti-landed i')];
		const middle = (node: Element) => {
			const rect = node.getBoundingClientRect();
			return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
		};
		const pass = (node: Element) => {
			const { x, y } = middle(node);
			document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true }));
		};
		async function landed() {
			prefersReducedMotion(false);
			const page = boxes();
			const view = await render(Confetti, { landOn: '.box' });
			await expect.poll(() => resting().length, { timeout: 12000 }).toBeGreaterThan(0);
			/* Past its little bounce. */
			await new Promise((resolve) => setTimeout(resolve, 400));
			return { page, node: resting()[0], ...view };
		}
		const overAnEdge = (node: Element) =>
			Math.min(...[...document.querySelectorAll('.box')].map((box) => Math.abs(box.getBoundingClientRect().top - middle(node).y)));

		it('lies along the top edge of a box and moves with it', async () => {
			const { page, node } = await landed();
			expect(overAnEdge(node)).toBeLessThan(8);
			expect(getComputedStyle(document.querySelector('.confetti-landed')!).pointerEvents).toBe('none');
			page.style.top = '37px';
			await expect.poll(() => overAnEdge(node), { timeout: 3000 }).toBeLessThan(8);
			page.remove();
		});

		it('comes off when the mouse passes over it, but not behind an open pop-up', async () => {
			const { page, node } = await landed();
			const popup = document.createElement('div');
			popup.setAttribute('role', 'dialog');
			document.body.append(popup);
			pass(node);
			expect(node.isConnected).toBe(true);
			popup.remove();
			pass(node);
			expect(node.isConnected).toBe(false);
			page.remove();
		});

		it('falls when its box goes away', async () => {
			const { page } = await landed();
			page.remove();
			await expect.poll(() => resting().length, { timeout: 3000 }).toBe(0);
		});
	});
});

describe('CitySkyline', () => {
	/* The header it stands in. */
	function room(): HTMLElement {
		const header = document.createElement('div');
		header.style.cssText = 'position:relative;width:1200px;height:140px';
		document.body.append(header);
		return header;
	}

	it('is decoration, hidden from screen readers and never in the way of a click, but for the countdown', async () => {
		const { container } = await render(CitySkyline, { year: 2027 });
		const city = container.querySelector<HTMLElement>('.city-skyline')!;
		expect([...city.children].map((part) => part.getAttribute('aria-hidden'))).toEqual(['true', 'true', null]);
		expect(getComputedStyle(city).pointerEvents).toBe('none');
		expect(getComputedStyle(city).zIndex).toBe('-1');
	});

	it('lights up the year on the right once it has begun, and the clock on the left', async () => {
		const { container } = await render(CitySkyline, { year: 2021 });
		expect(container.querySelector('.city[data-side=right] .year text')?.textContent).toBe('2021');
		expect(container.querySelectorAll('.year')).toHaveLength(1);
		expect(container.querySelectorAll('.city[data-side=left] .clock')).toHaveLength(1);
	});

	it('counts down with the year’s sign still off, then lights it and says happy new year', async () => {
		const next = new Date().getFullYear() + 1;
		const { container, rerender } = await render(CitySkyline, { year: next });
		const timer = container.querySelector('.countdown[role=timer]')!;
		expect(timer.getAttribute('aria-label')).toBe(`Time until ${next}`);
		expect(timer.querySelector('.until')?.textContent).toBe(`until ${next}`);
		expect(container.querySelector('.year')).toBeNull();
		const first = timer.textContent;
		await expect.poll(() => timer.textContent, { timeout: 3000 }).not.toBe(first);
		await rerender({ year: next - 1 });
		expect(container.querySelector('.countdown')?.textContent).toBe('Happy New Year!');
		expect(container.querySelector('.year text')?.textContent).toBe(String(next - 1));
		expect(container.querySelector('[role=timer]')).toBeNull();
	});

	it('points every fill at its own side’s paints, with no id shared on the page', async () => {
		const first = await render(CitySkyline, { year: 2027 });
		const second = await render(CitySkyline, { year: 2027 });
		const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const { container } of [first, second]) {
			for (const svg of container.querySelectorAll('.city svg')) {
				for (const node of svg.querySelectorAll('[fill^="url("]')) {
					const ref = node.getAttribute('fill')!.match(/^url\(#(.+)\)$/)![1];
					expect(svg.querySelector(`[id="${ref}"]`), ref).not.toBeNull();
				}
			}
		}
	});

	it('sends a rocket up, and stops when it leaves the page', async () => {
		prefersReducedMotion(false);
		const header = room();
		const { container, unmount } = await render(CitySkyline, { year: 2027 }, { baseElement: header } as never);
		const skies = [...container.querySelectorAll<HTMLCanvasElement>('canvas.fireworks')];
		expect(skies).toHaveLength(2);
		await expect.poll(() => Math.max(...skies.map((sky) => (sky.width ? drawn(sky) : 0))), { timeout: 5000 }).toBeGreaterThan(0);
		const clear = vi.spyOn(window, 'clearTimeout');
		unmount();
		expect(clear).toHaveBeenCalled();
		header.remove();
	});

	it('holds one burst still under reduced motion', async () => {
		prefersReducedMotion(true);
		const frames = vi.spyOn(window, 'requestAnimationFrame');
		const header = room();
		const { container } = await render(CitySkyline, { year: 2027 }, { baseElement: header } as never);
		const sky = [...container.querySelectorAll<HTMLCanvasElement>('canvas.fireworks')].find((canvas) => canvas.width > 0)!;
		expect(drawn(sky)).toBeGreaterThan(0);
		expect(frames).not.toHaveBeenCalled();
		header.remove();
	});
});
