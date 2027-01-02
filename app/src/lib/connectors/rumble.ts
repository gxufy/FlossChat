/* Rumble connector: a channel's or one stream's live chat, rants and gifted subs over
 * /api/rumble/chat (read on the server, lib/server/rumbleHub), with the
 * channel's and Rumble's emotes drawn as pictures.
 */
import { isRumbleImageUrl, placeRumbleEmotes, rumbleEmotePictures } from '../rumbleEmotes';
import type { Connector, ConnectorCallbacks, UnifiedBadge, UnifiedMessage } from '../types';
import { createHubFeedConnector } from './hubFeed';

const BADGE_ART = 'https://rumble.com/i/badges';
/* Rumble's own badges, by the names its chat gives them. The streamer's is
   "admin". The pictures and labels the channel's chat sends (badgeArt) are
   used first; these are for a message that came without them. */
const BADGES: ReadonlyMap<string, UnifiedBadge> = new Map<string, UnifiedBadge>([
  ['admin', { type: 'broadcaster', title: 'Admin', url: `${BADGE_ART}/admin_48.png` }],
  ['moderator', { type: 'moderator', title: 'Moderator', url: `${BADGE_ART}/moderator_48.png`, fallbackUrl: '/badges/moderator.svg' }],
  ['verified', { type: 'verified', title: 'Verified', url: `${BADGE_ART}/verified_48.png` }],
  ['recurring_subscription', { type: 'subscriber', title: 'Sub', url: `${BADGE_ART}/locals_96.png`, fallbackUrl: '/badges/subscriber.svg' }],
  ['locals_supporter', { type: 'subscriber', title: 'Locals supporter', url: `${BADGE_ART}/locals_supporter_48.png` }],
  ['locals', { type: 'locals', title: 'Locals', url: `${BADGE_ART}/locals_48.png` }],
  ['whale_gray', { type: 'whale', title: 'Whale', url: `${BADGE_ART}/whale_gray_48.png` }],
  ['whale_yellow', { type: 'whale', title: 'Whale', url: `${BADGE_ART}/whale_yellow_48.png` }],
  ['whale_blue', { type: 'whale', title: 'Whale', url: `${BADGE_ART}/whale_blue_48.png` }],
]);

const BADGE_NAME_RE = /^[a-z0-9_-]{1,40}$/i;

/** Badge name -> picture and label, from what the server sent with a message. */
function badgeArtOf(raw: unknown): Map<string, { url: string; title: string }> {
  const art = new Map<string, { url: string; title: string }>();
  if (!Array.isArray(raw)) return art;
  for (const item of raw) {
    const { name, url, title } = (item ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !BADGE_NAME_RE.test(name) || typeof url !== 'string' || !isRumbleImageUrl(url)) continue;
    art.set(name, { url, title: typeof title === 'string' ? title.slice(0, 40) : '' });
  }
  return art;
}

function rumbleBadges(names: unknown, rawArt: unknown): UnifiedBadge[] {
  if (!Array.isArray(names)) return [];
  const art = badgeArtOf(rawArt);
  return names.flatMap((raw) => {
    const name = String(raw);
    const known = BADGES.get(name.replace(/-/g, '_').replace('whale_grey', 'whale_gray'));
    const own = art.get(name);
    /* A badge Rumble added that FlossChat has no name for: drawn as the chat
       draws it, under a type of its own (never a role's). */
    if (!known) return own ? [{ type: `rumble-${name.toLowerCase()}`, ...(own.title ? { title: own.title } : {}), url: own.url }] : [];
    return [{ ...known, ...(own ? { url: own.url, ...(own.title ? { title: own.title } : {}) } : {}) }];
  });
}

/** 500 -> "$5", 1250 -> "$12.50" */
function dollars(cents: number): string {
  return `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMessage(d: any): UnifiedMessage | null {
  const username = String(d.username ?? '');
  let text = String(d.text ?? '');
  let category: UnifiedMessage['category'];
  switch (d.type) {
    case 'chat':
      break;
    case 'rant':
      text = `${username} sent a ${dollars(Number(d.cents) || 0)} Rant${text ? `: ${text}` : '!'}`;
      category = 'cheer';
      break;
    case 'gift':
      text = `${username} gifted ${d.count} sub${d.count === 1 ? '' : 's'}!`;
      category = 'gift';
      break;
    default:
      return null;
  }
  const placed = placeRumbleEmotes(text, rumbleEmotePictures(d.emotes));
  return {
    platform: 'rumble',
    id: String(d.id ?? ''),
    senderId: String(d.senderId ?? '') || username.toLowerCase(),
    username,
    color: typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '',
    badges: rumbleBadges(d.badges, d.badgeArt),
    text: placed.text,
    emotes: placed.emotes,
    timestamp: Number(d.timestamp) || Date.now(),
    kind: category ? 'system' : 'chat',
    category,
  };
}

export function createRumbleConnector(opts: ConnectorCallbacks & { channel: string }): Connector {
  return createHubFeedConnector({ ...opts, path: '/api/rumble/chat', query: { channel: opts.channel }, toMessage });
}
