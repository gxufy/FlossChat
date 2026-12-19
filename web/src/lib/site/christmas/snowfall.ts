/*
 * Falling snow for the December site pages: the flakes' numbers, kept apart
 * from the canvas so they can be tested. Each flake has a depth: near flakes
 * are bigger, brighter and fall faster than far ones, and all of them drift
 * with one slowly changing breeze.
 */

export interface Flake {
	x: number;
	y: number;
	/** Radius in CSS pixels. */
	size: number;
	/** Fall speed, px/s. */
	fall: number;
	/** Side-to-side swing, px. */
	swing: number;
	/** Swings per second. */
	pace: number;
	phase: number;
	alpha: number;
}

/** About one flake per 11,000 px² of window, never fewer than 40 or more than 170. */
export function flakeCount(width: number, height: number): number {
	return Math.round(Math.min(170, Math.max(40, (width * height) / 11000)));
}

/** A new flake: anywhere in the window (the first fill), or just above it. */
export function makeFlake(rand: () => number, width: number, height: number, anywhere: boolean): Flake {
	const depth = rand();
	const size = 0.8 + depth * depth * 1.9;
	return {
		x: rand() * width,
		y: anywhere ? rand() * height : -size * 2 - rand() * 60,
		size,
		fall: 16 + depth * 44 + rand() * 8,
		swing: 5 + rand() * 20,
		pace: 0.12 + rand() * 0.22,
		phase: rand() * Math.PI * 2,
		alpha: 0.35 + depth * 0.55
	};
}

/** The breeze at a moment, px/s: a slow push one way and then the other. */
export function breeze(seconds: number): number {
	return Math.sin(seconds * 0.05) * 9 + Math.sin(seconds * 0.13 + 1.3) * 4;
}

/**
 * Moves a flake on by `dt` seconds. A flake that has fallen out of the bottom
 * starts again above the top; one blown off a side comes back on the other.
 */
export function moveFlake(flake: Flake, dt: number, wind: number, width: number, height: number, rand: () => number): void {
	flake.y += flake.fall * dt;
	flake.x += wind * dt * (0.45 + flake.size / 3);
	const margin = flake.swing + flake.size * 2;
	if (flake.y - flake.size * 2 > height) Object.assign(flake, makeFlake(rand, width, height, false));
	else if (flake.x > width + margin) flake.x -= width + margin * 2;
	else if (flake.x < -margin) flake.x += width + margin * 2;
}

/** Where a flake is drawn: its path plus its swing. */
export function flakeX(flake: Flake, seconds: number): number {
	return flake.x + Math.sin(seconds * flake.pace * Math.PI * 2 + flake.phase) * flake.swing;
}
