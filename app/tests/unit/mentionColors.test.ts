import { describe, expect, it } from 'vitest';
import { buildParsedMessage, NO_COSMETICS, streamerMentionColor } from '@/lib/multichatMessageModel';
import { fallbackColor, readableColor, type MentionContext } from '@/lib/renderCore';
import { partsToHtml } from '@/lib/render/elementTree';
import { parseTwitchProfile } from '@/lib/twitchProfileClient';
import type { UnifiedMessage } from '@/lib/types';

const style = { sevenTVEmotesEnabled: false, sevenTVCosmeticsEnabled: false, paintShadows: true };

const chat = (over: Partial<UnifiedMessage> & Pick<UnifiedMessage, 'id' | 'text'>): UnifiedMessage => ({
  platform: 'twitch',
  senderId: `s-${over.id}`,
  username: `user_${over.id}`,
  color: '#FF0000',
  badges: [],
  emotes: [],
  timestamp: 1,
  kind: 'chat',
  ...over,
});

const context = (): MentionContext & { streamers: Map<string, string> } => ({
  enabled: true,
  colors: new Map(),
  paints: new Map(),
  streamers: new Map(),
});

const html = (message: UnifiedMessage, mentions: MentionContext) =>
  partsToHtml(buildParsedMessage(message, style, NO_COSMETICS, mentions, 1).message);

describe('coloured @mentions', () => {
  it('colours a mention of someone who has chatted, and leaves strangers plain', () => {
    const mentions = context();
    html(chat({ id: 'a', username: 'Red', text: 'hi' }), mentions);
    const out = html(chat({ id: 'b', color: '#00FF00', text: '@red and @nobody' }), mentions);
    expect(out).toContain('<strong style="color:#FF0000;font-weight:800">');
    expect(out).toMatch(/@nobody/);
    expect(out).not.toMatch(/<strong[^>]*>@nobody/);
  });

  it('reads past trailing punctuation and a possessive', () => {
    const mentions = context();
    html(chat({ id: 'a', username: 'Red', text: 'hi' }), mentions);
    const out = html(chat({ id: 'b', text: "@Red's @red, @red! @red’s" }), mentions);
    expect(out.match(/<strong style="color:#FF0000;font-weight:800">/g)).toHaveLength(4);
  });

  it('matches a Twitch name shown as "login (Display)" by its login and its display name', () => {
    const mentions = context();
    html(chat({ id: 'a', username: 'kanji (漢字)', senderUsername: 'kanji', senderDisplayName: '漢字', color: '#1E90FF', text: 'hi' }), mentions);
    const out = html(chat({ id: 'b', text: '@kanji @漢字' }), mentions);
    expect(out.match(/<strong style="color:#1E90FF;font-weight:800">/g)).toHaveLength(2);
  });

  it('matches a TikTok chatter by the @handle people type, not only the nickname shown', () => {
    const mentions = context();
    html(chat({ id: 'a', platform: 'tiktok', username: 'Sunny Days', senderUsername: 'sunny.days', color: '', text: 'hi' }), mentions);
    const out = html(chat({ id: 'b', text: '@sunny.days' }), mentions);
    expect(out).toMatch(/<strong style="color:#[0-9a-f]{6};font-weight:800">@sunny\.days/i);
  });

  it('colours the streamer before they chat, then uses their own colour once they do', () => {
    const mentions = context();
    mentions.streamers.set('streamer', '#AF7AFF');
    expect(html(chat({ id: 'a', text: '@Streamer hello' }), mentions))
      .toContain('<strong style="color:#AF7AFF;font-weight:800">');

    html(chat({ id: 'b', username: 'Streamer', color: '#FF69B4', text: 'hi chat' }), mentions);
    expect(html(chat({ id: 'c', text: '@streamer hello' }), mentions))
      .toContain('<strong style="color:#FF69B4;font-weight:800">');
  });

  it('colours the "@name" a reply starts with, like any mention', () => {
    const mentions = context();
    html(chat({ id: 'a', username: 'Red', text: 'hi' }), mentions);
    const reply = (username: string, ctx: MentionContext) => buildParsedMessage(
      chat({ id: 'r', text: 'agreed', reply: { username, text: 'hi' } }), style, NO_COSMETICS, ctx, 1,
    ).reply?.mention;
    const author = (username: string, ctx: MentionContext) => buildParsedMessage(
      chat({ id: 'r', text: 'agreed', reply: { username, text: 'hi' } }), style, NO_COSMETICS, ctx, 1,
    ).reply?.author;
    /* The quoted line names them without the @. */
    expect(partsToHtml([author('Red', mentions)!])).toBe('<strong style="color:#FF0000;font-weight:800">Red</strong>');
    expect(author('Stranger', mentions)).toBeUndefined();
    expect(partsToHtml([reply('Red', mentions)!])).toBe('<strong style="color:#FF0000;font-weight:800">@Red</strong>');
    expect(reply('Stranger', mentions)).toBeUndefined();
    expect(reply('Red', { ...mentions, enabled: false })).toBeUndefined();
  });

  it('notes when a reply\'s text already starts with "@name", so it is not shown twice', () => {
    const inText = (text: string, reply: { username: string; login?: string }) => buildParsedMessage(
      chat({ id: 'r', text, reply: { ...reply, text: 'parent' } }), style, NO_COSMETICS, context(), 1,
    ).reply?.inText;
    expect(inText('@Skittle was it good', { username: 'Skittle' })).toBe(true);
    expect(inText('@skittle, was it good', { username: 'Skittle' })).toBe(true);
    expect(inText('@kanji hi', { username: '漢字', login: 'kanji' })).toBe(true);
    expect(inText('was it good', { username: 'Skittle' })).toBeUndefined();
    expect(inText('@someoneelse hi', { username: 'Skittle' })).toBeUndefined();
  });

  it('leaves every mention plain with the setting off, the streamer included', () => {
    const mentions = { ...context(), enabled: false };
    mentions.streamers.set('streamer', '#AF7AFF');
    html(chat({ id: 'a', username: 'Red', text: 'hi' }), mentions);
    expect(html(chat({ id: 'b', text: '@streamer @red' }), mentions)).not.toContain('<strong');
  });

  it('gives the streamer the colour their own messages would have', () => {
    expect(streamerMentionColor('twitch', '71092938', 'xQc', '#9147FF')).toBe(readableColor('#9147FF'));
    /* No colour chosen: Twitch's default for that account, as their messages get. */
    expect(streamerMentionColor('twitch', '71092938', 'xQc')).toBe(readableColor(fallbackColor('twitch', 'xQc', '71092938')));
  });

  it('reads the streamer login and chat colour from the profile, and drops odd values', () => {
    expect(parseTwitchProfile({ roomId: '1', login: 'streamer', displayName: 'Streamer', chatColor: '#9147FF' }, '1'))
      .toEqual({ roomId: '1', login: 'streamer', displayName: 'Streamer', chatColor: '#9147FF' });
    expect(parseTwitchProfile({ roomId: '1', login: 'Not A Login', displayName: 'Streamer', chatColor: 'red' }, '1'))
      .toEqual({ roomId: '1', displayName: 'Streamer' });
  });
});
