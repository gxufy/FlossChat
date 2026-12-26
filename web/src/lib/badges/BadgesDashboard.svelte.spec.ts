import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

/* Badge cosmetics come from many providers (lib/ownBadges, tested on its
   own); these tests are about the page. */
const ownBadges = vi.hoisted(() => ({
	loads: [] as Array<{ account: unknown; onUpdate: (response: unknown, unchecked?: Set<string>) => void }>,
	forgotten: [] as string[]
}));
vi.mock('@/lib/ownBadges', () => ({
	loadOwnBadges: (account: unknown, onUpdate: (response: unknown, unchecked: Set<string>) => void) => {
		ownBadges.loads.push({ account, onUpdate: (response, unchecked = new Set()) => onUpdate(response, unchecked) });
		return () => {};
	},
	forgetOwnBadges: (id: string) => ownBadges.forgotten.push(id)
}));

import BadgesDashboard from './BadgesDashboard.svelte';

const OWNER = { id: '204219574', login: 'gxufy', displayName: 'Gxufy' };
/* /api/auth/me lists only the FlossChat badges the account holds. */
const badge = (worn: boolean, id = 'supporter', title = 'Sanctioned') => ({
	id,
	title,
	url: `/badges/gxufy/${id}-hand.webp`,
	owned: true,
	worn
});

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let wearResponse: () => Response;
let newestResponse: () => Response = () => json({}, 404);
const posts: unknown[] = [];
const layoutPosts: unknown[] = [];
let sevenTVAccount: unknown = { sevenTVId: null };

function mockApi(me: unknown, status = 200) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === '/api/auth/me') return json(me, status);
			if (url === '/api/badges/seventv-account') return json(sevenTVAccount);
			if (url === '/api/badges/newest') return newestResponse();
			if (url === '/api/badges/layout' && init?.method === 'POST') {
				const sent = JSON.parse(String(init.body)) as { badge?: string };
				layoutPosts.push(sent);
				return json('badge' in sent ? { badge: sent.badge === 'auto' ? null : { source: sent.badge } } : { layout: null });
			}
			if (url === '/api/badges/wear') {
				posts.push(JSON.parse(String(init?.body)));
				return wearResponse();
			}
			if (url === '/api/badges/give') {
				if (init?.method !== 'POST') return json({ given: [], founders: [], founderSlotsLeft: 24 });
				const sent = JSON.parse(String(init.body)) as { login?: string; takeBack?: string; tier?: string; badge?: string };
				posts.push({ give: sent });
				if (sent.takeBack) return json({ takenBack: true });
				if (sent.tier === 'founder') {
					return json({
						founder: { id: '778', login: sent.login, displayName: 'EarlyFan', givenAt: '2026-11-18T14:00:00.000Z' },
						founderSlotsLeft: 23
					});
				}
				return json({
					given: { id: '777', login: sent.login, displayName: 'TestViewer', givenAt: '2026-11-18T13:00:00.000Z', tier: sent.tier }
				});
			}
			if (url === '/api/overlay/refresh' && init?.method === 'POST') {
				posts.push(init.body ? { refresh: JSON.parse(String(init.body)) } : 'refresh');
				return json({ ok: true });
			}
			return json({}, 404);
		})
	);
}

const path = window.location.pathname;

beforeEach(() => {
	posts.length = 0;
	layoutPosts.length = 0;
	ownBadges.loads.length = 0;
	ownBadges.forgotten.length = 0;
	sevenTVAccount = { sevenTVId: null };
	newestResponse = () => json({}, 404);
	wearResponse = () => json({ worn: false });
	window.history.replaceState(window.history.state, '', path);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('/badges (SvelteKit)', () => {
	it('asks a signed-out visitor to sign in with Twitch and come back here', async () => {
		mockApi({ signInReady: true, user: null, badges: [] });
		await render(BadgesDashboard);
		const link = page.getByRole('link', { name: /Sign in with Twitch/ });
		await expect.element(link).toHaveAttribute('href', '/api/auth/twitch/login?next=%2Fbadges');
	});

	it('says when sign-in is not available', async () => {
		mockApi({ error: 'down' }, 503);
		await render(BadgesDashboard);
		await expect.element(page.getByText('Sign-in is not available right now')).toBeInTheDocument();
	});

	it('wears and takes off the badge with one click, saving straight away', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		const tile = page.getByRole('button', { name: /Sanctioned/ });
		await expect.element(tile).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByAltText('FlossChat Sanctioned')).toBeInTheDocument();

		await tile.click();
		expect(posts).toEqual([{ badgeId: 'supporter', worn: false }]);
		await expect.element(page.getByText('✓ Saved')).toBeInTheDocument();
		await expect.element(tile).toHaveAttribute('aria-pressed', 'false');
		await expect.element(page.getByAltText('FlossChat Sanctioned')).not.toBeInTheDocument();
	});

	it('the live preview follows the badge order & visibility card, which says it only changes FlossChat', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], layout: { order: [], hidden: ['fc'] } });
		await render(BadgesDashboard);
		await expect.element(page.getByText('Only on FlossChat').first()).toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Badge order & visibility' }).getByText('Only on FlossChat')).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /^FlossChat: hidden/ })).toBeInTheDocument();
		await expect.element(page.getByAltText('FlossChat Sanctioned')).not.toBeInTheDocument();
		await page.getByRole('button', { name: /^FlossChat: hidden/ }).click();
		await expect.element(page.getByAltText('FlossChat Sanctioned')).toBeInTheDocument();
	});

	it('looks up their badges from the signed-in account and draws each answer', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		expect(ownBadges.loads[0]?.account).toEqual({ id: '204219574', login: 'gxufy', displayName: 'Gxufy' });
		ownBadges.loads[0]?.onUpdate({
			identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
			providers: {
				'7TV': { status: 'loaded', resources: { badge: { id: 'sub', image: '/badges/previews/badge_m6.webp' } } }
			},
			communityBadges: [{ type: 'community:chatterino:top', title: 'Chatterino Top', url: '/badges/previews/badge_m12.webp' }]
		});
		await expect.element(page.getByAltText('Chatterino Top')).toBeInTheDocument();
		await expect.element(page.getByAltText('7TV sub')).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /^Chatterino: shown/ })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /^7TV: shown/ })).toBeInTheDocument();
	});

	it('the live preview draws their name in the paint they picked', async () => {
		const worn = {
			id: '01M76WERH4C0CN7CY7M8SX2HFV', name: 'TwitchCon', func: 'LINEAR_GRADIENT', angle: 90, repeat: false, shadows: [],
			stops: [{ color: 0x9146ffff, at: 0 }, { color: 0x00e5ffff, at: 1 }]
		};
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], paint: { source: '7tv' } });
		const screen = await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		ownBadges.loads[0]?.onUpdate({
			identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
			providers: { '7TV': { status: 'loaded', resources: { paint: worn, badge: null } } }
		});
		const name = () => screen.container.querySelector<HTMLElement>('.fc-chat-name')!;
		await vi.waitFor(() => expect(name().style.backgroundImage).toContain('rgb(145, 70, 255)'));
		const paintPick = page.getByRole('group', { name: 'Which paint' });
		await expect.element(paintPick.getByRole('button', { name: '7TV' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.container.querySelectorAll('.fc-paint-tile')).toHaveLength(0);
		await paintPick.getByRole('button', { name: 'None' }).click();
		await vi.waitFor(() => expect(name().style.backgroundImage).toBe(''));
	});

	it('the badge card picks 7TV’s or JilTV’s badge for the live preview, and saves only the pick', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], layout: { order: [], hidden: ['bt'] }, badge: { source: 'jiltv' } });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		ownBadges.loads[0]?.onUpdate({
			identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
			providers: { '7TV': { status: 'loaded', resources: { badge: { id: 'sub', name: 'Subscriber', image: '/badges/previews/badge_m6.webp' } } } }
		});
		const badgePick = page.getByRole('group', { name: 'Which badge' });
		await expect.element(badgePick.getByRole('button', { name: 'JilTV' })).toHaveAttribute('aria-pressed', 'true');
		/* No JilTV badge, so their 7TV one shows instead. */
		await expect.element(page.getByText('You’re not wearing one, so your 7TV badge shows.')).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Change it on JilTV ↗' })).toHaveAttribute('href', 'https://jiltv.app/cosmetics');
		await expect.element(page.getByAltText('7TV Subscriber')).toBeInTheDocument();
		await badgePick.getByRole('button', { name: 'None' }).click();
		await expect.element(page.getByAltText('7TV Subscriber')).not.toBeInTheDocument();
		await vi.waitFor(() => expect(layoutPosts).toEqual([{ badge: 'none' }]));
		await expect.element(page.getByText('✓ Saved')).toBeInTheDocument();
		await badgePick.getByRole('button', { name: '7TV' }).click();
		await expect.element(page.getByText('Subscriber', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByAltText('7TV Subscriber')).toBeInTheDocument();
		await vi.waitFor(() => expect(layoutPosts).toEqual([{ badge: 'none' }, { badge: '7tv' }]));
	});

	it('the Paint card opens their own 7TV and JilTV cosmetics pages (no sign-in to either here)', async () => {
		sevenTVAccount = { sevenTVId: '01GHZ2PCJR00071M75Z649W9ES' };
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		const paint = page.getByRole('region', { name: 'Paint' });
		await paint.getByRole('button', { name: '7TV' }).click();
		await expect
			.element(paint.getByRole('link', { name: 'Change it on 7TV ↗' }))
			.toHaveAttribute('href', 'https://7tv.app/users/01GHZ2PCJR00071M75Z649W9ES/cosmetics');
		await paint.getByRole('button', { name: 'JilTV' }).click();
		await expect
			.element(paint.getByRole('link', { name: 'Change it on JilTV ↗' }))
			.toHaveAttribute('href', 'https://jiltv.app/cosmetics');
		expect(page.getByRole('button', { name: /Connect JilTV/ }).elements()).toHaveLength(0);
	});

	it('signing out forgets the badges this browser kept', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await page.getByRole('button', { name: 'Sign out' }).click();
		await vi.waitFor(() => expect(ownBadges.forgotten).toEqual(['204219574']));
	});

	it('puts the badge back if saving fails', async () => {
		wearResponse = () => json({ error: 'nope' }, 503);
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		const tile = page.getByRole('button', { name: /Sanctioned/ });
		await tile.click();
		await expect.element(page.getByText('Could not save')).toBeInTheDocument();
		await expect.element(tile).toHaveAttribute('aria-pressed', 'true');
	});

	it('asks to sign in again when the sign-in expired', async () => {
		wearResponse = () => json({ error: 'signed out' }, 401);
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await page.getByRole('button', { name: /Sanctioned/ }).click();
		await expect.element(page.getByText('Your sign-in expired. Please sign in again.')).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: /Sign in with Twitch/ })).toBeInTheDocument();
	});

	it('shows the badge services they have no badge from, each opening its site', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		ownBadges.loads[0]?.onUpdate({
			identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
			providers: {},
			communityBadges: [{ type: 'community:chatterino:top', title: 'Chatterino Top', url: '/badges/previews/badge_m12.webp' }]
		});
		/* Locked, under their own badges in Badge order & visibility. */
		const card = page.getByRole('region', { name: 'Badge order & visibility' }).getByRole('group', { name: /Badges you don’t have yet/ });
		await expect.element(card.getByRole('link', { name: /^FFZ frankerfacez\.com/ })).toHaveAttribute('href', 'https://www.frankerfacez.com');
		await expect.element(card.getByRole('link', { name: /^Moltorino moltorino\.com/ })).toHaveAttribute('target', '_blank');
		await expect.element(card.getByRole('link', { name: /^Chatterino / })).not.toBeInTheDocument();
		await expect.element(card.getByRole('link', { name: /to unlock/ })).not.toBeInTheDocument();

		/* Pointing at a service shows a few of its badges in a stack, one in
		   front (Previews': its subscriber tiers); no picture loads before. */
		expect(card.element().querySelectorAll('img')).toHaveLength(0);
		const previews = card.getByRole('link', { name: /^Previews / });
		await previews.hover();
		await expect.element(card.getByRole('tooltip')).toBeInTheDocument();
		const names = () => [...card.element().querySelectorAll('.fc-missing-card')].map((item) => item.getAttribute('data-title'));
		const onNow = () => card.element().querySelector('.fc-missing-card.is-front')?.getAttribute('data-title');
		expect(names()).toEqual([
			'Previews Subscriber  1mo',
			'Previews Subscriber  6mo',
			'Previews Subscriber  12mo',
			'Previews Subscriber  24mo',
			'Previews Subscriber  48mo'
		]);
		await expect.element(previews).toHaveAccessibleDescription(/Previews Subscriber 1mo, Previews Subscriber 6mo/);
		expect(card.element().querySelector('.fc-missing-name')?.textContent).toBe(onNow());
		const more = card.element().querySelector('.fc-missing-more')!;
		expect(more.getAttribute('href')).toBe('https://previews-app.com');
		expect(more.textContent).toMatch(/^\s*More on previews-app\.com/);
		/* The arrow keys step through them, round to the first. */
		const link = previews.element() as HTMLElement;
		link.focus();
		const press = (key: string) => link.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
		const at = onNow();
		press('ArrowRight');
		await expect.poll(onNow).not.toBe(at);
		press('ArrowLeft');
		await expect.poll(onNow).toBe(at);
		/* So does the wheel over the chip, one notch a step, and a click on a badge behind. */
		const wheel = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true });
		link.dispatchEvent(wheel);
		expect(wheel.defaultPrevented).toBe(true);
		await expect.poll(onNow).not.toBe(at);
		(card.element().querySelector('.fc-missing-card.is-left') as HTMLElement).click();
		await expect.poll(onNow).toBe(at);
		/* A picture that won't load is left out. */
		card.element().querySelector('.fc-missing-preview img')!.dispatchEvent(new Event('error'));
		await expect.poll(() => card.element().querySelectorAll('.fc-missing-preview img').length).toBe(4);
		link.blur();
		await previews.unhover();
		await expect.element(card.getByRole('tooltip')).not.toBeInTheDocument();

		/* So does tabbing to it. */
		(card.getByRole('link', { name: /^FFZ frankerfacez\.com/ }).element() as HTMLElement).focus();
		await expect.element(card.getByRole('tooltip')).toBeInTheDocument();
		expect(names()[0]).toBe('FFZ Supporter');
	});

	it('locks no service that hasn’t answered, until it has', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		const none = { identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' }, providers: {}, communityBadges: [] };
		ownBadges.loads[0]?.onUpdate(none, new Set(['wydios', '7overlay']));
		const card = page.getByRole('region', { name: 'Badge order & visibility' }).getByRole('group', { name: /Badges you don’t have yet/ });
		await expect.element(card.getByRole('link', { name: /^FFZ / })).toBeInTheDocument();
		await expect.element(card.getByRole('link', { name: /^Wydios / })).not.toBeInTheDocument();
		await expect.element(card.getByRole('link', { name: /^7Overlay / })).not.toBeInTheDocument();
		ownBadges.loads[0]?.onUpdate(none, new Set(['wydios']));
		await expect.element(card.getByRole('link', { name: /^7Overlay / })).toBeInTheDocument();
		await expect.element(card.getByRole('link', { name: /^Wydios / })).not.toBeInTheDocument();
	});

	it('shows a service’s newest badges from the server when it has them', async () => {
		newestResponse = () => json({
			services: { ffz: [{ title: 'FFZ Newest', url: 'https://cdn.frankerfacez.com/badge/99/2' }], moltorino: [{ title: 'Unsafe', url: 'http://x.example/a.png' }] }
		});
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		ownBadges.loads[0]?.onUpdate({
			identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
			providers: {},
			communityBadges: []
		});
		const card = page.getByRole('region', { name: 'Badge order & visibility' }).getByRole('group', { name: /Badges you don’t have yet/ });
		await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === '/api/badges/newest')).toBe(true));
		/* Pictures from other sites fail at once in the test browser, so what
		   each preview showed is noted as it appears. */
		const seen: { name: string | null; src: string | null }[] = [];
		const observer = new MutationObserver((records) => {
			for (const record of records) {
				for (const node of record.addedNodes) {
					if (!(node instanceof HTMLElement)) continue;
					for (const item of node.matches('.fc-missing-card') ? [node] : node.querySelectorAll('.fc-missing-card')) {
						seen.push({ name: item.getAttribute('data-title'), src: item.querySelector('img')!.getAttribute('src') });
					}
				}
			}
		});
		observer.observe(card.element(), { childList: true, subtree: true });
		try {
			await card.getByRole('link', { name: /^FFZ frankerfacez\.com/ }).hover();
			/* Its newest first; once that picture fails, the page's own picks. */
			const names = () => seen.map((slide) => slide.name);
			await expect.poll(names).toContain('FFZ Supporter');
			expect(seen).toContainEqual({ name: 'FFZ Newest', src: 'https://cdn.frankerfacez.com/badge/99/2' });
			expect(names().indexOf('FFZ Newest')).toBeLessThan(names().indexOf('FFZ Supporter'));
			seen.length = 0;
			/* Not https: its own picks only. */
			await card.getByRole('link', { name: /^Moltorino / }).hover();
			await expect.poll(() => seen.length).toBeGreaterThan(0);
			expect(seen.map((slide) => slide.name)).not.toContain('Unsafe');
		} finally {
			observer.disconnect();
		}
	});

	it('shows a local mock-up as someone with no badge from any service, and saves nothing', async () => {
		window.history.replaceState(null, '', '?mock=no-badges');
		try {
			mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
			await render(BadgesDashboard);
			await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
			ownBadges.loads[0]?.onUpdate({
				identity: { userId: '204219574', login: 'gxufy', displayName: 'Gxufy' },
				providers: {},
				communityBadges: [{ type: 'community:chatterino:top', title: 'Chatterino Top', url: '/badges/previews/badge_m12.webp' }]
			});
			await expect.element(page.getByText(/Mock-up: someone with no badge from any badge service/)).toBeInTheDocument();
			const order = page.getByRole('region', { name: 'Badge order & visibility' });
			await expect.element(order.getByRole('link', { name: /^Chatterino chatterino\.com/ })).toBeInTheDocument();
			const layoutPosts = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/badges/layout')).length;
			await order.getByRole('button', { name: /^FlossChat: shown/ }).click();
			await new Promise((resolve) => setTimeout(resolve, 900));
			expect(layoutPosts()).toBe(0);
		} finally {
			window.history.replaceState(null, '', window.location.pathname);
		}
	});

	it('shows the missing badges to someone who has never supported too', async () => {
		mockApi({ signInReady: true, user: { id: '555', login: 'viewer', displayName: 'Viewer' }, badges: [] });
		await render(BadgesDashboard);
		await vi.waitFor(() => expect(ownBadges.loads).toHaveLength(1));
		ownBadges.loads[0]?.onUpdate({ identity: { userId: '555', login: 'viewer', displayName: 'Viewer' }, providers: {} });
		const card = page.getByRole('region', { name: 'Badge order & visibility' }).getByRole('group', { name: /Badges you don’t have yet/ });
		await expect.element(card.getByRole('link', { name: /^Wydios / })).toHaveAttribute('target', '_blank');
		await card.getByRole('link', { name: /^Previews / }).hover();
		await vi.waitFor(() => expect(card.element().querySelectorAll('img').length).toBeGreaterThan(0));
		expect(card.element().textContent).not.toMatch(/support/i);
	});

	it('points a signed-in visitor without the badge to the $5 support page', async () => {
		mockApi({ signInReady: true, user: { id: '555', login: 'viewer', displayName: 'Viewer' }, badges: [] });
		await render(BadgesDashboard);
		await expect.element(page.getByRole('link', { name: /Get it from \$5/ })).toHaveAttribute('href', '/support');
	});

	it('in the popup, "Get it from $5" switches to the Support popup and says why', async () => {
		mockApi({ signInReady: true, user: { id: '555', login: 'viewer', displayName: 'Viewer' }, badges: [] });
		const onGetBadge = vi.fn();
		await render(BadgesDashboard, { props: { variant: 'modal', onGetBadge } });
		const tile = page.getByRole('button', { name: /Get it from \$5/ });
		await expect.element(page.getByText(/Sanctioned is a one-time \$5/)).toBeInTheDocument();
		await tile.click();
		expect(onGetBadge).toHaveBeenCalledTimes(1);
		expect(posts).toEqual([]);
	});

	it('explains a failed sign-in and cleans the URL', async () => {
		window.history.replaceState(window.history.state, '', `${path}?signin=failed`);
		mockApi({ signInReady: true, user: null, badges: [] });
		await render(BadgesDashboard);
		await expect.element(page.getByText('Sign-in did not work. Please try again.')).toBeInTheDocument();
		expect(window.location.search).toBe('');
	});

	it('shows owner tools only to the owner, and refresh-all fires on one click', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], owner: true });
		await render(BadgesDashboard);
		await page.getByRole('button', { name: 'Refresh all overlays' }).click();
		await expect.element(page.getByText('Sent. Every open overlay is reloading now.')).toBeInTheDocument();
		expect(posts).toEqual(['refresh']);
	});

	it('lets the owner run a command on one channel', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], owner: true });
		await render(BadgesDashboard);
		await page.getByRole('textbox', { name: 'Command channel name' }).fill('#SomeStreamer');
		await page.getByRole('textbox', { name: 'Search commands' }).fill('reload');
		await page.getByRole('button', { name: /^reload/ }).first().click();
		await page.getByRole('button', { name: 'Run command' }).click();
		await expect.element(page.getByText(/are running !flosschat reload now/)).toBeInTheDocument();
		expect(posts).toEqual([{ refresh: { platform: 'any', channel: 'SomeStreamer', command: 'reload' } }]);
	});

	it('lets the owner give a badge for free and take it back', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], owner: true });
		await render(BadgesDashboard);
		await page.getByRole('textbox', { name: 'Give to (Twitch username)' }).fill('@testviewer');
		await page.getByRole('combobox', { name: 'Badge to give' }).selectOptions('Suvy');
		await page.getByRole('button', { name: 'Give badge' }).click();
		await expect.element(page.getByText(/Given\. TestViewer has Suvy now/)).toBeInTheDocument();
		await expect.element(page.getByRole('list', { name: 'Badges given' })).toMatchTextContent('@testviewer · Suvy');
		await page.getByRole('button', { name: 'Take back Suvy from testviewer' }).click();
		await expect.element(page.getByText('Taken back from TestViewer (Suvy).')).toBeInTheDocument();
		expect(posts).toEqual([{ give: { login: 'testviewer', tier: 'suvy' } }, { give: { takeBack: '777' } }]);
	});

	it('lets the owner give a Founder badge, showing the spots left, and take it back', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)], owner: true });
		await render(BadgesDashboard);
		const select = page.getByRole('combobox', { name: 'Badge to give' });
		await expect.element(page.getByRole('option', { name: 'Founder (24 left)' })).toBeInTheDocument();
		await page.getByRole('textbox', { name: 'Give to (Twitch username)' }).fill('earlyfan');
		await select.selectOptions('founder');
		await page.getByRole('button', { name: 'Give badge' }).click();
		await expect.element(page.getByText(/Given\. EarlyFan is a Founder now.*23 of 25 Founder spots left\./)).toBeInTheDocument();
		await expect.element(page.getByRole('list', { name: 'Badges given' })).toMatchTextContent('@earlyfan · Founder');
		await page.getByRole('button', { name: 'Take back Founder from earlyfan' }).click();
		await expect.element(page.getByText('Taken back from EarlyFan (Founder).')).toBeInTheDocument();
		await expect.element(page.getByRole('option', { name: 'Founder (24 left)' })).toBeInTheDocument();
		expect(posts).toEqual([
			{ give: { login: 'earlyfan', tier: 'founder' } },
			{ give: { takeBack: '778', badge: 'founder' } }
		]);
	});

	it('never shows owner tools to anyone else', async () => {
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true)] });
		await render(BadgesDashboard);
		await expect.element(page.getByRole('button', { name: /Sanctioned/ })).toBeInTheDocument();
		await expect.element(page.getByText('Owner tools')).not.toBeInTheDocument();
	});

	it('one badge at a time: clicking another wears it instead, clicking the worn one shows none', async () => {
		wearResponse = () => json({ worn: true });
		mockApi({
			signInReady: true,
			user: OWNER,
			badges: [badge(true, 'owner', 'Owner'), badge(false, 'founder', 'Founder'), badge(false, 'suvy', 'Suvy')]
		});
		await render(BadgesDashboard);
		const owner = page.getByRole('button', { name: /^Owner/ });
		const founder = page.getByRole('button', { name: /Founder/ });
		const suvy = page.getByRole('button', { name: /Suvy/ });
		await expect.element(owner).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByText(/One shows at a time/)).toBeInTheDocument();
		await expect.element(page.getByAltText('FlossChat Owner')).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: /Get it from/ })).not.toBeInTheDocument();

		await founder.click();
		await expect.element(founder).toHaveAttribute('aria-pressed', 'true');
		await expect.element(owner).toHaveAttribute('aria-pressed', 'false');
		await expect.element(suvy).toHaveAttribute('aria-pressed', 'false');
		await expect.element(page.getByAltText('FlossChat Founder')).toBeInTheDocument();
		await expect.element(page.getByAltText('FlossChat Owner')).not.toBeInTheDocument();

		await expect.element(page.getByText('✓ Saved')).toBeInTheDocument();
		await founder.click();
		await expect.element(founder).toHaveAttribute('aria-pressed', 'false');
		await expect.element(page.getByAltText('FlossChat Founder')).not.toBeInTheDocument();
		expect(posts).toEqual([{ badgeId: 'founder', worn: true }, { badgeId: 'founder', worn: false }]);
	});

	it('if saving the swap fails, the badge worn before comes back', async () => {
		wearResponse = () => json({ error: 'nope' }, 503);
		mockApi({ signInReady: true, user: OWNER, badges: [badge(true, 'owner', 'Owner'), badge(false, 'suvy', 'Suvy')] });
		await render(BadgesDashboard);
		await page.getByRole('button', { name: /Suvy/ }).click();
		await expect.element(page.getByText('Could not save')).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /^Owner/ })).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByRole('button', { name: /Suvy/ })).toHaveAttribute('aria-pressed', 'false');
	});

	it('a Founder without a tier (refunded) can still wear Founder and is offered Sanctioned', async () => {
		mockApi({ signInReady: true, user: { id: '555', login: 'viewer', displayName: 'Viewer' }, badges: [badge(true, 'founder', 'Founder')] });
		await render(BadgesDashboard);
		await expect.element(page.getByRole('button', { name: /Founder/ })).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByRole('link', { name: /Sanctioned.*Get it from \$5/ })).toHaveAttribute('href', '/support');
	});
});
