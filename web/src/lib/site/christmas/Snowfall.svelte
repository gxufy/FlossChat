<script lang="ts">
	/*
	 * Snow falling behind the page. It sits under every card and control
	 * (z-index -1 in the body, which the page isolates while a season is on),
	 * so it shows around the header and between the cards and never over
	 * settings or the chat previews. No snow under reduced motion.
	 */
	import { onMount, tick } from 'svelte';
	import { prefersReducedMotion } from '@/components/site/motion';
	import { breeze, flakeCount, flakeX, makeFlake, moveFlake, type Flake } from './snowfall.ts';

	let canvas = $state<HTMLCanvasElement>();
	let falling = $state(false);

	/* One soft round flake, drawn once and stamped at every size. */
	function flakeSprite(): HTMLCanvasElement {
		const sprite = document.createElement('canvas');
		sprite.width = sprite.height = 32;
		const context = sprite.getContext('2d');
		if (context) {
			const glow = context.createRadialGradient(16, 16, 0, 16, 16, 16);
			glow.addColorStop(0, 'rgba(255,255,255,1)');
			glow.addColorStop(0.5, 'rgba(250,252,255,.95)');
			glow.addColorStop(0.72, 'rgba(240,246,255,.35)');
			glow.addColorStop(1, 'rgba(230,240,255,0)');
			context.fillStyle = glow;
			context.fillRect(0, 0, 32, 32);
		}
		return sprite;
	}

	onMount(() => {
		if (prefersReducedMotion()) return;
		falling = true;
		let frame = 0;
		let stopped = false;
		const flakes: Flake[] = [];
		const sprite = flakeSprite();
		let width = 0;
		let height = 0;
		let context: CanvasRenderingContext2D | null = null;

		const fit = () => {
			if (!canvas) return;
			width = window.innerWidth;
			height = window.innerHeight;
			const scale = Math.min(window.devicePixelRatio || 1, 1.5);
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
			context = canvas.getContext('2d');
			context?.setTransform(scale, 0, 0, scale, 0, 0);
			const wanted = flakeCount(width, height);
			while (flakes.length < wanted) flakes.push(makeFlake(Math.random, width, height, true));
			flakes.length = wanted;
		};

		let last = 0;
		const draw = (now: number) => {
			if (stopped) return;
			const seconds = now / 1000;
			/* After a hidden tab or a slow frame, carry on instead of jumping. */
			const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
			last = now;
			if (context) {
				const wind = breeze(seconds);
				context.clearRect(0, 0, width, height);
				for (const flake of flakes) {
					moveFlake(flake, dt, wind, width, height, Math.random);
					const reach = flake.size * 1.7;
					context.globalAlpha = flake.alpha;
					context.drawImage(sprite, flakeX(flake, seconds) - reach, flake.y - reach, reach * 2, reach * 2);
				}
			}
			frame = requestAnimationFrame(draw);
		};

		/* The canvas appears with `falling`; size it once it is in the page. */
		void tick().then(() => {
			if (stopped) return;
			fit();
			frame = requestAnimationFrame(draw);
		});
		window.addEventListener('resize', fit);
		return () => {
			stopped = true;
			cancelAnimationFrame(frame);
			window.removeEventListener('resize', fit);
		};
	});
</script>

{#if falling}
	<canvas bind:this={canvas} class="snowfall" aria-hidden="true"></canvas>
{/if}

<style>
	.snowfall {
		position: fixed;
		inset: 0;
		z-index: -1;
		width: 100%;
		height: 100%;
		pointer-events: none;
		animation: snowfall-in 1.6s ease-out both;
	}
	@keyframes snowfall-in {
		from {
			opacity: 0;
		}
	}
</style>
