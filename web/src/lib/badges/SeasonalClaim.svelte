<script lang="ts">
	/* A seasonal badge to claim while it lasts: its art, the time left and one
	   button that fits the visitor (sign in, get a badge, claim, wear). Gone
	   once the time is up, unless it was just claimed. */
	import { onMount } from 'svelte';
	import type { SeasonalBadge } from '@/lib/seasonalBadges';
	import { countdownTo } from '#lib/site/newyear/countdown.ts';
	import { claimEnds, type ClaimState } from './claim.ts';

	type Action = { href?: string; onclick?: () => void };

	let {
		badge,
		claim,
		error = '',
		signInHref,
		get,
		onClaim,
		wear
	}: {
		badge: SeasonalBadge;
		claim: ClaimState;
		error?: string;
		signInHref: string;
		/** Where someone without a paid badge gets one. */
		get: Action & { label: string };
		onClaim: () => void;
		/** Once it is theirs; left out when they already wear it. */
		wear?: Action;
	} = $props();

	const UNITS = { d: 'days', h: 'hrs', m: 'min', s: 'sec' } as const;
	const titleId = $props.id();

	/* The visitor's own clock, so nothing is counted before the page runs. */
	let now = $state.raw<Date | null>(null);
	const ends = $derived(claimEnds(badge));
	const left = $derived(now ? countdownTo(ends, now) : null);
	const over = $derived(now !== null && !left);

	const action = $derived<(Action & { label: string }) | null>(
		claim === 'signed-out'
			? { label: 'Sign in to claim', href: signInHref }
			: claim === 'locked'
				? get
				: claim === 'claimed'
					? wear
						? { label: 'Wear it', ...wear }
						: null
					: { label: claim === 'saving' ? 'Claiming…' : 'Claim', onclick: onClaim }
	);

	onMount(() => {
		let timer = 0;
		const tick = () => {
			now = new Date();
			/* Just after each whole second, until there is nothing left to count. */
			if (now < ends) timer = window.setTimeout(tick, 1005 - now.getMilliseconds());
		};
		tick();
		return () => window.clearTimeout(timer);
	});
</script>

{#if claim === 'claimed' || !over}
	<section class="claim" aria-labelledby={titleId}>
		<div class="inner">
			<img src="/badges/gxufy/{badge.id}-hand.webp" alt="" width="108" height="108" />
			<div class="copy">
				<p class="tag">{claim === 'claimed' ? 'Yours' : 'Limited time'}</p>
				<h2 id={titleId}>{badge.title}</h2>
				<p class="line">
					{#if claim === 'claimed'}
						It’s yours to keep.
					{:else}
						{claim === 'ready' || claim === 'saving' ? 'Free for you' : 'Free with any badge'} until {badge.until.replace(' ', '\u00a0')}.
					{/if}
				</p>
			</div>
			{#if claim !== 'claimed'}
				<p class="time" role="timer" aria-label="Time left to claim it">
					{#each left ?? (['d', 'h', 'm', 's'] as const).map((unit) => ({ unit, value: '' })) as { unit, value } (unit)}
						<span><b>{value}</b> {UNITS[unit]}</span>
					{/each}
				</p>
			{/if}
			{#if action?.href}
				<a class="button" href={action.href} onclick={action.onclick}>{action.label}</a>
			{:else if action}
				<button class="button" class:is-waiting={claim === 'loading'} type="button" disabled={claim === 'saving' || claim === 'loading'} onclick={action.onclick}>
					{action.label}
				</button>
			{/if}
		</div>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</section>
{/if}

<style>
	.claim {
		container-type: inline-size;
		margin-bottom: var(--claim-gap, 16px);
		padding: 20px 26px;
		border: 1px solid transparent;
		border-radius: var(--claim-radius, 16px);
		background:
			radial-gradient(ellipse 340px 220px at 70px 50%, rgba(255, 196, 92, 0.2), transparent) padding-box,
			linear-gradient(100deg, #17244f, #111833 55%, #14141c) padding-box,
			linear-gradient(120deg, #ffcf6b, rgba(120, 156, 255, 0.35) 45%, rgba(255, 207, 107, 0.45)) border-box;
		box-shadow: 0 14px 40px rgba(0, 0, 0, 0.38);
		color: #e6eaf6;
	}

	.inner {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 16px 26px;
	}

	img {
		display: block;
		width: 108px;
		height: 108px;
		/* Three screen pixels to each of its own. */
		image-rendering: pixelated;
	}

	p,
	h2 {
		margin: 0;
	}

	.tag {
		width: fit-content;
		padding: 4px 10px;
		border-radius: 999px;
		background: rgba(255, 207, 107, 0.16);
		color: #ffd782;
		font-size: 12px;
		font-weight: 800;
		letter-spacing: 0.06em;
		line-height: 1.2;
		text-transform: uppercase;
	}

	h2 {
		margin: 8px 0 4px;
		color: #fff;
		font-size: 24px;
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.15;
	}

	.line {
		font-size: 15px;
		line-height: 1.4;
		text-wrap: balance;
	}

	.time {
		display: flex;
		gap: 6px;
	}

	.time span {
		display: flex;
		flex-direction: column;
		align-items: center;
		width: 50px;
		padding: 8px 0 7px;
		border-radius: 12px;
		background: rgba(5, 9, 26, 0.55);
		color: #c3cbe2;
		font-size: 12px;
		font-weight: 600;
		line-height: 1.2;
	}

	.time b {
		min-height: 1.15em;
		color: #fff;
		font-size: 22px;
		font-variant-numeric: tabular-nums;
		font-weight: 800;
		line-height: 1.15;
	}

	.button {
		grid-column: 4;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 128px;
		min-height: 48px;
		padding: 0 22px;
		border: 0;
		border-radius: 999px;
		background: linear-gradient(180deg, #ffd983, #f6b53f);
		box-shadow: 0 8px 22px rgba(246, 181, 63, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.5);
		color: #1d1503;
		font: inherit;
		font-size: 16px;
		font-weight: 800;
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
	}

	.button:hover:not(:disabled) {
		background: linear-gradient(180deg, #ffe4a3, #ffc455);
	}

	.button:focus-visible {
		outline: 2px solid #fff;
		outline-offset: 2px;
	}

	.button:disabled {
		cursor: default;
		opacity: 0.75;
	}

	.button.is-waiting {
		visibility: hidden;
	}

	.error {
		margin-top: 12px;
		color: #ffb3b3;
		font-size: 14px;
		font-weight: 600;
	}

	/* Narrow: the time and the button go under the name. */
	@container (max-width: 760px) {
		.inner {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}

		.copy {
			grid-column: 2 / -1;
		}

		.time {
			grid-column: 1 / 3;
		}

		.button {
			grid-column: 3;
		}
	}

	@container (max-width: 480px) {
		.inner {
			grid-template-columns: auto minmax(0, 1fr);
			gap: 16px;
		}

		img {
			width: 72px;
			height: 72px;
		}

		h2 {
			font-size: 21px;
		}

		.time,
		.button {
			grid-column: 1 / -1;
		}

		.time span {
			flex: 1;
			width: auto;
		}
	}

	@media (max-width: 480px) {
		.claim {
			padding: 18px;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.button {
			transition: scale 0.3s;
		}

		.button:active:not(:disabled) {
			scale: 0.97;
		}
	}
</style>
