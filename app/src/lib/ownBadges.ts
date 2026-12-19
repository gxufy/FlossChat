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
  resolveTwitchCommunityBadgesWithoutJilChat,
  resolveTwitchJilChatBadgesDetailed,
} from '@/lib/communityBadges';
import { previewBadgeRenderOptions } from '@/lib/limerinoBadges';
import type { UnifiedBadge } from '@/lib/types';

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
  community: (account: OwnBadgesAccount) => Promise<UnifiedBadge[]>;
  jilChat: (userId: string) => Promise<{ badges: UnifiedBadge[]; authoritative: boolean }>;
};

async function badgesOnlyIdentity(login: string): Promise<PreviewIdentityResponse | null> {
  const response = await fetch(`/api/twitch/preview-identity?${new URLSearchParams({ login, scope: 'badges' })}`);
  if (!response.ok) return null;
  return parsePreviewIdentityResponse(await response.json().catch(() => null));
}

const defaultLookups: OwnBadgesLookups = {
  identity: badgesOnlyIdentity,
  community: (account) =>
    resolveTwitchCommunityBadgesWithoutJilChat(
      { userId: account.id, login: account.login, displayName: account.displayName, awaitWydios: true },
      previewBadgeRenderOptions()
    ),
  jilChat: (userId) => resolveTwitchJilChatBadgesDetailed(userId),
};

/**
 * Look up the account's badges. `onUpdate` gets what is known so far: first
 * what this browser kept (if anything), then again each time a lookup
 * answers. Returns a function that stops further updates.
 */
export function loadOwnBadges(
  account: OwnBadgesAccount,
  onUpdate: (response: PreviewIdentityResponse) => void,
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

  const current = (): PreviewIdentityResponse => ({ ...base, communityBadges: [...community, ...jilChat] });
  const emit = () => {
    if (!stopped) onUpdate(current());
  };
  if (stored) emit();

  const identity = lookups
    .identity(account.login)
    .then((response) => {
      if (!response || response.identity.userId !== account.id) return;
      base = { identity: response.identity, providers: response.providers };
      identityLoaded = true;
      emit();
    })
    .catch(() => undefined);
  const communityLookup = lookups
    .community(account)
    .then((badges) => {
      community = badges.filter((badge) => !isJilChat(badge));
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
