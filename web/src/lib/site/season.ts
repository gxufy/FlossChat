/*
 * Seasonal looks for the FlossChat site pages. A season is picked from the
 * visitor's own date, so it starts and ends at their local midnight. The OBS
 * overlay never reads this.
 *
 * `?season=<name>` shows a season in any month (for checking a look before it
 * starts) and `?season=off` hides it.
 */

export const SEASONS = ['christmas'] as const;
export type Season = (typeof SEASONS)[number];

/** The season for a date: December is Christmas. */
export function seasonFor(date: Date): Season | null {
	return date.getMonth() === 11 ? 'christmas' : null;
}

/** The season to show: the `?season=` choice when it names one, else the date's. */
export function activeSeason(date: Date, search: string): Season | null {
	const asked = new URLSearchParams(search).get('season')?.trim().toLowerCase();
	if (asked === 'off' || asked === 'none') return null;
	if (asked && (SEASONS as readonly string[]).includes(asked)) return asked as Season;
	return seasonFor(date);
}
