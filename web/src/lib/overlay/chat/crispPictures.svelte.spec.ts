import { describe, expect, it } from 'vitest';
import { crispPictures, shrinksCrisply } from './crispPictures.ts';

/** A picture of this height, in the chat container. */
async function picture(chat: HTMLElement, className: string, height: number) {
	const canvas = Object.assign(document.createElement('canvas'), { width: height, height });
	canvas.getContext('2d')!.fillRect(0, 0, height, height);
	const img = Object.assign(new Image(), { className, src: canvas.toDataURL() });
	chat.append(img);
	await img.decode();
	await new Promise((resolve) => setTimeout(resolve));
	return img;
}

describe('crisp badges and emotes', () => {
	it('only while a picture shrinks, and to no less than half its size', () => {
		expect(shrinksCrisply(72, 39)).toBe(true);
		expect(shrinksCrisply(64, 47)).toBe(true);
		expect(shrinksCrisply(72, 36)).toBe(true);
		expect(shrinksCrisply(72, 35)).toBe(true);
		expect(shrinksCrisply(72, 72)).toBe(false);
		expect(shrinksCrisply(32, 47)).toBe(false);
		expect(shrinksCrisply(72, 25)).toBe(false);
	});

	it('sharpens each one as it loads, again when the chat size changes, and nothing else', async () => {
		const chat = document.body.appendChild(document.createElement('div'));
		const action = crispPictures(chat, { badgePx: 72, emotePx: 72 });
		action.update?.({ badgePx: 39 / devicePixelRatio, emotePx: 47 / devicePixelRatio });
		/* The test page itself may be shown scaled down in a frame. */
		const scale = window.frameElement
			? window.frameElement.getBoundingClientRect().width / (window.frameElement as HTMLElement).offsetWidth
			: 1;
		action.update?.({ badgePx: 39 / devicePixelRatio / scale, emotePx: 47 / devicePixelRatio / scale });
		const badge = await picture(chat, 'ck-badge-img', 72);
		const emote = await picture(chat, 'ck-emote', 64);
		const large = await picture(chat, 'ck-badge-img', 300);
		const other = await picture(chat, 'avatar', 72);
		expect(badge.style.imageRendering).toBe('-webkit-optimize-contrast');
		expect(emote.style.imageRendering).toBe('-webkit-optimize-contrast');
		expect(large.style.imageRendering).toBe('');
		expect(other.style.imageRendering).toBe('');

		action.update?.({ badgePx: 20 / devicePixelRatio / scale, emotePx: 47 / devicePixelRatio / scale });
		expect(badge.style.imageRendering).toBe('');
		expect(emote.style.imageRendering).toBe('-webkit-optimize-contrast');
		action.destroy?.();
		chat.remove();
	});
});
