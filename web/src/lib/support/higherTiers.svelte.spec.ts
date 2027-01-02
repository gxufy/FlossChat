import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import SupportCheckout from './SupportCheckout.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const BUYER = { id: '123', login: 'buyer', displayName: 'Buyer' };
const posts: unknown[] = [];

function mockApi(standing: unknown) {
	posts.length = 0;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (init?.method === 'POST' && url.startsWith('/api/support/')) posts.push({ url, body: JSON.parse(String(init.body)) });
			if (url === '/api/auth/me') return json({ signInReady: true, user: BUYER, standing });
			if (url === '/api/support/status') return json({ checkoutReady: true });
			return json({}, 404);
		})
	);
}

afterEach(() => vi.unstubAllGlobals());

describe('the $50 and $100 tiers on the Support page', () => {
	it('sit under the first three and charge the difference', async () => {
		mockApi({ tier: 'top-suvy', founder: false, prices: { supporter: null, suvy: null, 'top-suvy': null, ice: 3000, grandfather: 8000 } });
		const screen = await render(SupportCheckout);
		/* Someone with Top Suvy starts on the next one up. */
		await expect.element(page.getByRole('radio', { name: /^Ice/ })).toHaveAttribute('aria-checked', 'true');
		await expect.element(page.getByRole('heading', { name: 'Ice badge' })).toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: '$30 US dollars' })).toBeInTheDocument();
		await page.getByRole('radio', { name: /^Grandfather/ }).click();
		await expect.element(page.getByRole('img', { name: '$80 US dollars' })).toBeInTheDocument();

		const top = (id: string) => screen.container.querySelector(`[data-choice="${id}"]`)!.getBoundingClientRect().top;
		expect(top('supporter')).toBe(top('top-suvy'));
		expect(top('ice')).toBe(top('grandfather'));
		expect(top('ice')).toBeGreaterThan(top('suvy'));
		expect(top('woo')).toBeGreaterThan(top('ice'));
	});

	it('show one picture in front and three around it, the rest out of reach', async () => {
		mockApi(null);
		const screen = await render(SupportCheckout);
		await expect.element(page.getByRole('radio', { name: /^Ice/ })).toBeInTheDocument();
		const places = () => [...screen.container.querySelectorAll('.sp-stack-card')].map((card) => [...card.classList].find((name) => name.startsWith('is-')));
		expect(places()).toEqual(['is-front', 'is-right', 'is-back', 'is-hidden', 'is-hidden', 'is-left']);
		expect(screen.container.querySelectorAll('.sp-stack-card[inert]')).toHaveLength(2);
		await page.getByRole('radio', { name: /^Grandfather/ }).click();
		expect(places()).toEqual(['is-back', 'is-hidden', 'is-hidden', 'is-left', 'is-front', 'is-right']);
	});

	it('says so to someone who has the highest', async () => {
		mockApi({ tier: 'grandfather', founder: false, prices: { supporter: null, suvy: null, 'top-suvy': null, ice: null, grandfather: null } });
		await render(SupportCheckout);
		await page.getByRole('radio', { name: /^Grandfather/ }).click();
		await expect.element(page.getByText('You have Grandfather, the highest tier. You can gift one to someone else.')).toBeInTheDocument();
	});
});
