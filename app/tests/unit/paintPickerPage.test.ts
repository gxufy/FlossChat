/* The paint picker on /badges: reading the saved pick and the 7TV account,
 * the links to 7TV's and JilTV's own cosmetics pages, and the live preview's
 * name drawn as overlays will draw it. Also the readable names the preview
 * gives badges that come without one. */
import { describe, expect, it } from 'vitest';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import {
  DEFAULT_PAINT,
  JILTV_COSMETICS_URL,
  SOLRINO_PAINTS_URL,
  badgePickFrom,
  paintDraftFrom,
  paintRequestBody,
  previewPaintedName,
  sevenTVAccountFrom,
  sevenTVCosmeticsUrl,
} from '@/lib/paintPickerPage';
import { layoutBadges } from '@/lib/badgeLayoutPage';

const WORN = {
  id: '01M76WERH4C0CN7CY7M8SX2HFV',
  name: 'TwitchCon',
  func: 'LINEAR_GRADIENT',
  angle: 90,
  repeat: false,
  shadows: [],
  stops: [{ color: 0x9146ffff, at: 0 }, { color: 0x00e5ffff, at: 1 }],
};
const JILTV = { id: 'j1', name: 'Molten Gold', texture: 'https://cdn.jiltv.app/paints/gold.webp', fallback: '#e7be6cff', shadows: [] };

const identity = (worn: typeof WORN | null): PreviewIdentityResponse => ({
  identity: { userId: '42', login: 'viewer', displayName: 'Viewer' },
  providers: { '7TV': { status: 'loaded', resources: { globalEmotes: [], channelEmotes: [], personalEmotes: [], paint: worn, badge: null } } },
}) as unknown as PreviewIdentityResponse;

describe('the saved pick and the 7TV account', () => {
  it('reads what /api/auth/me sends, anything else being the default; sends only the source', () => {
    expect(paintDraftFrom({ source: '7tv' })).toEqual({ source: '7tv' });
    expect(paintDraftFrom({ source: '7tv', paintId: 'x' })).toEqual({ source: '7tv' });
    expect(paintDraftFrom({ source: 'jiltv' })).toEqual({ source: 'jiltv' });
    expect(paintDraftFrom({ source: 'none' })).toEqual({ source: 'none' });
    expect(paintDraftFrom({ source: 'solrino' })).toEqual({ source: 'solrino' });
    /* Badges have no such choice. */
    expect(badgePickFrom({ source: 'solrino' })).toEqual({ source: 'auto' });
    expect(paintDraftFrom({ source: 'bttv' })).toEqual({ source: 'bttv' });
    expect(badgePickFrom({ source: 'bttv' })).toEqual({ source: 'auto' });
    expect(badgePickFrom({ source: 'jiltv' })).toEqual({ source: 'jiltv' });
    for (const raw of [null, undefined, 'x', {}, { source: 'rainbow' }]) expect(paintDraftFrom(raw)).toEqual(DEFAULT_PAINT);
    expect(paintRequestBody({ source: '7tv' })).toEqual({ source: '7tv' });
    expect(paintRequestBody({ source: 'none' })).toEqual({ source: 'none' });
  });

  it('reads the 7TV account, only a plain id', () => {
    expect(sevenTVAccountFrom({ sevenTVId: '01GHZ2PCJR00071M75Z649W9ES' })).toBe('01GHZ2PCJR00071M75Z649W9ES');
    for (const bad of [null, 'x', {}, { sevenTVId: '../../login' }, { sevenTVId: 'a b' }, { sevenTVId: 42 }]) {
      expect(sevenTVAccountFrom(bad)).toBeNull();
    }
  });
});

describe('the links to their 7TV and JilTV cosmetics', () => {
  it('7TV goes to their own cosmetics page, or 7TV’s home page when the account is unknown; JilTV to its cosmetics page', () => {
    expect(sevenTVCosmeticsUrl('01GHZ2PCJR00071M75Z649W9ES')).toBe('https://7tv.app/users/01GHZ2PCJR00071M75Z649W9ES/cosmetics');
    for (const unknown of [null, undefined, '', '../settings', 'id?x=1']) expect(sevenTVCosmeticsUrl(unknown)).toBe('https://7tv.app');
    expect(JILTV_COSMETICS_URL).toBe('https://jiltv.app/cosmetics');
    expect(SOLRINO_PAINTS_URL).toBe('https://solrino.solrino-badge-server.workers.dev/badges');
  });
});

describe('the live preview’s name', () => {
  it('auto and 7TV show the 7TV paint they wear', () => {
    expect(previewPaintedName(DEFAULT_PAINT, identity(WORN), null)?.background).toContain('rgba(145, 70, 255');
    const sevenTV = previewPaintedName({ source: '7tv' }, identity(WORN), JILTV);
    expect(sevenTV?.background).toContain('rgba(145, 70, 255');
    expect(sevenTV).toMatchObject({ backgroundClip: 'text', WebkitBackgroundClip: 'text', color: 'transparent' });
  });

  it('7TV with no 7TV paint worn shows JilTV’s, or nothing', () => {
    expect(previewPaintedName({ source: '7tv' }, identity(null), null)).toBeUndefined();
    expect(previewPaintedName({ source: '7tv' }, identity(null), JILTV)?.background).toContain('gold.webp');
  });

  it('JilTV shows JilTV’s (7TV’s when they wear none); none shows nothing', () => {
    expect(previewPaintedName({ source: 'jiltv' }, identity(WORN), JILTV)?.background).toContain('gold.webp');
    expect(previewPaintedName({ source: 'jiltv' }, identity(WORN), null)?.background).toContain('rgba(145, 70, 255');
    expect(previewPaintedName({ source: 'none' }, identity(WORN), JILTV)).toBeUndefined();
    expect(previewPaintedName(DEFAULT_PAINT, identity(null), JILTV)?.background).toContain('gold.webp');
  });
});

describe('the live preview’s name in a BTTV effect', () => {
  const MIDAS = { id: 'midas', color: '#1e90ff' };
  it('is the one they picked, or the only one they wear, and holds still for reduced motion', () => {
    const picked = previewPaintedName({ source: 'bttv' }, identity(WORN), JILTV, false, null, MIDAS);
    expect(picked).toMatchObject({ color: 'transparent', backgroundSize: '7.4em 7.4em, 100% 100%' });
    expect(picked?.background).toContain('username_effects/midas.png');
    expect(picked?.animation).toContain('gx-bttv-drift');
    expect(previewPaintedName(DEFAULT_PAINT, identity(null), null, true, null, MIDAS)?.animation).toBeUndefined();
    expect(previewPaintedName(DEFAULT_PAINT, identity(WORN), null, false, null, MIDAS)?.background).not.toContain('midas');
  });
});

describe('the live preview’s name in a Solrino paint', () => {
  const SOLRINO = { id: 'sunset', name: 'Sunset', angle: 0, colors: ['#ff9d5c', '#b06bff'], shadows: [] };
  it('shows it when picked, or when they wear no other', () => {
    expect(previewPaintedName({ source: 'solrino' }, identity(WORN), JILTV, false, SOLRINO)?.background).toContain('#ff9d5c');
    expect(previewPaintedName(DEFAULT_PAINT, identity(null), null, false, SOLRINO)).toMatchObject({ backgroundSize: '100% 100%', color: 'transparent' });
    expect(previewPaintedName(DEFAULT_PAINT, identity(null), JILTV, false, SOLRINO)?.background).toContain('gold.webp');
    expect(previewPaintedName({ source: 'solrino' }, identity(WORN), null)?.background).toContain('rgba(145, 70, 255');
  });
});

describe('readable badge names in the preview', () => {
  it('names a community badge sent without a title, and 7TV and BTTV badges by name', () => {
    const response = {
      identity: { userId: '42', login: 'viewer', displayName: 'Viewer' },
      providers: {
        '7TV': { status: 'loaded', resources: { badge: { id: '01KV06K03RKQPRF10KTMZXBBSC', image: '/b/7.webp', name: 'Haiti' } } },
        BTTV: { status: 'loaded', resources: { ownedBadges: [{ id: 'bttv-developer', image: '/b/bt.svg' }] } },
        FFZ: { status: 'loaded', resources: { ownedBadges: [{ id: 'ffz-1', image: '/b/ffz.png' }] } },
      },
      communityBadges: [
        { type: 'community:bchat:supporters', url: '/b/bchat.webp' },
        { type: 'community:chatterino:top_donator', url: '/b/c.webp' },
        { type: 'community:chatterino:with-title', title: 'Kept as sent', url: '/b/c2.webp' },
        { type: 'community:unknownprovider:x', url: '/b/u.webp' },
      ],
    } as unknown as PreviewIdentityResponse;
    expect(layoutBadges(response, null).map((badge) => badge.title)).toEqual([
      'FFZ badge',
      'BTTV Developer',
      '7TV Haiti',
      'bChat Supporters',
      'Chatterino Top donator',
      'Kept as sent',
    ]);
  });
});
