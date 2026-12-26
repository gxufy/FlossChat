/*
 * Seasonal looks for the FlossChat site pages. A season is picked from the
 * visitor's own date, so it starts and ends at their local midnight. The OBS
 * overlay never reads this.
 *
 * `?season=<name>` shows a season in any month (for checking a look before it
 * starts) and `?season=off` hides it.
 */

export const SEASONS = ['christmas', 'newyear'] as const;
export type Season = (typeof SEASONS)[number];

/** The season for a date: Christmas from 1 to 25 December, then New Year until 7 January. */
export function seasonFor(date: Date): Season | null {
	const day = date.getDate();
	if (date.getMonth() === 11) return day <= 25 ? 'christmas' : 'newyear';
	return date.getMonth() === 0 && day <= 7 ? 'newyear' : null;
}

/** The year being welcomed: in December the next one. */
export function yearWelcomed(date: Date): number {
	return date.getFullYear() + (date.getMonth() === 11 ? 1 : 0);
}

/** The season to show: the `?season=` choice when it names one, else the date's. */
export function activeSeason(date: Date, search: string): Season | null {
	const asked = new URLSearchParams(search).get('season')?.trim().toLowerCase();
	if (asked === 'off' || asked === 'none') return null;
	if (asked && (SEASONS as readonly string[]).includes(asked)) return asked as Season;
	return seasonFor(date);
}
