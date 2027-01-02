/* Badges given to the signed-in account that it hasn't opened (/api/badges/gifts). */

export type Gift = { id: string; title: string; url: string; worn: boolean };

/** Sent on window when a gift was opened or worn, so a badge list on the page reads again. */
export const BADGES_CHANGED = 'flosschat:badges-changed';

/** What /api/badges/gifts answered, keeping only well-formed gifts. */
export function parseGifts(body: unknown): { signedIn: boolean; gifts: Gift[] } {
	const value = (body ?? {}) as { signedIn?: unknown; gifts?: unknown };
	const gifts = (Array.isArray(value.gifts) ? value.gifts : []).flatMap((item: unknown) => {
		const { id, title, url, worn } = (item ?? {}) as Record<string, unknown>;
		if (typeof id !== 'string' || typeof title !== 'string' || typeof url !== 'string' || !url.startsWith('/')) return [];
		return [{ id, title, url, worn: worn === true }];
	});
	return { signedIn: value.signedIn === true, gifts };
}

/** POSTs to one of our own endpoints; true when it was saved. */
export async function postJson(url: string, payload: unknown): Promise<boolean> {
	try {
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
			cache: 'no-store'
		});
		return response.ok;
	} catch {
		return false;
	}
}
