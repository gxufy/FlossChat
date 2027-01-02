<script lang="ts">
	/*
	 * Two little groves at the header's bottom corners: a tree made of a
	 * spiral of lights with a star on each side, two-tone cone trees, presents
	 * on the left and a snowman on the right. Drawn by winterForest.ts.
	 * Decoration only: hidden from screen readers, never in the way of a
	 * click, and still (lights steady) under reduced motion.
	 */
	import {
		BULB_COLORS,
		GROUND,
		GROVE_HEADROOM,
		GROVE_HEIGHT,
		GROVE_WIDTH,
		LEFT_GROVE,
		RIGHT_GROVE,
		type Grove,
		type Tree
	} from './winterForest.ts';

	const uid = $props.id();

	const BULB_HUES: Record<(typeof BULB_COLORS)[number], string> = {
		red: '#ff5468',
		gold: '#ffcf52',
		blue: '#5d97ff',
		green: '#43dd8a',
		warm: '#fff0c4'
	};
</script>

{#snippet drawTree(item: Tree, id: string)}
	<g class="tree" data-kind={item.spec.kind} style:--sway-delay="-{item.swayDelay}s" style:transform-origin="{item.spec.x}px {GROUND}px">
		<rect
			class="trunk"
			x={item.trunk.x}
			y={item.trunk.y}
			width={item.trunk.width}
			height={item.trunk.height}
			rx="1"
		/>
		{#if item.halves}
			<path class="cone-lit" d={item.halves.lit} />
			<path class="cone-shaded" d={item.halves.shaded} />
			{#if item.frost}<path class="frost" d={item.frost} fill="url(#{id}-frost-{item.spec.layer})" />{/if}
		{:else}
			<path class="spiral-body" d={item.outline} fill="url(#{id}-spiral-body)" />
			{#each [false, true] as near (near)}
				{#each item.strands.filter((strand) => strand.near === near) as strand, index (index)}
					<path class="light-string" data-near={near} d={strand.d} />
				{/each}
				{#each item.bulbs.filter((bulb) => bulb.near === near) as bulb, index (index)}
					<g class="bulb" data-near={near} style:--twinkle-delay="-{bulb.delay}s">
						<circle class="bulb-halo" cx={bulb.x} cy={bulb.y} r={near ? 5.4 : 3.4} fill="url(#{id}-halo-{bulb.color})" />
						<circle class="bulb-lamp" cx={bulb.x} cy={bulb.y} r={near ? 1.8 : 1.15} fill={BULB_HUES[bulb.color]} />
					</g>
				{/each}
			{/each}
		{/if}
		{#if item.star}
			<circle class="star-halo" cx={item.star.x} cy={item.star.y} r="13" fill="url(#{id}-halo-gold)" />
			<path class="star" d={item.star.path} fill="url(#{id}-star)" />
		{/if}
	</g>
{/snippet}

{#snippet grove(scene: Grove, side: 'left' | 'right')}
	{@const id = `${uid}-${side}`}
	<svg
		class="grove"
		data-side={side}
		viewBox="0 {-GROVE_HEADROOM} {GROVE_WIDTH} {GROVE_HEIGHT + GROVE_HEADROOM}"
		preserveAspectRatio="xMinYMax slice"
		focusable="false"
	>
		<defs>
			<linearGradient id="{id}-frost-front" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#ffffff" />
				<stop offset="1" stop-color="#d6e2f6" />
			</linearGradient>
			<linearGradient id="{id}-frost-back" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#b9c8e0" />
				<stop offset="1" stop-color="#90a3c2" />
			</linearGradient>
			<!-- The spiral tree's faint body: darkest at its foot, gone at the tip. -->
			<linearGradient id="{id}-spiral-body" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#2b7a62" stop-opacity="0" />
				<stop offset="1" stop-color="#2b7a62" stop-opacity="0.42" />
			</linearGradient>
			<!-- The bank melts into the page at its foot and at both ends. -->
			<linearGradient id="{id}-bank" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#eef4ff" />
				<stop offset="0.5" stop-color="#c9d7ee" />
				<stop offset="1" stop-color="#9fb3d4" stop-opacity="0" />
			</linearGradient>
			<linearGradient id="{id}-bank-ends">
				<stop offset="0" stop-color="#fff" stop-opacity="0" />
				<stop offset="0.07" stop-color="#fff" />
				<stop offset="0.7" stop-color="#fff" />
				<stop offset="1" stop-color="#fff" stop-opacity="0" />
			</linearGradient>
			<mask id="{id}-bank-mask" maskContentUnits="objectBoundingBox">
				<rect width="1" height="1" fill="url(#{id}-bank-ends)" />
			</mask>
			<linearGradient id="{id}-star" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#fff3b8" />
				<stop offset="1" stop-color="#ffb938" />
			</linearGradient>
			<radialGradient id="{id}-snowman" cx="0.38" cy="0.34" r="0.75">
				<stop offset="0" stop-color="#ffffff" />
				<stop offset="1" stop-color="#bfcfe9" />
			</radialGradient>
			{#each BULB_COLORS as color (color)}
				<radialGradient id="{id}-halo-{color}">
					<stop offset="0" stop-color={BULB_HUES[color]} stop-opacity="0.75" />
					<stop offset="1" stop-color={BULB_HUES[color]} stop-opacity="0" />
				</radialGradient>
			{/each}
		</defs>

		<g class="layer-back">
			{#each scene.back as item, index (index)}
				{@render drawTree(item, id)}
			{/each}
		</g>
		<g class="layer-front">
			{#each scene.front as item, index (index)}
				{@render drawTree(item, id)}
			{/each}
		</g>

		{#each scene.gifts as gift, index (index)}
			{@const top = GROUND + 3 - gift.height}
			{@const centre = gift.x + gift.width / 2}
			<g class="gift" data-tone={gift.tone}>
				<rect class="gift-box" x={gift.x} y={top} width={gift.width} height={gift.height} rx="1.2" />
				<rect class="gift-lid" x={gift.x - 1} y={top - 1} width={gift.width + 2} height="3.2" rx="1" />
				<rect class="gift-ribbon" x={centre - 1.1} y={top - 1} width="2.2" height={gift.height + 1} />
				<path
					class="gift-bow"
					d="M{centre} {top - 1}c-2.6 -3.6 -6.2 -2 -4 0.2c1 0.9 2.8 0.4 4 -0.2c1.2 0.6 3 1.1 4 0.2c2.2 -2.2 -1.4 -3.8 -4 -0.2z"
				/>
				<rect class="gift-snow" x={gift.x - 1.2} y={top - 2} width={gift.width + 2.4} height="1.8" rx="0.9" />
			</g>
		{/each}

		{#if scene.snowman}
			{@const x = scene.snowman.x}
			{@const body = GROUND - 7}
			{@const head = GROUND - 25}
			<g class="snowman">
				<path class="snowman-arm" d="M{x - 9} {body - 4}l-9 -7m3 2.3l-1.2 -3.6M{x + 9} {body - 4}l9 -8m-3.2 2.8l3.4 -1" />
				<circle cx={x} cy={body} r="11" fill="url(#{id}-snowman)" />
				<circle cx={x} cy={head} r="7.6" fill="url(#{id}-snowman)" />
				<circle class="snowman-coal" cx={x} cy={body - 4} r="0.9" />
				<circle class="snowman-coal" cx={x} cy={body + 0.5} r="0.9" />
				<circle class="snowman-coal" cx={x - 2.4} cy={head - 1.6} r="0.95" />
				<circle class="snowman-coal" cx={x + 2.6} cy={head - 1.6} r="0.95" />
				<path class="snowman-nose" d="M{x + 0.4} {head + 0.4}l6.4 1.3l-6.2 1z" />
				<path
					class="snowman-scarf"
					d="M{x - 7} {head + 5}q7 4 14 0l0.4 2.6q-7.4 4 -14.8 0zM{x + 3} {head + 7.6}l1.6 7.6l3.2 -0.6l-1.4 -7.6z"
				/>
				<rect class="snowman-hat" x={x - 5.4} y={head - 15} width="10.8" height="9" rx="1" />
				<rect class="snowman-hat-band" x={x - 5.4} y={head - 8.6} width="10.8" height="2" />
				<rect class="snowman-hat" x={x - 8.4} y={head - 7} width="16.8" height="2.2" rx="1.1" />
			</g>
		{/if}

		<path class="bank" d={scene.bank} fill="url(#{id}-bank)" mask="url(#{id}-bank-mask)" />
		{#each scene.glints as glint, index (index)}
			<path
				class="glint"
				style:--glint-delay="-{glint.delay}s"
				d="M{glint.x} {glint.y - 2.6}l0.7 1.9l1.9 0.7l-1.9 0.7l-0.7 1.9l-0.7 -1.9l-1.9 -0.7l1.9 -0.7z"
			/>
		{/each}
	</svg>
{/snippet}

<div class="winter-forest" aria-hidden="true" style:--grove-ratio={GROVE_WIDTH / (GROVE_HEIGHT + GROVE_HEADROOM)}>
	{@render grove(LEFT_GROVE, 'left')}
	{@render grove(RIGHT_GROVE, 'right')}
</div>

<style>
	/*
	 * Each grove gets the room beside the centred logo and title: its full
	 * width on a wide header; on a narrower one it keeps its outer trees and
	 * fades out before the logo. Phones have no room at the sides, so there
	 * the right grove alone stands in the top-right corner, beside Home.
	 */
	.winter-forest {
		--grove-height: 120px;
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: -1;
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		height: var(--grove-height);
		pointer-events: none;
		animation: forest-in 1.2s ease-out both;
	}
	.grove {
		display: block;
		flex: none;
		height: 100%;
		width: min(calc(var(--grove-height) * var(--grove-ratio)), calc(50% - 200px));
		mask-image: linear-gradient(to right, #000 calc(100% - 18px), transparent);
	}
	.grove[data-side='right'] {
		scale: -1 1;
	}
	@media (max-width: 1000px) {
		.winter-forest {
			--grove-height: 96px;
		}
	}
	@media (max-width: 720px) {
		.winter-forest {
			--grove-height: 58px;
			top: 0;
			bottom: auto;
			justify-content: flex-end;
		}
		.grove[data-side='left'] {
			display: none;
		}
		.grove[data-side='right'] {
			width: min(calc(var(--grove-height) * var(--grove-ratio)), calc(100% - 110px));
		}
	}

	.layer-back {
		opacity: 0.78;
	}
	.trunk {
		fill: #3a2a22;
	}
	/* Cones: lit on the side facing the logo (the right grove is mirrored). */
	.cone-lit {
		fill: #2f8466;
	}
	.cone-shaded {
		fill: #1b5040;
	}
	.layer-back .cone-lit {
		fill: #2c4867;
	}
	.layer-back .cone-shaded {
		fill: #1d2f48;
	}
	.light-string {
		fill: none;
		stroke: #ffe3a3;
		stroke-width: 0.8;
		stroke-linecap: round;
		opacity: 0.7;
	}
	.light-string[data-near='false'] {
		opacity: 0.22;
	}
	.bulb[data-near='false'] circle {
		opacity: 0.55;
	}
	.star-halo {
		transform-box: fill-box;
		transform-origin: center;
	}

	.gift-box,
	.gift-lid {
		fill: #3d74e8;
	}
	.gift-ribbon,
	.gift-bow {
		fill: #ffd25e;
	}
	.gift[data-tone='red'] .gift-box,
	.gift[data-tone='red'] .gift-lid {
		fill: #d63c4f;
	}
	.gift[data-tone='red'] .gift-ribbon,
	.gift[data-tone='red'] .gift-bow {
		fill: #f4f7ff;
	}
	.gift-lid {
		filter: brightness(1.12);
	}
	.gift-snow {
		fill: #f4f8ff;
	}

	.snowman-arm {
		fill: none;
		stroke: #5b4130;
		stroke-width: 1.3;
		stroke-linecap: round;
	}
	.snowman-coal {
		fill: #1c1c22;
	}
	.snowman-nose {
		fill: #ff8a2b;
	}
	.snowman-scarf {
		fill: #4a84fa;
	}
	.snowman-hat {
		fill: #1b1b22;
	}
	.snowman-hat-band {
		fill: #d63c4f;
	}

	.glint {
		fill: #ffffff;
		opacity: 0;
		transform-box: fill-box;
		transform-origin: center;
	}

	@keyframes forest-in {
		from {
			opacity: 0;
			translate: 0 6px;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.layer-front .tree {
			animation: tree-sway 7s ease-in-out var(--sway-delay) infinite alternate;
		}
		.bulb {
			animation: bulb-twinkle 3.2s ease-in-out var(--twinkle-delay) infinite;
		}
		.star-halo {
			animation: star-glow 4s ease-in-out infinite;
		}
		.glint {
			animation: glint 4.6s ease-in-out var(--glint-delay) infinite;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.winter-forest {
			animation: none;
		}
		.glint {
			opacity: 0.6;
		}
	}

	@keyframes tree-sway {
		from {
			rotate: -0.7deg;
		}
		to {
			rotate: 0.7deg;
		}
	}
	@keyframes bulb-twinkle {
		0%,
		100% {
			opacity: 1;
		}
		40% {
			opacity: 1;
		}
		55% {
			opacity: 0.35;
		}
		70% {
			opacity: 0.9;
		}
	}
	@keyframes star-glow {
		0%,
		100% {
			opacity: 0.7;
			scale: 0.9;
		}
		50% {
			opacity: 1;
			scale: 1.12;
		}
	}
	@keyframes glint {
		0%,
		70%,
		100% {
			opacity: 0;
			scale: 0.3;
		}
		80% {
			opacity: 1;
			scale: 1;
		}
	}
</style>
