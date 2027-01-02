/*
 * Paints for chatters outside Twitch from services that know people by their
 * Twitch account: JilTV, Solrino, BTTV and Chatterino+, and the paint they picked on
 * FlossChat's /badges. The account is the one the chatter linked at 7TV
 * (lib/cosmetics finds it with their 7TV look). JilTV also knows YouTube
 * chatters by their channel. A chatter who linked nothing has no paint there.
 *
 * The lookups are the ones Twitch chat uses, with their own limits and
 * memory, asked again as the chatter writes: a changed paint shows with their
 * next message.
 */
import { BoundedMap, CHATTER_MEMORY_LIMIT } from './boundedCollections';
import type { ChatterinoPlusPaintView } from './chatterinoPlusPaints';
import { flosschatPaintFor, lookupChatterinoPlusPaint } from './communityBadges';
import type { LinkedTwitchAccount } from './cosmetics';
import { lookupJilTVLook, lookupJilTVYouTubeLook, type JilTVPaintView } from './jiltvCosmetics';
import type { FlossChatPaintPick } from './paintChoice';
import { lookupSolrinoPaint } from './solrinoPaints';
import type { SolrinoPaintView } from './solrinoPaintsContract';

export type LinkedLook = {
  twitchId?: string;
  jiltvPaint?: JilTVPaintView;
  solrinoPaint?: SolrinoPaintView;
  chatterinoPlusPaint?: ChatterinoPlusPaintView;
  pick?: FlossChatPaintPick;
};

export interface LinkedLooks {
  /** What each chatter wears, keyed `${platform}:${senderId}`. */
  readonly looks: ReadonlyMap<string, LinkedLook>;
  /** 7TV says who this chatter is on Twitch. */
  link(key: string, account: LinkedTwitchAccount): void;
  /** The chatter wrote something. */
  seen(key: string): void;
  stop(): void;
}

export function createLinkedLooks({ jiltv, solrino, chatterinoPlus = false, twitchChannel, youtubeChannelId, onChange }: {
  jiltv: boolean;
  solrino: boolean;
  chatterinoPlus?: boolean;
  /** The channels shown: a JilTV look can differ per channel. */
  twitchChannel: string;
  youtubeChannelId(): string;
  onChange(key: string): void;
}): LinkedLooks {
  const accounts = new BoundedMap<string, LinkedTwitchAccount>(CHATTER_MEMORY_LIMIT);
  const looks = new BoundedMap<string, LinkedLook>(CHATTER_MEMORY_LIMIT);
  let stopped = false;

  async function look(key: string): Promise<void> {
    const account = accounts.get(key);
    const youtubeId = key.startsWith('youtube:') ? key.slice('youtube:'.length) : '';
    if (!account && !(jiltv && youtubeId)) return;
    const [onYouTube, onTwitch, solrinoPaint, chatterinoPlusPaint, pick] = await Promise.all([
      jiltv && youtubeId ? lookupJilTVYouTubeLook(youtubeId, youtubeChannelId()) : null,
      jiltv && account ? lookupJilTVLook(account.login, twitchChannel) : null,
      solrino && account ? lookupSolrinoPaint(account.id) : null,
      chatterinoPlus && account ? lookupChatterinoPlusPaint(account.id) : null,
      account ? flosschatPaintFor(account.id) : null,
    ]);
    /* Linked while this was asked: that look answers instead. */
    if (stopped || accounts.get(key) !== account) return;
    const jiltvPaint = onYouTube?.paint ?? onTwitch?.paint;
    const next: LinkedLook = {
      ...(account ? { twitchId: account.id } : {}),
      ...(jiltvPaint ? { jiltvPaint } : {}),
      ...(solrinoPaint ? { solrinoPaint } : {}),
      ...(chatterinoPlusPaint ? { chatterinoPlusPaint } : {}),
      ...(pick ? { pick } : {}),
    };
    const before = looks.get(key);
    if (
      before?.twitchId === next.twitchId
      && before?.jiltvPaint?.id === next.jiltvPaint?.id
      && before?.solrinoPaint?.id === next.solrinoPaint?.id
      && before?.chatterinoPlusPaint?.id === next.chatterinoPlusPaint?.id
      && before?.pick?.source === next.pick?.source
    ) return;
    looks.set(key, next);
    onChange(key);
  }

  return {
    looks,
    link(key, account) {
      accounts.set(key, account);
      void look(key);
    },
    seen(key) { void look(key); },
    stop() { stopped = true; },
  };
}
