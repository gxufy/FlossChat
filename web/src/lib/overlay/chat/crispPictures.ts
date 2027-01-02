/*
 * Badges and emotes come a little larger than chat draws them. To shrink one, a
 * Chromium browser first halves it and then stretches the half back up to size,
 * which blurs badge art beside sharp text. Its plain filter keeps the edges, and
 * up to half size it is just as true to the picture; past that it skips detail
 * and looks jagged, so smaller ones keep the usual filter.
 *
 * Decided from sizes already known, never by measuring the page: a busy chat
 * loads many pictures, and each measurement would lay it out again.
 */
export type PictureSizes = { badgePx: number; emotePx: number };

/** Half size, and a hair more: medium chat shows 72 px badges at 35. */
const MAX_SHRINK = 2.06;

/** Vector art is drawn at the size it is shown, so nothing is shrunk. */
const DRAWN_TO_SIZE = /^data:image\/svg|\.svg(\?|$)/i;

/** The value means "plain filter" only in Chromium; elsewhere it means no filter at all. */
const canSharpen = () => /Chrom(e|ium)\//.test(navigator.userAgent);

/** The generator shows the chat scaled down inside a frame. */
function frameScale(): number {
	try {
		const frame = window.frameElement as HTMLElement | null;
		return frame?.offsetWidth ? frame.getBoundingClientRect().width / frame.offsetWidth : 1;
	} catch {
		return 1;
	}
}

export function shrinksCrisply(pictureHeight: number, drawnHeight: number): boolean {
	const shrink = pictureHeight / drawnHeight;
	return shrink > 1 && shrink <= MAX_SHRINK;
}

/** Svelte action for the chat container. */
export function crispPictures(node: HTMLElement, sizes: PictureSizes) {
	if (!canSharpen()) return {};
	let scale = 0;

	function sharpen(picture: HTMLImageElement) {
		const size = picture.classList.contains('ck-badge-img')
			? sizes.badgePx
			: picture.classList.contains('ck-emote')
				? sizes.emotePx
				: 0;
		if (!size || !picture.naturalHeight || DRAWN_TO_SIZE.test(picture.src)) return;
		scale ||= frameScale() * (window.devicePixelRatio || 1);
		const crisp = shrinksCrisply(picture.naturalHeight, size * scale);
		picture.style.imageRendering = crisp ? '-webkit-optimize-contrast' : '';
	}

	/* `load` does not bubble, but it can be caught on its way down. */
	const onLoad = (event: Event) => {
		if (event.target instanceof HTMLImageElement) sharpen(event.target);
	};
	const again = () => {
		scale = 0;
		for (const picture of node.querySelectorAll('img')) sharpen(picture);
	};

	node.addEventListener('load', onLoad, true);
	window.addEventListener('resize', again);
	return {
		update(next: PictureSizes) {
			if (next.badgePx === sizes.badgePx && next.emotePx === sizes.emotePx) return;
			sizes = next;
			again();
		},
		destroy() {
			node.removeEventListener('load', onLoad, true);
			window.removeEventListener('resize', again);
		}
	};
}
