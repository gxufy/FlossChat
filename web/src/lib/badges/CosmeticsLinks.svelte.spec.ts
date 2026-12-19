import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CosmeticsLinks from './CosmeticsLinks.svelte';
import './badges.css';

describe('7TV and JilTV links', () => {
	it('open their own 7TV cosmetics page and JilTV’s cosmetics page, in a new tab', async () => {
		await render(CosmeticsLinks, { sevenTVId: '01GHZ2PCJR00071M75Z649W9ES' });
		const sevenTV = page.getByRole('link', { name: '7TV ↗' });
		const jiltv = page.getByRole('link', { name: 'JilTV ↗' });
		await expect.element(sevenTV).toHaveAttribute('href', 'https://7tv.app/users/01GHZ2PCJR00071M75Z649W9ES/cosmetics');
		await expect.element(jiltv).toHaveAttribute('href', 'https://jiltv.app/cosmetics');
		for (const link of [sevenTV, jiltv]) {
			await expect.element(link).toHaveAttribute('target', '_blank');
			await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer');
		}
	});

	it('7TV goes to 7TV’s home page when their 7TV account is unknown', async () => {
		await render(CosmeticsLinks, { sevenTVId: null });
		await expect.element(page.getByRole('link', { name: '7TV ↗' })).toHaveAttribute('href', 'https://7tv.app');
	});
});
