import { describe, expect, it } from 'vitest';
import { seeded } from '../seeded.ts';
import { makePiece } from './confetti.ts';
import { BRUSH_REACH, brushes, knockOff, ledgeRoom, moveLoose, restPose, spotOn } from './settle.ts';

const CARD = { left: 32, top: 200, width: 600, radius: 28 };

describe('confetti at rest', () => {
	it('is a sprinkle: a few on a card, at least one on a small box', () => {
		expect(ledgeRoom(1376)).toBe(15);
		expect(ledgeRoom(340)).toBe(3);
		expect(ledgeRoom(70)).toBe(1);
	});

	it('lies level on the flat of an edge and leans on its rounded corners', () => {
		expect(spotOn(CARD, 300, [])).toEqual({ drop: 0, lean: 0 });
		const left = spotOn(CARD, 18, [])!;
		const right = spotOn(CARD, 582, [])!;
		expect(left.drop).toBeGreaterThan(0);
		expect(left.lean).toBeLessThan(0);
		expect(right.lean).toBeCloseTo(-left.lean);
	});

	it('does not lie off the ends, too far round a corner, or on another piece', () => {
		for (const offset of [-1, 601, 3, 597]) expect(spotOn(CARD, offset, [])).toBeNull();
		expect(spotOn(CARD, 300, [306])).toBeNull();
		expect(spotOn(CARD, 300, [320])).not.toBeNull();
	});

	it('lays every piece down flat, by less than half a turn, touching the edge', () => {
		const rand = seeded(1);
		for (let i = 0; i < 200; i += 1) {
			const piece = makePiece(rand, 800, 600, true);
			piece.turn += (rand() - 0.5) * 40;
			const pose = restPose(piece, 0, rand);
			expect(Math.abs(pose.turn - piece.turn)).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
			/* Its long side is close to level. */
			if (!piece.round) expect(Math.abs(Math.cos(pose.turn))).toBeLessThan(0.23);
			expect(pose.lift).toBeGreaterThan(0);
			expect(pose.lift).toBeLessThan(piece.height / 2);
		}
	});
});

describe('brushing confetti off', () => {
	it('catches what the pointer passed between two points, and nothing further away', () => {
		const from = { x: 0, y: 100 };
		const to = { x: 200, y: 100 };
		expect(brushes(from, to, 100, 100 + BRUSH_REACH)).toBe(true);
		expect(brushes(from, to, 100, 101 + BRUSH_REACH)).toBe(false);
		expect(brushes(from, to, 201 + BRUSH_REACH, 100)).toBe(false);
		expect(brushes(to, to, 195, 104)).toBe(true);
	});

	it('flicks it up and the way the pointer was going, then it falls out of the bottom', () => {
		const rand = seeded(2);
		for (const push of [1500, -1500]) {
			const piece = knockOff(makePiece(rand, 800, 600, true), 400, 300, 1, push, rand);
			expect(Math.sign(piece.vx)).toBe(Math.sign(push));
			expect(piece.vy).toBeLessThan(0);
			let highest = piece.y;
			let seconds = 0;
			while (moveLoose(piece, 1 / 60, 600)) {
				highest = Math.min(highest, piece.y);
				seconds += 1 / 60;
			}
			expect(highest).toBeLessThan(300);
			expect(highest).toBeGreaterThan(250);
			expect(Math.sign(piece.x - 400)).toBe(Math.sign(push));
			expect(seconds).toBeLessThan(4);
		}
	});
});
