/* Claiming a seasonal badge (lib/seasonalBadges), on /badges and /support. */
import type { SeasonalBadge } from '@/lib/seasonalBadges';

/** What the claim card offers this visitor. 'loading': not known yet. */
export type ClaimState = 'loading' | 'signed-out' | 'locked' | 'ready' | 'saving' | 'claimed';

export type ClaimResult = { ok: true } | { ok: false; signedOut: boolean; error: string | null };

/**
 * When the card's countdown ends: midnight after the badge's last day, where
 * the visitor is. The server keeps it open a little longer, until that day is
 * over everywhere.
 */
export function claimEnds({ closesAt }: Pick<SeasonalBadge, 'closesAt'>): Date {
	const closes = new Date(closesAt);
	return new Date(closes.getUTCFullYear(), closes.getUTCMonth(), closes.getUTCDate());
}

/** Claims it for the signed-in account. */
export async function claimBadge(badgeId: string): Promise<ClaimResult> {
	try {
		const response = await fetch('/api/badges/unlock', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ badgeId }),
			cache: 'no-store'
		});
		if (response.ok) return { ok: true };
		const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
		return { ok: false, signedOut: response.status === 401, error: typeof body?.error === 'string' ? body.error : null };
	} catch {
		return { ok: false, signedOut: false, error: null };
	}
}
