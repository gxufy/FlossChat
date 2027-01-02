import type { UnifiedBadge } from './types';

/* Old preview identities and restored messages can outlive a provider.
 * Check both the provider key and its artwork before creating any image,
 * including a fallback image on a badge from a different list.
 * List a provider here, by its provider key (`community:<key>:`) and the
 * hosts of its artwork, to retire it or to switch it off while it is down;
 * its list is then not asked for either.
 *
 * Off for now: the custom Chatterino Homies badges. Since 2 Jan 2027 their
 * list answers but every picture is refused (403), so each one held a space
 * that closed again. Empty both lists once the pictures load. */
const RETIRED_PROVIDERS: readonly string[] = ['custom-homies'];
const RETIRED_ART_HOSTS: readonly string[] = ['cdn.chatterinohomies.com'];

/** Whether a provider, by its key, is switched off. */
export function isRetiredProvider(provider: string | undefined): boolean {
  return provider !== undefined && RETIRED_PROVIDERS.includes(provider);
}

export function isRetiredBadge(badge: Pick<UnifiedBadge, 'type' | 'url' | 'fallbackUrl'>): boolean {
  const provider = /^community:([^:]+)/i.exec(badge.type.trim())?.[1]?.toLowerCase();
  return isRetiredProvider(provider)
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
