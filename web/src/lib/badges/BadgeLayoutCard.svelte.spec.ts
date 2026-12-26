import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import type { BadgeLayoutDraft } from '@/lib/badgeLayoutPage';
import BadgeLayoutCard from './BadgeLayoutCard.svelte';
import './badges.css';

/* A chatter with a Twitch badge, a 7TV badge, two community badges and a
   FlossChat badge (all pictures are the site's own files). */
const identity = {
	identity: { userId: '42', login: 'viewer', displayName: 'Viewer', chatColor: '#ff7a00' },
	providers: {
		Twitch: {
			status: 'loaded',
			resources: {
				ownedBadges: [{ type: 'premium', version: '1', url: '/badges/previews/badge_m3.webp', title: 'Prime Gaming' }]
			}
		},
		'7TV': {
			status: 'loaded',
			resources: { badge: { id: 'sub', image: '/badges/previews/badge_m6.webp' } }
		}
	},
	communityBadges: [
		{ type: 'community:chatterino:top-donator', url: '/badges/previews/badge_m12.webp', title: 'Chatterino Top donator' },
		{ type: 'community:moltorino:supporter', url: '/badges/previews/badge_m24.webp', title: 'Moltorino Supporter' }
	]
} as unknown as PreviewIdentityResponse;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let posts: unknown[];
let answer: () => Response;

beforeEach(() => {
	posts = [];
	answer = () => json({ layout: null });
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input) === '/api/badges/layout') {
				posts.push(JSON.parse(String(init?.body)));
				return answer();
			}
			return json({}, 404);
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function card(initial: BadgeLayoutDraft = { order: [], hidden: [] }, onSignedOut = () => {}) {
	return render(BadgeLayoutCard, {
		identity,
		wearing: { id: 'woo', title: 'WOO', url: '/badges/gxufy/woo/2x.webp' },
		draft: initial,
		onSignedOut
	});
}

/* Their own badges only: the services they lack are locked chips below. */
const chipLabels = (root: HTMLElement) =>
	[...root.querySelectorAll('.fc-layout-chip:not(.is-locked) .fc-layout-label')].map((node) => node.textContent);

describe('Badge order & visibility', () => {
	it('shows one chip per kind in FlossChat’s default order, with the notice', async () => {
		const screen = await card();
		await expect.element(page.getByText('Only on FlossChat')).toBeVisible();
		expect(chipLabels(screen.container)).toEqual([
			'Twitch role', 'Twitch sub', 'Twitch badge', 'FlossChat', 'Chatterino', 'Moltorino', '7TV'
		]);
		await expect.element(page.getByText('Only on FlossChat')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Reset to default' })).toBeDisabled();
	});

	it('hides a badge with a tap and saves it', async () => {
		const screen = await card();
		await page.getByRole('button', { name: /^7TV: shown/ }).click();
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')?.textContent).toContain('7TV');
		await expect.element(page.getByRole('button', { name: /^7TV: hidden/ })).toHaveAttribute('aria-pressed', 'false');
		await vi.waitFor(() => expect(posts).toHaveLength(1), { timeout: 3000 });
		expect(posts[0]).toEqual({
			order: ['ta', 'ts', 'tv', 'fc', 'c', 'm', '7'],
			hidden: ['7']
		});
		await expect.element(page.getByText('✓ Saved')).toBeVisible();
	});

	it('moves a badge with the arrow keys and Home', async () => {
		const screen = await card();
		const chip = page.getByRole('button', { name: /^7TV: shown/ });
		(chip.element() as HTMLElement).focus();
		await userEvent.keyboard('{Home}');
		expect(chipLabels(screen.container)[0]).toBe('7TV');
		await vi.waitFor(() => expect(document.activeElement?.textContent).toContain('7TV'));
		await userEvent.keyboard('{ArrowRight}');
		expect(chipLabels(screen.container).slice(0, 2)).toEqual(['Twitch role', '7TV']);
		await vi.waitFor(() => expect(posts).toHaveLength(1), { timeout: 3000 });
		expect(posts[0]).toEqual({ order: ['ta', '7', 'ts', 'tv', 'fc', 'c', 'm'], hidden: [] });
	});

	it('shows a bChat badge hidden until it is tapped, and saves it hidden when other badges move', async () => {
		const withBChat = {
			...identity,
			communityBadges: [...identity.communityBadges!, { type: 'community:bchat:supporters', url: '/badges/previews/badge_m48.webp', title: 'bChat Supporters' }]
		} as PreviewIdentityResponse;
		const screen = await render(BadgeLayoutCard, { identity: withBChat, wearing: null, draft: { order: [], hidden: [] }, onSignedOut: () => {} });
		await expect.element(page.getByRole('button', { name: /^bChat: hidden/ })).toBeInTheDocument();
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')?.textContent).toContain('bChat');
		expect(screen.container.textContent).not.toMatch(/bChat.*(off|turn on|hidden by default)/i);
		await expect.element(page.getByRole('button', { name: 'Reset to default' })).toBeDisabled();
		/* Moving another badge saves bChat's place, still hidden. */
		(page.getByRole('button', { name: /^7TV: shown/ }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Home}');
		await vi.waitFor(() => expect(posts).toHaveLength(1), { timeout: 3000 });
		expect(posts[0]).toMatchObject({ hidden: ['bc'] });
		expect((posts[0] as BadgeLayoutDraft).order).toContain('bc');
		/* A tap shows it. */
		await page.getByRole('button', { name: /^bChat: hidden/ }).click();
		await expect.element(page.getByRole('button', { name: /^bChat: shown/ })).toBeInTheDocument();
		await vi.waitFor(() => expect(posts).toHaveLength(2), { timeout: 3000 });
		expect(posts[1]).toMatchObject({ hidden: [] });
		expect((posts[1] as BadgeLayoutDraft).order[0]).toBe('7');
		expect((posts[1] as BadgeLayoutDraft).order).toContain('bc');
	});

	it('starts from what was saved, and Reset sends the default back', async () => {
		const screen = await card({ order: ['m', 'c'], hidden: ['fc'] });
		expect(chipLabels(screen.container).slice(0, 2)).toEqual(['Moltorino', 'Chatterino']);
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')?.textContent).toContain('FlossChat');
		await page.getByRole('button', { name: 'Reset to default' }).click();
		expect(chipLabels(screen.container)[0]).toBe('Twitch role');
		await vi.waitFor(() => expect(posts).toEqual([{ reset: true }]), { timeout: 3000 });
	});

	it('a drag reorders without hiding', async () => {
		const screen = await card();
		const chips = () => [...screen.container.querySelectorAll<HTMLElement>('.fc-layout-chip')];
		const from = chips().find((node) => node.textContent?.includes('7TV'))!;
		const to = chips()[0];
		const a = from.getBoundingClientRect();
		const b = to.getBoundingClientRect();
		from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: a.x + 10, clientY: a.y + 10 }));
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: a.x + 30, clientY: a.y + 10 }));
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: b.x + 8, clientY: b.y + b.height / 2 }));
		window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, clientX: b.x + 8, clientY: b.y + b.height / 2 }));
		await vi.waitFor(() => expect(chipLabels(screen.container)[0]).toBe('7TV'));
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')).toBeNull();
	});

	it('while dragging, the chip follows the pointer and the order saves once, on drop', async () => {
		const screen = await card();
		const item = (label: string) =>
			[...screen.container.querySelectorAll<HTMLElement>('.fc-layout-list > li')].find((node) =>
				node.textContent?.includes(label)
			)!;
		const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
		const seven = item('7TV').querySelector<HTMLElement>('.fc-layout-chip')!;
		const a = seven.getBoundingClientRect();
		const b = item('Twitch sub').getBoundingClientRect();
		const grab = { clientX: a.x + 12, clientY: a.y + 12 };
		seven.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, ...grab }));
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: grab.clientX + 9, clientY: grab.clientY + 5 }));
		await nextFrame();
		/* Lifted and drawn 9px right, 5px down from its place. */
		expect(item('7TV').classList.contains('is-lifted')).toBe(true);
		expect(item('7TV').style.transform).toBe('translate3d(9px, 5px, 0px)');
		expect(seven.classList.contains('is-dragging')).toBe(true);

		/* Over the second place: it takes it, still drawn under the pointer. */
		const over = { clientX: b.x + 12, clientY: b.y + 12 };
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, ...over }));
		await nextFrame();
		await nextFrame();
		expect(chipLabels(screen.container).slice(0, 3)).toEqual(['Twitch role', '7TV', 'Twitch sub']);
		const placed = item('7TV');
		const box = placed.getBoundingClientRect();
		expect(Math.abs(box.x + 12 - over.clientX)).toBeLessThan(2);
		expect(Math.abs(box.y + 12 - over.clientY)).toBeLessThan(2);

		await new Promise((resolve) => setTimeout(resolve, 900));
		expect(posts).toHaveLength(0);
		window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, ...over }));
		await vi.waitFor(() => expect(posts).toHaveLength(1), { timeout: 3000 });
		expect(posts[0]).toEqual({ order: ['ta', '7', 'ts', 'tv', 'fc', 'c', 'm'], hidden: [] });
		expect(item('7TV').classList.contains('is-lifted')).toBe(false);
		expect(item('7TV').style.transform).toBe('');
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')).toBeNull();
	});

	it('Escape during a drag puts the order back and saves nothing', async () => {
		const screen = await card();
		const chips = () => [...screen.container.querySelectorAll<HTMLElement>('.fc-layout-chip')];
		const from = chips().find((node) => node.textContent?.includes('7TV'))!;
		const a = from.getBoundingClientRect();
		const b = chips()[0].getBoundingClientRect();
		from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 4, clientX: a.x + 10, clientY: a.y + 10 }));
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, clientX: a.x + 30, clientY: a.y + 10 }));
		window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, clientX: b.x + 10, clientY: b.y + 10 }));
		await vi.waitFor(() => expect(chipLabels(screen.container)[0]).toBe('7TV'));
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await vi.waitFor(() => expect(chipLabels(screen.container).at(-1)).toBe('7TV'));
		window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4, clientX: b.x + 10, clientY: b.y + 10 }));
		await new Promise((resolve) => setTimeout(resolve, 900));
		expect(posts).toHaveLength(0);
		expect(screen.container.querySelector('.fc-layout-chip.is-hidden')).toBeNull();
	});

	it('on a touch screen a drag starts on the handle; elsewhere the page scrolls', async () => {
		const screen = await card();
		const chips = () => [...screen.container.querySelectorAll<HTMLElement>('.fc-layout-chip')];
		const touchDrag = async (target: HTMLElement, pointerId: number, end: 'pointerup' | 'pointercancel') => {
			/* Measured on the chip: with a mouse the handle is hidden. */
			const a = target.closest('.fc-layout-chip')!.getBoundingClientRect();
			const b = chips()[0].getBoundingClientRect();
			const touch = { pointerId, pointerType: 'touch' };
			target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: a.x + 4, clientY: a.y + 4, ...touch }));
			window.dispatchEvent(new PointerEvent('pointermove', { clientX: a.x + 30, clientY: a.y + 4, ...touch }));
			window.dispatchEvent(new PointerEvent('pointermove', { clientX: b.x + 10, clientY: b.y + 10, ...touch }));
			window.dispatchEvent(new PointerEvent(end, { clientX: b.x + 10, clientY: b.y + 10, ...touch }));
		};
		const seven = () => chips().find((node) => node.textContent?.includes('7TV'))!;
		/* The browser scrolls instead and cancels the pointer. */
		await touchDrag(seven().querySelector<HTMLElement>('.fc-layout-label')!, 5, 'pointercancel');
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(chipLabels(screen.container).at(-1)).toBe('7TV');
		await touchDrag(seven().querySelector<HTMLElement>('.fc-layout-grip')!, 6, 'pointerup');
		await vi.waitFor(() => expect(chipLabels(screen.container)[0]).toBe('7TV'));
		expect(getComputedStyle(seven().querySelector('.fc-layout-grip')!).touchAction).toBe('none');
		expect(getComputedStyle(seven()).touchAction).toBe('pan-y');
	});

	it('a sign-in that ran out sends the page back to sign-in', async () => {
		answer = () => json({ error: 'Sign in again.' }, 401);
		const signedOut = vi.fn();
		await card(undefined, signedOut);
		await page.getByRole('button', { name: /^Chatterino: shown/ }).click();
		await vi.waitFor(() => expect(signedOut).toHaveBeenCalled(), { timeout: 3000 });
	});
});
