import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ObsSetup from './ObsSetup.svelte';

const props = (overrides = {}) => ({
	chatUrl: 'https://flosschat.app/multichat?kick=sample',
	counterUrl: 'https://flosschat.app/counter?kick=sample',
	chatSize: { width: 750, height: 250 },
	counterSize: { width: 400, height: 80 },
	copiedChat: false,
	copiedCounter: false,
	onCopyChat: vi.fn(),
	onCopyCounter: vi.fn(),
	...overrides
});

const fields = (source: string) =>
	[...document.querySelectorAll(`[data-source=${source}] .obs-field`)].map((field) => [
		field.querySelector('dt')!.textContent,
		field.querySelector('dd')!.textContent
	]);

describe('OBS setup', () => {
	it('gives each browser source the exact URL and size to type', async () => {
		await render(ObsSetup, props());
		expect(fields('chat')).toEqual([
			['URL', 'https://flosschat.app/multichat?kick=sample'],
			['Width', '750'],
			['Height', '250']
		]);
		expect(fields('counter')).toEqual([
			['URL', 'https://flosschat.app/counter?kick=sample'],
			['Width', '400'],
			['Height', '80']
		]);
		/* Only the chat loses messages when OBS shuts the source down. */
		expect(document.querySelector('[data-source=chat] .obs-warn')).not.toBeNull();
		expect(document.querySelector('[data-source=counter] .obs-warn')).toBeNull();
	});

	it('copies through the generator’s own copy, and shows when it has', async () => {
		const p = props();
		const screen = await render(ObsSetup, p);
		await page.getByRole('button', { name: 'Copy chat link' }).click();
		await page.getByRole('button', { name: 'Copy counter link' }).click();
		expect(p.onCopyChat).toHaveBeenCalledTimes(1);
		expect(p.onCopyCounter).toHaveBeenCalledTimes(1);
		await screen.rerender({ copiedChat: true });
		await expect.element(page.getByRole('button', { name: '✓ Copied' })).toBeInTheDocument();
	});
});
