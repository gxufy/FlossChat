import { describe, expect, it } from 'vitest';
import {
  buildMessageFilter,
  type MessageFilterConfig,
} from '@/lib/multichatMessageModel';
import type { UnifiedMessage } from '@/lib/types';

const BASE_CONFIG: MessageFilterConfig = {
  botNames: '',
  permittedBots: '',
  userBL: '',
  prefixBL: '',
  showSystemMsgs: true,
  showFirstMessages: true,
  showRedeems: true,
};

function message(
  login: string,
  displayName = login,
): UnifiedMessage {
  return {
    platform: 'twitch',
    id: `message-${login}`,
    senderId: `id-${login}`,
    senderUsername: login,
    senderDisplayName: displayName,
    username: displayName,
    color: '#ffffff',
    badges: [],
    text: 'hello',
    emotes: [],
    timestamp: 1,
    kind: 'chat',
  };
}

describe('built-in bot filtering and explicit permits', () => {
  it.each(['moobot', 'Moobot', 'nightbot'])(
    'hides the built-in bot %s by default',
    (login) => {
      expect(buildMessageFilter(BASE_CONFIG)(message(login))).toBe(false);
    },
  );

  it.each([
    ['moobot', 'MOOBOT'],
    ['nightbot', 'NightBot'],
  ])('permits %s case-insensitively', (login, permittedBots) => {
    const filter = buildMessageFilter({ ...BASE_CONFIG, permittedBots });
    expect(filter(message(login))).toBe(true);
  });

  it('keeps the explicit user blacklist authoritative over a permit', () => {
    const filter = buildMessageFilter({
      ...BASE_CONFIG,
      permittedBots: 'nightbot',
      userBL: 'nightbot',
    });
    expect(filter(message('NightBot'))).toBe(false);
  });

  it('hides every listed user, whether spaces or commas separate them', () => {
    for (const userBL of ['first second', 'first, second', 'first,second', ' ,first ,, @second, ']) {
      const filter = buildMessageFilter({ ...BASE_CONFIG, userBL });
      expect(filter(message('First')), userBL).toBe(false);
      expect(filter(message('second')), userBL).toBe(false);
      expect(filter(message('ordinaryviewer')), userBL).toBe(true);
    }
  });

  it('retains legacy botNames as an extra-hide list', () => {
    const filter = buildMessageFilter({ ...BASE_CONFIG, botNames: 'LegacyBot' });
    expect(filter(message('legacybot'))).toBe(false);
    expect(filter(message('ordinaryviewer'))).toBe(true);
  });

  it('lets an explicit permit bypass the legacy extra-hide list', () => {
    const filter = buildMessageFilter({
      ...BASE_CONFIG,
      botNames: 'LegacyBot',
      permittedBots: 'legacybot',
    });
    expect(filter(message('LegacyBot'))).toBe(true);
  });

  it('leaves normal filtering unchanged when permittedBots is blank', () => {
    const filter = buildMessageFilter({ ...BASE_CONFIG, permittedBots: '   ' });
    expect(filter(message('ordinaryviewer'))).toBe(true);
    expect(filter(message('StreamElements'))).toBe(false);
  });

  it('checks canonical login and display-name without concatenating identities', () => {
    const permitted = buildMessageFilter({ ...BASE_CONFIG, permittedBots: 'nightbot' });
    expect(permitted(message('nightbot', 'Localized Bot'))).toBe(true);

    const blacklisted = buildMessageFilter({ ...BASE_CONFIG, userBL: 'localizedbot' });
    expect(blacklisted(message('safe-login', 'LocalizedBot'))).toBe(false);
  });

  it.each([
    ['WZBot', 'twitch'], ['BotRix', 'kick'], ['KickBot', 'kick'], ['@Kicklet', 'kick'], ['KofiStreamBot', 'twitch'],
  ] as const)('hides %s without any other sign of a bot', (name, platform) => {
    expect(buildMessageFilter(BASE_CONFIG)({ ...message(name), platform })).toBe(false);
  });

  it.each([['twitch', 'bot-badge'], ['kick', 'bot']] as const)('hides whoever %s itself marks as a bot', (platform, type) => {
    const bot = { ...message('Spreenbro'), platform, badges: [{ type }] };
    expect(buildMessageFilter(BASE_CONFIG)(bot)).toBe(false);
    expect(buildMessageFilter({ ...BASE_CONFIG, permittedBots: 'spreenbro' })(bot)).toBe(true);
  });

  it('hides the bots the streamer named on BTTV or FFZ', () => {
    const bot = { ...message('scriptorex'), channelBot: true };
    expect(buildMessageFilter(BASE_CONFIG)(bot)).toBe(false);
    expect(buildMessageFilter({ ...BASE_CONFIG, permittedBots: 'Scriptorex' })(bot)).toBe(true);
  });

  it('hides a moderator whose name ends in "bot", and nobody else', () => {
    const filter = buildMessageFilter(BASE_CONFIG);
    const mod = (name: string) => ({ ...message(name), badges: [{ type: 'moderator' }] });
    expect(filter(mod('MrBeefBot'))).toBe(false);
    expect(filter(mod('my_channel_bot'))).toBe(false);
    /* Viewers may be called anything, and so may people who moderate. */
    expect(filter(message('MrBeefBot'))).toBe(true);
    for (const name of ['ordinarymod', 'botanist', 'Talbot', 'MrRobot']) expect(filter(mod(name)), name).toBe(true);
    expect(buildMessageFilter({ ...BASE_CONFIG, permittedBots: 'mrbeefbot' })(mod('MrBeefBot'))).toBe(true);
  });

  it('hides the same bots on YouTube, where names come as @Handle', () => {
    const filter = buildMessageFilter(BASE_CONFIG);
    const youtube = (name: string): UnifiedMessage => ({
      ...message(name),
      platform: 'youtube',
      senderId: 'UCxxxxxxxxxxxxxxxxxxxxxx',
      senderUsername: name.startsWith('@') ? name : undefined,
      senderDisplayName: undefined,
      username: name,
    });
    expect(filter(youtube('@Fossabot'))).toBe(false);
    expect(filter(youtube('@nightbot'))).toBe(false);
    expect(filter(youtube('Nightbot'))).toBe(false);
    expect(filter(youtube('@ordinaryviewer'))).toBe(true);
    /* Lists typed with or without the "@" both work. */
    expect(buildMessageFilter({ ...BASE_CONFIG, permittedBots: '@fossabot' })(youtube('@Fossabot'))).toBe(true);
    expect(buildMessageFilter({ ...BASE_CONFIG, userBL: 'someone' })(youtube('@Someone'))).toBe(false);
    expect(buildMessageFilter({ ...BASE_CONFIG, userBL: '@someone' })(message('someone'))).toBe(false);
  });
});
