import { partsToHtml } from '@/lib/render/elementTree';
import { describe, expect, it } from 'vitest';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import type { UnifiedMessage, ViewerBadgeLayout } from '@/lib/types';

const message: UnifiedMessage = {
  platform: 'twitch',
  id: 'badge-layout-renderer',
  senderId: '42',
  username: 'viewer',
  color: '#ffffff',
  badges: [
    { type: 'moderator', url: 'https://example.com/native.png' },
    { type: 'community:chatterino:test', url: 'https://example.com/chatterino.png' },
    { type: 'community:bchat:supporters', url: 'https://example.com/bchat.png' },
    { type: 'community:bttv:test', url: 'https://example.com/bttv.png' },
    { type: 'community:ffz:test', url: 'https://example.com/ffz.png' },
  ],
  text: 'hello',
  emotes: [],
  timestamp: 1,
  kind: 'chat',
};

function markup(badgeLayout?: string, viewerBadgeLayout?: ViewerBadgeLayout): string {
  const parsed = buildParsedMessage(
    viewerBadgeLayout ? { ...message, viewerBadgeLayout } : message,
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
  it('draws a bChat badge only once its chatter shows it on /badges, and only where the overlay shows bChat', () => {
    const shown: ViewerBadgeLayout = { scheme: 'flosschat', order: ['bc'], hidden: [] };
    for (const html of [
      markup(),
      markup('bchat,platform'),
      markup('bchat,platform', { scheme: 'flosschat', order: ['bc'], hidden: ['bc'] }),
      markup('bchat,platform', { order: ['bl'], hidden: [] }),
      markup('!bchat,platform', shown),
    ]) {
      expect(html).not.toContain('bchat.png');
      expect(html).toContain('chatterino.png');
    }
    expect(markup(undefined, shown)).toContain('bchat.png');
    expect(markup('bchat,platform', shown)).toContain('bchat.png');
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
