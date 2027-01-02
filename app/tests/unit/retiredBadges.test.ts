/* Badge services that are switched off (lib/retiredBadges). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetCommunityBadgeCache, resolveTwitchCommunityBadges } from '@/lib/communityBadges';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { missingBadgeServices } from '@/lib/missingBadges';
import { isRetiredBadge, isRetiredBadgeArt, isRetiredProvider } from '@/lib/retiredBadges';

const json = (body: unknown, ok = true) => new Response(JSON.stringify(body), { status: ok ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
const CUSTOM = { badgeId: 'mine', tooltip: 'Mine', userId: '123', username: 'viewer', image3: 'https://cdn.chatterinohomies.com/badges/mine/72.webp' };

describe('custom Chatterino Homies badges, off while their pictures are refused', () => {
  beforeEach(() => {
    __resetCommunityBadgeCache();
    vi.restoreAllMocks();
  });

  it('asks for no list and draws none of them, and keeps the other Homies badges', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      if (url === 'https://chatterinohomies.com/api/badges/list') return json({ badges: [CUSTOM] });
      if (url === 'https://itzalex.github.io/badges') {
        return json({ badges: [{ id: 'supporter', tooltip: 'Homies Supporter', image3: 'https://itzalex.github.io/badgesusers/supporter2/badge3x.png', users: ['123'] }] });
      }
      return json({}, false);
    }));
    const badges = await resolveTwitchCommunityBadges({ userId: '123', login: 'viewer', displayName: 'viewer' });
    expect(badges.map((badge) => badge.type)).toEqual(['community:homies:supporter']);
    expect(asked.some((url) => url.includes('chatterinohomies.com'))).toBe(false);
  });

  it('drops one that was stored earlier, by its provider or its picture', () => {
    expect(isRetiredProvider('custom-homies')).toBe(true);
    expect(isRetiredBadge({ type: 'community:custom-homies:mine', url: 'https://example.com/mine.png' })).toBe(true);
    expect(isRetiredBadgeArt(CUSTOM.image3)).toBe(true);
    expect(isRetiredBadge({ type: 'community:homies:supporter', url: 'https://itzalex.github.io/badgesusers/supporter2/badge3x.png' })).toBe(false);
  });

  it('does not call Homies missing, as someone may have a custom badge', () => {
    const nobody = { identity: { userId: '1', login: 'viewer', displayName: 'Viewer' }, providers: {} } as unknown as PreviewIdentityResponse;
    const missing = missingBadgeServices(nobody).map((service) => service.name);
    expect(missing).not.toContain('Homies');
    expect(missing).toContain('Moltorino');
  });
});
