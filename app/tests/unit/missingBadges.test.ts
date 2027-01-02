/* The supporters' card on /badges: badge services a viewer has no badge from. */
import { describe, expect, it, vi } from 'vitest';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { BADGE_PREVIEW_MAX, BADGE_SERVICES, missingBadgeServices, parseNewestBadges, serviceBadgePreview } from '@/lib/missingBadges';

/* Every provider on, whichever lib/retiredBadges has switched off for now (see retiredBadges.test.ts). */
vi.mock('@/lib/retiredBadges', async (original) => ({
  ...(await original<typeof import('@/lib/retiredBadges')>()),
  isRetiredProvider: () => false,
}));

const identity = (parts: Partial<Pick<PreviewIdentityResponse, 'providers' | 'communityBadges'>>) =>
  ({ identity: { userId: '1', login: 'viewer', displayName: 'Viewer' }, providers: {}, ...parts }) as unknown as PreviewIdentityResponse;
const names = (services: readonly { name: string }[]) => services.map((service) => service.name);

describe('badge services', () => {
  it('lists each service once, A to Z, with the site where its badges are got', () => {
    expect(names(BADGE_SERVICES)).toEqual([...names(BADGE_SERVICES)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    expect(new Set(BADGE_SERVICES.map((service) => service.url)).size).toBe(BADGE_SERVICES.length);
    expect(BADGE_SERVICES.every((service) => service.url.startsWith('https://'))).toBe(true);
    expect(BADGE_SERVICES.find((service) => service.name === 'FFZ')).toMatchObject({ url: 'https://www.frankerfacez.com', site: 'frankerfacez.com' });
    expect(BADGE_SERVICES.find((service) => service.name === '7TV')).toMatchObject({ url: 'https://7tv.app', site: '7tv.app' });
    expect(BADGE_SERVICES.find((service) => service.name === 'DankChat')).toMatchObject({ site: 'github.com/flex3r/DankChat' });
  });

  it('leaves out FlossChat\'s own badge and Twitch\'s, and keeps Homies as one', () => {
    expect(names(BADGE_SERVICES)).not.toEqual(expect.arrayContaining(['FlossChat']));
    expect(names(BADGE_SERVICES).filter((name) => /twitch|predictions/i.test(name))).toEqual([]);
    const homies = BADGE_SERVICES.filter((service) => service.url === 'https://chatterinohomies.com');
    expect(homies).toEqual([expect.objectContaining({ name: 'Homies', kinds: ['hs', 'hc'] })]);
  });

  it('never names bChat, whose badges each chatter turns on themselves', () => {
    expect(BADGE_SERVICES.some((service) => /bchat/i.test(service.name) || service.kinds.includes('bc'))).toBe(false);
  });
});

describe('what a viewer is missing', () => {
  it('is every service while they have no badges', () => {
    expect(missingBadgeServices(identity({}))).toEqual(BADGE_SERVICES);
  });

  it('drops each service they have a badge from', () => {
    const missing = names(missingBadgeServices(identity({
      providers: {
        FFZ: { status: 'loaded', resources: { ownedBadges: [{ id: 2, name: 'supporter', image: 'https://cdn.frankerfacez.com/badge/2/4' }] } },
        '7TV': { status: 'loaded', resources: { badge: { id: 'sub', name: 'Subscriber', image: 'https://cdn.7tv.app/badge/sub/3x' } } },
      } as unknown as PreviewIdentityResponse['providers'],
      communityBadges: [
        { type: 'community:chatterino:top', title: 'Chatterino Top', url: 'https://example.com/top.png' },
        { type: 'community:custom-homies:me', title: 'My badge', url: 'https://example.com/me.png' },
      ],
    })));
    expect(missing).not.toEqual(expect.arrayContaining(['FFZ']));
    expect(missing).not.toEqual(expect.arrayContaining(['7TV']));
    expect(missing).not.toEqual(expect.arrayContaining(['Chatterino']));
    expect(missing).not.toEqual(expect.arrayContaining(['Homies']));
    expect(missing).toEqual(expect.arrayContaining(['BTTV', 'Moltorino', 'Polita']));
    expect(missing).toHaveLength(BADGE_SERVICES.length - 4);
  });
});

describe('services that have not answered', () => {
  it('are not called missing, Homies and its custom badges together', () => {
    const missing = names(missingBadgeServices(identity({}), new Set(['wydios', 'custom-homies'])));
    expect(missing).not.toEqual(expect.arrayContaining(['Wydios']));
    expect(missing).not.toEqual(expect.arrayContaining(['Homies']));
    expect(missing).toHaveLength(BADGE_SERVICES.length - 2);
  });
});

describe('a service\'s badges, previewed', () => {
  const service = (name: string) => BADGE_SERVICES.find((item) => item.name === name)!;
  const titles = (name: string) => serviceBadgePreview(service(name)).map((badge) => badge.title);

  it('has up to five for every service, each a picture of its own', () => {
    for (const item of BADGE_SERVICES) {
      const preview = serviceBadgePreview(item);
      expect(preview.length, item.name).toBeGreaterThan(0);
      expect(preview.length, item.name).toBeLessThanOrEqual(BADGE_PREVIEW_MAX);
      expect(new Set(preview.map((badge) => badge.url)).size, item.name).toBe(preview.length);
      expect(preview.every((badge) => badge.title.trim() && /^(https:\/\/|\/badges\/)/.test(badge.url)), item.name).toBe(true);
    }
  });

  it('shows tiers where a service has them, and only UChat\'s working badge', () => {
    expect(titles('Previews')).toEqual(['Previews Subscriber  1mo', 'Previews Subscriber  6mo', 'Previews Subscriber  12mo', 'Previews Subscriber  24mo', 'Previews Subscriber  48mo']);
    expect(titles('7TV')).toEqual(expect.arrayContaining(['7TV Subscriber - 2 Years', '7TV Subscriber - 3 Years', '7TV Subscriber - 4 Years']));
    expect(titles('Chatlee').slice(0, 3)).toEqual(['Chatlee Bronze', 'Chatlee Silver', 'Chatlee Gold']);
    expect(titles('UChat')).toEqual(['UChat Developer uni']);
    /* Homies' own badges, not the custom ones its users make. */
    expect(titles('Homies').every((title) => /Homies/.test(title))).toBe(true);
  });

  it('shows the server\u2019s newest where it has them (not for Previews\u2019 tiers), else its own picks', () => {
    const newest = parseNewestBadges({
      services: {
        ffz: [{ title: 'FFZ Newest', url: 'https://cdn.frankerfacez.com/badge/9/2' }, { title: 'Plain', url: 'http://x.example/a.png' }],
        previews: [{ title: 'Not a tier', url: 'https://example.com/p.webp' }],
        moltorino: [],
        bttv: 'nope',
        '7tv': Array.from({ length: 9 }, (_, index) => ({ title: `7TV ${index}`, url: `https://cdn.7tv.app/badge/${index}/2x.webp` })),
      },
    });
    expect(serviceBadgePreview(service('FFZ'), newest)).toEqual([{ title: 'FFZ Newest', url: 'https://cdn.frankerfacez.com/badge/9/2' }]);
    expect(serviceBadgePreview(service('7TV'), newest)).toHaveLength(BADGE_PREVIEW_MAX);
    expect(serviceBadgePreview(service('Previews'), newest)).toEqual(serviceBadgePreview(service('Previews')));
    expect(serviceBadgePreview(service('Moltorino'), newest)).toEqual(serviceBadgePreview(service('Moltorino')));
    expect(serviceBadgePreview(service('BTTV'), newest)).toEqual(serviceBadgePreview(service('BTTV')));
    expect(parseNewestBadges(null)).toEqual({});
    expect(parseNewestBadges({ services: [] })).toEqual({});
  });
});
