import type { UnifiedBadge } from './types';

/* Old preview identities and restored messages can outlive a provider.
 * Check both the provider key and its artwork before creating any image,
 * including a fallback image on a badge from a different list.
 * No provider is retired at the moment: list one here, by its provider key
 * (`community:<key>:`) and the hosts of its artwork, to retire it. */
const RETIRED_PROVIDERS: readonly string[] = [];
const RETIRED_ART_HOSTS: readonly string[] = [];

export function isRetiredBadge(badge: Pick<UnifiedBadge, 'type' | 'url' | 'fallbackUrl'>): boolean {
  const provider = /^community:([^:]+)/i.exec(badge.type.trim())?.[1]?.toLowerCase();
  return (provider !== undefined && RETIRED_PROVIDERS.includes(provider))
    || isRetiredBadgeArt(badge.url) || isRetiredBadgeArt(badge.fallbackUrl);
}

export function isRetiredBadgeArt(url: string | undefined): boolean {
  if (!url || !RETIRED_ART_HOSTS.length) return false;
  try {
    const host = new URL(url, 'https://flosschat.invalid').hostname.replace(/\.$/, '').toLowerCase();
    return RETIRED_ART_HOSTS.some((retired) => host === retired || host.endsWith(`.${retired}`));
  } catch {
    return false;
  }
}
