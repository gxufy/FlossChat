import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { BADGES_CHANGED } from './gifts.ts';
import GiftWatch from './GiftWatch.svelte';

const gift = (id: string, title: string, worn = true) => ({ id, title, url: `/badges/gxufy/${id}-hand.webp`, worn });
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let answer: () => Response;
let asked = 0;
const posts: Array<{ url: string; body: unknown }> = [];
let wearStatus = 200;

beforeEach(() => {
	asked = 0;
	posts.length = 0;
	wearStatus = 200;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method === 'POST') {
				posts.push({ url: String(input), body: JSON.parse(String(init.body)) });
				return json({}, String(input).endsWith('/wear') ? wearStatus : 200);
			}
			asked += 1;
			return answer();
		})
	);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const popup = () => page.getByRole('dialog', { name: 'You received a gift' });
const button = (name: string) => page.getByRole('button', { name, exact: true });

describe('GiftWatch', () => {
	it('shows a gift, opens it once and tells the page', async () => {
		answer = () => json({ signedIn: true, gifts: [gift('top-suvy', 'Top Suvy')] });
		const changed = vi.fn();
		window.addEventListener(BADGES_CHANGED, changed);
		render(GiftWatch);
		await expect.element(popup()).toBeVisible();
		await expect.element(page.getByText('Top Suvy')).not.toBeInTheDocument();
		expect(posts).toEqual([]);

		await button('Open it').click();
		await expect.element(page.getByRole('heading', { name: 'Top Suvy' })).toBeVisible();
		expect(posts).toEqual([{ url: '/api/badges/gifts', body: { open: 'top-suvy' } }]);
		expect(changed).toHaveBeenCalledTimes(1);
		await button('Done').click();
		await expect.element(popup()).not.toBeInTheDocument();
		window.removeEventListener(BADGES_CHANGED, changed);
	});

	it('offers to wear one that isn’t worn, and says so when that fails', async () => {
		answer = () => json({ signedIn: true, gifts: [gift('suvy', 'Suvy', false)] });
		render(GiftWatch);
		await button('Open it').click();
		wearStatus = 503;
		await button('Wear it').click();
		await expect.element(page.getByText('Could not save. Try again.')).toBeVisible();
		wearStatus = 200;
		await button('Wear it').click();
		await expect.element(page.getByText('You’re wearing it in chat.')).toBeVisible();
		expect(posts.at(-1)).toEqual({ url: '/api/badges/wear', body: { badgeId: 'suvy', worn: true } });
	});

	it('closed unopened stays a gift, and the next one follows', async () => {
		answer = () => json({ signedIn: true, gifts: [gift('founder', 'Founder'), gift('suvy', 'Suvy')] });
		render(GiftWatch);
		await expect.element(popup()).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(popup()).not.toBeInTheDocument();
		await button('Open it').click();
		await expect.element(page.getByRole('heading', { name: 'Suvy' })).toBeVisible();
		expect(posts.map((post) => post.body)).toEqual([{ open: 'suvy' }]);
	});

	it('pops up while the page is open, but not over a checkout', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
		answer = () => json({ signedIn: true, gifts: [] });
		const screen = await render(GiftWatch, { wait: true });
		await vi.waitFor(() => expect(asked).toBe(1));
		await new Promise((resolve) => setTimeout(resolve, 50));
		answer = () => json({ signedIn: true, gifts: [gift('suvy', 'Suvy')] });
		vi.advanceTimersByTime(10_000);
		await vi.waitFor(() => expect(asked).toBe(2));
		await new Promise((resolve) => setTimeout(resolve, 150));
		await expect.element(popup()).not.toBeInTheDocument();
		await screen.rerender({ wait: false });
		await expect.element(popup()).toBeVisible();
	});

	it.each([
		['signed out', () => json({ signedIn: false, gifts: [] })],
		['without sign-in', () => json({ error: 'Not found.' }, 404)]
	])('stops asking %s', async (_label, reply) => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
		answer = reply;
		render(GiftWatch);
		await vi.waitFor(() => expect(asked).toBe(1));
		await new Promise((resolve) => setTimeout(resolve, 50));
		vi.advanceTimersByTime(60_000);
		expect(asked).toBe(1);
		await expect.element(popup()).not.toBeInTheDocument();
	});
});
