/** One number of the countdown, with its unit. */
export interface CountdownPart {
	unit: 'd' | 'h' | 'm' | 's';
	/** Two digits, except the first number's. */
	value: string;
}

/**
 * The time left until `year` begins where the visitor is: midnight on
 * 1 January by their own clock and time zone. Starts at the largest unit still
 * running; null once the year has begun.
 */
export function timeUntil(year: number, now: Date): CountdownPart[] | null {
	return countdownTo(new Date(year, 0, 1), now);
}

/** The time left until `end`, the same way. */
export function countdownTo(end: Date, now: Date): CountdownPart[] | null {
	const left = Math.ceil((end.getTime() - now.getTime()) / 1000);
	if (left <= 0) return null;
	const all = [
		{ unit: 'd', value: Math.floor(left / 86400) },
		{ unit: 'h', value: Math.floor(left / 3600) % 24 },
		{ unit: 'm', value: Math.floor(left / 60) % 60 },
		{ unit: 's', value: left % 60 }
	] as const;
	const running = all.slice(all.findIndex(({ value }) => value > 0));
	return running.map(({ unit, value }, index) => ({ unit, value: index ? String(value).padStart(2, '0') : String(value) }));
}
