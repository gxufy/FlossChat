<script lang="ts">
	/*
	 * Confetti falling slowly in front of the page: over the cards and the
	 * sticky menu (30), under open lists, search results and pop-ups (50 and
	 * up). Clicks go straight through it. None under reduced motion.
	 *
	 * Some of it comes to rest on the top edges of the boxes `landOn` selects,
	 * and stays until the mouse or a finger brushes it off. Falling pieces are
	 * drawn on a canvas fixed to the window; resting ones are small elements on
	 * the page itself, so they scroll with the box they lie on and cost nothing
	 * while they lie there.
	 */
	import { onMount, tick } from 'svelte';
	import { prefersReducedMotion } from '@/components/site/motion';
	import { makePiece, movePiece, pieceCount, pieceFace, pieceX, type Piece } from './confetti.ts';
	import {
		LAND_CHANCE,
		brushes,
		knockOff,
		ledgeRoom,
		moveLoose,
		restPose,
		spotOn,
		type Ledge,
		type LoosePiece
	} from './settle.ts';

	let { landOn = '' }: { landOn?: string } = $props();

	let canvas = $state<HTMLCanvasElement>();
	let layer = $state<HTMLDivElement>();
	let falling = $state(false);

	/** A piece at rest: `at` along its ledge, `up` from the ledge's top (down a corner: below 0). */
	type Rest = { piece: Piece; at: number; up: number; turn: number; node: HTMLElement };
	/** A box confetti can lie on, in the layer's coordinates, with an element that carries its pieces.
	 *  `sticks`: where a sticky box stops in the window; otherwise above it. */
	type Perch = Ledge & { sticks: number; group: HTMLElement; rests: Rest[] };

	function stickingPoint(box: Element): number {
		const style = getComputedStyle(box);
		return style.position === 'sticky' ? parseFloat(style.top) || 0 : -Infinity;
	}

	onMount(() => {
		if (prefersReducedMotion()) return;
		falling = true;
		let frame = 0;
		let stopped = false;
		const pieces: Piece[] = [];
		let loose: LoosePiece[] = [];
		const perches = new Map<Element, Perch>();
		let width = 0;
		let height = 0;
		let scale = 1;
		let context: CanvasRenderingContext2D | null = null;

		const fit = () => {
			if (!canvas) return;
			width = window.innerWidth;
			height = window.innerHeight;
			scale = Math.min(window.devicePixelRatio || 1, 1.5);
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
			context = canvas.getContext('2d');
			const wanted = pieceCount(width, height);
			while (pieces.length < wanted) pieces.push(makePiece(Math.random, width, height, true));
			pieces.length = wanted;
		};

		/** Takes a piece off its ledge and lets it fall; `push` is the pointer's speed across, px/s. */
		const letGo = (perch: Perch, rest: Rest, push: number) => {
			const origin = layer!.getBoundingClientRect();
			perch.rests.splice(perch.rests.indexOf(rest), 1);
			rest.node.remove();
			const y = origin.top + perch.top - rest.up;
			if (y > -40 && y < height) loose.push(knockOff(rest.piece, origin.left + perch.left + rest.at, y, rest.turn, push, Math.random));
		};

		/** Finds the boxes and where they are now. Confetti on one that is gone falls. */
		let measured = 0;
		const measure = () => {
			if (stopped || !layer || !landOn) return;
			measured = performance.now();
			const origin = layer.getBoundingClientRect();
			const gone = new Set(perches.keys());
			for (const box of document.querySelectorAll(landOn)) {
				const rect = box.getBoundingClientRect();
				if (rect.width < 60 || rect.height < 8 || !box.checkVisibility({ visibilityProperty: true })) continue;
				gone.delete(box);
				let perch = perches.get(box);
				const sticks = perch?.sticks ?? stickingPoint(box);
				/* Once it sticks, its confetti stays behind on the page and scrolls away. */
				if (rect.top <= sticks + 1) continue;
				if (!perch) {
					const group = document.createElement('div');
					layer.append(group);
					perch = { left: NaN, top: NaN, width: 0, radius: 0, sticks, group, rests: [] };
					perches.set(box, perch);
					sizes.observe(box);
				}
				const left = rect.left - origin.left;
				const top = rect.top - origin.top;
				if (left !== perch.left || top !== perch.top) perch.group.style.translate = `${left}px ${top}px`;
				if (rect.width !== perch.width) perch.radius = Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, rect.height / 2);
				Object.assign(perch, { left, top, width: rect.width });
				for (const rest of [...perch.rests]) if (rest.at > rect.width - perch.radius / 2) letGo(perch, rest, 0);
			}
			for (const box of gone) {
				const perch = perches.get(box)!;
				for (const rest of [...perch.rests]) letGo(perch, rest, 0);
				perch.group.remove();
				perches.delete(box);
				sizes.unobserve(box);
			}
		};
		const sizes = new ResizeObserver(measure);

		/** Rests a falling piece on the edge it just reached, if it stays there; true if it did. */
		const land = (piece: Piece, before: number, x: number, seconds: number, origin: DOMRect): boolean => {
			for (const perch of perches.values()) {
				const edge = origin.top + perch.top - 3;
				if (edge < 5 || before >= edge || piece.y < edge) continue;
				if (perch.rests.length >= ledgeRoom(perch.width) || Math.random() > LAND_CHANCE) continue;
				const at = x - origin.left - perch.left;
				const spot = spotOn(perch, at, perch.rests.map((rest) => rest.at));
				if (!spot) continue;
				const pose = restPose(piece, spot.lean, Math.random);
				const up = pose.lift - spot.drop;
				const node = document.createElement('i');
				node.style.cssText = `width:${piece.width}px;height:${piece.height}px;margin:${-piece.height / 2}px 0 0 ${-piece.width / 2}px;background:${piece.color};opacity:${piece.alpha};border-radius:${piece.round ? '50%' : '0'}`;
				const lying = `translate(${at}px, ${-up}px) rotate(${pose.turn}rad) scale(${pose.scaleX}, ${pose.scaleY})`;
				node.style.transform = lying;
				perch.group.append(node);
				const fell = `translate(${at}px, -3px) rotate(${piece.turn}rad) scale(1, ${pieceFace(piece, seconds)})`;
				node.animate([{ transform: fell }, { transform: lying }], { duration: 340, easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)' });
				perch.rests.push({ piece: { ...piece }, at, up, turn: pose.turn, node });
				return true;
			}
			return false;
		};

		const paint = (piece: Piece, x: number, seconds: number) => {
			const face = pieceFace(piece, seconds);
			const cos = Math.cos(piece.turn) * scale;
			const sin = Math.sin(piece.turn) * scale;
			context!.setTransform(cos, sin, -sin * face, cos * face, x * scale, piece.y * scale);
			/* Brightest facing the screen; its back is a little darker. */
			context!.globalAlpha = piece.alpha * (face > 0 ? 0.7 + face * 0.3 : 0.5 - face * 0.25);
			context!.fillStyle = piece.color;
			if (piece.round) {
				context!.beginPath();
				context!.arc(0, 0, piece.width / 2, 0, Math.PI * 2);
				context!.fill();
			} else {
				context!.fillRect(-piece.width / 2, -piece.height / 2, piece.width, piece.height);
			}
		};

		let last = 0;
		const draw = (now: number) => {
			if (stopped) return;
			const seconds = now / 1000;
			/* After a hidden tab or a slow frame, carry on instead of jumping. */
			const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
			last = now;
			if (context && layer) {
				/* Boxes can also move without changing size. */
				if (now - measured > 500) measure();
				const origin = layer.getBoundingClientRect();
				context.setTransform(1, 0, 0, 1, 0, 0);
				context.clearRect(0, 0, canvas!.width, canvas!.height);
				for (const piece of pieces) {
					const before = piece.y;
					movePiece(piece, dt, width, height, Math.random);
					const x = pieceX(piece, seconds);
					/* Another starts from the top in its place. */
					if (piece.y > before && land(piece, before, x, seconds, origin)) Object.assign(piece, makePiece(Math.random, width, height, false));
					else paint(piece, x, seconds);
				}
				loose = loose.filter((piece) => moveLoose(piece, dt, height));
				for (const piece of loose) paint(piece, piece.x, seconds);
			}
			frame = requestAnimationFrame(draw);
		};

		/* The pointer knocks off what it passes over. A fresh touch, or one after a pause, starts where it is. */
		let was = { x: 0, y: 0, time: -1000 };
		const brush = (x: number, y: number, time: number, fresh = false) => {
			const gap = time - was.time;
			const from = fresh || gap > 120 ? { x, y } : was;
			const push = (x - from.x) / (Math.max(gap, 8) / 1000);
			was = { x, y, time };
			/* Not behind an open pop-up. */
			if (!layer || document.querySelector('[role="dialog"]')) return;
			const origin = layer.getBoundingClientRect();
			for (const perch of perches.values()) {
				for (const rest of [...perch.rests]) {
					if (brushes(from, { x, y }, origin.left + perch.left + rest.at, origin.top + perch.top - rest.up)) letGo(perch, rest, push || (Math.random() - 0.5) * 300);
				}
			}
		};
		const onPointer = (event: PointerEvent) => {
			if (event.pointerType !== 'touch') brush(event.clientX, event.clientY, event.timeStamp);
		};
		/* Touch events keep coming while a finger scrolls; pointer events stop. */
		const onTouch = (event: TouchEvent) => {
			const touch = event.touches[0];
			if (touch) brush(touch.clientX, touch.clientY, event.timeStamp, event.type === 'touchstart');
		};
		const listening = { passive: true, capture: true } as const;

		/* The canvas appears with `falling`; size it once it is in the page. */
		void tick().then(() => {
			if (stopped) return;
			fit();
			measure();
			sizes.observe(document.body);
			frame = requestAnimationFrame(draw);
		});
		window.addEventListener('resize', fit);
		window.addEventListener('pointermove', onPointer, listening);
		window.addEventListener('touchstart', onTouch, listening);
		window.addEventListener('touchmove', onTouch, listening);
		return () => {
			stopped = true;
			cancelAnimationFrame(frame);
			sizes.disconnect();
			window.removeEventListener('resize', fit);
			window.removeEventListener('pointermove', onPointer, listening);
			window.removeEventListener('touchstart', onTouch, listening);
			window.removeEventListener('touchmove', onTouch, listening);
		};
	});
</script>

{#if falling}
	<canvas bind:this={canvas} class="confetti" aria-hidden="true"></canvas>
	<div bind:this={layer} class="confetti-landed" aria-hidden="true"></div>
{/if}

<style>
	.confetti {
		position: fixed;
		inset: 0;
		z-index: 40;
		width: 100%;
		height: 100%;
		pointer-events: none;
		animation: confetti-in 1.6s ease-out both;
	}
	/* Over the cards, but under the sticky menu they scroll away beneath. */
	.confetti-landed {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 20;
		width: 0;
		height: 0;
		pointer-events: none;
	}
	.confetti-landed :global(div),
	.confetti-landed :global(i) {
		position: absolute;
		top: 0;
		left: 0;
	}
	@keyframes confetti-in {
		from {
			opacity: 0;
		}
	}
</style>
