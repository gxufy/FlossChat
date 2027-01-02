/*
 * Falling confetti for the New Year site pages: the pieces' numbers, kept
 * apart from the canvas so they can be tested. Pieces are paper: they turn in
 * the plane of the screen and flip over as they fall, catching the light when
 * they face it. Near pieces are bigger, brighter and fall faster than far ones.
 */

/** Gold, pale gold and silver, with the site's blue now and then. */
export const CONFETTI_COLORS = ['#ffc93f', '#ffe9a8', '#eef3ff', '#6ea2ff'] as const;
export type ConfettiColor = (typeof CONFETTI_COLORS)[number];

export interface Piece {
	x: number;
	y: number;
	width: number;
	height: number;
	/** A round piece; otherwise a strip. */
	round: boolean;
	color: ConfettiColor;
	/** Fall speed, px/s. */
	fall: number;
	/** Side-to-side swing, px. */
	swing: number;
	/** Swings per second. */
	pace: number;
	phase: number;
	/** Turn on the screen, radians, and its speed per second. */
	turn: number;
	spin: number;
	/** Flips over per second. */
	flip: number;
	alpha: number;
}

/** About one piece per 32,000 px² of window, never fewer than 11 or more than 50: a sprinkle, so the page stays easy to read. */
export function pieceCount(width: number, height: number): number {
	return Math.round(Math.min(50, Math.max(11, (width * height) / 32000)));
}

/** A new piece: anywhere in the window (the first fill), or just above it. */
export function makePiece(rand: () => number, width: number, height: number, anywhere: boolean): Piece {
	const depth = rand();
	const size = 3 + depth * 3.4;
	const round = rand() < 0.22;
	const tint = rand();
	return {
		x: rand() * width,
		y: anywhere ? rand() * height : -size * 3 - rand() * 80,
		width: size,
		height: round ? size : size * (1.5 + rand() * 0.7),
		round,
		color: CONFETTI_COLORS[tint < 0.38 ? 0 : tint < 0.62 ? 1 : tint < 0.84 ? 2 : 3],
		fall: 20 + depth * 34 + rand() * 8,
		swing: 8 + rand() * 20,
		pace: 0.12 + rand() * 0.2,
		phase: rand() * Math.PI * 2,
		turn: rand() * Math.PI * 2,
		spin: (rand() - 0.5) * 1.6,
		flip: 0.25 + rand() * 0.45,
		alpha: 0.5 + depth * 0.45
	};
}

/** Moves a piece on by `dt` seconds. One that has fallen out of the bottom starts again above the top. */
export function movePiece(piece: Piece, dt: number, width: number, height: number, rand: () => number): void {
	piece.y += piece.fall * dt;
	piece.turn += piece.spin * dt;
	if (piece.y - piece.height * 2 > height) Object.assign(piece, makePiece(rand, width, height, false));
}

/** Where a piece is drawn: its path plus its swing. */
export function pieceX(piece: Piece, seconds: number): number {
	return piece.x + Math.sin(seconds * piece.pace * Math.PI * 2 + piece.phase) * piece.swing;
}

/** How much of its face shows: 1 flat to the screen, near 0 edge-on, below 0 its back. */
export function pieceFace(piece: Piece, seconds: number): number {
	const face = Math.cos(seconds * piece.flip * Math.PI * 2 + piece.phase);
	return Math.abs(face) < 0.12 ? (face < 0 ? -0.12 : 0.12) : face;
}
