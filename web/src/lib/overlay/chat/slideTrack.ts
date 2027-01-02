/*
 * Slide's movement, done by moving a layer instead of laying the chat out
 * again on every frame. Under Slide, all of the chat's batches sit in one
 * track (ChatOverlay). A new batch is drawn at its full height straight away;
 * the track is moved down by that height, so nothing shifts on screen, and
 * springs back up (SLIDE_HEIGHT_SPRING, the Motion engine, frame by frame).
 * The rows above glide up exactly as far and as fast as when the batch's space
 * opened from zero height, but only a transform changes on the way. Moves of
 * batches still in flight add up.
 *
 * While anything moves, the chat container is clipped at the bottom of its
 * content (data-slide-clip, a rule in the overlay stylesheet), the line new rows
 * rise from. The track only ever moves by whole device pixels: placed between
 * pixels it is resampled, which softens every glyph, stroke and shadow until the
 * move ends. It is a layer of its own only inside OBS (see will-change in
 * chatOverlayView), moving or not.
 */
import { animate } from 'motion';
import { SLIDE_HEIGHT_SPRING } from '@/lib/chatRenderBatches';

/** Context key: ChatOverlay provides the track, SlideGroup moves it. */
export const SLIDE_TRACK = Symbol('slide track');

export type SlideMove = {
	/** Take this move's remaining distance off the track at once (its batch is gone). */
	cancel(): void;
	/** Settles when the move has finished or was cancelled. */
	readonly done: Promise<void>;
};

export type SlideTrack = {
	/** Svelte action for the track element. */
	attach(node: HTMLElement): { destroy(): void };
	/** `distance` px of new content was just drawn at the bottom: glide the rows above up by it. */
	push(distance: number): SlideMove;
};

const NO_MOVE: SlideMove = { cancel() {}, done: Promise.resolve() };

export function createSlideTrack(): SlideTrack {
	let track: HTMLElement | null = null;
	const moves = new Set<{ left: number; cancel(): void }>();

	/* The move itself is a whole number of device pixels, so every row is drawn as
	   it is at rest. It never follows the track's top: that edge sits between
	   pixels while an old row closes there, and would shake every row below.
	   Cut, not rounded, so a first step can never be the wrong way. */
	function draw() {
		if (!track) return;
		let offset = 0;
		for (const move of moves) offset += move.left;
		const ratio = window.devicePixelRatio || 1;
		const drawn = Math.trunc(offset * ratio) / ratio;
		track.style.transform = drawn ? `translateY(${drawn}px)` : '';
	}

	function setMoving(moving: boolean) {
		if (!track) return;
		track.parentElement?.toggleAttribute('data-slide-clip', moving);
	}

	return {
		attach(node) {
			track = node;
			return {
				destroy() {
					for (const move of [...moves]) move.cancel();
					track = null;
				}
			};
		},

		push(distance) {
			if (!track || !Number.isFinite(distance) || Math.abs(distance) < 0.5) return NO_MOVE;
			let settle = () => {};
			const done = new Promise<void>((resolve) => (settle = resolve));
			const move = { left: distance, cancel: () => finish() };
			const finish = () => {
				animation.stop();
				if (!moves.delete(move)) return;
				if (!moves.size) setMoving(false);
				draw();
				settle();
			};
			moves.add(move);
			if (moves.size === 1) setMoving(true);
			draw();
			const animation = animate(0, distance, {
				...SLIDE_HEIGHT_SPRING,
				onUpdate(latest: number) {
					if (!moves.has(move)) return;
					move.left = distance - latest;
					draw();
				},
				onComplete: () => finish()
			});
			return { cancel: move.cancel, done };
		}
	};
}
