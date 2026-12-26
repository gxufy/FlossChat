/* Facebook connector: a connected Page's live comments over
 * /api/facebook/chat (read on the server, lib/server/facebookHub).
 */
import type { Connector, ConnectorCallbacks } from '../types';
import { createHubFeedConnector, hubChatMessage } from './hubFeed';

const PAGE_BADGE = { type: 'broadcaster', title: 'Broadcaster', url: '/badges/broadcaster.svg' } as const;

export function createFacebookConnector(opts: ConnectorCallbacks & { page: string }): Connector {
  return createHubFeedConnector({
    ...opts,
    path: '/api/facebook/chat',
    query: { page: opts.page },
    toMessage: (d) => {
      const message = hubChatMessage('facebook', d);
      if (message && d.role === 'broadcaster') message.badges = [{ ...PAGE_BADGE }];
      return message;
    },
  });
}
