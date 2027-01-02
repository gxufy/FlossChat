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
		/* X doesn't say who subscribes: its row has no "Subs only". */
		await expect.element(page.getByLabelText('X badges: Subscribers only')).not.toBeInTheDocument();
		await page.getByLabelText('X badges: Hide all').click();
		await expect.poll(() => urlCodes()[0]).toContain('kickBadges=subs&xBadges=none&');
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
		/* Sign-in is off in these tests, so it is the page's own link. */
		await expect.element(page.getByRole('link', { name: 'Arrange yours' })).toHaveAttribute('href', '/badges');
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
		const logos = [...document.querySelectorAll<HTMLElement>('.platform-row .platform-logo')];
		expect(logos.map((logo) => logo.textContent?.trim())).toEqual([...names, 'Rumble (beta)', 'X (beta)']);
		/* One Beta tag, around just the two it is about. */
		const beta = document.querySelector('.platform-row > .beta-platforms')!;
		expect([...beta.querySelectorAll('.platform-mark')].map((mark) => mark.getAttribute('data-platform'))).toEqual(['rumble', 'x']);
		expect([...document.querySelectorAll('.platform-row .beta-tag')].map((tag) => tag.parentElement)).toEqual([beta]);
		expect(logos.map((logo) => logo.querySelector('.platform-mark')?.getAttribute('data-platform'))).toEqual([
			'kick',
			'twitch',
			'youtube',
			'tiktok',
			'rumble',
			'x'
		]);
		const fieldMarks = [...document.querySelectorAll('.channel-autocomplete > .channel-field-mark .platform-mark')];
		expect(fieldMarks.map((mark) => mark.getAttribute('data-platform'))).toEqual(['kick', 'twitch', 'youtube', 'tiktok']);
		/* Rumble's field waits under More platforms. */
		await expect.element(page.getByRole('textbox', { name: 'Rumble', exact: true })).not.toBeInTheDocument();
	});

	it('More platforms opens and closes on top of the channel fields, with Rumble and X in it', async () => {
		await render(Generator);
		const more = page.getByRole('button', { name: 'More platforms Beta' });
		const section = page.getByRole('region', { name: 'More platforms' });
		await expect.element(more).toHaveAttribute('aria-expanded', 'false');
		await expect.element(section).not.toBeInTheDocument();
		/* Beside the heading; the section opens between it and the four typed channels. */
		expect(document.querySelectorAll('.platform-inputs > *')).toHaveLength(4);
		expect(document.querySelector('#channels-heading')?.nextElementSibling).toBe(more.element());
		expect(document.querySelector('.platform-inputs')?.previousElementSibling).toBe(document.querySelector('#more-platforms'));

		await more.click();
		await expect.element(more).toHaveAttribute('aria-expanded', 'true');
		await expect.element(section.getByRole('textbox', { name: 'Rumble', exact: true })).toBeInTheDocument();
		await expect.element(section.getByRole('textbox', { name: 'X live link' })).toBeInTheDocument();
		expect(section.element().querySelectorAll('.more-field')).toHaveLength(2);
		expect(document.querySelector('#channels')?.innerHTML).not.toMatch(/facebook|instagram/i);

		await more.click();
		await expect.element(more).toHaveAttribute('aria-expanded', 'false');
		await expect.element(section).not.toBeInTheDocument();
	});

	/** A server where only these Rumble channels are connected (name in lower case -> title). */
	function stubRumble(connected: Record<string, string>, connect?: (link: string) => Response) {
		const base = globalThis.fetch;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input), location.href);
				if (url.pathname === '/api/rumble/connect' && connect) return connect(JSON.parse(String(init?.body)).link);
				if (url.pathname !== '/api/rumble/channel') return base(input, init);
				const name = url.searchParams.get('name');
				return json(name ? { channel: name, name: connected[name.toLowerCase()] ?? null } : { ready: true });
			})
		);
	}
	const rumbleField = () => page.getByRole('textbox', { name: 'Rumble', exact: true });
	const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';

	it('Rumble is typed like the others, and a connected channel needs nothing more', async () => {
		stubRumble({ gxufyshow: 'The Gxufy Show' });
		await render(Generator);
		const more = page.getByRole('button', { name: 'More platforms Beta' });
		await more.click();
		await expect.element(rumbleField()).toHaveAttribute('placeholder', 'Channel name');
		expect(document.querySelector('#rumble-note')).toBeNull();

		await rumbleField().fill('rumble.com/c/GxufyShow');
		await expect.poll(chatLink).toContain('rumble=GxufyShow&');
		await expect.element(rumbleField()).toHaveAccessibleDescription('The Gxufy Show is connected.');
		await expect.element(page.getByRole('button', { name: 'Get my private link' })).not.toBeInTheDocument();

		/* Closed, the button still says Rumble is in the overlay. */
		await more.click();
		await page.getByRole('button', { name: 'More platforms (Rumble is on) Beta' }).click();
		await rumbleField().fill('two words');
		await expect.element(rumbleField()).toHaveAttribute('aria-invalid', 'true');
		await expect.poll(chatLink).not.toContain('rumble=');
		await rumbleField().clear();
		await expect.element(rumbleField()).toHaveAccessibleDescription(/Paste your private link here, once/);
	});

	it('the featured row ends with who uses FlossChat or FlossCounter, linked to their channel', async () => {
		await render(Generator);
		const pills = [...document.querySelectorAll('.used-by-row > li:has(.used-by-person)')];
		expect(pills.slice(0, -3).every((pill) => pill.querySelector('button'))).toBe(true);
		for (const [name, uses, href] of [
			['SNEAKO', 'FlossChat: watch on Kick', 'https://kick.com/sneako'],
			['Lacy', 'FlossCounter: watch on Twitch', 'https://www.twitch.tv/lacy'],
			['Marlon', 'FlossCounter: watch on Twitch', 'https://www.twitch.tv/marlon']
		]) {
			const link = page.getByRole('link', { name: `${name} uses ${uses}` });
			await expect.element(link).toHaveAttribute('href', href!);
			await expect.element(link).toHaveAttribute('target', '_blank');
			expect(pills.slice(-3)).toContain(link.element().parentElement);
		}
	});

	it('a new platform’s note opens only while you are in its box, and pushes what is below down', async () => {
		stubRumble({});
		await render(Generator);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const x = page.getByRole('textbox', { name: 'X live link' });
		const notes = () => [...document.querySelectorAll('.field-note > p')].map((note) => note.textContent);
		expect(notes()).toEqual([]);
		const kick = document.querySelector<HTMLInputElement>('#channel-kick')!;
		const kickTop = () => Math.round(kick.getBoundingClientRect().top + window.scrollY);
		await expect.poll(() => document.querySelector('#more-platforms')!.getAnimations().length).toBe(0);
		const closed = kickTop();

		await x.click();
		await expect.poll(notes).toEqual([
			'New link every stream. Paste it here, then use the new overlay link in OBS.'
		]);
		await rumbleField().click();
		await expect.poll(notes).toEqual([
			'One overlay link for every stream. Paste your private link here, once.'
		]);
		await expect.poll(kickTop).toBeGreaterThan(closed + 25);
		expect(kick.getBoundingClientRect().top).toBeGreaterThan(document.querySelector('.field-note')!.getBoundingClientRect().bottom - 1);
		/* A click on the note itself is not leaving. */
		await page.getByText('One overlay link for every stream.').click();
		expect(document.activeElement).toBe(rumbleField().element());
		expect(notes()).toHaveLength(1);

		/* Escape puts it away, and so does going elsewhere, once the press is over. */
		await userEvent.keyboard('{Escape}');
		/* Room for its fade on a busy machine, where frames can pause. */
		await expect.poll(notes, { timeout: 5000 }).toEqual([]);
		await rumbleField().fill('GxufyShow');
		await expect.poll(notes).toEqual([expect.stringMatching(/^Not connected yet/)]);
		kick.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		kick.focus();
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(notes()).toHaveLength(1);
		kick.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
		await expect.poll(notes, { timeout: 5000 }).toEqual([]);
		/* The section itself stays open. */
		await expect.poll(kickTop).toBe(closed);
		await expect.element(rumbleField()).not.toHaveAttribute('aria-describedby');
	});

	it('Rumble’s owner connects a new channel once, with a private link that is never shown', async () => {
		const privateLink = 'https://rumble.com/-livestream-api/get-data?key=pretend-key-1';
		const sent: string[] = [];
		let answer = () => json({ error: 'Rumble doesn’t accept that link.' }, 400);
		stubRumble({}, (link) => {
			sent.push(link);
			return answer();
		});
		const opened: string[] = [];
		vi.stubGlobal('open', (url: string) => void opened.push(url));
		await render(Generator);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		await rumbleField().fill('GxufyShow');
		await expect.element(rumbleField()).toHaveAccessibleDescription(/Not connected yet.*Paste your private link here, once/);
		await page.getByRole('button', { name: 'Get my private link' }).click();
		expect(opened).toEqual(['https://rumble.com/account/livestream-api']);

		const paste = () => {
			const clipboardData = new DataTransfer();
			clipboardData.setData('text', privateLink);
			rumbleField().element().dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
		};
		paste();
		await expect.element(rumbleField()).toHaveAccessibleDescription('Rumble doesn’t accept that link.');
		await expect.element(rumbleField()).toHaveValue('GxufyShow');

		answer = () => json({ channel: 'TheGxufyShow', name: 'The Gxufy Show' });
		paste();
		await expect.element(rumbleField()).toHaveValue('TheGxufyShow');
		await expect.element(rumbleField()).toHaveAccessibleDescription('The Gxufy Show is connected.');
		await expect.poll(chatLink).toContain('rumble=TheGxufyShow&');

		/* Put in any other way, it is off the screen again at once. */
		await rumbleField().fill(privateLink);
		await expect.element(rumbleField()).toHaveValue('TheGxufyShow');
		expect(sent).toEqual([privateLink, privateLink, privateLink]);
		expect(JSON.stringify({ ...localStorage }) + document.documentElement.outerHTML).not.toContain('pretend-key-1');
	});

	it('the counter says whose viewers it has no number for, and leaves them out of its link', async () => {
		stubConnected({}, '/api/x/account');
		await render(Generator);
		const note = document.querySelector('#counter-preview-mode-panel .uncounted');
		expect(note?.textContent?.trim()).toBe('Rumble and X viewer counts aren’t supported yet');
		expect([...note!.querySelectorAll('.platform-mark')].map((mark) => mark.getAttribute('data-platform'))).toEqual(['rumble', 'x']);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		await page.getByRole('textbox', { name: 'X username' }).fill('gxufy');
		await page.getByRole('combobox', { name: 'Twitch' }).fill('gxufy');
		await rumbleField().fill('someshow');
		const links = () => [...document.querySelectorAll('.url-code')].map((link) => link.textContent);
		await expect.poll(() => links()[0]).toContain('rumble=someshow');
		expect(links()[1]).toContain('/counter?twitch=gxufy&');
	});

	it('Rumble also takes one stream’s chat link, with no connecting', async () => {
		stubRumble({});
		await render(Generator);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		await rumbleField().fill('https://rumble.com/chat/popup/453746222');
		await expect.poll(chatLink).toContain('rumble=453746222&');
		await expect.element(rumbleField()).not.toHaveAttribute('aria-invalid');
		await expect.element(rumbleField()).toHaveAccessibleDescription(
			'This link is for one stream only. Type your channel name instead, and one overlay link works for every stream.'
		);
	});

	it('Rumble asks for the chat’s own link when the stream’s page leads to no live chat', async () => {
		const base = globalThis.fetch;
		const asked: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const id = /^\/api\/audience\?rumble=(\d+)$/.exec(String(input))?.[1];
				if (!id) return base(input, init);
				asked.push(id);
				return json({ rumble: { live: id === '453746222', viewers: null } });
			})
		);
		await render(Generator);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const field = page.getByRole('textbox', { name: 'Rumble', exact: true });

		await field.fill('https://rumble.com/v35waq4-rt-news-livestream-247.html');
		await expect.element(field).toHaveAccessibleDescription(/No live chat found.*Pop-out Chat/);
		await expect.element(field).toHaveAttribute('aria-invalid', 'true');

		await field.fill('https://rumble.com/v7kbpr8-here-comes-the-storm.html');
		await expect.poll(() => asked).toContain('453746222');
		await expect.element(field).toHaveAccessibleDescription(/^New link every stream\./);
		await expect.element(field).not.toHaveAttribute('aria-invalid');
	});

	it('X takes only a live stream’s link while names can’t be connected on this server', async () => {
		await render(Generator);
		const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';
		const more = page.getByRole('button', { name: 'More platforms Beta' });
		await more.click();
		const field = page.getByRole('textbox', { name: 'X live link' });
		await expect.element(field).toHaveAttribute('placeholder', 'Paste live link');
		/* Said before anything is pasted, so nobody expects one link to last. */
		await field.click();
		await expect.element(field).toHaveAccessibleDescription(/^New link every stream\. Paste it here.*new overlay link in OBS\.$/);
		expect(document.querySelector('#x-note')?.parentElement?.classList).toContain('glow');

		await field.fill('@gxufy');
		await expect.element(field).toHaveAttribute('aria-invalid', 'true');
		await expect.element(field).toHaveAccessibleDescription(/Names can’t be used here yet/);
		await expect.element(page.getByRole('button', { name: 'Connect X' })).not.toBeInTheDocument();

		await field.fill('https://x.com/i/broadcasts/2nQbmRqQMBpqQZ?s=20');
		await expect.poll(chatLink).toMatch(/[?&]x=2nQbmRqQMBpqQZ&/);
		await expect.element(field).not.toHaveAttribute('aria-invalid');
		await expect.element(field).toHaveAccessibleDescription(/^New link every stream\./);
		await more.click();
		await expect.element(page.getByRole('button', { name: 'More platforms (X is on) Beta' })).toBeInTheDocument();
		await page.getByRole('button', { name: 'More platforms (X is on) Beta' }).click();
		await field.clear();
		await expect.poll(chatLink).not.toMatch(/[?&]x=/);
	});

	/* Facebook and Instagram are built but not offered (OFFERED_ACCOUNTS). */
	const WITH_META = { accounts: ['facebook', 'instagram', 'x'] as const };

	/** A server with a Meta app, where only these are connected (name -> title). */
	function stubConnected(connected: Record<string, string>, lookup = '/api/facebook/page', more: object = {}): string[] {
		const base = globalThis.fetch;
		const asked: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				if (url === lookup) return json({ ready: true });
				if (!url.startsWith(`${lookup}?name=`)) return base(input, init);
				const name = new URL(url, location.href).searchParams.get('name')!;
				asked.push(name);
				return json({ name: connected[name] ?? null, ...more });
			})
		);
		return asked;
	}

	it('Facebook and Instagram wait on a server without a Meta app', async () => {
		await render(Generator, WITH_META);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const section = page.getByRole('region', { name: 'More platforms' });
		await expect.element(section).toMatchTextContent(/Facebook:\s*Coming soon/);
		await expect.element(section).toMatchTextContent(/Instagram:\s*Coming soon/);
	});

	it('Facebook is typed like the others, and a connected Page needs nothing more', async () => {
		const asked = stubConnected({ 'gxufy.streams': 'Gxufy Streams' });
		await render(Generator, WITH_META);
		const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';
		const more = page.getByRole('button', { name: 'More platforms Beta' });
		await more.click();
		const field = page.getByRole('textbox', { name: 'Facebook Page' });
		await expect.element(field).toHaveAttribute('placeholder', 'Facebook Page');
		expect(document.querySelector('#facebook-note')).toBeNull();

		await field.fill('https://www.facebook.com/Gxufy.Streams');
		await expect.poll(chatLink).toContain('facebook=gxufy.streams&');
		await expect.element(field).toHaveAccessibleDescription('Gxufy Streams is connected.');
		await expect.element(page.getByRole('button', { name: 'Connect Facebook' })).not.toBeInTheDocument();
		expect(asked).toEqual(['gxufy.streams']);

		await more.click();
		await page.getByRole('button', { name: 'More platforms (Facebook is on) Beta' }).click();
		await field.clear();
		await expect.poll(chatLink).not.toContain('facebook=');
		await expect.element(field).toHaveAccessibleDescription(/Press Connect once and pick your Page/);
	});

	it('Facebook’s owner connects a new Page once, in Meta’s sign-in window', async () => {
		stubConnected({});
		const opened: string[] = [];
		vi.stubGlobal('open', (url: string) => {
			opened.push(url);
			return {} as Window;
		});
		await render(Generator, WITH_META);
		const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const field = page.getByRole('textbox', { name: 'Facebook Page' });
		const connect = page.getByRole('button', { name: 'Connect Facebook' });

		/* The sign-in window, back from Meta, hands over the Pages chosen. */
		const handOver = (value: object) => {
			const newValue = JSON.stringify({ ...value, at: Date.now() });
			localStorage.setItem('flosschat:facebook-connect:v1', newValue);
			window.dispatchEvent(new StorageEvent('storage', { key: 'flosschat:facebook-connect:v1', newValue }));
		};
		/* One that another open generator started is left for it. */
		handOver({ pages: [{ page: 'another', name: 'Another tab' }] });
		expect(localStorage.getItem('flosschat:facebook-connect:v1')).toContain('Another tab');

		/* A Page's title is not its name. */
		await field.fill('Gxufy Streams');
		await expect.element(field).toHaveAttribute('aria-invalid', 'true');
		await expect.element(field).toHaveAccessibleDescription(/facebook\.com\/yourpage/);
		expect(chatLink()).not.toContain('facebook=');

		await field.fill('someone');
		await expect.element(field).toHaveAccessibleDescription(/isn’t connected yet/);
		await connect.click();
		expect(opened).toEqual(['/api/facebook/connect?popup=1']);
		handOver({ error: 'no-pages' });
		await expect.element(field).toHaveAccessibleDescription(/No Page came back/);
		await connect.click();
		expect(opened).toHaveLength(2);

		/* Two Pages, neither of them the one typed. */
		handOver({ pages: [{ page: 'gxufy.streams', name: 'Gxufy Streams' }, { page: '1002', name: 'Second Page' }] });
		await expect.element(field).toHaveValue('gxufy.streams');
		await expect.poll(chatLink).toContain('facebook=gxufy.streams&');
		await expect.element(field).toHaveAccessibleDescription('Connected: Gxufy Streams, Second Page. Type the one to show.');
		await expect.element(connect).not.toBeInTheDocument();
		expect(localStorage.getItem('flosschat:facebook-connect:v1')).toBeNull();
		/* Its title works for a Page connected here. Without a username its link has a number, and the field its title. */
		await field.fill('second page');
		await expect.poll(chatLink).toContain('facebook=1002&');
		await expect.element(field).toHaveAccessibleDescription('Second Page is connected.');
		await expect.element(field).toHaveValue('Second Page');
	});

	it('a sign-in that took this tab shows how it went on the way back', async () => {
		stubConnected({});
		localStorage.setItem('flosschat:facebook-connect:v1', JSON.stringify({ error: 'no-pages', at: Date.now() }));
		await render(Generator, WITH_META);
		const field = page.getByRole('textbox', { name: 'Facebook Page' });
		await expect.element(page.getByRole('button', { name: 'More platforms Beta' })).toHaveAttribute('aria-expanded', 'true');
		await expect.element(field).toHaveFocus();
		await expect.element(field).toHaveAccessibleDescription(/No Page came back/);
	});

	it('Instagram takes a username or link, and its owner connects it once', async () => {
		const asked = stubConnected({ 'gxufy.live': 'gxufy.live' }, '/api/instagram/account');
		const opened: string[] = [];
		vi.stubGlobal('open', (url: string) => {
			opened.push(url);
			return {} as Window;
		});
		await render(Generator, WITH_META);
		const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';
		const more = page.getByRole('button', { name: 'More platforms Beta' });
		await more.click();
		const field = page.getByRole('textbox', { name: 'Instagram username' });
		await expect.element(field).toHaveAttribute('placeholder', '@username');

		await field.fill('two words');
		await expect.element(field).toHaveAccessibleDescription(/instagram\.com\/yourname/);
		expect(chatLink()).not.toContain('instagram=');

		await field.fill('someone');
		await expect.element(field).toHaveAccessibleDescription(/Business or Creator/);
		await page.getByRole('button', { name: 'Connect Instagram' }).click();
		expect(opened).toEqual(['/api/instagram/connect?popup=1']);
		const newValue = JSON.stringify({ error: 'no-comments', at: Date.now() });
		localStorage.setItem('flosschat:instagram-connect:v1', newValue);
		window.dispatchEvent(new StorageEvent('storage', { key: 'flosschat:instagram-connect:v1', newValue }));
		await expect.element(field).toHaveAccessibleDescription(/didn’t allow comments/);

		await field.fill('https://www.instagram.com/Gxufy.Live/');
		await expect.poll(chatLink).toContain('instagram=gxufy.live&');
		await expect.element(field).toHaveAccessibleDescription('gxufy.live is connected.');
		await expect.element(page.getByRole('button', { name: 'Connect Instagram' })).not.toBeInTheDocument();
		expect(asked).toEqual(['someone', 'gxufy.live']);
		await more.click();
		await expect.element(page.getByRole('button', { name: 'More platforms (Instagram is on) Beta' })).toBeInTheDocument();
	});

	it('a connected Instagram account’s viewers are counted with one sign-in more', async () => {
		stubConnected({ 'gxufy.live': 'gxufy.live' }, '/api/instagram/account', { viewers: false });
		const opened: string[] = [];
		vi.stubGlobal('open', (url: string) => {
			opened.push(url);
			return {} as Window;
		});
		await render(Generator, WITH_META);
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const field = page.getByRole('textbox', { name: 'Instagram username' });
		await field.fill('gxufy.live');
		await expect.element(field).toHaveAccessibleDescription(/^gxufy\.live is connected\. For its viewer count, sign in/);
		await expect.poll(() => [...document.querySelectorAll('.url-code')].at(1)?.textContent).toContain('/counter?instagram=gxufy.live&');

		const button = page.getByRole('button', { name: 'Count viewers' });
		const back = (result: object) => {
			const newValue = JSON.stringify({ ...result, at: Date.now() });
			localStorage.setItem('flosschat:instagram-viewers-connect:v1', newValue);
			window.dispatchEvent(new StorageEvent('storage', { key: 'flosschat:instagram-viewers-connect:v1', newValue }));
		};
		for (const [result, says] of [
			[{ error: 'no-instagram' }, /No Instagram came back/],
			[{ pages: [{ page: 'other', name: 'other' }] }, /linked to @other/],
			[{ pages: [{ page: 'gxufy.live', name: 'gxufy.live' }] }, /is connected\. Its viewers are counted too\.$/]
		] as const) {
			await button.click();
			back(result);
			await expect.element(field).toHaveAccessibleDescription(says);
		}
		expect(opened).toEqual(Array(3).fill('/api/facebook/connect?popup=1&for=instagram'));
		await expect.element(button).not.toBeInTheDocument();
		await expect.element(field).toHaveValue('gxufy.live');
	});

	it('X takes a username once its owner has connected it, or one stream’s link', async () => {
		const asked = stubConnected({}, '/api/x/account');
		const opened: string[] = [];
		vi.stubGlobal('open', (url: string) => {
			opened.push(url);
			return {} as Window;
		});
		await render(Generator);
		const chatLink = () => document.querySelector('.url-code')?.textContent ?? '';
		await page.getByRole('button', { name: 'More platforms Beta' }).click();
		const field = page.getByRole('textbox', { name: 'X username' });
		await expect.element(field).toHaveAttribute('placeholder', '@username');

		await field.fill('two words');
		await expect.element(field).toHaveAccessibleDescription(/x\.com\/yourname/);
		expect(chatLink()).not.toMatch(/[?&]x=/);

		await field.fill('https://x.com/Gxufy');
		await expect.poll(chatLink).toMatch(/[?&]x=gxufy&/);
		await expect.element(field).toHaveAccessibleDescription(/isn’t connected yet/);
		await page.getByRole('button', { name: 'Connect X' }).click();
		expect(opened).toEqual(['/api/x/connect?popup=1']);
		const newValue = JSON.stringify({ pages: [{ page: 'gxufy', name: '@gxufy' }], at: Date.now() });
		localStorage.setItem('flosschat:x-connect:v1', newValue);
		window.dispatchEvent(new StorageEvent('storage', { key: 'flosschat:x-connect:v1', newValue }));
		await expect.element(field).toHaveAccessibleDescription('@gxufy is connected.');
		await expect.element(field).toHaveValue('gxufy');
		await expect.element(page.getByRole('button', { name: 'Connect X' })).not.toBeInTheDocument();

		await field.fill('https://x.com/i/broadcasts/2nQbmRqQMBpqQZ');
		await expect.poll(chatLink).toMatch(/[?&]x=2nQbmRqQMBpqQZ&/);
		await expect.element(field).toHaveAccessibleDescription(/one stream only.*Type your username/);
		expect(asked).toEqual(['gxufy']);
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

	it('New Year drops confetti over the page and puts a skyline counting down to the new year in the header', async () => {
		await renderOn(new Date(2026, 11, 26, 9));
		await expect.poll(() => document.documentElement.dataset.season).toBe('newyear');
		expect(document.querySelector('header.header-strip > .city-skyline .countdown')?.getAttribute('aria-label')).toBe('Time until 2027');
		expect(document.querySelector('canvas.confetti')).not.toBeNull();
		expect(document.querySelector('.confetti-landed')).not.toBeNull();
		expect(document.querySelector('.winter-forest, canvas.snowfall')).toBeNull();
	});

	it('the rest of the year looks as it always has', async () => {
		await renderOn(new Date(2026, 10, 30, 23));
		expect(document.documentElement.dataset.season).toBeUndefined();
		expect(document.querySelector('.winter-forest, canvas.snowfall, .city-skyline, canvas.confetti')).toBeNull();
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
