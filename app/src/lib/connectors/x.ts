/* X connector: a connected account's or one stream's live chat over /api/x/chat (read on the
 * server, lib/server/xAccountHub and xHub).
 */
import type { Connector, ConnectorCallbacks, UnifiedMessage } from '../types';
import { createHubFeedConnector } from './hubFeed';

/* X says who has a check mark, not which kind. */
const VERIFIED = { type: 'verified', title: 'Verified', url: '/badges/x-verified.svg' } as const;
const ROLES = {
  broadcaster: { type: 'broadcaster', title: 'Broadcaster', url: '/badges/broadcaster.svg' },
  moderator: { type: 'moderator', title: 'Moderator', url: '/badges/moderator.svg' },
} as const;
const SUBSCRIBER = { type: 'subscriber', title: 'Subscriber', url: '/badges/subscriber.svg' } as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMessage(d: any): UnifiedMessage | null {
  if (d?.type !== 'chat') return null;
  const handle = String(d.handle ?? '');
  const role = d.role === 'broadcaster' || d.role === 'moderator' ? ROLES[d.role as keyof typeof ROLES] : null;
  const reply = d.reply && typeof d.reply === 'object' ? d.reply : null;
  return {
    platform: 'x',
    id: String(d.id ?? ''),
    senderId: String(d.senderId ?? '') || handle.toLowerCase(),
    ...(handle ? { senderUsername: handle } : {}),
    username: String(d.username ?? '') || handle,
    color: '',
    badges: [
      ...(role ? [{ ...role }] : []),
      ...(d.subscriber === true ? [{ ...SUBSCRIBER }] : []),
      ...(d.verified === true ? [{ ...VERIFIED }] : []),
    ],
    text: String(d.text ?? ''),
    emotes: [],
    timestamp: Number(d.timestamp) || Date.now(),
    kind: 'chat',
    ...(reply
      ? {
          reply: {
            messageId: String(reply.id ?? ''),
            senderId: String(reply.senderId ?? ''),
            username: String(reply.username ?? ''),
            ...(reply.handle ? { login: String(reply.handle) } : {}),
            text: String(reply.text ?? ''),
          },
        }
      : {}),
  };
}

export function createXConnector(opts: ConnectorCallbacks & {
  channel: string;
  /** A connected account's id; a stream's link doesn't say whose stream it is. */
  onAccount?(accountId: string): void;
}): Connector {
  return createHubFeedConnector({ ...opts, path: '/api/x/chat', query: { channel: opts.channel }, toMessage });
}
