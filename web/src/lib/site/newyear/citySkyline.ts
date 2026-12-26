/*
 * The New Year header scene: two pieces of a small city at night, one at each
 * of the header's bottom corners. The left one has a clock tower at five to
 * midnight, the right one the new year lit up on a rooftop. All of the art is
 * drawn here from a few numbers, so it is the same on every visit and easy to
 * change.
 *
 * Coordinates are in one side's viewBox (CITY_WIDTH × CITY_HEIGHT). Each
 * building says how far it stands from the page edge, so both sides rise from
 * their corner and get lower toward the logo.
 */
import { seeded } from '../seeded.ts';

export const CITY_WIDTH = 300;
export const CITY_HEIGHT = 120;
/** Room above y = 0 for a spire's light. */
export const CITY_HEADROOM = 8;

export type Side = 'left' | 'right';
export type Layer = 'back' | 'front';
export type Roof = 'flat' | 'step' | 'slant' | 'point' | 'spire';

export interface BuildingSpec {
	/** From the page edge to its nearer wall. */
	edge: number;
	width: number;
	/** Ground to roof line. */
	height: number;
	roof: Roof;
	layer: Layer;
	seed: number;
}

export interface Building {
	spec: BuildingSpec;
	/** Its left wall. */
	x: number;
	outline: string;
	/** The wall facing the logo, a little lighter. */
	lit: string;
	/** Lit windows, warm and cool. */
	warm: string;
	cool: string;
	/** Windows whose light goes on and off. */
	blinkers: { x: number; y: number; delay: number }[];
	/** The red light on a spire. */
	beacon: { x: number; y: number } | null;
}

export interface Clock {
	x: number;
	y: number;
	radius: number;
	/** The ends of its hands. */
	hour: { x: number; y: number };
	minute: { x: number; y: number };
}

export interface YearSign {
	/** Middle of the sign and the foot of its letters. */
	x: number;
	y: number;
	width: number;
	/** The rooftop it stands on. */
	roof: number;
}

export interface City {
	back: Building[];
	front: Building[];
	clock: Clock | null;
	sign: YearSign | null;
}

export const WINDOW = { width: 2, height: 2.6, across: 5, down: 6 } as const;

const r1 = (value: number) => Math.round(value * 10) / 10;
const pt = (x: number, y: number) => `${r1(x)} ${r1(y)}`;

/** The roof line from the left wall to the right one, and its highest point. */
function roofLine(spec: BuildingSpec, x: number, side: Side): { d: string; peak: number } {
	const top = CITY_HEIGHT - spec.height;
	const right = x + spec.width;
	const middle = x + spec.width / 2;
	if (spec.roof === 'step') {
		const inset = spec.width * 0.24;
		return { d: `L${pt(x, top + 7)}H${r1(x + inset)}V${r1(top)}H${r1(right - inset)}V${r1(top + 7)}H${r1(right)}`, peak: top };
	}
	if (spec.roof === 'slant') {
		/* Higher on the page's side. */
		const [from, to] = side === 'left' ? [top, top + 9] : [top + 9, top];
		return { d: `L${pt(x, from)}L${pt(right, to)}`, peak: top };
	}
	if (spec.roof === 'point') return { d: `L${pt(x, top)}L${pt(middle, top - spec.width * 0.62)}L${pt(right, top)}`, peak: top - spec.width * 0.62 };
	return { d: `L${pt(x, top)}H${r1(right)}`, peak: top };
}

/** Where a window may go: whole rows and columns, clear of the walls, roof and street. */
function windowGrid(spec: BuildingSpec, x: number): { x: number; y: number }[] {
	const across = Math.floor((spec.width - 5) / WINDOW.across);
	const left = x + (spec.width - (across * WINDOW.across - (WINDOW.across - WINDOW.width))) / 2;
	const top = CITY_HEIGHT - spec.height + (spec.roof === 'step' || spec.roof === 'slant' ? 13 : 6);
	const spots = [];
	for (let y = top; y < CITY_HEIGHT - 7; y += WINDOW.down) {
		for (let column = 0; column < across; column += 1) spots.push({ x: r1(left + column * WINDOW.across), y: r1(y) });
	}
	return spots;
}

function building(spec: BuildingSpec, side: Side, keepClear?: (spot: { x: number; y: number }) => boolean): Building {
	const rand = seeded(spec.seed);
	const x = side === 'left' ? spec.edge : CITY_WIDTH - spec.edge - spec.width;
	const roof = roofLine(spec, x, side);
	const face = spec.width * 0.22;
	const faceX = side === 'left' ? x + spec.width - face : x;
	const wall = CITY_HEIGHT - spec.height + (spec.roof === 'step' ? 7 : spec.roof === 'slant' ? 9 : 0);
	let warm = '';
	let cool = '';
	const blinkers: Building['blinkers'] = [];
	for (const spot of windowGrid(spec, x)) {
		const chance = rand();
		const kind = rand();
		const delay = r1(rand() * 14);
		if (chance > (spec.layer === 'front' ? 0.46 : 0.3) || keepClear?.(spot)) continue;
		if (spec.layer === 'front' && kind > 0.86) blinkers.push({ ...spot, delay });
		else if (kind > 0.66) cool += `M${pt(spot.x, spot.y)}h${WINDOW.width}v${WINDOW.height}h-${WINDOW.width}z`;
		else warm += `M${pt(spot.x, spot.y)}h${WINDOW.width}v${WINDOW.height}h-${WINDOW.width}z`;
	}
	return {
		spec,
		x,
		outline: `M${pt(x, CITY_HEIGHT)}${roof.d}V${CITY_HEIGHT}Z`,
		lit: `M${pt(faceX, wall)}h${r1(face)}V${CITY_HEIGHT}h-${r1(face)}z`,
		warm,
		cool,
		blinkers,
		beacon: spec.roof === 'spire' ? { x: r1(x + spec.width / 2), y: r1(roof.peak - 15) } : null
	};
}

/** A hand of a clock face: `turn` is how far round it points, 0 straight up. */
function hand(x: number, y: number, length: number, turn: number): { x: number; y: number } {
	const angle = turn * Math.PI * 2;
	return { x: r1(x + Math.sin(angle) * length), y: r1(y - Math.cos(angle) * length) };
}

/* The left corner: the clock tower stands clear of the lower roofs around it. */
const CLOCK_TOWER: BuildingSpec = { edge: 98, width: 25, height: 80, roof: 'point', layer: 'front', seed: 105 };
const clockX = CLOCK_TOWER.edge + CLOCK_TOWER.width / 2;
const clockY = CITY_HEIGHT - CLOCK_TOWER.height + 13;

export const LEFT_CITY: City = (() => {
	const front: BuildingSpec[] = [
		{ edge: 0, width: 28, height: 30, roof: 'flat', layer: 'front', seed: 101 },
		{ edge: 30, width: 22, height: 48, roof: 'step', layer: 'front', seed: 102 },
		{ edge: 55, width: 30, height: 36, roof: 'slant', layer: 'front', seed: 103 },
		{ edge: 128, width: 27, height: 44, roof: 'flat', layer: 'front', seed: 106 },
		{ edge: 159, width: 19, height: 60, roof: 'spire', layer: 'front', seed: 107 },
		{ edge: 182, width: 28, height: 33, roof: 'step', layer: 'front', seed: 108 },
		{ edge: 214, width: 21, height: 24, roof: 'slant', layer: 'front', seed: 109 },
		{ edge: 239, width: 20, height: 15, roof: 'flat', layer: 'front', seed: 110 }
	];
	const back: BuildingSpec[] = [
		{ edge: 14, width: 22, height: 56, roof: 'flat', layer: 'back', seed: 121 },
		{ edge: 48, width: 24, height: 66, roof: 'slant', layer: 'back', seed: 122 },
		{ edge: 80, width: 22, height: 50, roof: 'flat', layer: 'back', seed: 123 },
		{ edge: 119, width: 22, height: 62, roof: 'step', layer: 'back', seed: 124 },
		{ edge: 172, width: 24, height: 48, roof: 'flat', layer: 'back', seed: 125 },
		{ edge: 204, width: 22, height: 38, roof: 'flat', layer: 'back', seed: 126 },
		{ edge: 230, width: 20, height: 27, roof: 'step', layer: 'back', seed: 127 }
	];
	return {
		back: back.map((spec) => building(spec, 'left')),
		front: [
			...front.map((spec) => building(spec, 'left')),
			building(CLOCK_TOWER, 'left', (spot) => spot.y < clockY + 12)
		],
		clock: { x: clockX, y: clockY, radius: 8, hour: hand(clockX, clockY, 4, 11.92 / 12), minute: hand(clockX, clockY, 6.2, 55 / 60) },
		sign: null
	};
})();

/* The right corner: the sign's building is the widest, with a tower beside it. */
const SIGN_BUILDING: BuildingSpec = { edge: 84, width: 58, height: 42, roof: 'flat', layer: 'front', seed: 205 };

export const RIGHT_CITY: City = (() => {
	const front: BuildingSpec[] = [
		{ edge: 0, width: 24, height: 36, roof: 'slant', layer: 'front', seed: 201 },
		{ edge: 27, width: 27, height: 52, roof: 'flat', layer: 'front', seed: 202 },
		{ edge: 57, width: 23, height: 72, roof: 'spire', layer: 'front', seed: 203 },
		{ edge: 146, width: 22, height: 56, roof: 'step', layer: 'front', seed: 206 },
		{ edge: 172, width: 27, height: 36, roof: 'slant', layer: 'front', seed: 207 },
		{ edge: 203, width: 22, height: 27, roof: 'flat', layer: 'front', seed: 208 },
		{ edge: 229, width: 24, height: 17, roof: 'step', layer: 'front', seed: 209 }
	];
	const back: BuildingSpec[] = [
		{ edge: 12, width: 24, height: 60, roof: 'step', layer: 'back', seed: 221 },
		{ edge: 46, width: 20, height: 64, roof: 'flat', layer: 'back', seed: 222 },
		{ edge: 162, width: 20, height: 50, roof: 'flat', layer: 'back', seed: 224 },
		{ edge: 192, width: 22, height: 41, roof: 'step', layer: 'back', seed: 225 },
		{ edge: 220, width: 20, height: 30, roof: 'flat', layer: 'back', seed: 226 }
	];
	const roof = CITY_HEIGHT - SIGN_BUILDING.height;
	return {
		back: back.map((spec) => building(spec, 'right')),
		front: [...front, SIGN_BUILDING].map((spec) => building(spec, 'right')),
		clock: null,
		sign: { x: CITY_WIDTH - SIGN_BUILDING.edge - SIGN_BUILDING.width / 2, y: roof - 6, width: 50, roof }
	};
})();
