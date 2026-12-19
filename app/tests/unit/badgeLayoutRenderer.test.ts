import { partsToHtml } from '@/lib/render/elementTree';
import { describe, expect, it } from 'vitest';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import type { UnifiedMessage } from '@/lib/types';

const message: UnifiedMessage = {
  platform: 'twitch',
  id: 'badge-layout-renderer',
  senderId: '42',
  username: 'viewer',
  color: '#ffffff',
  badges: [
    { type: 'moderator', url: 'https://example.com/native.png' },
    { type: 'community:chatterino:test', url: 'https://example.com/chatterino.png' },
    { type: 'community:bchat:old', url: 'https://example.com/retired.png' },
    { type: 'community:unknown:mirror', url: 'https://example.com/mirror.png', fallbackUrl: 'https://cdn.itsbr0dyy.dev/old.png' },
    { type: 'community:bttv:test', url: 'https://example.com/bttv.png' },
    { type: 'community:ffz:test', url: 'https://example.com/ffz.png' },
  ],
  text: 'hello',
  emotes: [],
  timestamp: 1,
  kind: 'chat',
};

function markup(badgeLayout?: string): string {
  const parsed = buildParsedMessage(
    message,
    {
      sevenTVEmotesEnabled: true,
      sevenTVCosmeticsEnabled: true,
      showCommunityBadges: true,
      paintShadows: true,
      ...(badgeLayout === undefined ? {} : { badgeLayout }),
    },
    NO_COSMETICS,
    { enabled: false, colors: new Map<string, string>() },
    1,
  );
  return partsToHtml(parsed.identity.badges);
}

describe('badge layout renderer', () => {
  it('never creates an image or a fallback for a retired badge, even in an explicit legacy layout', () => {
    for (const html of [markup(), markup('bchat,platform'), markup('!bchat,platform')]) {
      expect(html).not.toMatch(/bchat|itsbr0dyy|retired\.png|mirror\.png/i);
      expect(html).toContain('chatterino.png');
    }
  });

  it('preserves the historical default provider order when badgeLayout is omitted', () => {
    const html = markup();
    expect(html.indexOf('native.png')).toBeLessThan(html.indexOf('chatterino.png'));
    expect(html.indexOf('chatterino.png')).toBeLessThan(html.indexOf('ffz.png'));
    expect(html.indexOf('ffz.png')).toBeLessThan(html.indexOf('bttv.png'));
  });

  it('reorders providers and removes hidden providers in the production renderer', () => {
    const html = markup('bttv,!ffz,platform,chatterino');
    expect(html).not.toContain('ffz.png');
    expect(html.indexOf('bttv.png')).toBeLessThan(html.indexOf('native.png'));
    expect(html.indexOf('native.png')).toBeLessThan(html.indexOf('chatterino.png'));
  });
});
