import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PaintDraft } from '@/lib/paintPickerPage';
import BadgePaintCard from './BadgePaintCard.svelte';
import './badges.css';

const paint = (id: string, name: string, from: number, to: number) => ({
	id,
	name,
	func: 'LINEAR_GRADIENT',
	angle: 90,
	repeat: false,
	shadows: [],
	stops: [
		{ color: from, at: 0 },
		{ color: to, at: 1 }
	]
});
const WORN = paint('01M76WERH4C0CN7CY7M8SX2HFV', 'TwitchCon', 0x9146ffff, 0x00e5ffff);
const JILTV = { id: 'j1', name: 'Molten Gold', fallback: '#e7be6cff', shadows: [] };
const CHATTERINO_PLUS = { id: '3-8', type: 'linear' as const, angle: 90, stops: [[0, '#ff0000'], [1, '#0000ff']] as [number, string][], tiles: 1, shadows: [] };
const SOLRINO = { id: 'sunset', name: 'Sunset', angle: 0, colors: ['#ff9d5c', '#b06bff'], shadows: [] };

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let posts: unknown[];
let answer: () => Response;

beforeEach(() => {
	posts = [];
	answer = () => json({ paint: null });
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input) === '/api/badges/paint') {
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

function card(
	draft: PaintDraft = { source: 'auto' },
	props: Partial<{
		wornSevenTV: typeof WORN | null;
		sevenTVId: string | null;
		jiltv: typeof JILTV | null;
		solrino: typeof SOLRINO | null;
		bttv: { id: string; color: string } | null;
		chatterinoPlus: typeof CHATTERINO_PLUS | null;
		onSignedOut: () => void;
	}> = {}
) {
	return render(BadgePaintCard, {
		draft,
		displayName: 'Gxufy',
		wornSevenTV: props.wornSevenTV === undefined ? WORN : props.wornSevenTV,
		sevenTVId: props.sevenTVId ?? null,
		jiltv: props.jiltv ?? null,
		solrino: props.solrino ?? null,
		bttv: props.bttv ?? null,
		chatterinoPlus: props.chatterinoPlus ?? null,
		onSignedOut: props.onSignedOut ?? (() => {})
	});
}

describe('Paint (FlossChat only)', () => {
	it('starts on Auto with the notice, and saves a source with one click', async () => {
		await card();
		await expect.element(page.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByText('Only on FlossChat')).toBeVisible();
		expect([...document.querySelectorAll('.fc-paint-source')].map((button) => button.textContent?.trim())).toEqual([
			'Auto', '7TV', 'JilTV', 'BTTV', 'Solrino', 'Chatterino+', 'None'
		]);
		await page.getByRole('button', { name: 'None' }).click();
		await expect.element(page.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'true');
		await vi.waitFor(() => expect(posts).toEqual([{ source: 'none' }]), { timeout: 3000 });
		await expect.element(page.getByText('✓ Saved')).toBeVisible();
	});

	it('7TV shows the 7TV paint they wear on their name, with no list to pick from, and links to their 7TV cosmetics', async () => {
		const screen = await card({ source: '7tv' }, { sevenTVId: '01GHZ2PCJR00071M75Z649W9ES' });
		const current = screen.container.querySelector<HTMLElement>('.fc-paint-current')!;
		expect(current.querySelector('.fc-paint-label')?.textContent).toBe('TwitchCon');
		expect(current.querySelector<HTMLElement>('.fc-paint-name')!.style.backgroundImage).toContain('rgb(145, 70, 255)');
		expect(screen.container.querySelectorAll('.fc-paint-current')).toHaveLength(1);
		await expect
			.element(page.getByRole('link', { name: /Change it on 7TV/ }))
			.toHaveAttribute('href', 'https://7tv.app/users/01GHZ2PCJR00071M75Z649W9ES/cosmetics');
	});

	it('7TV without a worn 7TV paint says the JilTV one shows instead', async () => {
		const screen = await card({ source: '7tv' }, { wornSevenTV: null });
		await expect.element(page.getByText(/You’re not wearing a 7TV paint/)).toBeVisible();
		expect(screen.container.querySelector('.fc-paint-current')).toBeNull();
		await expect.element(page.getByRole('link', { name: /Change it on 7TV/ })).toHaveAttribute('href', 'https://7tv.app');
	});

	it('clicking through sources quickly saves only the last one', async () => {
		await card();
		/* Both clicks land in the same moment, so the save delay cannot run out
		   between them however slow the machine is. */
		(page.getByRole('button', { name: '7TV' }).element() as HTMLElement).click();
		(page.getByRole('button', { name: 'JilTV' }).element() as HTMLElement).click();
		await expect.element(page.getByRole('button', { name: 'JilTV' })).toHaveAttribute('aria-pressed', 'true');
		await vi.waitFor(() => expect(posts).toEqual([{ source: 'jiltv' }]), { timeout: 3000 });
	});

	it('JilTV shows the JilTV paint they wear, or says it falls back to 7TV', async () => {
		await card({ source: 'jiltv' }, { jiltv: JILTV });
		await expect.element(page.getByText('Molten Gold')).toBeVisible();
		await expect.element(page.getByRole('link', { name: /Change it on JilTV/ })).toHaveAttribute('href', 'https://jiltv.app/cosmetics');
	});

	it('BTTV shows the effect they wear, saves, and says what shows when they wear none', async () => {
		const screen = await card({ source: 'auto' }, { bttv: { id: 'supernova', color: '#1e90ff' } });
		await page.getByRole('button', { name: 'BTTV' }).click();
		await expect.element(page.getByText('Supernova', { exact: true })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: /Change it on BTTV/ }))
			.toHaveAttribute('href', 'https://betterttv.com/dashboard/account/appearance');
		await vi.waitFor(() => expect(posts).toEqual([{ source: 'bttv' }]), { timeout: 3000 });
		await screen.unmount();

		await card({ source: 'bttv' }, { wornSevenTV: null, jiltv: JILTV });
		await expect.element(page.getByText(/not wearing a BTTV paint, so your JilTV paint shows instead/)).toBeVisible();
	});

	it('Solrino shows the Solrino paint they wear, saves, and says what shows when they wear none', async () => {
		const screen = await card({ source: 'auto' }, { solrino: SOLRINO });
		await page.getByRole('button', { name: 'Solrino' }).click();
		await expect.element(page.getByText('Sunset')).toBeVisible();
		expect(screen.container.querySelector<HTMLElement>('.fc-paint-name')!.style.backgroundImage).toContain('rgb(255, 157, 92)');
		await expect
			.element(page.getByRole('link', { name: /Change it on Solrino/ }))
			.toHaveAttribute('href', 'https://solrino.solrino-badge-server.workers.dev/badges');
		await vi.waitFor(() => expect(posts).toEqual([{ source: 'solrino' }]), { timeout: 3000 });
		await screen.unmount();

		await card({ source: 'solrino' }, { wornSevenTV: null, jiltv: JILTV });
		await expect.element(page.getByText('You’re not wearing a Solrino paint, so your JilTV paint shows instead.')).toBeVisible();
	});

	it('shows why a save was refused, and sends an expired sign-in back', async () => {
		answer = () => json({ error: 'Pick 7TV, JilTV, none or auto.' }, 400);
		await card({ source: '7tv' });
		await page.getByRole('button', { name: 'None' }).click();
		await expect.element(page.getByText('Pick 7TV, JilTV, none or auto.')).toBeVisible();

		answer = () => json({ error: 'Sign in again.' }, 401);
		const signedOut = vi.fn();
		await card({ source: 'auto' }, { onSignedOut: signedOut });
		await page.getByRole('button', { name: 'JilTV' }).last().click();
		await vi.waitFor(() => expect(signedOut).toHaveBeenCalled(), { timeout: 3000 });
	});
});
