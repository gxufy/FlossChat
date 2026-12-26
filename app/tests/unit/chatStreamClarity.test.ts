import { describe, expect, it } from 'vitest';
import { readableColor } from '@/lib/renderCore';
import { chatOverlayCss, chatOverlayView, getMessageShadow } from '@/lib/chatOverlayView';
import {
  MULTICHAT_GENERATOR_DEFAULTS,
  MULTICHAT_GENERATOR_DEFAULT_CHANNELS,
  MULTICHAT_TEXT_SHADOWS,
  MultichatQuerySchema,
  buildMultichatQuery,
} from '@/lib/multichatConfig';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import type { UnifiedMessage } from '@/lib/types';

const channels = { ...MULTICHAT_GENERATOR_DEFAULT_CHANNELS, twitch: 'channel' };

describe('name colours on stream', () => {
  it('keeps bright colours exactly as sent', () => {
    for (const kept of ['#ff0000', '#ff4500', '#ffff00', '#daa520', '#1e90ff', '#FF69B4']) {
      expect(readableColor(kept)).toBe(kept);
    }
  });

  it('lifts dark colours a clear step brighter, keeping their hue', () => {
    expect(readableColor('#008000')).toBe('#00b300');
    expect(readableColor('#0000ff')).toBe('#9999ff');
    expect(readableColor('#8a2be2')).toBe('#a358e8');
    expect(readableColor('#b22222')).toBe('#e05a5a');
    expect(readableColor('#ed1d1d')).toBe('#f14c4c');
    expect(readableColor('#9147ff')).toBe('#af7aff');
    expect(readableColor('#000000')).toBe('#808080');
  });

  it('keeps the alpha of a colour that has one', () => {
    expect(readableColor('#0000ff80')).toBe('#9999ff80');
  });

  it('gives every chat name and its mentions the same colour', () => {
    const message: UnifiedMessage = {
      platform: 'twitch', id: 'm', senderId: '1', username: 'Red', color: '#FF0000',
      badges: [], text: 'hi', emotes: [], timestamp: 1, kind: 'chat',
    };
    const colors = new Map<string, string>();
    const style = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, paintShadows: true };
    const parsed = buildParsedMessage(message, style, NO_COSMETICS, { enabled: true, colors }, 1);
    expect(parsed.identity.color).toBe('#FF0000');
    expect(colors.get('red')).toBe('#FF0000');
  });

  it('adds nothing to the link: brightNames is not a setting', () => {
    const query = buildMultichatQuery(channels, MULTICHAT_GENERATOR_DEFAULTS);
    expect(query).not.toContain('brightNames');
    expect(MultichatQuerySchema.parse({ twitch: 'a', brightNames: 'true' })).not.toHaveProperty('brightNames');
  });
});

describe('shadow choices', () => {
  const view = (query: Record<string, string>) =>
    chatOverlayView(MultichatQuerySchema.parse({ twitch: 'a', ...query }), { sourceTagExplicit: true });

  it('draws Large, the default, as a thin dark edge with a slight drop, the same behind names and text', () => {
    expect(view({}).textShadow).toBe([
      '0px 0px 2px rgba(0,0,0,1)',
      '0px 0px 2px rgba(0,0,0,1)',
      '0px 0px 2px rgba(0,0,0,1)',
      '0px 0px 4px rgba(0,0,0,1)',
      '0px 0px 4px rgba(0,0,0,1)',
      '1.5px 1.5px 2px rgba(0,0,0,1)',
    ].join(', '));
    const css = chatOverlayCss(view({}));
    expect(css).not.toContain('.ck-name .gx-reference-glyph::before {\n            text-shadow');
    expect(getMessageShadow('large')).toBe('drop-shadow(1px 1px 2px rgba(0, 0, 0, 1))');
  });

  it('draws each word once: the copy under it is invisible and only carries the edge', () => {
    const css = chatOverlayCss(view({}));
    const rule = css.slice(css.indexOf('.gx-reference-glyph::before {'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('color: transparent;');
  });

  it('makes Small and Medium the same shadow, lighter', () => {
    const shape = (textShadow: string) => view({ textShadow }).textShadow.replace(/,[\d.]+\)/g, ')');
    expect(shape('small')).toBe(shape('large'));
    expect(shape('medium')).toBe(shape('large'));
    expect(view({ textShadow: 'small' }).textShadow).toContain('1.5px 1.5px 2px rgba(0,0,0,0.5)');
    expect(view({ textShadow: 'medium' }).textShadow).toContain('1.5px 1.5px 2px rgba(0,0,0,0.7)');
  });

  it('draws an outline only when one is chosen', () => {
    for (const textShadow of ['none', 'small', 'medium', 'large']) {
      expect(view({ textShadow }).edgeStroke).toBe('');
      expect(view({ textShadow, stroke: 'thin' }).edgeStroke).toBe('2px black');
    }
    expect(view({ textSizePx: '40', stroke: 'medium' }).edgeStroke).toBe('4px black');
    expect(view({}).strokeGapPx).toBe(0);
    expect(view({ stroke: 'thin' }).strokeGapPx).toBe(2);
  });

  it('keeps the chat on its own layer all the time, so letters look the same still and moving', () => {
    for (const animation of ['slide', 'fade', 'none']) {
      expect(chatOverlayCss(view({ animation }))).toMatch(/#chat_container,\s*\.gx-slide-track \{\s*will-change: transform;/);
    }
  });

  it('keeps the links Pogly writes: none, small, medium and large only', () => {
    expect(MULTICHAT_TEXT_SHADOWS).toEqual(['none', 'small', 'medium', 'large']);
    expect(MultichatQuerySchema.parse({ twitch: 'a', textShadow: '4' }).textShadow).toBe('large');
    /* A value no build ever wrote falls back to the default. */
    expect(MultichatQuerySchema.parse({ twitch: 'a', textShadow: 'crisp' }).textShadow).toBe('large');
  });
});
