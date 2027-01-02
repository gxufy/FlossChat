<script lang="ts">
	/* The time left until the new year on the visitor's own clock, then a greeting.
	   `arrived` tells the parent which of the two it is. */
	import { onMount } from 'svelte';
	import { timeUntil } from './countdown.ts';

	let { year, arrived = $bindable(false) }: { year: number; arrived?: boolean } = $props();

	let now = $state(new Date());
	const parts = $derived(timeUntil(year, now));
	$effect.pre(() => {
		arrived = !parts;
	});

	onMount(() => {
		let timer = 0;
		const tick = () => {
			now = new Date();
			/* Just after each whole second; nothing left to count once the year is here. */
			if (timeUntil(year, now)) timer = window.setTimeout(tick, 1005 - now.getMilliseconds());
		};
		tick();
		return () => window.clearTimeout(timer);
	});
</script>

{#if parts}
	<div class="countdown" role="timer" aria-label="Time until {year}">
		<p class="parts">
			{#each parts as { unit, value } (unit)}
				<span class="part"><b>{value}</b>{unit}</span>
			{/each}
		</p>
		<p class="until">until {year}</p>
	</div>
{:else}
	<p class="countdown greeting">Happy <span>New Year!</span></p>
{/if}

<style>
	.countdown {
		margin: 0;
		color: #ffdf94;
		font-size: 0.74rem;
		font-weight: 700;
		line-height: 1.25;
		text-align: center;
		text-shadow: 0 0 5px rgba(13, 17, 28, 0.95), 0 1px 2px rgba(13, 17, 28, 0.9);
	}
	b {
		/* Room for two digits, so nothing shifts as they change. */
		display: inline-block;
		min-width: 2ch;
		margin-right: 1px;
		color: #fff;
		font-size: 0.98rem;
		font-weight: 800;
		text-align: right;
	}
	.part:first-child b {
		min-width: 0;
	}
	.parts {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0 5px;
		margin: 0;
	}
	.until {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.2;
	}
	.greeting {
		font-size: 0.92rem;
		font-weight: 800;
	}
	.greeting span {
		white-space: nowrap;
	}
	@media (max-width: 426px) {
		.greeting {
			font-size: 0.84rem;
		}
	}
</style>
