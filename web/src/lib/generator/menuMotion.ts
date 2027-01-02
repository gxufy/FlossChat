/*
 * Menus close the way they opened, in reverse: a quick squash back toward
 * their field with a blur, instead of vanishing (generatorMotion.ts has the
 * opening). Used as a Svelte `out:` transition on the font picker's and the
 * channel fields' option lists, and on the notes under More platforms. Clicks pass through a closing menu. Under
 * prefers-reduced-motion a menu closes at once, as before.
 */
import { cubicIn } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

export const MENU_CLOSE_MS = 170;

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function menuClose(node: Element): TransitionConfig {
	if (reducedMotion()) return { duration: 0 };
	if (node instanceof HTMLElement) node.style.pointerEvents = 'none';
	return {
		duration: MENU_CLOSE_MS,
		easing: cubicIn,
		css: (t) => {
			const gone = 1 - t;
			return [
				`opacity: ${t.toFixed(3)}`,
				`scale: ${(1 - gone * 0.1).toFixed(3)} ${(1 - gone * 0.3).toFixed(3)}`,
				`translate: 0 ${(-gone * 4).toFixed(2)}px`,
				`filter: blur(${(gone * 6).toFixed(2)}px)`
			].join('; ');
		}
	};
}
