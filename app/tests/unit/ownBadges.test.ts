import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import {
  OWN_BADGES_KEEP_MS,
  forgetOwnBadges,
  loadOwnBadges,
  storedOwnBadges,
  type OwnBadgesLookups,
} from '@/lib/ownBadges';
import { __resetCommunityBadgeCache } from '@/lib/communityBadges';
import { missingBadgeServices } from '@/lib/missingBadges';
import type { UnifiedBadge } from '@/lib/types';

const ACCOUNT = { id: '42', login: 'viewer', displayName: 'Viewer' };
const KEY = 'flosschat:own-badges:v1:42';

const identity = (badgeUrl = 'https://cdn.example/prime.png'): PreviewIdentityResponse => ({
  identity: { userId: '42', login: 'viewer', displayName: 'Viewer', chatColor: '#FF7A00' },
  providers: {
    Twitch: {
      status: 'loaded',
      resources: { globalBadges: {}, channelBadges: {}, ownedBadges: [{ type: 'premium', version: '1', url: badgeUrl, title: 'Prime' }] },
    },
  },
});

const chatterino: UnifiedBadge = { type: 'community:chatterino:top', title: 'Top', url: 'https://cdn.example/chatterino.png' };
const previews: UnifiedBadge = { type: 'community:previews:m12', title: 'Previews', url: '/badges/previews/badge_m12.webp' };
const jilChat: UnifiedBadge = { type: 'community:jilchat:owl', title: 'Owl', url: 'https://cdn.example/owl.png' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function lookups() {
  const identityAnswer = deferred<PreviewIdentityResponse | null>();
  const communityAnswer = deferred<UnifiedBadge[]>();
  const jilChatAnswer = deferred<{ badges: UnifiedBadge[]; authoritative: boolean }>();
  const calls: string[] = [];
  const failed: string[] = [];
  const api: OwnBadgesLookups = {
    identity: (login) => {
      calls.push(`identity:${login}`);
      return identityAnswer.promise;
    },
    community: async (account, failedServices) => {
      calls.push(`community:${account.id}:${account.login}:${account.displayName}`);
      const badges = await communityAnswer.promise;
      for (const key of failed) failedServices.add(key);
      return badges;
    },
    jilChat: (userId) => {
      calls.push(`jilchat:${userId}`);
      return jilChatAnswer.promise;
    },
  };
  return { api, calls, failed, identityAnswer, communityAnswer, jilChatAnswer };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const communityTypes = (response: PreviewIdentityResponse | undefined) =>
  (response?.communityBadges ?? []).map((badge) => badge.type);

function keepInStorage(response: PreviewIdentityResponse, savedAt = Date.now()) {
  localStorage.setItem(KEY, JSON.stringify({ savedAt, response }));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('own badges on /badges', () => {
  it('keeps bChat badges in the previous identity (the card shows them hidden) and the cache as it was', () => {
    const bchat = { type: 'community:bchat:admins', url: 'https://cdn.example/bchat.png' };
    keepInStorage({ ...identity(), communityBadges: [bchat, chatterino] });
    const original = localStorage.getItem(KEY);
    expect(storedOwnBadges(ACCOUNT)?.communityBadges).toEqual([bchat, chatterino]);
    expect(localStorage.getItem(KEY)).toBe(original);
  });

  it('starts all three lookups at once, from the session account alone', () => {
    const { api, calls } = lookups();
    loadOwnBadges(ACCOUNT, () => {}, api);
    expect(calls).toEqual(['identity:viewer', 'community:42:viewer:Viewer', 'jilchat:42']);
  });

  it('shows each answer as it arrives, in any order', async () => {
    const { api, identityAnswer, communityAnswer, jilChatAnswer } = lookups();
    const updates: PreviewIdentityResponse[] = [];
    loadOwnBadges(ACCOUNT, (response) => updates.push(response), api);
    expect(updates).toHaveLength(0);

    communityAnswer.resolve([chatterino, previews]);
    await settle();
    expect(updates.at(-1)?.identity.userId).toBe('42');
    expect(updates.at(-1)?.providers).toEqual({});
    expect(communityTypes(updates.at(-1))).toEqual(['community:chatterino:top', 'community:previews:m12']);

    jilChatAnswer.resolve({ badges: [jilChat], authoritative: true });
    await settle();
    expect(communityTypes(updates.at(-1))).toEqual([
      'community:chatterino:top', 'community:previews:m12', 'community:jilchat:owl',
    ]);

    identityAnswer.resolve(identity());
    await settle();
    expect(updates.at(-1)?.providers.Twitch?.resources.ownedBadges?.[0]?.title).toBe('Prime');
    expect(updates.at(-1)?.identity.chatColor).toBe('#FF7A00');
    expect(communityTypes(updates.at(-1))).toHaveLength(3);
  });

  it('keeps the full answer, and the next visit shows it before any lookup answers', async () => {
    const first = lookups();
    loadOwnBadges(ACCOUNT, () => {}, first.api);
    first.identityAnswer.resolve(identity());
    first.communityAnswer.resolve([chatterino, previews]);
    first.jilChatAnswer.resolve({ badges: [jilChat], authoritative: true });
    await settle();
    expect(storedOwnBadges(ACCOUNT)?.providers.Twitch?.resources.ownedBadges?.[0]?.title).toBe('Prime');

    const second = lookups();
    const updates: PreviewIdentityResponse[] = [];
    loadOwnBadges(ACCOUNT, (response) => updates.push(response), second.api);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.providers.Twitch?.resources.ownedBadges?.[0]?.title).toBe('Prime');
    expect(communityTypes(updates[0])).toEqual([
      'community:chatterino:top', 'community:previews:m12', 'community:jilchat:owl',
    ]);

    /* Fresh answers replace it; a JilChat lookup that was skipped keeps the
       JilChat badge it had. */
    second.communityAnswer.resolve([previews]);
    second.jilChatAnswer.resolve({ badges: [], authoritative: false });
    second.identityAnswer.resolve(identity('https://cdn.example/turbo.png'));
    await settle();
    expect(communityTypes(updates.at(-1))).toEqual(['community:previews:m12', 'community:jilchat:owl']);
    expect(updates.at(-1)?.providers.Twitch?.resources.ownedBadges?.[0]?.url).toBe('https://cdn.example/turbo.png');
    expect(communityTypes(storedOwnBadges(ACCOUNT) ?? undefined)).toEqual(['community:previews:m12', 'community:jilchat:owl']);
  });

  it('a JilChat answer that says none takes the old JilChat badge away', async () => {
    keepInStorage({ ...identity(), communityBadges: [chatterino, jilChat] });
    const { api, jilChatAnswer } = lookups();
    const updates: PreviewIdentityResponse[] = [];
    loadOwnBadges(ACCOUNT, (response) => updates.push(response), api);
    jilChatAnswer.resolve({ badges: [], authoritative: true });
    await settle();
    expect(communityTypes(updates.at(-1))).toEqual(['community:chatterino:top']);
  });

  it('keeps nothing until both the identity and the community badges answered', async () => {
    const failed = lookups();
    loadOwnBadges(ACCOUNT, () => {}, failed.api);
    failed.identityAnswer.resolve(null);
    failed.communityAnswer.resolve([chatterino]);
    failed.jilChatAnswer.resolve({ badges: [], authoritative: true });
    await settle();
    expect(localStorage.getItem(KEY)).toBeNull();

    const broken = lookups();
    loadOwnBadges(ACCOUNT, () => {}, broken.api);
    broken.identityAnswer.resolve(identity());
    broken.communityAnswer.reject(new Error('offline'));
    broken.jilChatAnswer.reject(new Error('offline'));
    await settle();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('never calls a service missing when they have its badge but show none, and drops the badge it kept', async () => {
    const moltorino: UnifiedBadge = { type: 'community:moltorino:supporter', title: 'Supporter', url: 'https://cdn.example/moltorino.webp' };
    keepInStorage({ ...identity(), communityBadges: [chatterino, moltorino] });
    const { api, communityAnswer } = lookups();
    const updates: Array<{ response: PreviewIdentityResponse; unchecked: ReadonlySet<string> }> = [];
    loadOwnBadges(ACCOUNT, (response, unchecked) => updates.push({ response, unchecked }), {
      ...api,
      showingNone: (userId) => (userId === '42' ? ['moltorino'] : []),
    });
    communityAnswer.resolve([chatterino]);
    await settle();
    const { response, unchecked } = updates.at(-1)!;
    expect(communityTypes(response)).toEqual(['community:chatterino:top']);
    const missing = missingBadgeServices(response, unchecked).map((service) => service.name);
    expect(missing).not.toContain('Moltorino');
    expect(missing).toContain('Bluzyrino');
  });

  it('says which services have not answered, and keeps what was known of the ones that failed', async () => {
    const wydios: UnifiedBadge = { type: 'community:wydios:supporter', title: 'Supporter', url: 'https://cdn.example/wydios.gif' };
    const sevenTV = { status: 'loaded', resources: { globalEmotes: [], channelEmotes: [], personalEmotes: [], paint: null, badge: { id: 'sub', name: 'Subscriber', image: 'https://cdn.7tv.app/badge/sub/3x.webp' } } };
    keepInStorage({ ...identity(), providers: { ...identity().providers, '7TV': sevenTV } as never, communityBadges: [chatterino, wydios] });
    const { api, failed, identityAnswer, communityAnswer, jilChatAnswer } = lookups();
    failed.push('wydios', '7overlay');
    const updates: Array<{ response: PreviewIdentityResponse; unchecked: ReadonlySet<string> }> = [];
    loadOwnBadges(ACCOUNT, (response, unchecked) => updates.push({ response, unchecked }), api);
    /* What this browser kept, before anything has answered. */
    expect([...updates[0]!.unchecked]).toEqual(expect.arrayContaining(['7tv', 'chatterino', 'jilchat', 'wydios']));

    communityAnswer.resolve([previews]);
    await settle();
    expect([...updates.at(-1)!.unchecked].sort()).toEqual(['7overlay', '7tv', 'jilchat', 'wydios']);
    /* Chatterino answered: none now. Wydios could not be asked. */
    expect(communityTypes(updates.at(-1)!.response)).toEqual(['community:previews:m12', 'community:wydios:supporter']);

    identityAnswer.resolve({ ...identity(), providers: { ...identity().providers, '7TV': { ...sevenTV, status: 'failed', resources: { ...sevenTV.resources, badge: null } } } as never });
    await settle();
    expect(updates.at(-1)!.unchecked.has('7tv')).toBe(true);
    expect(updates.at(-1)!.response.providers['7TV']?.resources.badge?.id).toBe('sub');

    jilChatAnswer.resolve({ badges: [], authoritative: true });
    await settle();
    expect([...updates.at(-1)!.unchecked].sort()).toEqual(['7overlay', '7tv', 'wydios']);
  });

  it('calls no badge missing when not one service can be reached', async () => {
    vi.useFakeTimers();
    __resetCommunityBadgeCache();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    keepInStorage({ ...identity(), communityBadges: [] });
    const missing: string[][] = [];
    loadOwnBadges(ACCOUNT, (response, unchecked) => {
      /* JilTV's look is the page's own lookup. */
      missing.push(missingBadgeServices(response, new Set([...unchecked, 'jiltv'])).map((service) => service.name));
    });
    await vi.advanceTimersByTimeAsync(60_000);
    vi.unstubAllGlobals();
    __resetCommunityBadgeCache();
    expect(missing.length).toBeGreaterThan(1);
    expect(missing.at(-1)).toEqual([]);
  });

  it('has nothing unchecked once every service answered', async () => {
    const { api, identityAnswer, communityAnswer, jilChatAnswer } = lookups();
    let last: ReadonlySet<string> | null = null;
    loadOwnBadges(ACCOUNT, (_response, unchecked) => { last = unchecked; }, api);
    communityAnswer.resolve([]);
    jilChatAnswer.resolve({ badges: [], authoritative: true });
    identityAnswer.resolve({ ...identity(), providers: { '7TV': { status: 'loaded', resources: { globalEmotes: [], channelEmotes: [], personalEmotes: [], paint: null, badge: null } } } as never });
    await settle();
    expect([...last!]).toEqual([]);
  });

  it('ignores an identity for another account', async () => {
    const { api, identityAnswer } = lookups();
    const updates: PreviewIdentityResponse[] = [];
    loadOwnBadges(ACCOUNT, (response) => updates.push(response), api);
    identityAnswer.resolve({ ...identity(), identity: { userId: '7', login: 'viewer', displayName: 'Viewer' } });
    await settle();
    expect(updates).toHaveLength(0);
  });

  it('stops updating once stopped', async () => {
    const { api, identityAnswer, communityAnswer } = lookups();
    const updates: PreviewIdentityResponse[] = [];
    const stop = loadOwnBadges(ACCOUNT, (response) => updates.push(response), api);
    stop();
    identityAnswer.resolve(identity());
    communityAnswer.resolve([chatterino]);
    await settle();
    expect(updates).toHaveLength(0);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('drops a kept answer that is too old, from the future, unreadable or for someone else', () => {
    const now = Date.now();
    keepInStorage(identity(), now - OWN_BADGES_KEEP_MS - 1);
    expect(storedOwnBadges(ACCOUNT, now)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();

    keepInStorage(identity(), now + 60_000);
    expect(storedOwnBadges(ACCOUNT, now)).toBeNull();

    keepInStorage({ ...identity(), communityBadges: [{ type: 'community:x:y', url: 'javascript:alert(1)' }] });
    expect(storedOwnBadges(ACCOUNT)).toBeNull();

    localStorage.setItem(KEY, '{not json');
    expect(storedOwnBadges(ACCOUNT)).toBeNull();

    keepInStorage({ ...identity(), identity: { userId: '7', login: 'other', displayName: 'Other' } });
    expect(storedOwnBadges(ACCOUNT)).toBeNull();

    keepInStorage(identity(), now - OWN_BADGES_KEEP_MS + 60_000);
    expect(storedOwnBadges(ACCOUNT, now)?.identity.userId).toBe('42');
  });

  it('forgets the kept answer on sign-out', () => {
    keepInStorage(identity());
    forgetOwnBadges('42');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
