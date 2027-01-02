import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { FEATURED_STREAMERS } from '@/features/usedBy';
import UsedBy from './UsedBy.svelte';

vi.mock('@/lib/twitchProfileClient', () => ({ fetchTwitchProfile: async () => null }));

let answers: Response[];
let asked: number;
beforeEach(() => {
	vi.useFakeTimers();
	asked = 0;
	vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
		if (String(input) === '/api/kick/channel?channel=sneako') {
			return { ok: true, json: async () => ({ user: { profile_pic: 'https://files.kick.com/sneako.webp' } }) } as Response;
		}
		if (!String(input).endsWith('/api/twitch/featured-live')) return new Response('{}', { status: 404 });
		asked += 1;
		return answers.shift() ?? new Response('{}', { status: 502 });
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/* Answers at once: a real body takes time the fake clock doesn't count. */
const says = (...live: string[]) => ({ ok: true, json: async () => ({ live }) }) as Response;
const unsure = (...unknown: string[]) => ({ ok: true, json: async () => ({ live: [], unknown }) }) as Response;
const dots = () => [...document.querySelectorAll<HTMLElement>('.used-by-live')].map((dot) => dot.dataset.live);
const pill = (login: string) => document.querySelectorAll('.used-by-person')[FEATURED_STREAMERS.findIndex((streamer) => streamer.login === login)]!;
const hint = (login: string) => pill(login).querySelector('.used-by-tip')!.textContent!.trim();

describe('the featured row’s live dots', () => {
	it('show who is live and who is offline, and follow along every minute', async () => {
		answers = [says('silky', 'lacy'), says('kelo')];
		await render(UsedBy);
		expect(dots()).toEqual([]);
		expect(hint('silky')).toBe('Play a clip');

		await vi.advanceTimersByTimeAsync(300);
		expect(dots()).toEqual(FEATURED_STREAMERS.map(({ login }) => String(login === 'silky' || login === 'lacy')));
		expect(hint('silky')).toBe('Live now · Play a clip');
		expect(hint('kelo')).toBe('Offline · Play a clip');
		expect(hint('lacy')).toBe('Live now · Watch on Twitch');
		expect(pill('silky').getAttribute('aria-label')).toBe("Watch Silky's clip. Live now");
		expect(pill('marlon').getAttribute('aria-label')).toBe('Marlon uses FlossCounter: watch on Twitch. Offline');

		await vi.advanceTimersByTimeAsync(60_000);
		expect(hint('silky')).toMatch(/^Offline/);
		expect(hint('kelo')).toMatch(/^Live now/);
		expect(asked).toBe(2);

		/* No answer: no dots, rather than calling everyone offline. */
		await vi.advanceTimersByTimeAsync(60_000);
		expect(dots()).toEqual([]);
		expect(hint('kelo')).toBe('Play a clip');
	});

	it('a Kick streamer has their own picture and link, and no dot when Kick can’t be checked', async () => {
		answers = [says('sneako'), unsure('sneako')];
		/* The picture's address is made up: its failing to load is kept from the row. */
		const quiet = new AbortController();
		window.addEventListener('error', (event) => event.stopImmediatePropagation(), { capture: true, signal: quiet.signal });
		await render(UsedBy);
		await vi.advanceTimersByTimeAsync(300);
		expect(pill('sneako').getAttribute('href')).toBe('https://kick.com/sneako');
		expect(pill('sneako').getAttribute('aria-label')).toBe('SNEAKO uses FlossChat: watch on Kick. Live now');
		expect(pill('sneako').querySelector('.used-by-avatar-photo')?.getAttribute('src')).toBe('https://files.kick.com/sneako.webp');
		expect(pill('sneako').querySelector('svg.used-by-avatar-mark')).not.toBeNull();
		expect(hint('sneako')).toBe('Live now · Watch on Kick');

		await vi.advanceTimersByTimeAsync(60_000);
		expect(hint('sneako')).toBe('Watch on Kick');
		expect(pill('sneako').querySelector('.used-by-live')).toBeNull();
		expect(hint('kelo')).toBe('Offline · Play a clip');
		quiet.abort();
	});

	it('leave Twitch alone while the page is hidden', async () => {
		answers = [says('kelo'), says()];
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
		await render(UsedBy);
		await vi.advanceTimersByTimeAsync(300);
		hidden.mockReturnValue(true);
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(asked).toBe(1);
		hidden.mockReturnValue(false);
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(10);
		expect(asked).toBe(2);
		expect(dots()).not.toContain('true');
	});
});
