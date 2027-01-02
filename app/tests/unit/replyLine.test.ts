/* A reply as the overlay draws it: the sign, who it answers with their words,
 * and the message below without the "@name" those already say. */
import { describe, expect, it } from 'vitest';
import { chatOverlayView } from '@/lib/chatOverlayView';
import { MultichatQuerySchema } from '@/lib/multichatConfig';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import { MsgLine } from '@/lib/render/chatRows';
import { partsToHtml } from '@/lib/render/elementTree';
import type { UnifiedMessage } from '@/lib/types';

const cfg = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, showCommunityBadges: true, paintShadows: true };

function draw(text: string, query: Record<string, string> = {}, reply: UnifiedMessage['reply'] = { username: 'Viewer', text: 'is this on?' }, emotes: UnifiedMessage['emotes'] = []) {
  const message: UnifiedMessage = {
    platform: 'twitch', id: 'm', senderId: '1', username: 'Sender', color: '#ffffff', badges: [], text, emotes, timestamp: 1, kind: 'chat', reply,
  };
  const colors = new Map([['viewer', '#ff8800']]);
  const config = MultichatQuerySchema.parse(query);
  const view = chatOverlayView(config, { sourceTagExplicit: true });
  const html = partsToHtml([MsgLine({
    msg: buildParsedMessage(message, cfg, NO_COSMETICS, { enabled: true, colors }, 1), sz: view.sz, emoteMaxH: view.emoteMaxH, emoteMaxW: view.emoteMaxW,
    paintEdgeShadow: view.nameTextShadow, hideNames: false, tagMode: view.tagMode, showAvatar: false, showSharedSource: false, replyStyle: config.replyStyle,
  })]);
  const row = document.createElement('div');
  row.innerHTML = html;
  const words = (selector: string) => row.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  return { row, quote: words('.ck-reply'), body: words('.ck-chat-body') };
}

describe('the reply line', () => {
  it('quotes who is answered, in their colour, and doesn’t name them twice', () => {
    const { row, quote, body } = draw('@Viewer yes it is');
    expect(quote).toBe('Viewer is this on?');
    expect(body).toBe('yes it is');
    expect(row.querySelector('.ck-reply-sign')?.getAttribute('aria-hidden')).toBe('true');
    expect(row.querySelector<HTMLElement>('.ck-reply strong')?.style.color).toBe('rgb(255, 136, 0)');
  });

  it('leaves the message alone when it names nobody, somebody else, or is only the name', () => {
    expect(draw('yes it is').body).toBe('yes it is');
    expect(draw('@Other yes it is').body).toBe('@Other yes it is');
    expect(draw('yes @Viewer').body).toBe('yes @Viewer');
    expect(draw('@Viewer').body).toBe('@Viewer');
  });

  it('keeps an emote that follows the name', () => {
    const { row, body } = draw('@Viewer Kappa', {}, undefined, [{ begin: 8, end: 13, text: 'Kappa', url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0' }]);
    expect(body).toBe('');
    expect(row.querySelector('.ck-chat-body img')?.getAttribute('alt')).toBe('Kappa');
  });

  it('is the "@name" alone in the mention style, and nothing when off', () => {
    const mention = draw('@Viewer yes it is', { replyStyle: 'mention' });
    expect([mention.quote, mention.body]).toEqual([undefined, '@Viewer yes it is']);
    expect(draw('yes it is', { replyStyle: 'mention' }).body).toBe('@Viewer yes it is');
    expect(draw('yes it is', { replyStyle: 'off' }).quote).toBeUndefined();
  });
});
