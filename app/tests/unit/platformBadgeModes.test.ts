/* Badges per platform: All, Hide all, or Subscribers/Members only, chosen
   separately for Twitch, YouTube, Kick and TikTok and applied by the platform
   a message came from. */
import { partsToHtml } from '@/lib/render/elementTree';
import type { MessageNode } from '@/lib/kick';
import { describe, expect, it } from 'vitest';
import {
  MULTICHAT_GENERATOR_DEFAULTS,
  MULTICHAT_GENERATOR_DEFAULT_CHANNELS,
  MULTICHAT_WORKSPACE_DEFAULTS,
  buildMultichatQuery,
  safeParseMultichatConfig,
} from '@/lib/multichatConfig';
import {
  buildParsedMessage,
  NO_COSMETICS,
  type MessageCosmetics,
  type MessageStyleConfig,
} from '@/lib/multichatMessageModel';
import { MULTICHAT_CATALOG } from '@/features/multichat/settings';
import { normalizeMultichatStyle } from '@/features/multichat/config';
import { loadRestoredMultichatMessages } from '@/lib/multichatMessagePersistence';
import type { Platform, UnifiedBadge, UnifiedMessage } from '@/lib/types';

const base: MessageStyleConfig = {
  sevenTVEmotesEnabled: true,
  sevenTVCosmeticsEnabled: true,
  showCommunityBadges: true,
  paintShadows: true,
};

const cosmetics: MessageCosmetics = {
  ...NO_COSMETICS,
  badges: [{ id: 'star', image: 'https://cdn.7tv.app/star.png' }],
  paints: [{
    id: 'paint', func: 'LINEAR_GRADIENT', angle: 90, repeat: false, shadows: [],
    stops: [{ color: 0xff0000ff, at: 0 }, { color: 0x0000ffff, at: 1 }],
  }],
  entitlements: {
    'twitch:42': { badge: 'star', paint: 'paint' },
    'kick:42': { badge: 'star', paint: 'paint' },
  },
};

const img = (type: string, name = type): UnifiedBadge => ({ type, url: `https://example.com/${name}.png` });

/* A mixed chat: each line carries the platform's subscriber or
   member badge among roles, gifter and community badges. */
const BADGES: Record<Platform, UnifiedBadge[]> = {
  twitch: [
    img('broadcaster'), img('moderator'), img('vip'), img('subscriber', 'tw-sub'), img('founder', 'tw-founder'),
    img('sub-gifter'), img('bits'),
    img('community:chatterino:x', 'chatterino'), img('community:ffz:y', 'ffz'),
    img('community:gxufy:supporter', 'gxufy'),
  ],
  youtube: [{ type: 'moderator' }, { type: 'verified' }, img('subscriber', 'yt-member')],
  kick: [
    { type: 'moderator' }, { type: 'vip' }, { type: 'og' }, { type: 'founder' },
    { type: 'sub_gifter', count: 10 }, { type: 'subscriber', count: 3 },
  ],
  tiktok: [img('tiktok', 'tt-fan'), img('tiktok', 'tt-level'), { type: 'moderator' }],
  rumble: [img('verified', 'rb-verified'), img('subscriber', 'rb-sub')],
  facebook: [],
  instagram: [],
  x: [img('verified', 'x-verified')],
};

function line(platform: Platform, extra: Partial<UnifiedMessage> = {}): UnifiedMessage {
  return {
    platform,
    id: `modes-${platform}`,
    senderId: '42',
    username: 'Viewer',
    color: '#ff8800',
    badges: BADGES[platform],
    text: 'hello',
    emotes: [],
    timestamp: 1,
    kind: 'chat',
    ...extra,
  };
}

const parse = (message: UnifiedMessage, cfg: Partial<MessageStyleConfig> = {}) => buildParsedMessage(
  message,
  { ...base, ...cfg },
  cosmetics,
  { enabled: false, colors: new Map<string, string>() },
  1,
);
const html = (nodes: MessageNode[]) => partsToHtml(nodes);
const badgesOf = (message: UnifiedMessage, cfg: Partial<MessageStyleConfig> = {}) =>
  html(parse(message, cfg).identity.badges);

const channels = { ...MULTICHAT_GENERATOR_DEFAULT_CHANNELS, twitch: 'channel' };
const read = (query: Record<string, string>) => {
  const result = safeParseMultichatConfig(query);
  if (!result.success) throw new Error('did not parse');
  return result.data;
};

describe('badge choices in the URL', () => {
  it('leaves links unchanged at All, and writes only the platforms that differ', () => {
    const before = buildMultichatQuery(channels, MULTICHAT_GENERATOR_DEFAULTS);
    expect(before).not.toMatch(/(twitch|youtube|kick|tiktok)Badges/);
    expect(buildMultichatQuery(channels, MULTICHAT_WORKSPACE_DEFAULTS)).not.toMatch(/Badges=/);

    const query = buildMultichatQuery(channels, {
      ...MULTICHAT_GENERATOR_DEFAULTS, twitchBadges: 'subs', kickBadges: 'none',
    });
    expect(query).toContain('twitchBadges=subs');
    expect(query).toContain('kickBadges=none');
    expect(query).not.toContain('youtubeBadges');
    expect(query).not.toContain('tiktokBadges');
    /* Placed with the other badge settings, the rest of the link as before. */
    expect(query.replace('&twitchBadges=subs&kickBadges=none', '')).toBe(before);
  });

  it('reads each platform separately; old links and unknown values mean All', () => {
    expect(read({ twitch: 'a' })).toMatchObject({
      twitchBadges: 'all', youtubeBadges: 'all', kickBadges: 'all', tiktokBadges: 'all',
    });
    expect(read({
      twitch: 'a', twitchBadges: 'none', youtubeBadges: 'subs', kickBadges: 'all', tiktokBadges: 'bogus',
    })).toMatchObject({ twitchBadges: 'none', youtubeBadges: 'subs', kickBadges: 'all', tiktokBadges: 'all' });
    /* A repeated parameter counts with its last value. */
    expect(read({ twitch: 'a', twitchBadges: ['none', 'subs'] } as never).twitchBadges).toBe('subs');
  });

  it('round-trips through the generator state and keeps saved drafts valid', () => {
    const style = normalizeMultichatStyle({
      twitchBadges: 'subs', youtubeBadges: 'none', kickBadges: 'nope' as never,
    });
    expect(style).toMatchObject({ twitchBadges: 'subs', youtubeBadges: 'none', kickBadges: 'all', tiktokBadges: 'all' });
    const parsed = read(Object.fromEntries(new URLSearchParams(
      buildMultichatQuery(channels, style),
    )));
    expect(parsed).toMatchObject({ twitchBadges: 'subs', youtubeBadges: 'none', kickBadges: 'all', tiktokBadges: 'all' });
  });

  it('is offered per platform in the generator, with members for YouTube', () => {
    for (const [key, members] of [
      ['twitchBadges', false], ['youtubeBadges', true], ['kickBadges', false], ['tiktokBadges', false],
    ] as const) {
      const setting = MULTICHAT_CATALOG.find((entry) => entry.key === key);
      expect(setting).toMatchObject({ param: key, type: 'select', default: 'all' });
      expect((setting as unknown as { options: { value: string; label: string }[] }).options).toEqual([
        { value: 'all', label: 'All' },
        { value: 'none', label: 'Hide all' },
        { value: 'subs', label: members ? 'Members only' : 'Subscribers only' },
      ]);
    }
  });
});

describe('badge choices on messages', () => {
  const platforms = ['twitch', 'youtube', 'kick', 'tiktok'] as const;
  const key = (platform: Platform) => `${platform}Badges` as const;

  it('All draws exactly what it drew before', () => {
    for (const platform of platforms) {
      expect(badgesOf(line(platform), { [key(platform)]: 'all' }), platform).toBe(badgesOf(line(platform)));
    }
  });

  it('Hide all on one platform leaves the other platforms in a mixed chat alone', () => {
    for (const hidden of platforms) {
      for (const platform of platforms) {
        const parsed = parse(line(platform), { [key(hidden)]: 'none' });
        if (platform === hidden) expect(parsed.identity.badges, `${hidden} on ${platform}`).toEqual([]);
        else expect(html(parsed.identity.badges), `${hidden} on ${platform}`).toBe(badgesOf(line(platform)));
      }
    }
  });

  it('Subscribers only keeps the Twitch subscriber and founder badges and nothing else', () => {
    const shown = badgesOf(line('twitch'), { twitchBadges: 'subs' });
    expect(shown).toContain('tw-sub.png');
    expect(shown).toContain('tw-founder.png');
    for (const other of ['broadcaster', 'moderator', 'vip', 'sub-gifter', 'bits', 'chatterino', 'ffz', 'gxufy', 'star']) {
      expect(shown, other).not.toContain(`${other}.png`);
    }
    expect(parse(line('twitch'), { twitchBadges: 'subs' }).identity.badges).toHaveLength(2);
  });

  it('Members only keeps the YouTube member badge', () => {
    const parsed = parse(line('youtube'), { youtubeBadges: 'subs' });
    expect(parsed.identity.badges).toHaveLength(1);
    expect(html(parsed.identity.badges)).toContain('yt-member.png');
  });

  it('Subscribers only keeps the Kick subscriber badge, never OG, founder, gifter or roles', () => {
    const parsed = parse(line('kick'), { kickBadges: 'subs' });
    expect(parsed.identity.badges).toHaveLength(1);
    const shown = html(parsed.identity.badges);
    expect(shown).toContain('subscriber');
    for (const other of ['moderator', 'vip', 'og', 'founder', 'gift']) expect(shown, other).not.toContain(other);
  });

  it('Subscribers only shows TikTok subscribers only, as TikTok marks them', () => {
    const subscriber = parse(line('tiktok', { subscriber: true }), { tiktokBadges: 'subs' });
    expect(subscriber.identity.badges).toHaveLength(1);
    expect(html(subscriber.identity.badges)).toContain('/badges/subscriber.svg');
    expect(parse(line('tiktok'), { tiktokBadges: 'subs' }).identity.badges).toEqual([]);
    /* Its own subscriber badge, when it has no images, is kept as it is. */
    const plain = line('tiktok', { subscriber: true, badges: [{ type: 'moderator' }, { type: 'subscriber' }] });
    expect(parse(plain, { tiktokBadges: 'subs' }).identity.badges).toHaveLength(1);
    /* All is unchanged by the flag. */
    expect(badgesOf(line('tiktok', { subscriber: true }))).toBe(badgesOf(line('tiktok')));
  });

  it('shows no badge for a chatter without one, and never a moderator as a subscriber', () => {
    for (const platform of platforms) {
      const roles = line(platform, { badges: [{ type: 'moderator' }, { type: 'vip' }, { type: 'broadcaster' }] });
      expect(parse(roles, { [key(platform)]: 'subs' }).identity.badges, platform).toEqual([]);
    }
  });

  it('lets Hide all badges win over every platform choice', () => {
    for (const platform of platforms) {
      for (const mode of ['all', 'subs'] as const) {
        const parsed = parse(line(platform, { subscriber: true }), { hideBadges: true, [key(platform)]: mode });
        expect(parsed.identity.badges, `${platform} ${mode}`).toEqual([]);
      }
    }
  });

  it("keeps the streamer's hidden platform badges hidden in Subscribers only", () => {
    expect(parse(line('twitch'), { twitchBadges: 'subs', badgeLayout: '!platform' }).identity.badges).toEqual([]);
  });

  it('ignores a chatter layout outside All, so it never brings back a badge', () => {
    const layout = { order: ['c', 'ts'], hidden: ['ts'] };
    const message = line('twitch', { viewerBadgeLayout: layout });
    const shown = badgesOf(message, { twitchBadges: 'subs' });
    expect(shown).toContain('tw-sub.png');
    expect(shown).not.toContain('chatterino.png');
    /* In All their layout still applies. */
    expect(badgesOf(message)).not.toContain('tw-sub.png');
  });

  it('applies to community badges that arrive later, without letting them back in', () => {
    const late = line('twitch', {
      badges: [img('subscriber', 'tw-sub'), img('community:moltorino:x', 'moltorino'), img('community:bttv:y', 'bttv')],
    });
    const shown = badgesOf(late, { twitchBadges: 'subs' });
    expect(shown).toContain('tw-sub.png');
    expect(shown).not.toContain('moltorino.png');
    expect(shown).not.toContain('bttv.png');
    expect(badgesOf(late, { twitchBadges: 'none' })).toBe('');
  });

  it('keeps names, colours and paints, whatever the badge choice', () => {
    for (const mode of ['none', 'subs'] as const) {
      const parsed = parse(line('twitch'), { twitchBadges: mode });
      expect(parsed.identity.username).toBe('Viewer');
      expect(parsed.identity.color).toBe('#ff8800');
      expect(parsed.identity.background).toContain('linear-gradient');
    }
  });

  it('hides X’s badges, or keeps only the subscriber badge a connected account’s chat gives', () => {
    const chatter = line('x', { badges: [img('moderator'), img('subscriber', 'x-sub'), img('verified', 'x-verified')] });
    expect(badgesOf(chatter, { xBadges: 'none' })).toBe('');
    expect(badgesOf(chatter, { xBadges: 'all' })).toBe(badgesOf(chatter));
    expect(badgesOf(chatter, { rumbleBadges: 'none' })).toBe(badgesOf(chatter));
    expect(parse(chatter, { xBadges: 'subs' }).identity.badges).toHaveLength(1);
    expect(badgesOf(chatter, { xBadges: 'subs' })).toContain('x-sub.png');
    /* A stream's link doesn't say who subscribes, so the generator offers only these. */
    const setting = MULTICHAT_CATALOG.find((entry) => entry.key === 'xBadges');
    expect((setting as unknown as { options: { value: string }[] }).options.map(({ value }) => value)).toEqual(['all', 'none']);
    expect(read({ x: '1OyKAAAAAAAGb', xBadges: 'none' }).xBadges).toBe('none');
    expect(buildMultichatQuery(channels, { ...MULTICHAT_GENERATOR_DEFAULTS, xBadges: 'none' })).toContain('xBadges=none');
    expect(buildMultichatQuery(channels, MULTICHAT_GENERATOR_DEFAULTS)).not.toContain('xBadges');
  });

  it('follows the platform a preview line shows as', () => {
    /* The generator's sample lines are Twitch chatters drawn as other platforms. */
    const shownAsKick = line('twitch', { displayPlatform: 'kick' });
    expect(parse(shownAsKick, { kickBadges: 'none' }).identity.badges).toEqual([]);
    expect(badgesOf(shownAsKick, { twitchBadges: 'none' })).toBe(badgesOf(shownAsKick));
    const subs = badgesOf(shownAsKick, { kickBadges: 'subs' });
    expect(subs).toContain('tw-sub.png');
    expect(subs).not.toContain('moderator.png');
  });

  it("keeps a TikTok subscriber's flag through a reload's restored history", () => {
    const items = new Map<string, string>([['k', JSON.stringify({
      version: 1,
      messages: [{ raw: line('tiktok', { subscriber: true }), displayedAt: 1 }],
    })]]);
    const storage = {
      getItem: (name: string) => items.get(name) ?? null,
      removeItem: (name: string) => void items.delete(name),
    } as Storage;
    const restored = loadRestoredMultichatMessages(storage, 'k', { now: 1 });
    expect(restored[0]?.raw.subscriber).toBe(true);
  });
});
