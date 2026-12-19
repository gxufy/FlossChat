import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

/* Live cosmetics and badges come from many providers; these tests are about
   the generator itself. Every live lookup answers "nothing new". */
vi.mock('@/features/multichat/previewLiveCosmetics', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/features/multichat/previewLiveCosmetics')>();
	return {
		...actual,
		loadPreviewLiveCosmetics: () => new Promise(() => {}),
		fetchPreviewJilChatShown: async () => new Map()
	};
});
vi.mock('@/lib/twitchProfileClient', () => ({ fetchTwitchProfile: async () => null }));

import Generator from './Generator.svelte';
import { multichatTool } from '@/features/multichat/config';
import { counterTool } from '@/features/counter/config';
import { buildOverlayUrl } from '@/lib/tools/toolContext';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const requests: string[] = [];

beforeEach(() => {
	requests.length = 0;
	localStorage.clear();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			requests.push(url);
			if (url === '/api/support/status') return json({ checkoutReady: false, signInReady: false });
			if (url.startsWith('/api/twitch/channel-search')) {
				return json([
					{
						broadcaster_login: 'gxufy',
						display_name: 'Gxufy',
						thumbnail_url: 'https://static-cdn.jtvnw.net/x.png',
						is_live: false,
						game_name: ''
					}
				]);
			}
			return json({}, 404);
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** What the tools' own serializers make of the same state. */
function expectedChatUrl(channels: Record<string, string>, style: Record<string, unknown>) {
	const normalized = multichatTool.normalize({ ...multichatTool.defaults, ...style });
	return buildOverlayUrl({
		baseUrl: window.location.origin,
		route: multichatTool.overlayRoute,
		query: multichatTool.serialize(channels, normalized)
	});
}

function urlCodes(): string[] {
	return [...document.querySelectorAll('.url-code')].map((node) => node.textContent ?? '');
}

describe('generator', () => {
	it('starts with the default URLs, exactly as the serializers build them', async () => {
		await render(Generator);
		await expect.element(page.getByRole('heading', { name: 'Your channels' })).toBeInTheDocument();
		expect(urlCodes()).toEqual([
			expectedChatUrl({}, {}),
			buildOverlayUrl({
				baseUrl: window.location.origin,
				route: counterTool.overlayRoute,
				query: counterTool.serialize({}, counterTool.defaults)
			})
		]);
	});

	it('settings and channels change the URL byte for byte like the serializers', async () => {
		await render(Generator);
		await page.getByText('Large', { exact: true }).first().click();
		await page.getByRole('tab', { name: /^Emotes & badges/ }).click();
		await page.getByLabelText('Show community badges').click();
		await userEvent.type(page.getByRole('combobox', { name: 'Kick' }), 'xqc');
		await expect
			.poll(() => urlCodes()[0])
			.toBe(expectedChatUrl({ kick: 'xqc' }, { textSize: 'large', showCommunityBadges: false }));
	});

	it('resetting chat settings goes back to the defaults and says so', async () => {
		await render(Generator);
		await page.getByText('Large', { exact: true }).first().click();
		await page.getByRole('button', { name: 'Reset Chat Settings to Default' }).click();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, {}));
		await expect.element(page.getByText('Chat settings restored to defaults.')).toBeInTheDocument();
	});

	it('a channel switches both previews to Live Overlay; clearing it switches back', async () => {
		await render(Generator);
		const tabs = ['Chat preview mode', 'FlossCounter preview mode'].map((name) =>
			page.getByRole('tablist', { name })
		);
		for (const list of tabs) {
			await expect.element(list.getByRole('tab', { name: 'Live Overlay' })).toBeDisabled();
		}
		await userEvent.type(page.getByRole('combobox', { name: 'Kick' }), 'xqc');
		for (const list of tabs) {
			await expect.element(list.getByRole('tab', { name: 'Live Overlay' })).toHaveAttribute('aria-selected', 'true');
		}
		await userEvent.clear(page.getByRole('combobox', { name: 'Kick' }));
		for (const list of tabs) {
			await expect.element(list.getByRole('tab', { name: 'Preview Data' })).toHaveAttribute('aria-selected', 'true');
		}
	});

	it('remembers collapsed sections (same storage key and format as always)', async () => {
		await render(Generator);
		await page.getByRole('button', { name: 'Layout' }).click();
		await expect
			.poll(() => localStorage.getItem('gxufy:multichat:collapsed-sections:v2'))
			.toBe(JSON.stringify(['chat-filters', 'counter-layout']));
	});

	it('chat settings show one tab at a time; arrow keys move between tabs', async () => {
		await render(Generator);
		const tabs = page.getByRole('tablist', { name: 'Chat settings' }).getByRole('tab');
		await expect.poll(() => tabs.elements().map((tab) => tab.textContent?.trim())).toEqual([
			'Text',
			'Emotes & badges',
			'Messages',
			'Events',
			'More'
		]);
		await expect.element(page.getByLabelText('Custom Google Font')).toBeVisible();
		await expect.element(page.getByLabelText('Show community badges')).not.toBeVisible();

		const text = page.getByRole('tab', { name: 'Text' });
		await text.click();
		await userEvent.keyboard('{ArrowRight}');
		const emotes = page.getByRole('tab', { name: 'Emotes & badges' });
		await expect.element(emotes).toHaveAttribute('aria-selected', 'true');
		await expect.element(emotes).toHaveFocus();
		await expect.element(page.getByLabelText('Show community badges')).toBeVisible();
		await expect.element(page.getByLabelText('Custom Google Font')).not.toBeVisible();
		await userEvent.keyboard('{End}');
		await expect.element(page.getByRole('tab', { name: 'More' })).toHaveAttribute('aria-selected', 'true');
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(text).toHaveAttribute('aria-selected', 'true');
	});

	it('marks a tab whose settings differ from the defaults; the grids set the same URL as switches', async () => {
		await render(Generator);
		await page.getByRole('tab', { name: 'Emotes & badges' }).click();
		await page.getByLabelText('JilTV Emotes').click();
		await expect.element(page.getByRole('tab', { name: 'Emotes & badges, changed' })).toBeInTheDocument();
		await page.getByRole('tab', { name: 'More' }).click();
		await page.getByLabelText('Kick badges: Subscribers only').click();
		await page.getByLabelText('YouTube badges: Hide all').click();
		await expect.element(page.getByRole('tab', { name: 'More, changed' })).toBeInTheDocument();
		await expect
			.poll(() => urlCodes()[0])
			.toBe(expectedChatUrl({}, { jiltvEmotesEnabled: true, kickBadges: 'subs', youtubeBadges: 'none' }));
		await page.getByRole('button', { name: 'Reset Chat Settings to Default' }).click();
		await expect
			.element(page.getByRole('tab', { name: 'Emotes & badges', exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByRole('tab', { name: 'More', exact: true })).toBeInTheDocument();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, {}));
	});

	it('GIF size is Small, Medium or Large; Medium keeps it out of the URL', async () => {
		await render(Generator);
		await page.getByRole('tab', { name: 'Emotes & badges' }).click();
		const gifSize = page.getByRole('group', { name: 'GIF size' });
		await gifSize.getByText('Large', { exact: true }).click();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, { gifSize: '200' }));
		await gifSize.getByText('Small', { exact: true }).click();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, { gifSize: '100' }));
		await gifSize.getByText('Medium', { exact: true }).click();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, {}));
		expect(urlCodes()[0]).not.toContain('gifSize');
	});

	it('the Badges page is a step away from community badges', async () => {
		await render(Generator);
		await page.getByRole('tab', { name: 'Emotes & badges' }).click();
		await expect
			.element(page.getByText(/Rearrange yours or turn one off on the/))
			.toBeVisible();
		/* Sign-in is off in these tests, so it is the page's own link. */
		await expect.element(page.getByRole('link', { name: 'Badges page' })).toHaveAttribute('href', '/badges');
	});

	it('chat search opens the right tab and focuses the setting', async () => {
		await render(Generator);
		const search = page.getByRole('combobox', { name: 'Search chat settings' });
		await userEvent.type(search, 'outline');
		await expect.element(page.getByRole('option', { name: /Stroke/ })).toBeInTheDocument();
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByRole('tab', { name: 'Text' })).toHaveAttribute('aria-selected', 'true');
		await expect.poll(() => document.activeElement?.id).toBe('mc-stroke-none');
		await expect.element(search).toHaveValue('');

		await userEvent.type(search, 'subs only');
		await page.getByRole('option', { name: /Kick badges/ }).click();
		await expect.element(page.getByRole('tab', { name: 'More' })).toHaveAttribute('aria-selected', 'true');
		await expect.poll(() => document.activeElement?.id).toBe('mc-kickBadges-all');
	});

	it('chat search says when nothing matches', async () => {
		await render(Generator);
		await userEvent.type(page.getByRole('combobox', { name: 'Search chat settings' }), 'zzzz');
		await expect.element(page.getByText('No setting matches “zzzz”.')).toBeVisible();
		await expect
			.element(page.getByRole('combobox', { name: 'Search chat settings' }))
			.toHaveAttribute('aria-expanded', 'false');
	});

	it('counter search opens a collapsed section and focuses the setting', async () => {
		await render(Generator);
		await page.getByRole('button', { name: 'Layout' }).click();
		await expect.element(page.getByRole('button', { name: 'Layout' })).toHaveAttribute('aria-expanded', 'false');
		await userEvent.type(page.getByRole('combobox', { name: 'Search counter settings' }), 'centre');
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByRole('button', { name: 'Layout' })).toHaveAttribute('aria-expanded', 'true');
		await expect.poll(() => document.activeElement?.id).toBe('vc-align-left');
	});

	it('Twitch field suggests channels from the channel-search API', async () => {
		await render(Generator);
		await userEvent.type(page.getByRole('combobox', { name: 'Twitch' }), 'gxu');
		await expect.element(page.getByRole('option', { name: /Gxufy/ })).toBeInTheDocument();
		await page.getByRole('option', { name: /Gxufy/ }).click();
		await expect.element(page.getByRole('combobox', { name: 'Twitch' })).toHaveValue('gxufy');
		expect(requests.some((url) => url.startsWith('/api/twitch/channel-search?q=gxu'))).toBe(true);
	});

	it('back from sign-in (?support=1): tidies the URL but keeps the router’s history entry data', async () => {
		const start = `${window.location.pathname}${window.location.search}`;
		window.history.replaceState({ kit: 'entry' }, '', `${window.location.pathname}?support=1&keep=me#viewer-counter`);
		try {
			await render(Generator);
			await expect.poll(() => window.location.search).toBe('?keep=me');
			expect(window.location.hash).toBe('#viewer-counter');
			expect(window.history.state).toEqual({ kit: 'entry' });
		} finally {
			window.history.replaceState(null, '', start);
		}
	});

	it('no Badges or Support buttons while support is off', async () => {
		await render(Generator);
		await expect.element(page.getByRole('heading', { name: 'Your channels' })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Support' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Badges' })).not.toBeInTheDocument();
	});

	it('shows the platforms as the overlay’s logos; the channel fields keep their names', async () => {
		await render(Generator);
		const names = ['Kick', 'Twitch', 'YouTube', 'TikTok'];
		for (const name of names) await expect.element(page.getByRole('combobox', { name })).toBeInTheDocument();
		const logos = [...document.querySelectorAll<HTMLElement>('.platform-row > .platform-logo')];
		expect(logos.map((logo) => logo.textContent?.trim())).toEqual(names);
		expect(logos.map((logo) => logo.querySelector('.platform-mark')?.getAttribute('data-platform'))).toEqual([
			'kick',
			'twitch',
			'youtube',
			'tiktok'
		]);
		const fieldMarks = [...document.querySelectorAll('.channel-autocomplete > .channel-field-mark .platform-mark')];
		expect(fieldMarks.map((mark) => mark.getAttribute('data-platform'))).toEqual(['kick', 'twitch', 'youtube', 'tiktok']);
	});

	it('a menu’s highlight slides to the pointed option, and the menu closes in reverse', async () => {
		await render(Generator);
		await page.getByRole('combobox', { name: 'Font' }).first().click();
		const list = document.querySelector<HTMLElement>('.font-picker-options')!;
		await expect.poll(() => list.getAttribute('data-glide')).toBe('ready');
		const option = list.querySelectorAll<HTMLElement>('.font-picker-option')[2]!;
		await userEvent.hover(option);
		await expect.poll(() => list.style.getPropertyValue('--glide-y')).toBe(`${option.offsetTop}px`);
		await userEvent.keyboard('{Escape}');
		expect(list.isConnected).toBe(true);
		expect(list.style.pointerEvents).toBe('none');
		await expect.poll(() => list.isConnected).toBe(false);
	});

	it('the font picker searches and picks a Google font', async () => {
		await render(Generator);
		const font = page.getByRole('combobox', { name: 'Font' }).first();
		await font.click();
		await userEvent.keyboard('Press Start');
		await page.getByRole('option', { name: 'Press Start 2P' }).click();
		await expect.poll(() => urlCodes()[0]).toBe(expectedChatUrl({}, { googleFont: 'Press Start 2P' }));
	});
});

describe('generator seasons', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	async function renderOn(date: Date, search = '') {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(date);
		const start = `${window.location.pathname}${window.location.search}${window.location.hash}`;
		window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}`);
		try {
			const view = await render(Generator);
			await expect.element(page.getByRole('heading', { name: 'Your channels' })).toBeInTheDocument();
			return view;
		} finally {
			window.history.replaceState(window.history.state, '', start);
		}
	}

	it('December snows behind the page and puts pine groves in the header', async () => {
		const { unmount } = await renderOn(new Date(2026, 11, 1, 9));
		await expect.poll(() => document.documentElement.dataset.season).toBe('christmas');
		expect(document.querySelector('header.header-strip > .winter-forest')).not.toBeNull();
		expect(document.querySelector('canvas.snowfall')).not.toBeNull();
		/* The page is its own layer, so the scene draws above its background. */
		expect(getComputedStyle(document.body).isolation).toBe('isolate');
		unmount();
		expect(document.documentElement.dataset.season).toBeUndefined();
	});

	it('the rest of the year looks as it always has', async () => {
		await renderOn(new Date(2026, 10, 30, 23));
		expect(document.documentElement.dataset.season).toBeUndefined();
		expect(document.querySelector('.winter-forest, canvas.snowfall')).toBeNull();
		expect(getComputedStyle(document.body).isolation).toBe('auto');
	});

	it('?season= previews December early, or switches it off', async () => {
		const early = await renderOn(new Date(2026, 10, 20, 12), '?season=christmas');
		await expect.poll(() => document.querySelector('.winter-forest')).not.toBeNull();
		early.unmount();
		await renderOn(new Date(2026, 11, 20, 12), '?season=off');
		expect(document.querySelector('.winter-forest, canvas.snowfall')).toBeNull();
	});
});
