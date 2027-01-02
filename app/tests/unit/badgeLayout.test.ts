import { describe, expect, it } from 'vitest';
import {
  MULTICHAT_BADGE_PROVIDERS,
  badgeProviderFromType,
  normalizeBadgeLayout,
  parseBadgeLayout,
  serializeBadgeLayout,
} from '@/lib/badgeLayout';

describe('badge order and visibility', () => {
  it('keeps overlay links made without bChat and JilTV byte for byte, and reads bChat in older links', () => {
    const moved = '7tv,!ffz,platform,chatterino,homies,moltorino,bluzyrino,solrino,ffzap,bttv,turteg,polandbot,badgehq,folhinha,dankchat,chatty,chatsen,jilchat';
    expect(normalizeBadgeLayout(moved)).toBe(moved);
    expect(parseBadgeLayout(moved).slice(-12).map((entry) => entry.provider)).toEqual(['bchat', 'pears', 'wydios', 'moddex', 'satorino', 'polita', 'twir', 'eloward', 'cyex', 'betterino', 'chatterinoplus', 'jiltv']);
    const hidden = '!ffz,platform,chatterino,homies,moltorino,bluzyrino,solrino,ffzap,bttv,turteg,polandbot,badgehq,folhinha,dankchat,chatty,chatsen,jilchat,pears,wydios,moddex,satorino,polita,7tv';
    expect(normalizeBadgeLayout(hidden)).toBe(hidden);
    expect(parseBadgeLayout(hidden).at(-1)).toEqual({ provider: 'jiltv', visible: true });
    expect(normalizeBadgeLayout(`${hidden},!jiltv`)).toBe(`${hidden},!jiltv`);
    expect(normalizeBadgeLayout(hidden.replace(',7tv', ',jiltv,7tv'))).toBe(hidden.replace(',7tv', ',jiltv,7tv'));
    expect(parseBadgeLayout('!bchat,7tv')[0]).toEqual({ provider: 'bchat', visible: false });
    expect(parseBadgeLayout('').map((entry) => entry.provider)).toContain('bchat');
    expect(normalizeBadgeLayout(MULTICHAT_BADGE_PROVIDERS.join(','))).toBe('');
  });

  it('defaults to every provider visible in canonical order', () => {
    const layout = parseBadgeLayout('');
    expect(layout.map((entry) => entry.provider)).toEqual(MULTICHAT_BADGE_PROVIDERS);
    expect(layout.every((entry) => entry.visible)).toBe(true);
    expect(serializeBadgeLayout(layout)).toBe('');
  });

  it('preserves order and hidden providers', () => {
    const layout = parseBadgeLayout('7tv,!ffz,platform');
    expect(layout.slice(0, 3)).toEqual([
      { provider: '7tv', visible: true },
      { provider: 'ffz', visible: false },
      { provider: 'platform', visible: true },
    ]);
    expect(layout).toHaveLength(MULTICHAT_BADGE_PROVIDERS.length);
    expect(normalizeBadgeLayout('7tv,!ffz,platform')).toContain('7tv,!ffz,platform');
  });

  it('maps badge types to provider groups', () => {
    expect(badgeProviderFromType('moderator')).toBe('platform');
    expect(badgeProviderFromType('community:bttv:supporter')).toBe('bttv');
    expect(badgeProviderFromType('community:custom-homies:founder')).toBe('homies');
    expect(badgeProviderFromType('community:ffzap:supporter')).toBe('ffzap');
    expect(badgeProviderFromType('community:badgehq:supporter')).toBe('badgehq');
    expect(badgeProviderFromType('community:jilchat:carrot')).toBe('jilchat');
  });
});
