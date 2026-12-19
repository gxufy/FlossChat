import { describe, expect, it } from 'vitest';
import { CHAT_SIZE, chatOverlayView } from '@/lib/chatOverlayView';
import { MultichatQuerySchema } from '@/lib/multichatConfig';

const view = (query: Record<string, string>) =>
  chatOverlayView(MultichatQuerySchema.parse({ twitch: 'a', ...query }), { sourceTagExplicit: true });

describe('chat text sizes', () => {
  it('puts every metric of a custom size on a whole pixel', () => {
    for (const px of ['13', '29', '40', '57', '71']) {
      for (const value of Object.values(view({ textSizePx: px }).sz)) {
        expect(value).toMatch(/^-?\d+px$/);
      }
    }
    expect(view({ textSizePx: '40' }).sz).toMatchObject({ fontSize: '40px', lineHeight: '68px', badgeW: '41px', badgeH: '41px' });
  });

  it('draws emotes at a custom size the way Medium does, at the full line height', () => {
    const medium = view({});
    const at38 = view({ textSizePx: '38' });
    expect(medium.regularEmoteHeight).toBe('calc(1.7em * 1)');
    expect(at38.regularEmoteHeight).toBe(medium.regularEmoteHeight);
    expect(at38.regularEmoteMaxWidth).toBe(medium.regularEmoteMaxWidth);
    expect(at38.zeroWidthEmoteHeight).toBe(medium.zeroWidthEmoteHeight);
    expect(at38.emoteDrawnPx).toBeCloseTo(64.6);
    /* A custom 34px draws exactly what Medium draws, whatever preset the link names. */
    expect(view({ textSizePx: '34', textSize: 'small' }).emoteDrawnPx).toBe(medium.emoteDrawnPx);
    /* Small draws them the same way; Large keeps its own emote height. */
    expect(view({ textSize: 'small' }).regularEmoteHeight).toBe(medium.regularEmoteHeight);
    expect(view({ textSize: 'small' }).emoteDrawnPx).toBeCloseTo(40.8);
    expect(view({ textSize: 'large' }).regularEmoteHeight).toBe('60px');
  });

  it('draws each preset from its table, Small as Medium at 24px', () => {
    for (const size of ['small', 'medium', 'large'] as const) {
      expect(view({ textSize: size }).sz).toEqual(CHAT_SIZE[size]);
    }
    expect(view({ textSize: 'small' }).sz).toEqual(view({ textSizePx: '24' }).sz);
    expect(CHAT_SIZE.small).toMatchObject({ fontSize: '24px', lineHeight: '41px', badgeW: '25px', badgeH: '25px' });
    expect(CHAT_SIZE.medium).toMatchObject({ fontSize: '34px', lineHeight: '58px', badgeW: '35px' });
    expect(CHAT_SIZE.large).toMatchObject({ fontSize: '48px', lineHeight: '79px', badgeW: '40px' });
  });

  it('scales the Large shadow with a custom size and Small, and leaves Medium and Large alone', () => {
    const at40 = view({ textSizePx: '40', textShadow: 'large' });
    expect(at40.renderedNameTextShadow).toBe('2.88px 3.2px 1.6px black, 0 0 4.8px black');
    expect(at40.renderedBodyTextShadow).toBe('2.5px 3px 1.6px black, 0 3px 6.4px black, 0 0 4.8px rgba(0,0,0,.8)');
    expect(view({ textSizePx: '34', textShadow: 'large' }).renderedNameTextShadow)
      .toBe('2.448px 2.72px 1.36px black, 0 0 4.08px black');
    for (const size of ['medium', 'large']) {
      expect(view({ textSize: size, textShadow: 'large' }).renderedNameTextShadow)
        .toBe('2.448px 2.72px 1.36px black, 0 0 4.08px black');
    }
    expect(view({ textSize: 'small', textShadow: 'large' }).renderedNameTextShadow)
      .toBe(view({ textSizePx: '24', textShadow: 'large' }).renderedNameTextShadow);
  });

  it('draws the outline as a real stroke behind the letters, the chosen width outside them', () => {
    for (const [stroke, px] of [['thin', 2], ['medium', 4], ['thick', 6], ['thicker', 8]] as const) {
      const v = view({ textSizePx: '40', textShadow: 'none', stroke });
      expect(v.edgeStroke).toBe(`${px}px black`);
      expect(v.renderedBodyTextShadow).toBe('');
      expect(v.referenceEdgeActive).toBe(true);
    }
    const plain = view({ textShadow: 'none' });
    expect(plain.edgeStroke).toBe('');
    expect(plain.referenceEdgeActive).toBe(false);
    /* The shadow is unchanged by a stroke. */
    expect(view({ textShadow: 'large', stroke: 'medium' }).renderedNameTextShadow)
      .toBe('2.448px 2.72px 1.36px black, 0 0 4.08px black');
  });
});
