import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { sourceTagPart } from '@/lib/renderCore';
import type { ChatElement, ChatPart } from '@/lib/render/elementTree';
import type { Platform } from '@/lib/types';
import PlatformMark from './PlatformMark.svelte';

const PLATFORMS: readonly Platform[] = ['kick', 'twitch', 'youtube', 'tiktok'];

/** The overlay's own source-tag icon for a platform: its <img> or <svg>. */
function overlayIcon(platform: Platform): ChatElement {
	const tag = sourceTagPart(platform, 'icon') as ChatElement;
	return tag.children![0] as ChatElement;
}

function children(element: ChatElement): ChatElement[] {
	return (element.children ?? []).filter((part: ChatPart): part is ChatElement => typeof part === 'object' && part !== null);
}

describe('PlatformMark', () => {
	it('draws the same art as the chat overlay’s platform icon', async () => {
		for (const platform of PLATFORMS) {
			const { container, unmount } = await render(PlatformMark, { platform });
			const mark = container.querySelector<HTMLElement>('.platform-mark')!;
			const icon = overlayIcon(platform);
			expect(mark.getAttribute('aria-hidden')).toBe('true');
			if (icon.tag === 'img') {
				expect(mark.querySelector('img')!.getAttribute('src')).toBe(icon.attrs!.src);
			} else {
				const drawn = [...mark.querySelectorAll('path')].map((path) => [path.getAttribute('fill'), path.getAttribute('d')]);
				const expected = children(icon).map((path) => [
					(path.attrs!.fill as string | undefined) ?? (icon.attrs!.fill as string),
					path.attrs!.d
				]);
				expect(drawn).toEqual(expected);
			}
			/* The overlay's optical size for that mark. */
			const scale = String(icon.attrs!.style && (icon.attrs!.style as Record<string, string>).transform).match(/scale\(([\d.]+)\)/)![1];
			expect(mark.style.getPropertyValue('--mark-scale')).toBe(scale);
			unmount();
		}
	});
});
