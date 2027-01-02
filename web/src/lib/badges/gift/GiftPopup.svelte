<script lang="ts">
	/*
	 * A given badge as a present: it shakes, bursts open, and the badge is
	 * inside. Under reduced motion it simply opens.
	 */
	import { onMount } from 'svelte';
	import { prefersReducedMotion } from '@/components/site/motion';
	import PopupShell from '#lib/generator/PopupShell.svelte';
	import { CONFETTI_COLORS } from '#lib/site/newyear/confetti.ts';
	import { BADGES_CHANGED, postJson, type Gift } from './gifts.ts';

	let {
		gift,
		open,
		mock = false,
		onOpened,
		onClose
	}: {
		gift: Gift;
		open: boolean;
		/** Local review: nothing is saved. */
		mock?: boolean;
		onOpened: (gift: Gift) => void;
		onClose: () => void;
	} = $props();

	const SHAKE_MS = 620;
	/* How long a slow badge picture may hold the present shut. */
	const PICTURE_WAIT_MS = 4000;
	const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

	let phase = $state<'wrapped' | 'opening' | 'open'>('wrapped');
	let wornNow = $state(false);
	let save = $state<'idle' | 'saving' | 'error'>('idle');
	const worn = $derived(gift.worn || wornNow);

	let picture: Promise<void> = Promise.resolve();
	onMount(() => {
		const image = new Image();
		image.src = gift.url;
		picture = image.decode().catch(() => undefined);
	});

	/* Paper flying out of the present. */
	const PAPER = Array.from({ length: 26 }, (_, index) => {
		const angle = (index / 26) * Math.PI * 2 + Math.random() * 0.2;
		const reach = 90 + Math.random() * 90;
		return {
			color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
			x: Math.cos(angle) * reach,
			y: Math.sin(angle) * reach * 0.8 - 30,
			turn: (Math.random() - 0.5) * 900,
			delay: Math.random() * 60
		};
	});

	async function unwrap() {
		if (phase !== 'wrapped') return;
		phase = 'opening';
		onOpened(gift);
		await Promise.all([wait(prefersReducedMotion() ? 0 : SHAKE_MS), Promise.race([picture, wait(PICTURE_WAIT_MS)])]);
		phase = 'open';
		window.dispatchEvent(new Event(BADGES_CHANGED));
	}

	async function wear() {
		save = 'saving';
		const saved = mock || (await postJson('/api/badges/wear', { badgeId: gift.id, worn: true }));
		save = saved ? 'idle' : 'error';
		if (!saved) return;
		wornNow = true;
		window.dispatchEvent(new Event(BADGES_CHANGED));
	}

	/* One button throughout, so the keyboard stays on it. */
	function press() {
		if (phase === 'wrapped') void unwrap();
		else if (phase === 'open' && worn) onClose();
		else if (phase === 'open' && save !== 'saving') void wear();
	}
</script>

<PopupShell {open} {onClose} label="You received a gift" width="380px">
	<div class="gift">
		<div class="stage">
			{#if phase === 'open'}
				<span class="glow"></span>
				{#each PAPER as piece, index (index)}
					<i
						style:background={piece.color}
						style:--x="{piece.x}px"
						style:--y="{piece.y}px"
						style:--turn="{piece.turn}deg"
						style:animation-delay="{piece.delay}ms"
					></i>
				{/each}
				<img class="badge" src={gift.url} alt="" width="144" height="144" />
			{:else}
				<button type="button" class="present is-{phase}" aria-label="Open the gift" onclick={unwrap}>🎁</button>
			{/if}
		</div>

		<div aria-live="polite">
			{#if phase === 'open'}
				<h2>{gift.title}</h2>
				<p>{save === 'error' ? 'Could not save. Try again.' : worn ? 'You’re wearing it in chat.' : 'It’s yours.'}</p>
			{:else}
				<h2>You received a gift</h2>
				<p class="from">from <img src="/gxufy-avatar.gif" alt="" width="22" height="22" /> Gxufy</p>
			{/if}
		</div>

		<button type="button" class="action" aria-disabled={phase === 'opening' || save === 'saving'} onclick={press}>
			{phase !== 'open' ? 'Open it' : worn ? 'Done' : save === 'saving' ? 'Saving…' : 'Wear it'}
		</button>
	</div>
</PopupShell>

<style>
	.gift {
		overflow: hidden;
		padding: 34px 28px 28px;
		border: 1px solid #2c2c35;
		border-radius: 22px;
		background: radial-gradient(ellipse 320px 220px at 50% 118px, rgba(74, 132, 250, 0.2), transparent), #17171c;
		box-shadow: 0 24px 80px rgba(0, 0, 0, 0.55);
		color: #e2e2e8;
		font-family: 'Outfit', 'Noto Sans JP', system-ui, sans-serif;
		text-align: center;
	}
	.stage {
		position: relative;
		display: grid;
		place-items: center;
		height: 168px;
		margin-bottom: 14px;
	}
	.stage > :global(*) {
		grid-area: 1 / 1;
	}
	.present {
		padding: 0;
		border: 0;
		border-radius: 24px;
		background: none;
		font-size: 108px;
		line-height: 1.2;
		cursor: pointer;
		filter: drop-shadow(0 14px 22px rgba(0, 0, 0, 0.45));
	}
	.badge {
		width: 144px;
		height: 144px;
		object-fit: contain;
		image-rendering: pixelated;
		filter: drop-shadow(0 10px 22px rgba(0, 0, 0, 0.5));
	}
	.glow {
		width: 250px;
		height: 250px;
		margin: -41px 0;
		border-radius: 50%;
		background: radial-gradient(closest-side, rgba(150, 190, 255, 0.5), rgba(74, 132, 250, 0.18) 55%, transparent);
	}
	i {
		width: 7px;
		height: 11px;
		border-radius: 1px;
		opacity: 0;
		pointer-events: none;
	}
	h2 {
		margin: 0;
		color: #fff;
		font-size: 1.5rem;
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.2;
	}
	p {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		min-height: 22px;
		margin: 8px 0 0;
		color: #b4b4bf;
		font-size: 0.95rem;
		font-weight: 600;
	}
	.from img {
		width: 22px;
		height: 22px;
		border-radius: 50%;
	}
	.action {
		width: 100%;
		min-height: 48px;
		margin-top: 22px;
		border: 0;
		border-radius: 999px;
		background: linear-gradient(180deg, #5b91ff, #3d74ee);
		box-shadow:
			0 10px 28px rgba(74, 132, 250, 0.34),
			inset 0 1px 0 rgba(255, 255, 255, 0.26);
		color: #fff;
		font: inherit;
		font-size: 1rem;
		font-weight: 800;
		cursor: pointer;
	}
	.action:hover {
		background: linear-gradient(180deg, #6a9bff, #4a80f5);
	}
	.action[aria-disabled='true'] {
		opacity: 0.7;
		cursor: progress;
	}
	.action:focus-visible,
	.present:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 3px;
	}

	@media (prefers-reduced-motion: no-preference) {
		.present.is-wrapped {
			animation: gift-nudge 2.8s ease-in-out 0.9s infinite;
		}
		.present.is-opening {
			animation: gift-shake 0.62s ease-in both;
		}
		.badge {
			animation: gift-reveal 0.7s var(--ease-spring, ease-out) both;
		}
		.glow {
			animation:
				gift-flash 0.6s ease-out both,
				gift-breathe 3.2s ease-in-out 0.6s infinite;
		}
		i {
			animation: gift-paper 1.5s both;
		}
		.action {
			transition:
				background 0.15s,
				scale 0.4s var(--ease-spring, ease-out);
		}
		.action:active {
			scale: 0.97;
		}
	}
	@keyframes gift-nudge {
		0%,
		18%,
		100% {
			transform: none;
		}
		4% {
			transform: translateY(-7px) rotate(-5deg);
		}
		8% {
			transform: rotate(4deg);
		}
		12% {
			transform: rotate(-3deg);
		}
	}
	@keyframes gift-shake {
		0% {
			transform: none;
		}
		15% {
			transform: rotate(-9deg) scale(0.98);
		}
		30% {
			transform: rotate(9deg) scale(0.96);
		}
		45% {
			transform: rotate(-10deg) scale(0.94);
		}
		60% {
			transform: rotate(10deg) scale(0.92);
		}
		78% {
			opacity: 1;
			transform: scale(0.84);
		}
		100% {
			opacity: 0;
			transform: scale(1.35);
		}
	}
	@keyframes gift-reveal {
		from {
			opacity: 0;
			transform: scale(0.4);
		}
		30% {
			opacity: 1;
		}
		to {
			transform: none;
		}
	}
	@keyframes gift-flash {
		from {
			opacity: 1;
			transform: scale(0.3);
			filter: brightness(2);
		}
	}
	@keyframes gift-breathe {
		50% {
			opacity: 0.6;
			transform: scale(0.94);
		}
	}
	@keyframes gift-paper {
		0% {
			opacity: 1;
			transform: none;
			animation-timing-function: cubic-bezier(0.1, 0.8, 0.3, 1);
		}
		45% {
			opacity: 1;
			transform: translate(var(--x), var(--y)) rotate(calc(var(--turn) * 0.6));
			animation-timing-function: cubic-bezier(0.5, 0, 0.9, 0.6);
		}
		100% {
			opacity: 0;
			transform: translate(calc(var(--x) * 1.1), calc(var(--y) + 120px)) rotate(var(--turn));
		}
	}
</style>
