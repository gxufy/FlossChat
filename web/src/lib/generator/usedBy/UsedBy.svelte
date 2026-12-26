<script lang="ts">
	/*
	 * "Featured streamers" row under the channel boxes. Each pill has the streamer's current Twitch picture
	 * and name; clicking one opens the clip carousel over the page (rendered
	 * straight away inside the click, so its clip may start with sound). Those
	 * without a clip come last and open their Twitch channel instead. A dot on
	 * the picture says who is live on Twitch.
	 */
	import { flushSync } from 'svelte';
	import { fetchTwitchProfile } from '@/lib/twitchProfileClient';
	import {
		FEATURED_STREAMERS,
		fetchFeaturedLive,
		USED_BY_COUNTER_STREAMERS,
		USED_BY_STREAMERS,
		usedByChannelUrl
	} from '@/features/usedBy';
	import {
		CLOSE_ANIMATION_MS,
		USED_BY_CSS,
		USED_BY_HINT,
		USED_BY_LINK_HINT,
		USED_BY_PRODUCTS_LABEL
	} from '@/components/classic/usedBy';
	import Avatar from './Avatar.svelte';
	import Carousel from './Carousel.svelte';
	import { playIcon, type SoundPrefs } from './icons.ts';

	const LIVE_REFRESH_MS = 60_000;

	type CarouselState = { index: number; closing: boolean; returnTo: HTMLElement | null };

	let avatars = $state<Record<string, string>>({});
	let live = $state.raw<ReadonlySet<string> | null>(null);
	let carousel = $state.raw<CarouselState | null>(null);
	const sound: { current: SoundPrefs } = { current: { muted: false, volume: 1 } };

	/* Current profile pictures, looked up once the page has settled (the site
	   caches them for an hour). */
	$effect(() => {
		let cancelled = false;
		const timer = window.setTimeout(() => {
			for (const streamer of FEATURED_STREAMERS) {
				void fetchTwitchProfile(streamer.id).then((profile) => {
					const url = profile?.profileImageUrl;
					if (!cancelled && url && avatars[streamer.login] !== url) avatars[streamer.login] = url;
				});
			}
		}, 250);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	});

	/* Who is live, asked along with the pictures and then every minute while the
	   page is in view (the server keeps one answer for everybody). */
	$effect(() => {
		let cancelled = false;
		let timer = window.setTimeout(ask, 250);
		let askedAt = 0;
		async function ask() {
			window.clearTimeout(timer);
			askedAt = Date.now();
			const answer = await fetchFeaturedLive();
			if (cancelled) return;
			live = answer;
			if (!document.hidden) timer = window.setTimeout(ask, LIVE_REFRESH_MS);
		}
		const onVisibility = () => {
			window.clearTimeout(timer);
			if (!document.hidden) timer = window.setTimeout(ask, Math.max(0, askedAt + LIVE_REFRESH_MS - Date.now()));
		};
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});

	/* "Live now", "Offline", or '' while that isn't known. */
	function status(login: string): string {
		return live ? (live.has(login) ? 'Live now' : 'Offline') : '';
	}

	function openCarousel(index: number, returnTo: HTMLElement) {
		flushSync(() => {
			carousel = { index, closing: false, returnTo };
		});
	}

	function chooseInCarousel(index: number) {
		if (carousel) carousel = { ...carousel, index };
	}

	function closeCarousel() {
		const state = carousel;
		if (!state || state.closing) return;
		carousel = { ...state, closing: true };
		window.setTimeout(() => {
			carousel = null;
			state.returnTo?.focus({ preventScroll: true });
		}, CLOSE_ANIMATION_MS);
	}
</script>

{#snippet picture(login: string, playable = false)}
	<Avatar src={avatars[login]} {playable} />{#if live}<span class="used-by-live" data-live={live.has(login)} aria-hidden="true"
		></span>{/if}
{/snippet}

{#snippet hint(login: string, text: string)}{status(login) ? `${status(login)} · ` : ''}{text}{/snippet}

<div class="used-by" id="used-by">
	{@html `<style>${USED_BY_CSS}</style>`}
	<p class="used-by-head">
		<span class="used-by-title"
			>Featured streamers using <strong class="used-by-product">FlossChat</strong> and <strong
				class="used-by-product">FlossCounter</strong
			></span
		>
	</p>
	<ul class="used-by-row" aria-label={USED_BY_PRODUCTS_LABEL}>
		{#each USED_BY_STREAMERS as streamer, index (streamer.login)}
			<li style:--i={index}>
				<button
					type="button"
					class="used-by-person"
					aria-label={[`Watch ${streamer.name}'s clip`, status(streamer.login)].filter(Boolean).join('. ')}
					aria-haspopup="dialog"
					onclick={(event) => openCarousel(index, event.currentTarget)}
					>{@render picture(streamer.login, true)}<span class="used-by-person-name">{streamer.name}</span
					><span class="used-by-person-play" aria-hidden="true">{@html playIcon(10)}</span><span
						class="used-by-tip"
						aria-hidden="true">{@render hint(streamer.login, USED_BY_HINT)}</span
					></button
				>
			</li>
		{/each}
		<li class="used-by-break" aria-hidden="true"></li>
		{#each USED_BY_COUNTER_STREAMERS as streamer, index (streamer.login)}
			<li style:--i={USED_BY_STREAMERS.length + index}>
				<a
					class="used-by-person"
					href={usedByChannelUrl(streamer.login)}
					target="_blank"
					rel="noopener noreferrer"
					aria-label={[`${streamer.name} uses FlossCounter: watch on Twitch`, status(streamer.login)].filter(Boolean).join('. ')}
					>{@render picture(streamer.login)}<span class="used-by-person-name">{streamer.name}</span><span
						class="used-by-person-product">FlossCounter</span
					><span class="used-by-tip" aria-hidden="true">{@render hint(streamer.login, USED_BY_LINK_HINT)}</span></a
				>
			</li>
		{/each}
	</ul>
	{#if carousel}
		<Carousel
			index={carousel.index}
			{avatars}
			closing={carousel.closing}
			{sound}
			onChoose={chooseInCarousel}
			onClose={closeCarousel}
		/>
	{/if}
</div>
