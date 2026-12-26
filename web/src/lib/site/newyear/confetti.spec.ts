import { describe, expect, it } from 'vitest';
import { seeded } from '../seeded.ts';
import { makePiece, movePiece, pieceCount, pieceFace, pieceX } from './confetti.ts';

describe('confetti', () => {
	it('is light: some on a phone, never a crowd on a wide screen', () => {
		expect(pieceCount(320, 568)).toBe(11);
		expect(pieceCount(1440, 900)).toBe(41);
		expect(pieceCount(5120, 2880)).toBe(50);
	});

	it('fills the window at first, then starts above it', () => {
		const rand = seeded(1);
		for (let i = 0; i < 200; i += 1) {
			const first = makePiece(rand, 800, 600, true);
			expect(first.y).toBeGreaterThanOrEqual(0);
			expect(first.y).toBeLessThanOrEqual(600);
			expect(makePiece(rand, 800, 600, false).y).toBeLessThan(0);
		}
	});

	it('falls, turns, and starts again at the top once it is out of the bottom', () => {
		const rand = seeded(2);
		const piece = makePiece(rand, 800, 600, true);
		const { y, turn } = piece;
		movePiece(piece, 0.5, 800, 600, rand);
		expect(piece.y).toBeCloseTo(y + piece.fall * 0.5);
		expect(piece.turn).not.toBe(turn);
		piece.y = 700;
		movePiece(piece, 0.016, 800, 600, rand);
		expect(piece.y).toBeLessThan(0);
	});

	it('swings about its path and never disappears edge-on', () => {
		const piece = makePiece(seeded(3), 800, 600, true);
		for (let seconds = 0; seconds < 20; seconds += 0.05) {
			expect(Math.abs(pieceX(piece, seconds) - piece.x)).toBeLessThanOrEqual(piece.swing);
			expect(Math.abs(pieceFace(piece, seconds))).toBeGreaterThanOrEqual(0.12);
		}
	});
});
