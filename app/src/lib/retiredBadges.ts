import type { UnifiedBadge } from './types';

/* Old preview identities and restored messages can outlive a provider.
 * Check both the provider key and its artwork before creating any image,
 * including a fallback image on a badge from a different list. */
export function isRetiredBadge(badge: Pick<UnifiedBadge, 'type' | 'url' | 'fallbackUrl'>): boolean {
  return /^community:bchat(?::|$)/i.test(badge.type.trim())
    || isRetiredBadgeArt(badge.url) || isRetiredBadgeArt(badge.fallbackUrl);
}

export function isRetiredBadgeArt(url: string | undefined): boolean {
  if (!url || !/itsbr0dyy\.dev/i.test(url)) return false;
  try {
    const host = new URL(url, 'https://flosschat.invalid').hostname;
    return /(?:^|\.)itsbr0dyy\.dev\.?$/i.test(host);
  } catch {
    return false;
  }
}
