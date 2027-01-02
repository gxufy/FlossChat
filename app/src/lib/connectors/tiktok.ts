/* TikTok Live connector — thin EventSource client over /api/tiktok/chat SSE.
 * The persistent upstream lives server-side (lib/tiktokHub, piratetok-live-js), one per
 * channel, while browser overlays subscribe to that shared feed.
 */
import type { Connector, ConnectorCallbacks, UnifiedMessage } from '../types';
import { createHubFeedConnector } from './hubFeed';

export interface TikTokConnectorOpts extends ConnectorCallbacks {
  channel: string;
}

/* Everything but a chat message is an event card. */
const EVENT_TYPES = new Set(['gift', 'sub', 'follow', 'share']);

function toMessage(d: any): UnifiedMessage | null {
  const kind = d.type === 'chat' ? 'chat' : EVENT_TYPES.has(d.type) ? 'system' : null;
  if (!kind) return null;
  const badges: UnifiedMessage['badges'] = [];
  for (const url of d.badgeUrls ?? []) badges.push({ type: 'tiktok', url });
  if (d.moderator) badges.push({ type: 'moderator' });
  if (d.subscriber && !(d.badgeUrls?.length)) badges.push({ type: 'subscriber' });

  let text: string = d.text ?? '';
  const emotes: UnifiedMessage['emotes'] = [];
  if (d.giftIcon) {
    const token = 'gift';
    const begin = Array.from(text).length + 1;
    emotes.push({ begin, end: begin + token.length, text: token, url: d.giftIcon });
    text = `${text} ${token}`;
  }
  return {
    platform: 'tiktok',
    id: d.id === null || d.id === undefined ? '' : String(d.id),
    senderId: d.senderId === null || d.senderId === undefined ? '' : String(d.senderId),
    ...(typeof d.senderUsername === 'string' && d.senderUsername.trim()
      ? { senderUsername: d.senderUsername }
      : {}),
    username: d.username ?? '',
    color: '',
    badges,
    ...(d.subscriber === true ? { subscriber: true } : {}),
    text,
    emotes,
    timestamp: d.timestamp ?? Date.now(),
    kind,
    category: d.type === 'gift' ? 'gift'
      : d.type === 'sub' ? 'subscription'
      : (d.type === 'follow' || d.type === 'share') ? 'follow'
      : undefined,
    avatar: d.avatar,
  };
}

export function createTikTokConnector(opts: TikTokConnectorOpts): Connector {
  return createHubFeedConnector({ ...opts, path: '/api/tiktok/chat', query: { user: opts.channel }, toMessage });
}
