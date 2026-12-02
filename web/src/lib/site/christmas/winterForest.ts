/*
 * The December header scene: two small groves that stand at the header's
 * bottom corners. Each has one tall tree made of a spiral of lights, with
 * smooth two-tone cone trees around it. All of the art is drawn here from a
 * few numbers, so it is the same on every visit and easy to change.
 *
 * Coordinates are in one grove's viewBox (GROVE_WIDTH × GROVE_HEIGHT), drawn
 * for the left corner: x = 0 is the page edge, x = GROVE_WIDTH faces the logo.
 * The right grove is its own layout, flipped onto the right corner by CSS.
 */

export const GROVE_WIDTH = 300;
export const GROVE_HEIGHT = 120;
/** Room above y = 0 for the stars' glow. */
export const GROVE_HEADROOM = 8;
/** Where the trees stand: the top of the snow bank. */
export const GROUND = 113;

export type Layer = 'back' | 'front';
export type TreeKind = 'cone' | 'spiral';

export interface TreeSpec {
	kind: TreeKind;
	/** Trunk centre. */
	x: number;
	/** Ground to tip. */
	height: number;
	/** Widest part. */
	width: number;
	layer: Layer;
	/** Seeds the small differences between trees. */
	seed: number;
}

export const BULB_COLORS = ['red', 'gold', 'blue', 'green', 'warm'] as const;
export type BulbColor = (typeof BULB_COLORS)[number];

export interface Bulb {
	x: number;
	y: number;
	color: BulbColor;
	/** On the near side of the spiral: bigger and brighter. */
	near: boolean;
	/** Seconds into the twinkle cycle, so neighbours never blink together. */
	delay: number;
}

export interface Tree {
	spec: TreeSpec;
	trunk: { x: number; y: number; width: number; height: number };
	/** The whole shape. */
	outline: string;
	/** A cone's two halves: the side facing the logo, and the side away from it. */
	halves: { lit: string; shaded: string } | null;
	/** A cone's frosted tip. */
	frost: string | null;
	/** The spiral's light string, split where it passes behind the tree. */
	strands: { d: string; near: boolean }[];
	bulbs: Bulb[];
	star: { path: string; x: number; y: number } | null;
	/** Seconds into the sway, so the grove never moves in step. */
	swayDelay: number;
}

/* Small, fixed pseudo-random numbers (mulberry32): the same seed always draws the same tree. */
function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const r1 = (value: number) => Math.round(value * 10) / 10;
const pt = (x: number, y: number) => `${r1(x)} ${r1(y)}`;

function starPath(cx: number, cy: number, outer: number, inner: number): string {
	let d = '';
	for (let i = 0; i < 10; i += 1) {
		const radius = i % 2 === 0 ? outer : inner;
		const angle = -Math.PI / 2 + (i * Math.PI) / 5;
		d += `${i === 0 ? 'M' : 'L'}${pt(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle))}`;
	}
	return `${d}Z`;
}

/*
 * A cone: full, slightly rounded sides from a soft tip down to a gently
 * curved foot, split down the middle into a lit half and a shaded half.
 */
function cone(spec: TreeSpec, rand: () => number) {
	const { x: cx, height, width } = spec;
	const half = width / 2;
	const tip = GROUND - height;
	const foot = GROUND - Math.max(4, height * 0.08);
	const sag = height * 0.07;
	/* The sides bow outward: their control points sit outside the straight line. */
	const bow = 0.34 + rand() * 0.05;
	const sideY = tip + height * 0.56;
	const right = { x: cx + half, y: foot };
	const left = { x: cx - half, y: foot };
	const middle = { x: cx, y: foot + sag / 2 };

	const outline =
		`M${pt(cx, tip)}Q${pt(cx + width * bow, sideY)} ${pt(right.x, right.y)}` +
		`Q${pt(cx, foot + sag)} ${pt(left.x, left.y)}Q${pt(cx - width * bow, sideY)} ${pt(cx, tip)}Z`;
	const lit =
		`M${pt(cx, tip)}Q${pt(cx + width * bow, sideY)} ${pt(right.x, right.y)}` +
		`Q${pt(cx + half / 2, foot + sag / 2)} ${pt(middle.x, middle.y)}Z`;
	const shaded =
		`M${pt(cx, tip)}L${pt(middle.x, middle.y)}` +
		`Q${pt(cx - half / 2, foot + sag / 2)} ${pt(left.x, left.y)}Q${pt(cx - width * bow, sideY)} ${pt(cx, tip)}Z`;

	/* Frost on the tip: the sides down to a fifth of the height, then one soft wave. */
	const reach = 0.2 + rand() * 0.05;
	const along = (side: number) => {
		const t = reach;
		const u = 1 - t;
		const control = { x: cx + side * width * bow, y: sideY };
		const end = { x: cx + side * half, y: foot };
		return {
			at: { x: u * u * cx + 2 * u * t * control.x + t * t * end.x, y: u * u * tip + 2 * u * t * control.y + t * t * end.y },
			control: { x: cx + t * (control.x - cx), y: tip + t * (control.y - tip) }
		};
	};
	const r = along(1);
	const l = along(-1);
	const wave = (r.at.x - l.at.x) / 4;
	const frost =
		`M${pt(cx, tip)}Q${pt(r.control.x, r.control.y)} ${pt(r.at.x, r.at.y)}` +
		`Q${pt(r.at.x - wave, r.at.y + 2.6)} ${pt(cx, r.at.y + 0.4)}` +
		`Q${pt(l.at.x + wave, l.at.y - 1.6)} ${pt(l.at.x, l.at.y)}Q${pt(l.control.x, l.control.y)} ${pt(cx, tip)}Z`;

	return { outline, halves: { lit, shaded }, frost, foot };
}

/*
 * A spiral of lights: a string wound round a cone from the foot to the tip,
 * with bulbs along it. The part of the string behind the tree is fainter.
 */
function spiral(spec: TreeSpec, rand: () => number) {
	const { x: cx, height, width } = spec;
	const tip = GROUND - height + 4;
	const foot = GROUND - Math.max(5, height * 0.07);
	const turns = height >= 80 ? 4.5 : 3.75;
	const start = rand() * Math.PI * 2;
	const steps = Math.round(turns * 28);
	const point = (t: number) => {
		const angle = start + t * turns * Math.PI * 2;
		const radius = (1 - t) * (width / 2);
		return {
			x: cx + Math.sin(angle) * radius,
			/* A slight tilt, so the turns read as going round the tree. */
			y: foot - t * (foot - tip) + Math.cos(angle) * radius * 0.16,
			near: Math.cos(angle) > 0
		};
	};

	const strands: { d: string; near: boolean }[] = [];
	let run = point(0);
	let d = `M${pt(run.x, run.y)}`;
	for (let i = 1; i <= steps; i += 1) {
		const next = point(i / steps);
		d += `L${pt(next.x, next.y)}`;
		if (next.near !== run.near || i === steps) {
			strands.push({ d, near: run.near });
			d = `M${pt(next.x, next.y)}`;
			run = next;
		}
	}

	const bulbs: Bulb[] = [];
	const count = Math.round(turns * 7);
	let colorIndex = Math.floor(rand() * BULB_COLORS.length);
	for (let i = 0; i < count; i += 1) {
		const at = point((i + 0.5) / count * 0.94);
		bulbs.push({
			x: r1(at.x),
			y: r1(at.y),
			color: BULB_COLORS[colorIndex % BULB_COLORS.length],
			near: at.near,
			delay: r1(rand() * 3.2)
		});
		colorIndex += 1;
	}

	const half = width / 2;
	const outline =
		`M${pt(cx, tip - 2)}L${pt(cx + half, foot)}Q${pt(cx, foot + height * 0.06)} ${pt(cx - half, foot)}Z`;
	return { outline, strands, bulbs, tip, foot };
}

export function tree(spec: TreeSpec): Tree {
	const rand = random(spec.seed);
	const trunkWidth = Math.max(3, spec.width * 0.1);
	const swayDelay = r1(rand() * 6);
	if (spec.kind === 'spiral') {
		const shape = spiral(spec, rand);
		return {
			spec,
			trunk: { x: r1(spec.x - trunkWidth / 2), y: r1(shape.foot - 1), width: r1(trunkWidth), height: r1(GROUND - shape.foot + 4) },
			outline: shape.outline,
			halves: null,
			frost: null,
			strands: shape.strands,
			bulbs: shape.bulbs,
			star: { path: starPath(spec.x, shape.tip - 4, 6.4, 2.7), x: r1(spec.x), y: r1(shape.tip - 4) },
			swayDelay
		};
	}
	const shape = cone(spec, rand);
	return {
		spec,
		trunk: { x: r1(spec.x - trunkWidth / 2), y: r1(shape.foot - 1), width: r1(trunkWidth), height: r1(GROUND - shape.foot + 4) },
		outline: shape.outline,
		halves: shape.halves,
		frost: shape.frost,
		strands: [],
		bulbs: [],
		star: null,
		swayDelay
	};
}

/* A low snow bank: deep at the page edge, thinning to nothing toward the logo. */
function bank(seed: number): string {
	const rand = random(seed);
	let d = `M0 ${GROVE_HEIGHT}L${pt(0, GROUND - 3)}`;
	const steps = 6;
	for (let i = 1; i <= steps; i += 1) {
		const x = (GROVE_WIDTH * i) / steps;
		const fade = i / steps;
		const y = GROUND - 3 + fade * fade * 9 + (i === steps ? 0 : (rand() - 0.5) * 3);
		const midX = x - GROVE_WIDTH / steps / 2;
		d += `Q${pt(midX, y - 3 - rand() * 3 * (1 - fade))} ${pt(x, i === steps ? GROVE_HEIGHT - 2 : y)}`;
	}
	return `${d}L${GROVE_WIDTH} ${GROVE_HEIGHT}Z`;
}

export interface Gift {
	x: number;
	width: number;
	height: number;
	tone: 'blue' | 'red';
}

export interface Snowman {
	x: number;
}

export interface Grove {
	back: Tree[];
	front: Tree[];
	bank: string;
	gifts: Gift[];
	snowman: Snowman | null;
	/** Little glints on the snow bank. */
	glints: { x: number; y: number; delay: number }[];
}

function grove(specs: TreeSpec[], extras: Pick<Grove, 'gifts' | 'snowman' | 'glints'>, seed: number): Grove {
	const trees = specs.map(tree);
	return {
		back: trees.filter((item) => item.spec.layer === 'back'),
		front: trees.filter((item) => item.spec.layer === 'front'),
		bank: bank(seed),
		...extras
	};
}

/* Left corner: the spiral tree with presents at its foot. The trees nearest
   the page edge stay low, clear of the Home button above them. */
export const LEFT_GROVE: Grove = grove(
	[
		{ kind: 'cone', x: 52, height: 62, width: 32, layer: 'back', seed: 11 },
		{ kind: 'cone', x: 178, height: 78, width: 38, layer: 'back', seed: 12 },
		{ kind: 'cone', x: 238, height: 50, width: 26, layer: 'back', seed: 13 },
		{ kind: 'cone', x: 22, height: 50, width: 28, layer: 'front', seed: 14 },
		{ kind: 'spiral', x: 126, height: 104, width: 62, layer: 'front', seed: 15 },
		{ kind: 'cone', x: 206, height: 68, width: 36, layer: 'front', seed: 16 },
		{ kind: 'cone', x: 262, height: 40, width: 22, layer: 'front', seed: 17 }
	],
	{
		gifts: [
			{ x: 146, width: 17, height: 13, tone: 'blue' },
			{ x: 164, width: 12, height: 9, tone: 'red' }
		],
		snowman: null,
		glints: [
			{ x: 40, y: 114, delay: 0.4 },
			{ x: 96, y: 112, delay: 2.1 },
			{ x: 232, y: 116, delay: 1.3 }
		]
	},
	21
);

/* Right corner: a spiral tree, a snowman, and lower cones toward the logo. */
export const RIGHT_GROVE: Grove = grove(
	[
		{ kind: 'cone', x: 46, height: 68, width: 34, layer: 'back', seed: 31 },
		{ kind: 'cone', x: 152, height: 60, width: 30, layer: 'back', seed: 32 },
		{ kind: 'cone', x: 226, height: 46, width: 24, layer: 'back', seed: 33 },
		{ kind: 'cone', x: 20, height: 54, width: 30, layer: 'front', seed: 34 },
		{ kind: 'spiral', x: 92, height: 94, width: 56, layer: 'front', seed: 35 },
		{ kind: 'cone', x: 196, height: 60, width: 32, layer: 'front', seed: 36 },
		{ kind: 'cone', x: 250, height: 36, width: 20, layer: 'front', seed: 37 }
	],
	{
		gifts: [],
		snowman: { x: 146 },
		glints: [
			{ x: 60, y: 113, delay: 1.7 },
			{ x: 178, y: 115, delay: 0.2 },
			{ x: 224, y: 116, delay: 2.8 }
		]
	},
	41
);
