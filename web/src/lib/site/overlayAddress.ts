/* Whether an address is an overlay (or a frame of one), which OBS shows over the stream. */
const OVERLAY_PATHS = /^\/(counter|audience|overlay|pogly-preview|preview-frame)(\/|$)/;

export function isOverlayAddress(url: Pick<URL, 'pathname' | 'search'>): boolean {
	if (OVERLAY_PATHS.test(url.pathname)) return true;
	/* These two are pages of the site when bare, and overlays with channels. */
	return url.search !== '' && /^\/(multichat\/?)?$/.test(url.pathname);
}
