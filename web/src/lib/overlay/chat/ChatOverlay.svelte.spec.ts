/*
 * The chat overlay's DOM, frozen: the whole overlay corpus (every sample
 * message plus edge cases under each snapshot configuration, and every Twitch
 * event including the Hype Train). The snapshots are what the React overlay
 * drew (this one was checked against it in the same browser, row for row,
 * before it was retired). A change here is a visible change to every stream:
 * update them only for a change that is meant.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ParsedMessage } from '@/lib/kick';
import type { MultichatConfig } from '@/lib/multichatConfig';
import type { SourceTagMode } from '@/lib/renderCore';
import { POGLY_CHAT_CONFIG, poglyChatMessages } from '@/features/poglyPreview';
import { chatPreviewConfig, chatPreviewRows } from '@/lib/chatPreviewRows';
import { NO_COSMETICS } from '@/lib/multichatMessageModel';
import { settledText } from '../../testing/domSnapshot.ts';
import ChatOverlay from './ChatOverlay.svelte';
import {
	CONFIGS,
	EVENT_CONFIGS,
	parsedEvents,
	parsedFor
} from '../../../../../app/tests/fixtures/overlayCorpus.ts';

afterEach(() => {
	document.querySelectorAll('#chat_container').forEach((node) => node.remove());
	vi.restoreAllMocks();
});

async function draw(
	name: string,
	config: MultichatConfig,
	messages: ParsedMessage[],
	sourceTagOverride?: SourceTagMode
) {
	/* The Hype Train card takes its animations' phase from the clock: a fixed one. */
	vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-22T12:00:00.000Z'));
	const svelte = await render(ChatOverlay, {
		config,
		messages,
		fadingIds: new Set<string>(),
		loaderPhase: 'hidden',
		sourceTagExplicit: true,
		sourceTagOverride
	});
	const chat = svelte.container.querySelector('#chat_container') as HTMLElement;
	expect(chat.querySelectorAll('.gx-message-row')).toHaveLength(messages.length);
	await expect(await settledText(chat)).toMatchFileSnapshot(`./__snapshots__/overlay/${name}.txt`);
	return messages.length;
}

describe('the chat overlay', () => {
	for (const [name, query] of Object.entries(CONFIGS)) {
		it(name, async () => {
			const { config, parsed } = parsedFor({ ...query, animation: 'none' });
			expect(await draw(name, config, parsed)).toBeGreaterThanOrEqual(20);
		});
	}

	for (const [name, query] of Object.entries(EVENT_CONFIGS)) {
		it(name, async () => {
			const { config, parsed } = await parsedEvents(query);
			expect(await draw(name, config, parsed)).toBeGreaterThanOrEqual(19);
		});
	}

	/* The generator's preview frame forces the chosen source mark. */
	for (const [name, query] of Object.entries(CONFIGS)) {
		it(`${name}, source mark forced to icon`, async () => {
			const { config, parsed } = parsedFor({ ...query, animation: 'none' });
			expect(await draw(`${name}-icon`, config, parsed, 'icon')).toBeGreaterThanOrEqual(20);
		});
	}

	/* The fixed sample rows of the Pogly preview page, source mark forced to icon. */
	it('the Pogly chat preview', async () => {
		expect(await draw('pogly', POGLY_CHAT_CONFIG, poglyChatMessages(), 'icon')).toBe(4);
	});
});

describe('the edges of a row', () => {
	it('clips sideways only at the chat edge, with the content where it was', async () => {
		const config = chatPreviewConfig('twitch=a&animation=none&sourceTag=none&stroke=thicker')!;
		const messages = chatPreviewRows(config, [{
			platform: 'twitch', id: 'j', senderId: '1', username: 'Jasper', color: '#ff8800',
			badges: [
				{ type: 'pikachu', url: 'https://static-cdn.jtvnw.net/badges/v1/b9dd6905-474f-45d1-a4ff-8ba138208afc/3' },
				{ type: 'community:ffz:x', url: 'https://cdn.frankerfacez.com/badge/2/4/solid' }
			],
			text: 'Just joined', emotes: [], timestamp: 1, kind: 'chat'
		}], NO_COSMETICS);
		const screen = await render(ChatOverlay, {
			config, messages, fadingIds: new Set<string>(), loaderPhase: 'hidden', sourceTagExplicit: true
		});
		const chat = screen.container.querySelector('#chat_container') as HTMLElement;
		const row = chat.querySelector('.gx-message-row') as HTMLElement;
		const inner = chat.querySelector('.gx-message-row-inner') as HTMLElement;
		const left = (element: Element) => element.getBoundingClientRect().left;
		/* The hook of the J and its outline may reach into the chat's padding. */
		expect(left(inner)).toBeCloseTo(left(chat), 1);
		/* Still clipped, so the row can close when it fades or is deleted. */
		expect(getComputedStyle(inner).overflow).toBe('hidden');
		expect(left(chat.querySelector('.ck-bw')!)).toBeCloseTo(left(row), 1);
		expect(left(row) - left(chat)).toBeCloseTo(12, 1);
		/* Twitch's own art square, as Twitch draws it; other badges as before. */
		const [twitch, ffz] = chat.querySelectorAll<HTMLImageElement>('img.ck-badge-img');
		expect(getComputedStyle(twitch!).borderTopLeftRadius).toBe('0px');
		expect(getComputedStyle(ffz!).borderTopLeftRadius).toBe('10%');
	});

	it('carries a long badge row on to the next line instead of cutting it off', async () => {
		const art = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
		const measure = async (query: string, count: number) => {
			const config = chatPreviewConfig(`twitch=a&animation=none&sourceTag=none${query}`)!;
			const messages = chatPreviewRows(config, [{
				platform: 'twitch', id: 'b', senderId: '1', username: 'Jo', color: '#ff8800',
				badges: Array.from({ length: count }, (_, i) => ({ type: `community:ffz:${i}`, url: `${art}#${i}` })),
				text: 'yes', emotes: [], timestamp: 1, kind: 'chat'
			}], NO_COSMETICS);
			const screen = await render(ChatOverlay, {
				config, messages, fadingIds: new Set<string>(), loaderPhase: 'hidden', sourceTagExplicit: true
			});
			screen.container.style.cssText = 'position: relative; width: 440px; height: 400px;';
			const row = screen.container.querySelector('.gx-message-row')!.getBoundingClientRect();
			const box = (element: Element) => {
				const { left, right, top, bottom } = element.getBoundingClientRect();
				return { left: left - row.left, right: right - row.left, middle: (top + bottom) / 2 };
			};
			const badges = [...screen.container.querySelectorAll('.ck-bw > img')].map(box);
			const name = box(screen.container.querySelector('.ck-name')!);
			screen.unmount();
			expect(badges).toHaveLength(count);
			return { badges, name, width: row.width, lines: new Set(badges.map((badge) => Math.round(badge.middle))).size };
		};

		for (const query of ['&textSize=small', '', '&textSize=large', '&textSizePx=38']) {
			const long = await measure(query, 16);
			expect(long.lines, query).toBeGreaterThan(1);
			expect(Math.max(...long.badges.map((badge) => badge.right)), query).toBeLessThanOrEqual(long.width);
			/* The name follows the last badge on its line. */
			expect(long.name.left, query).toBeGreaterThan(long.badges.at(-1)!.right);
			expect(Math.abs(long.name.middle - long.badges.at(-1)!.middle), query).toBeLessThan(12);
		}

		/* A row that fits: one line, each size's own gaps, and the space before the name. */
		for (const [query, lefts, name] of [
			['&textSize=small', [0, 29, 58], 87],
			['', [0, 41, 82], 123],
			['&textSize=large', [0, 45, 90], 138]
		] as const) {
			const short = await measure(query, 3);
			expect(short.lines, query).toBe(1);
			expect(short.badges.map((badge) => Math.round(badge.left)), query).toEqual(lefts);
			expect(Math.round(short.name.left), query).toBe(name);
		}
	});

	it('draws emotes at a custom size as Medium does, as tall as the line', async () => {
		const emoteHeight = async (query: string) => {
			const config = chatPreviewConfig(`twitch=a&animation=none&sourceTag=none${query}`)!;
			const messages = chatPreviewRows(config, [{
				platform: 'twitch', id: 'e', senderId: '1', username: 'Jasper', color: '#ff8800',
				badges: [], text: 'hi Kappa', timestamp: 1, kind: 'chat',
				emotes: [{ begin: 3, end: 8, text: 'Kappa', url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0' }]
			}], NO_COSMETICS);
			const screen = await render(ChatOverlay, {
				config, messages, fadingIds: new Set<string>(), loaderPhase: 'hidden', sourceTagExplicit: true
			});
			const emote = screen.container.querySelector('.ck-body img') as HTMLImageElement;
			const height = getComputedStyle(emote).maxHeight;
			screen.unmount();
			return height;
		};
		expect(await emoteHeight('')).toBe('57.8px');
		expect(await emoteHeight('&textSizePx=38')).toBe('64.6px');
		expect(await emoteHeight('&textSize=small&textSizePx=34')).toBe('57.8px');
	});

	it('draws each word full: the copy under it has the same colour, and carries the shadow and outline', async () => {
		const config = chatPreviewConfig('twitch=a&animation=none&sourceTag=none&stroke=thin')!;
		const messages = chatPreviewRows(config, [{
			platform: 'twitch', id: 'w', senderId: '1', username: 'Jasper', color: '#ff8800',
			badges: [], text: 'Just joined', emotes: [], timestamp: 1, kind: 'chat'
		}], NO_COSMETICS);
		const screen = await render(ChatOverlay, {
			config, messages, fadingIds: new Set<string>(), loaderPhase: 'hidden', sourceTagExplicit: true
		});
		const glyph = screen.container.querySelector('.ck-body .gx-reference-glyph') as HTMLElement;
		const copy = getComputedStyle(glyph, '::before');
		expect(copy.color).toBe('rgb(255, 255, 255)');
		expect(copy.textShadow).not.toBe('none');
		expect(copy.webkitTextStrokeColor).toBe('rgb(0, 0, 0)');
		expect(getComputedStyle(glyph.querySelector('.gx-reference-glyph-foreground')!).color).toBe('rgb(255, 255, 255)');
	});

	it.each([
		[5, '5 of 5 gifted to fan0, fan1, fan2, fan3, fan4'],
		[100, '100 of 100 gifted to fan0, fan1, fan2, fan3, fan4 and 95 more']
	])('a gift of %i subs names at most five people', async (count, text) => {
		const { config, parsed } = await parsedEvents(EVENT_CONFIGS['events-default']);
		const gift = parsed.find((message) => message.twitchGift)!;
		const recipients = Array.from({ length: count }, (_, index) => ({ userId: String(index), username: `fan${index}`, displayName: `fan${index}` }));
		const messages = [{ ...gift, twitchGift: { ...gift.twitchGift!, type: 'community' as const, count, recipients } }];
		const { container } = await render(ChatOverlay, { config, messages, fadingIds: new Set<string>(), loaderPhase: 'hidden' });
		expect(container.querySelector('.gx-gift-recipients')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(text);
	});
});
