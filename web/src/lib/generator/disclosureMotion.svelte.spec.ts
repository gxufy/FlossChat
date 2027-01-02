import { tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { disclosureMotion } from './disclosureMotion.ts';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

describe('disclosure motion', () => {
	let stop: (() => void) | undefined;
	afterEach(() => {
		stop?.();
		document.body.replaceChildren();
	});

	function disclosure(open: boolean) {
		const body = document.createElement('div');
		body.innerHTML = '<input id="inside" />';
		body.hidden = !open;
		document.body.append(body);
		const motion = disclosureMotion(body, open)!;
		stop = () => motion.destroy?.();
		return {
			body,
			/* As the section does it: `hidden` first, then the action. */
			async toggle(next: boolean) {
				body.hidden = !next;
				motion.update?.(next);
				await tick();
				await Promise.resolve();
			}
		};
	}

	it('takes focus at once when reopened while closing, and stays clipped as it opens', async () => {
		const { body, toggle } = disclosure(true);
		await toggle(false);
		await nextFrame();
		expect(body.inert).toBe(true);

		await toggle(true);
		expect(body.inert).toBe(false);
		body.querySelector('input')!.focus();
		expect(document.activeElement?.id).toBe('inside');
		await nextFrame();
		await nextFrame();
		expect(body.style.overflow).toBe('hidden');
		await expect.poll(() => body.style.overflow).toBe('');
		expect(body.hidden).toBe(false);
	});

	it('stays unfocusable and clipped when closed while opening', async () => {
		const { body, toggle } = disclosure(false);
		await toggle(true);
		await nextFrame();
		await toggle(false);
		await nextFrame();
		await nextFrame();
		expect(body.inert).toBe(true);
		expect(body.style.overflow).toBe('hidden');
		await expect.poll(() => body.hidden).toBe(true);
		expect(body.inert).toBe(false);
		expect(body.style.overflow).toBe('');
	});
});
