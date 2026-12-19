<script lang="ts">
	/*
	 * A platform's logo, drawn with the same art and sizing as the chat
	 * overlay's source tag (platformAssets.ts), for the site's dark pages. It
	 * fills its box; the caller sets the box size (font-size). Decorative: the
	 * caller gives the platform's name to assistive tech where it matters.
	 */
	import {
		KICK_MARK_PATHS,
		PROVIDER_ICON_OPTICS,
		TIKTOK_PLATFORM_ICON_SRC,
		TWITCH_PLATFORM_ICON_SRC,
		YOUTUBE_MARK_PATHS
	} from '@/lib/platformAssets';
	import type { Platform } from '@/lib/types';

	let { platform }: { platform: Platform } = $props();

	const scale = $derived(PROVIDER_ICON_OPTICS[platform].scale);
	const image = $derived(
		platform === 'twitch' ? TWITCH_PLATFORM_ICON_SRC : platform === 'tiktok' ? TIKTOK_PLATFORM_ICON_SRC : null
	);
	const paths = $derived(platform === 'kick' ? KICK_MARK_PATHS : platform === 'youtube' ? YOUTUBE_MARK_PATHS : []);
</script>

<span class="platform-mark" data-platform={platform} aria-hidden="true" style:--mark-scale={scale}>
	{#if image}
		<img src={image} alt="" decoding="async" draggable="false" />
	{:else}
		<svg viewBox="0 0 24 24" focusable="false">
			{#each paths as path, index (index)}<path fill={path.fill} d={path.d} />{/each}
		</svg>
	{/if}
</span>

<style>
	.platform-mark {
		display: inline-flex;
		flex: 0 0 auto;
		align-items: center;
		justify-content: center;
		width: 1em;
		height: 1em;
		line-height: 0;
	}
	.platform-mark > img,
	.platform-mark > svg {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		overflow: visible;
		scale: var(--mark-scale, 1);
	}
	/* TikTok's mark is a black note, which disappears on the site's dark
	   panels: show it light, as TikTok does on dark backgrounds (its cyan
	   and pink edges keep their colours). */
	.platform-mark[data-platform='tiktok'] > img {
		filter: invert(1) hue-rotate(180deg);
	}
</style>
