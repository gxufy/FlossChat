<script lang="ts">
	/*
	 * Live counts for the configured channels: the overlay's own polling,
	 * restarted when the channels change, drawn by the production renderer.
	 */
	import { untrack } from 'svelte';
	import { counterTool } from '@/features/counter/config';
	import { startCounterPolling } from '@/lib/counterPolling';
	import {
		channelPollKey,
		parseViewerCounterConfig,
		type PlatformStatuses
	} from '@/lib/viewerCounterConfig';
	import ViewersPreview from './ViewersPreview.svelte';

	let { url, height }: { url: string; height: number } = $props();

	const parsedUrl = $derived(new URL(url));
	const config = $derived(parseViewerCounterConfig(Object.fromEntries(parsedUrl.searchParams.entries())));
	const pollKey = $derived(channelPollKey(config.channels));
	let statuses = $state.raw<PlatformStatuses>({});

	$effect(() => {
		void pollKey;
		/* Restart on a channel change only, not on a style change. */
		const channels = untrack(() => config.channels);
		let shown: PlatformStatuses = {};
		statuses = shown;
		return startCounterPolling({
			channels,
			serverEndpoint: '/api/audience',
			onStatus: (platform, status) => (statuses = shown = { ...shown, [platform]: status }),
			onCycleSettled: () => {}
		});
	});
</script>

<ViewersPreview
	live
	query={parsedUrl.search.slice(1)}
	{statuses}
	width={counterTool.obs.width}
	{height}
	overlayUrl={url}
/>
