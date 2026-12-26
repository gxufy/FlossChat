<script lang="ts">
	/*
	 * The card FlossCounter shows until its first count is on screen (CSS,
	 * placement and words in lib/counterStartupLoader.ts), where the counter
	 * will appear.
	 */
	import type { StartupLoaderPhase } from '@/lib/startupLoader';
	import type { ViewerCounterStyle } from '@/lib/viewerCounterConfig';
	import {
		COUNTER_STARTUP_LOADER_TEXT as TEXT,
		counterStartupLoaderStyle
	} from '@/lib/counterStartupLoader';
	import { cssText } from '#lib/site/cssText.ts';

	let { phase, style }: { phase: StartupLoaderPhase; style: Partial<ViewerCounterStyle> } = $props();

	const placement = $derived(cssText(counterStartupLoaderStyle(style)));
</script>

{#if phase !== 'hidden'}
	<div
		class="fc-counter-loader"
		data-phase={phase}
		data-testid="counter-startup-loader"
		style={placement}
	>
		<div class="fc-counter-loader-card">
			<img
				class="fc-counter-loader-logo"
				src={TEXT.logo}
				alt=""
				width={TEXT.logoWidth}
				height={TEXT.logoHeight}
				decoding="async"
			/><div class="fc-counter-loader-copy">
				<p class="fc-counter-loader-title">
					{TEXT.title}<span class="fc-counter-loader-byline">{TEXT.byline}</span>
				</p><p class="fc-counter-loader-status">
					<span class="fc-counter-loader-spinner" aria-hidden="true"></span>{TEXT.status}
				</p>
			</div>
		</div>
	</div>
{/if}
