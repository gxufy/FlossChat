import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENU_CLOSE_MS, menuClose } from './menuMotion.ts';

function prefersReducedMotion(reduce: boolean) {
	vi.spyOn(window, 'matchMedia').mockImplementation(
		(query: string) => ({ matches: reduce && query.includes('reduce') }) as MediaQueryList
	);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('menus closing', () => {
	it('squash back with a blur, from fully open to gone, and let clicks through', () => {
		prefersReducedMotion(false);
		const menu = document.createElement('div');
		const close = menuClose(menu);
		expect(close.duration).toBe(MENU_CLOSE_MS);
		expect(menu.style.pointerEvents).toBe('none');
		expect(close.css!(1, 0)).toBe('opacity: 1.000; scale: 1.000 1.000; translate: 0 0.00px; filter: blur(0.00px)');
		expect(close.css!(0, 1)).toBe('opacity: 0.000; scale: 0.900 0.700; translate: 0 -4.00px; filter: blur(6.00px)');
	});

	it('close at once under reduced motion', () => {
		prefersReducedMotion(true);
		const menu = document.createElement('div');
		const close = menuClose(menu);
		expect(close.duration).toBe(0);
		expect(close.css).toBeUndefined();
		expect(menu.style.pointerEvents).toBe('');
	});
});
