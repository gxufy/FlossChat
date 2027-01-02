/*
 * Small fireworks over the New Year skyline: a rocket climbs, slows and
 * bursts into sparks that spread, sag and go out. Only the numbers, kept
 * apart from the canvas so they can be tested. Sizes follow the height of the
 * sky they are in, so they fit a phone's header too.
 */

export const FIREWORK_COLORS = ['#ffcf5c', '#eef3ff', '#6d9fff'] as const;
export type FireworkColor = (typeof FIREWORK_COLORS)[number];

export interface Rocket {
	x: number;
	/** Where it starts and where it bursts. */
	from: number;
	to: number;
	/** Seconds since launch, and until it bursts. */
	age: number;
	climb: number;
	/** How far its sparks reach. */
	reach: number;
	color: FireworkColor;
}

export interface Spark {
	x: number;
	y: number;
	/** Where it burst from: its streak points back there. */
	fromX: number;
	fromY: number;
	/** px/s. */
	vx: number;
	vy: number;
	age: number;
	life: number;
	color: FireworkColor;
}

/** Air slows a spark; it covers its whole reach as it goes out. */
const DRAG = 2.6;
const GRAVITY = 0.2;
export const SPARKS = 44;

/** Seconds until the next rocket: one every few seconds, never a barrage. */
export function pauseBetween(rand: () => number): number {
	return 1.7 + rand() * 2.3;
}

/** A rocket for a sky of this size, bursting in its upper part and clear of its sides. */
export function makeRocket(rand: () => number, width: number, height: number): Rocket {
	const reach = height * (0.28 + rand() * 0.1);
	const side = Math.min(reach + 2, width / 2);
	return {
		x: side + rand() * (width - side * 2),
		from: height * 0.8,
		to: reach + 1 + rand() * height * 0.08,
		age: 0,
		climb: 0.75 + rand() * 0.25,
		reach,
		color: FIREWORK_COLORS[Math.min(FIREWORK_COLORS.length - 1, Math.floor(rand() * FIREWORK_COLORS.length))]
	};
}

/** Its height now: fast off the ground, slowing to the burst. */
export function rocketY(rocket: Rocket): number {
	const t = Math.min(1, rocket.age / rocket.climb);
	return rocket.from + (rocket.to - rocket.from) * (1 - (1 - t) * (1 - t));
}

/** The burst: sparks thrown evenly around a ball, so some fly toward you and seem slower. */
export function burst(rand: () => number, rocket: Rocket): Spark[] {
	return Array.from({ length: SPARKS }, (_, index) => {
		const angle = ((index + rand() * 0.6) / SPARKS) * Math.PI * 2;
		const speed = rocket.reach * DRAG * (index % 2 === 0 ? 0.42 + rand() * 0.28 : 0.8 + rand() * 0.2);
		return {
			x: rocket.x,
			y: rocket.to,
			fromX: rocket.x,
			fromY: rocket.to,
			vx: Math.cos(angle) * speed,
			vy: Math.sin(angle) * speed,
			age: 0,
			life: 1 + rand() * 0.6,
			/* A few pale sparks in every burst. */
			color: rand() < 0.2 ? FIREWORK_COLORS[1] : rocket.color
		};
	});
}

/** Moves a spark on by `dt` seconds; false once it has gone out. */
export function moveSpark(spark: Spark, dt: number, height: number): boolean {
	spark.age += dt;
	const slow = Math.exp(-DRAG * dt);
	spark.vx *= slow;
	spark.vy = spark.vy * slow + GRAVITY * height * dt;
	spark.x += spark.vx * dt;
	spark.y += spark.vy * dt;
	return spark.age < spark.life;
}

/** The tail end of its streak: long as it flies out, shorter as it slows. */
export function sparkTail(spark: Spark): { x: number; y: number } {
	const back = 0.62 * (1 - spark.age / spark.life);
	return { x: spark.x + (spark.fromX - spark.x) * back, y: spark.y + (spark.fromY - spark.y) * back };
}

/** How bright a spark is: full at first, then fading out. */
export function sparkAlpha(spark: Spark): number {
	const left = Math.max(0, 1 - spark.age / spark.life);
	return Math.min(1, left * 1.9);
}
