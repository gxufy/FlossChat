<script lang="ts">
	/* A dark circle with their platform's mark until the current profile picture
	   arrives; the picture then fades in over it. */
	import { COUNTER_KICK_ICON } from '@/lib/viewerCounterView';
	import { playIcon } from './icons.ts';

	let { src, playable = false, platform = 'twitch' }: { src?: string; playable?: boolean; platform?: 'twitch' | 'kick' } = $props();
	let broken = $state(false);
</script>

<span class="used-by-avatar" aria-hidden="true"
	>{#if platform === 'kick'}<svg class="used-by-avatar-mark" viewBox={COUNTER_KICK_ICON.viewBox} fill={COUNTER_KICK_ICON.fill}
			><path d={COUNTER_KICK_ICON.path} /></svg
		>{:else}<img class="used-by-avatar-mark" src="/platform-twitch.png" alt="" width="14" height="14" />{/if}{#if src && !broken}<img
			class="used-by-avatar-photo"
			{src}
			alt=""
			width="24"
			height="24"
			referrerpolicy="no-referrer"
			onerror={() => (broken = true)}
		/>{/if}{#if playable}<span class="used-by-avatar-play">{@html playIcon(10)}</span>{/if}</span
>
