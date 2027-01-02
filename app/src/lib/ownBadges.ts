/*
 * The signed-in chatter's own badges and name style for /badges, fast.
 *
 * Three lookups start together from the session's Twitch account: a
 * badges-only identity (Twitch, FFZ, BTTV and 7TV badges and the 7TV paint,
 * without any emote catalog), the community badges and JilChat. Each answer
 * is shown as it arrives. The last full answer is kept in this browser, so a
 * return visit shows the badges at once and then refreshes them.
 *
 * Browser-only.
 */
import { parsePersistedPreviewIdentity } from '@/features/multichat/previewIdentityClient';
import { parsePreviewIdentityResponse, type PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import {
  badgeServicesShowingNone,
  resolveTwitchCommunityBadgesWithoutJilChat,
  resolveTwitchJilChatBadgesDetailed,
} from '@/lib/communityBadges';
import { previewBadgeRenderOptions } from '@/lib/limerinoBadges';
import type { UnifiedBadge } from '@/lib/types';
import { FLOSSCHAT_PROVIDER_KIND } from '@/lib/viewerBadgeLayout';

export type OwnBadgesAccount = { id: string; login: string; displayName: string };

const STORAGE_PREFIX = 'flosschat:own-badges:v1:';
/** Kept for a month: only used to draw at once; every visit refreshes it. */
export const OWN_BADGES_KEEP_MS = 30 * 24 * 60 * 60_000;

type CommunityBadges = NonNullable<PreviewIdentityResponse['communityBadges']>;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isJilChat(badge: { type: string }): boolean {
  return badge.type.startsWith('community:jilchat:');
}

/** The badge service's key in `community:<key>:<id>`. */
function serviceOf(badge: { type: string }): string {
  return badge.type.split(':')[1] ?? '';
}

/** What this browser last saw for the account, or null. */
export function storedOwnBadges(account: OwnBadgesAccount, now = Date.now()): PreviewIdentityResponse | null {
  const store = storage();
  if (!store) return null;
  const key = `${STORAGE_PREFIX}${account.id}`;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { savedAt?: unknown; response?: unknown };
    const fresh =
      typeof stored.savedAt === 'number' && stored.savedAt <= now && now - stored.savedAt <= OWN_BADGES_KEEP_MS;
    const response = fresh ? parsePersistedPreviewIdentity(stored.response) : null;
    if (!response || response.identity.userId !== account.id) {
      store.removeItem(key);
      return null;
    }
    return response;
  } catch {
    return null;
  }
}

function keep(account: OwnBadgesAccount, response: PreviewIdentityResponse): void {
  try {
    storage()?.setItem(`${STORAGE_PREFIX}${account.id}`, JSON.stringify({ savedAt: Date.now(), response }));
  } catch {
    /* Only a speed-up: a full or blocked storage changes nothing else. */
  }
}

/** Forget what this browser kept for the account (on sign-out). */
export function forgetOwnBadges(accountId: string): void {
  try {
    storage()?.removeItem(`${STORAGE_PREFIX}${accountId}`);
  } catch {
    /* Nothing to forget. */
  }
}

export type OwnBadgesLookups = {
  identity: (login: string) => Promise<PreviewIdentityResponse | null>;
  /** Adds the services that could not be asked to `failed`. */
  community: (account: OwnBadgesAccount, failed: Set<string>) => Promise<UnifiedBadge[]>;
  /** The services the account has a badge from but shows none of, once `community` answered. */
  showingNone?: (userId: string) => readonly string[];
  jilChat: (userId: string) => Promise<{ badges: UnifiedBadge[]; authoritative: boolean }>;
};

async function badgesOnlyIdentity(login: string): Promise<PreviewIdentityResponse | null> {
  const response = await fetch(`/api/twitch/preview-identity?${new URLSearchParams({ login, scope: 'badges' })}`);
  if (!response.ok) return null;
  return parsePreviewIdentityResponse(await response.json().catch(() => null));
}

const defaultLookups: OwnBadgesLookups = {
  identity: badgesOnlyIdentity,
  community: (account, failed) =>
    resolveTwitchCommunityBadgesWithoutJilChat(
      { userId: account.id, login: account.login, displayName: account.displayName, awaitLookups: true },
      previewBadgeRenderOptions(),
      failed
    ),
  showingNone: badgeServicesShowingNone,
  jilChat: (userId) => resolveTwitchJilChatBadgesDetailed(userId),
};

/**
 * Look up the account's badges. `onUpdate` gets what is known so far: first
 * what this browser kept (if anything), then again each time a lookup
 * answers. With it come the badge services (`community:<key>:` keys, and
 * `7tv`) that have not said what the account wears, so that no badge from
 * them is not taken for having none; what this browser kept of theirs stays.
 * A service whose badge the account has but shows none of stays among them.
 * JilTV's badge is looked up elsewhere. Returns a function that stops further
 * updates.
 */
export function loadOwnBadges(
  account: OwnBadgesAccount,
  onUpdate: (response: PreviewIdentityResponse, unchecked: ReadonlySet<string>) => void,
  lookups: OwnBadgesLookups = defaultLookups,
): () => void {
  let stopped = false;
  const stored = storedOwnBadges(account);
  let base: PreviewIdentityResponse = stored ?? {
    identity: { userId: account.id, login: account.login, displayName: account.displayName },
    providers: {},
  };
  let community: CommunityBadges = (stored?.communityBadges ?? []).filter((badge) => !isJilChat(badge));
  let jilChat: CommunityBadges = (stored?.communityBadges ?? []).filter(isJilChat);
  let identityLoaded = false;
  let communityLoaded = false;
  const unchecked = new Set(Object.keys(FLOSSCHAT_PROVIDER_KIND).filter((key) => key !== 'jiltv'));

  const current = (): PreviewIdentityResponse => ({ ...base, communityBadges: [...community, ...jilChat] });
  const emit = () => {
    if (!stopped) onUpdate(current(), new Set(unchecked));
  };
  if (stored) emit();

  const identity = lookups
    .identity(account.login)
    .then((response) => {
      if (!response || response.identity.userId !== account.id) return;
      const failed = (name: string) => response.providers[name as keyof typeof response.providers]?.status === 'failed';
      const known = Object.fromEntries(Object.entries(base.providers).filter(([name]) => failed(name)));
      base = { identity: response.identity, providers: { ...response.providers, ...known } };
      if (response.providers['7TV'] && !failed('7TV')) unchecked.delete('7tv');
      identityLoaded = true;
      emit();
    })
    .catch(() => undefined);
  const failedServices = new Set<string>();
  const communityLookup = lookups
    .community(account, failedServices)
    .then((badges) => {
      const found = new Set(badges.map(serviceOf));
      community = [
        ...badges.filter((badge) => !isJilChat(badge)),
        ...community.filter((badge) => failedServices.has(serviceOf(badge)) && !found.has(serviceOf(badge))),
      ];
      const showingNone = new Set(lookups.showingNone?.(account.id));
      for (const key of [...unchecked]) {
        if (key !== '7tv' && key !== 'jilchat' && !failedServices.has(key) && !showingNone.has(key)) unchecked.delete(key);
      }
      communityLoaded = true;
      emit();
    })
    .catch(() => undefined);
  const jilChatLookup = lookups
    .jilChat(account.id)
    .then(({ badges, authoritative }) => {
      /* A skipped or throttled lookup keeps what was known. */
      if (!authoritative) return;
      jilChat = badges.filter(isJilChat);
      unchecked.delete('jilchat');
      emit();
    })
    .catch(() => undefined);

  void Promise.allSettled([identity, communityLookup, jilChatLookup]).then(() => {
    if (!stopped && identityLoaded && communityLoaded) keep(account, current());
  });
  return () => {
    stopped = true;
  };
}
