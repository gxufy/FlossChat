/*
 * Confetti that comes to rest on the page: where a piece may lie along the top
 * of a box, how it lies there, and how it flies off when it is brushed away.
 * Only the numbers, kept apart from the page so they can be tested.
 */
import type { Piece } from './confetti.ts';

/** The top edge of a box: its left end, its height on the page, its length and its corners' radius. */
export interface Ledge {
	left: number;
	top: number;
	width: number;
	radius: number;
}

/** Where a piece touches a ledge: how far below the top (on a corner) and how far it leans, radians. */
export interface Spot {
	drop: number;
	lean: number;
}

/** How a piece lies: turned so its long side is level, pressed flat, `lift` from the edge to its middle. */
export interface Pose {
	turn: number;
	scaleX: number;
	scaleY: number;
	lift: number;
}

/** A piece knocked off its ledge. */
export type LoosePiece = Piece & { vx: number; vy: number };

/** Most pieces fall past an edge; this many stay on it. */
export const LAND_CHANCE = 0.4;
/** How near the pointer has to pass, px. */
export const BRUSH_REACH = 16;

const EDGE_PER_PIECE = 90;
const GAP = 10;
const DEEPEST_DROP = 3;
const FLAT = 0.62;
/** Falls to about 175 px/s, a few times as fast as the rest. */
const GRAVITY = 520;
const DRAG = 3;

/** How many pieces an edge holds: a sprinkle, never a row. */
export function ledgeRoom(width: number): number {
	return Math.max(1, Math.floor(width / EDGE_PER_PIECE));
}

/** Where a piece at `offset` along the ledge would lie; null off its ends, too far down a corner or on another piece. */
export function spotOn(ledge: Ledge, offset: number, taken: readonly number[]): Spot | null {
	if (offset < 0 || offset > ledge.width || taken.some((other) => Math.abs(other - offset) < GAP)) return null;
	const { radius, width } = ledge;
	const into = offset < radius ? radius - offset : Math.max(0, offset - (width - radius));
	if (!into) return { drop: 0, lean: 0 };
	const drop = radius - Math.sqrt(radius * radius - into * into);
	if (drop > DEEPEST_DROP) return null;
	return { drop, lean: Math.asin(into / radius) * (offset < radius ? -1 : 1) };
}

/** Lays a piece down the shortest way round from how it was falling. */
export function restPose(piece: Piece, lean: number, rand: () => number): Pose {
	const tilt = (rand() - 0.5) * 0.44;
	const level = (piece.round ? 0 : Math.PI / 2) + lean + tilt;
	/* It looks the same every half turn. */
	const turn = level + Math.round((piece.turn - level) / Math.PI) * Math.PI;
	return {
		turn,
		scaleX: piece.round ? 1 : FLAT,
		scaleY: piece.round ? FLAT : 1,
		lift: (Math.cos(tilt) * piece.width * FLAT + Math.abs(Math.sin(tilt)) * piece.height) / 2
	};
}

/** Whether a pointer that went from one point to another passed close enough to a piece. */
export function brushes(from: { x: number; y: number }, to: { x: number; y: number }, x: number, y: number): boolean {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const length = dx * dx + dy * dy;
	const along = length ? Math.min(1, Math.max(0, ((x - from.x) * dx + (y - from.y) * dy) / length)) : 0;
	return Math.hypot(from.x + dx * along - x, from.y + dy * along - y) <= BRUSH_REACH;
}

/** Knocks a piece off from where it lies: up a little and the way the pointer was going (px/s), or just down if nothing pushed it. */
export function knockOff(piece: Piece, x: number, y: number, turn: number, push: number, rand: () => number): LoosePiece {
	return {
		...piece,
		x,
		y,
		turn,
		swing: 0,
		spin: (rand() - 0.5) * 9,
		flip: 0.8 + rand() * 0.9,
		vx: Math.min(320, Math.max(-320, push * 0.25)) + (rand() - 0.5) * 90,
		vy: push ? -(80 + rand() * 110) : -rand() * 40
	};
}

/** Moves a loose piece on by `dt` seconds; false once it is out of the bottom. */
export function moveLoose(piece: LoosePiece, dt: number, height: number): boolean {
	const slow = Math.exp(-DRAG * dt);
	piece.vx *= slow;
	piece.vy = piece.vy * slow + GRAVITY * dt;
	piece.x += piece.vx * dt;
	piece.y += piece.vy * dt;
	piece.turn += piece.spin * dt;
	return piece.y - piece.height * 2 <= height;
}
