import { describe, expect, it } from 'vitest';
import { CHAT_SIZE, chatOverlayCss, chatOverlayView } from '@/lib/chatOverlayView';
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

  it('draws emotes at a custom size the way Medium does, as tall as the line', () => {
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

  it('scales the shadow with the text, whichever way its size is chosen', () => {
    const layers = (textSizePx: string) => view({ textSizePx }).textShadow.replaceAll(' rgba(0,0,0,1)', '').split(', ');
    expect(layers('51')).toEqual([
      '0px 0px 3px', '0px 0px 3px', '0px 0px 3px', '0px 0px 6px', '0px 0px 6px', '2.25px 2.25px 3px',
    ]);
    /* Small text keeps the shadow's 34px size, or it would be gone in a small player. */
    expect(layers('24')).toEqual(layers('34'));
    for (const [textSize, textSizePx] of [['small', '24'], ['medium', '34'], ['large', '48']]) {
      expect(view({ textSize }).textShadow).toBe(view({ textSizePx }).textShadow);
    }
  });

  it('puts one word space after the name and centres badges on the capitals, at every size', () => {
    for (const [px, nameGap, badgeShift] of [['24', 6, -3], ['34', 9, -5], ['38', 10, -5], ['48', 12, -6]] as const) {
      const v = view({ textSizePx: px });
      expect([v.nameGapPx, v.badgeShiftPx]).toEqual([nameGap, badgeShift]);
    }
    /* An outline takes its own room on top of the gap. */
    const outlined = view({ textSizePx: '38', stroke: 'thick' });
    expect(outlined.nameGapPx).toBe(10 + outlined.strokeGapPx);
  });

  it('keeps a line with emotes as tall as one without', () => {
    for (let px = 24; px <= 64; px += 1) {
      const v = view({ textSizePx: String(px) });
      expect(v.sz.fontSize).toBe(`${px}px`);
      expect(v.emoteInsetPx, `${px}px`).toBe(0);
      expect(v.emoteDrawnPx).toBeLessThanOrEqual(parseFloat(v.sz.lineHeight));
      expect(chatOverlayCss(v)).toMatch(/\.ck-chat-body \.ck-zw \{\s*margin-block:\s+\d+px 0;\s*vertical-align: top;/);
    }
    /* Emotes made taller than the line are centred on the letters instead. */
    const large = view({ textSizePx: '38', emoteScale: '1.5' });
    expect(large.emoteInsetPx).toBeNull();
    expect(chatOverlayCss(large)).toContain('vertical-align: calc(0.375em - calc(1.7em * 1.5) / 2 - 2px);');
  });

  it('gives a quoted reply the shadow of text its own size, at full strength', () => {
    const v = view({ textSizePx: '60', textShadow: 'large' });
    expect(v.replyTextShadow).toBe(view({ textSizePx: '36' }).textShadow);
    expect(v.replyTextShadow).not.toBe(v.textShadow);
    /* The letters are dimmed, never the shadow with them. */
    expect(chatOverlayCss(v)).not.toMatch(/\.ck-reply \{ opacity/);
    expect(chatOverlayCss(v)).toContain(`text-shadow: ${v.replyTextShadow};`);
    const plain = chatOverlayCss(view({ textShadow: 'none' }));
    expect(plain).toMatch(/\.ck-reply \{ opacity: \.68; \}/);
    expect(plain).not.toMatch(/\.ck-reply \.gx-reference-glyph::before/);
  });

  it('leaves the same space above and below every event', () => {
    for (const [px, inset] of [['24', 3], ['38', 4], ['48', 5]] as const) {
      expect(view({ textSizePx: px }).eventInsetPx).toBe(inset);
    }
  });

  it('draws the outline as a real stroke behind the letters, the chosen width outside them', () => {
    for (const [stroke, px] of [['thin', 2], ['medium', 4], ['thick', 6], ['thicker', 8]] as const) {
      const v = view({ textSizePx: '40', textShadow: 'none', stroke });
      expect(v.edgeStroke).toBe(`${px}px black`);
      expect(v.textShadow).toBe('');
      expect(v.referenceEdgeActive).toBe(true);
    }
    const plain = view({ textShadow: 'none' });
    expect(plain.edgeStroke).toBe('');
    expect(plain.referenceEdgeActive).toBe(false);
    /* The shadow is unchanged by a stroke. */
    expect(view({ stroke: 'medium' }).textShadow).toBe(view({}).textShadow);
  });
});
