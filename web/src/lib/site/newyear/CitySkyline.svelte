<script lang="ts">
	/*
	 * A small city at night in the header's bottom corners, with fireworks
	 * going up behind it: a clock tower at five to midnight on the left, the
	 * time left until the new year over the rooftops on the right. The year
	 * itself lights up on a roof there once it has begun. Drawn by citySkyline.ts
	 * and fireworks.ts. All but the countdown is decoration, hidden from screen
	 * readers, and none of it is in the way of a click. Under reduced motion the
	 * lights are steady and the fireworks stand still.
	 */
	import { onMount } from 'svelte';
	import { prefersReducedMotion } from '@/components/site/motion';
	import Countdown from './Countdown.svelte';
	import {
		CITY_HEADROOM,
		CITY_HEIGHT,
		CITY_WIDTH,
		LEFT_CITY,
		RIGHT_CITY,
		WINDOW,
		type Building,
		type City,
		type Side
	} from './citySkyline.ts';
	import {
		burst,
		makeRocket,
		moveSpark,
		pauseBetween,
		rocketY,
		sparkAlpha,
		sparkTail,
		type Rocket,
		type Spark
	} from './fireworks.ts';

	let { year }: { year: number } = $props();

	/* Whether the year has begun where the visitor is. */
	let arrived = $state(false);

	const uid = $props.id();
	let skies = $state<{ left?: HTMLCanvasElement; right?: HTMLCanvasElement }>({});

	type Sky = {
		canvas: HTMLCanvasElement;
		context: CanvasRenderingContext2D;
		width: number;
		height: number;
		rockets: Rocket[];
		sparks: Spark[];
	};

	function drawSky(sky: Sky): void {
		const { context, width, height } = sky;
		/* Finer sparks in a phone's small sky. */
		const grain = 0.7 + height / 280;
		context.clearRect(0, 0, width, height);
		context.globalCompositeOperation = 'lighter';
		context.lineCap = 'round';
		for (const rocket of sky.rockets) {
			const y = rocketY(rocket);
			const tail = context.createLinearGradient(0, y, 0, y + height * 0.12);
			tail.addColorStop(0, rocket.color);
			tail.addColorStop(1, 'transparent');
			context.globalAlpha = 0.8;
			context.strokeStyle = tail;
			context.lineWidth = 1.2 * grain;
			context.beginPath();
			context.moveTo(rocket.x, y);
			context.lineTo(rocket.x, y + height * 0.12);
			context.stroke();
		}
		for (const spark of sky.sparks) {
			const alpha = sparkAlpha(spark);
			const tail = sparkTail(spark);
			context.strokeStyle = spark.color;
			context.fillStyle = spark.color;
			/* A thin streak back toward the burst, with a bright glowing head. */
			context.globalAlpha = alpha * 0.55;
			context.lineWidth = 0.9 * grain;
			context.beginPath();
			context.moveTo(tail.x, tail.y);
			context.lineTo(spark.x, spark.y);
			context.stroke();
			for (const [radius, strength] of [[2.6, 0.2], [0.95, 1]] as const) {
				context.globalAlpha = alpha * strength;
				context.beginPath();
				context.arc(spark.x, spark.y, radius * grain, 0, Math.PI * 2);
				context.fill();
			}
		}
		context.globalAlpha = 1;
		context.globalCompositeOperation = 'source-over';
	}

	onMount(() => {
		const all: Sky[] = [skies.left, skies.right].flatMap((canvas) => {
			const context = canvas?.getContext('2d');
			return canvas && context ? [{ canvas, context, width: 0, height: 0, rockets: [], sparks: [] }] : [];
		});
		const fit = () => {
			const scale = Math.min(window.devicePixelRatio || 1, 2);
			for (const sky of all) {
				/* A phone shows only the right side: the other has no size. */
				sky.width = sky.canvas.clientWidth;
				sky.height = sky.canvas.clientHeight;
				sky.canvas.width = Math.round(sky.width * scale);
				sky.canvas.height = Math.round(sky.height * scale);
				sky.context.setTransform(scale, 0, 0, scale, 0, 0);
				if (sky.width) drawSky(sky);
			}
		};
		const shown = () => all.filter((sky) => sky.width > 40);

		if (prefersReducedMotion()) {
			/* One burst a side, held where it is fullest. */
			const still = () => {
				fit();
				for (const sky of shown()) {
					const rocket = { ...makeRocket(() => 0.5, sky.width, sky.height), x: sky.width * 0.62 };
					sky.sparks = burst(() => 0.5, rocket);
					for (let step = 0; step < 24; step += 1) for (const spark of sky.sparks) moveSpark(spark, 1 / 60, sky.height);
					drawSky(sky);
				}
			};
			still();
			window.addEventListener('resize', still);
			return () => window.removeEventListener('resize', still);
		}

		let frame = 0;
		let timer = 0;
		let last = 0;
		let turn = 0;
		/* Frames are drawn only while something is in the air. */
		const draw = (now: number) => {
			const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
			last = now;
			let busy = false;
			for (const sky of all) {
				if (!sky.rockets.length && !sky.sparks.length) continue;
				for (const rocket of sky.rockets) rocket.age += dt;
				for (const rocket of sky.rockets) if (rocket.age >= rocket.climb) sky.sparks.push(...burst(Math.random, rocket));
				sky.rockets = sky.rockets.filter((rocket) => rocket.age < rocket.climb);
				sky.sparks = sky.sparks.filter((spark) => moveSpark(spark, dt, sky.height));
				drawSky(sky);
				busy = true;
			}
			frame = busy ? requestAnimationFrame(draw) : 0;
		};
		const launch = () => {
			const free = shown();
			/* A hidden tab draws nothing: rockets would pile up there. */
			if (free.length && !document.hidden) {
				const sky = free[turn % free.length];
				turn += 1;
				sky.rockets.push(makeRocket(Math.random, sky.width, sky.height));
				if (!frame) {
					last = 0;
					frame = requestAnimationFrame(draw);
				}
			}
			timer = window.setTimeout(launch, pauseBetween(Math.random) * 1000);
		};
		fit();
		timer = window.setTimeout(launch, 700);
		window.addEventListener('resize', fit);
		return () => {
			cancelAnimationFrame(frame);
			window.clearTimeout(timer);
			window.removeEventListener('resize', fit);
		};
	});
</script>

{#snippet drawBuilding(item: Building, id: string)}
	<path d={item.outline} fill="url(#{id}-{item.spec.layer})" />
	<path class="lit-wall" d={item.lit} />
	<path class="windows-warm" d={item.warm} />
	<path class="windows-cool" d={item.cool} />
	{#each item.blinkers as light, index (index)}
		<rect
			class="blinker"
			x={light.x}
			y={light.y}
			width={WINDOW.width}
			height={WINDOW.height}
			style:--blink-delay="-{light.delay}s"
		/>
	{/each}
	{#if item.beacon}
		<path class="mast" d="M{item.beacon.x} {item.beacon.y}v15" />
		<circle class="beacon-halo" cx={item.beacon.x} cy={item.beacon.y} r="5" fill="url(#{id}-beacon)" />
		<circle class="beacon" cx={item.beacon.x} cy={item.beacon.y} r="1.2" />
	{/if}
{/snippet}

{#snippet city(scene: City, side: Side)}
	{@const id = `${uid}-${side}`}
	<div class="city" data-side={side} aria-hidden="true">
		<canvas bind:this={skies[side]} class="fireworks"></canvas>
		<svg
			viewBox="0 {-CITY_HEADROOM} {CITY_WIDTH} {CITY_HEIGHT + CITY_HEADROOM}"
			preserveAspectRatio="{side === 'left' ? 'xMinYMax' : 'xMaxYMax'} slice"
			focusable="false"
		>
			<defs>
				<!-- One light for the whole street: every building is darkest at its foot. -->
				<linearGradient id="{id}-front" gradientUnits="userSpaceOnUse" x1="0" y1="30" x2="0" y2={CITY_HEIGHT}>
					<stop offset="0" stop-color="#3a4d78" />
					<stop offset="1" stop-color="#1b2338" />
				</linearGradient>
				<linearGradient id="{id}-back" gradientUnits="userSpaceOnUse" x1="0" y1="40" x2="0" y2={CITY_HEIGHT}>
					<stop offset="0" stop-color="#263453" />
					<stop offset="1" stop-color="#161c2c" />
				</linearGradient>
				<radialGradient id="{id}-beacon">
					<stop offset="0" stop-color="#ff5468" stop-opacity="0.8" />
					<stop offset="1" stop-color="#ff5468" stop-opacity="0" />
				</radialGradient>
				<radialGradient id="{id}-gold">
					<stop offset="0" stop-color="#ffcf5c" stop-opacity="0.55" />
					<stop offset="1" stop-color="#ffcf5c" stop-opacity="0" />
				</radialGradient>
			</defs>
			<g>
				{#each scene.back as item, index (index)}
					{@render drawBuilding(item, id)}
				{/each}
			</g>
			<g>
				{#each scene.front as item, index (index)}
					{@render drawBuilding(item, id)}
				{/each}
			</g>
			{#if scene.clock}
				{@const clock = scene.clock}
				<g class="clock">
					<circle class="clock-glow" cx={clock.x} cy={clock.y} r="19" fill="url(#{id}-gold)" />
					<circle class="clock-face" cx={clock.x} cy={clock.y} r={clock.radius} />
					<path class="clock-hour" d="M{clock.x} {clock.y}L{clock.hour.x} {clock.hour.y}" />
					<path class="clock-minute" d="M{clock.x} {clock.y}L{clock.minute.x} {clock.minute.y}" />
				</g>
			{/if}
			{#if scene.sign && arrived}
				{@const sign = scene.sign}
				<g class="year">
					<ellipse class="year-glow" cx={sign.x} cy={sign.y - 7} rx="42" ry="22" fill="url(#{id}-gold)" />
					<path class="year-posts" d="M{sign.x - sign.width * 0.36} {sign.roof}v-7M{sign.x} {sign.roof}v-7M{sign.x + sign.width * 0.36} {sign.roof}v-7" />
					<text x={sign.x} y={sign.y} text-anchor="middle" textLength={sign.width} lengthAdjust="spacingAndGlyphs">{year}</text>
				</g>
			{/if}
		</svg>
	</div>
{/snippet}

<div
	class="city-skyline"
	style:--city-ratio={CITY_WIDTH / (CITY_HEIGHT + CITY_HEADROOM)}
	style:--sign-from-right={(CITY_WIDTH - RIGHT_CITY.sign!.x) / (CITY_HEIGHT + CITY_HEADROOM)}
>
	{@render city(LEFT_CITY, 'left')}
	{@render city(RIGHT_CITY, 'right')}
	<div class="countdown-place"><Countdown {year} bind:arrived /></div>
</div>

<style>
	/*
	 * Each side gets the room beside the centred logo and title: its full width
	 * on a wide header; on a narrower one it keeps its outer buildings and
	 * fades out before the logo. Phones have no room at the sides, so there the
	 * right side alone stands in the top-right corner, beside Home.
	 */
	.city-skyline {
		--city-height: 120px;
		/* From the rooftops' box up to the top of the page: room for the fireworks. */
		--sky-room: 20px;
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: -1;
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		height: var(--city-height);
		pointer-events: none;
		animation: city-in 1.2s ease-out both;
	}
	.city {
		position: relative;
		flex: none;
		height: 100%;
		width: min(calc(var(--city-height) * var(--city-ratio)), calc(50% - 200px));
	}
	.city svg,
	.fireworks {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
	}
	.city svg {
		mask-image: linear-gradient(to right, transparent, #000 14px calc(100% - 26px), transparent);
	}
	/* Centred over the sign's roof, clear of the spire beside it. */
	.countdown-place {
		position: absolute;
		right: calc(var(--city-height) * var(--sign-from-right));
		bottom: 80px;
		width: max-content;
		translate: 50% 0;
	}
	.fireworks {
		top: calc(-1 * var(--sky-room));
		height: calc(100% + var(--sky-room));
	}
	@media (max-width: 1000px) {
		.city-skyline {
			--city-height: 96px;
			--sky-room: 44px;
		}
	}
	@media (max-width: 720px) {
		.city-skyline {
			--city-height: 58px;
			--sky-room: 0px;
			top: 0;
			bottom: auto;
			justify-content: flex-end;
		}
		.city[data-side='left'] {
			display: none;
		}
		.city[data-side='right'] {
			width: min(calc(var(--city-height) * var(--city-ratio)), calc(100% - 110px));
		}
		.city svg {
			/* Nothing for it to stand on up here: its foot fades out. */
			mask-image:
				linear-gradient(to right, transparent, #000 14px calc(100% - 14px), transparent),
				linear-gradient(to bottom, #000 62%, transparent);
			mask-composite: intersect;
		}
		/* No room above: over the city's fading foot instead. */
		.countdown-place {
			top: 46px;
			right: 0;
			bottom: auto;
			translate: none;
		}
	}
	/* Beside the logo, on two lines. */
	@media (max-width: 426px) {
		.countdown-place {
			width: 74px;
		}
	}

	.lit-wall {
		fill: #a9c2ff;
		opacity: 0.08;
	}
	.windows-warm,
	.blinker {
		fill: #ffd68a;
		opacity: 0.85;
	}
	.windows-cool {
		fill: #a9c6ff;
		opacity: 0.6;
	}
	.mast {
		fill: none;
		stroke: #4a5d8a;
		stroke-width: 1.1;
	}
	.beacon {
		fill: #ff6a7b;
	}

	.clock-face {
		fill: #fff4d6;
		stroke: #c99a3c;
		stroke-width: 1.1;
	}
	.clock-hour,
	.clock-minute {
		fill: none;
		stroke: #1b2338;
		stroke-width: 1.5;
		stroke-linecap: round;
	}
	.clock-minute {
		stroke-width: 1.1;
	}

	.year-posts {
		fill: none;
		stroke: #4a5d8a;
		stroke-width: 1.2;
	}
	.year text {
		font-family: inherit;
		font-size: 21px;
		font-weight: 800;
		fill: #ffdf94;
	}

	@keyframes light-up {
		from {
			opacity: 0;
		}
	}
	@keyframes city-in {
		from {
			opacity: 0;
			translate: 0 6px;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.blinker {
			animation: blink 14s linear var(--blink-delay) infinite;
		}
		.beacon-halo,
		.beacon {
			animation: beacon 2.8s ease-in-out infinite;
		}
		.year {
			animation: light-up 1.6s ease-out;
		}
		.year-glow,
		.clock-glow {
			animation: glow 4.5s ease-in-out infinite;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.city-skyline {
			animation: none;
		}
	}

	@keyframes blink {
		0%,
		54% {
			opacity: 0.85;
		}
		55%,
		99% {
			opacity: 0.08;
		}
	}
	@keyframes beacon {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.25;
		}
	}
	@keyframes glow {
		0%,
		100% {
			opacity: 0.75;
		}
		50% {
			opacity: 1;
		}
	}
</style>
