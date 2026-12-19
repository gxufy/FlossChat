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

	it('draws emotes at the full line height at a custom size, as Medium does', async () => {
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

	it('draws each word once: the copy under it only carries the shadow and outline', async () => {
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
		expect(copy.color).toBe('rgba(0, 0, 0, 0)');
		expect(copy.textShadow).not.toBe('none');
		expect(copy.webkitTextStrokeColor).toBe('rgb(0, 0, 0)');
		expect(getComputedStyle(glyph.querySelector('.gx-reference-glyph-foreground')!).color).toBe('rgb(255, 255, 255)');
	});
});
