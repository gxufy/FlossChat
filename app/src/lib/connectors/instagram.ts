/* Instagram connector: a connected account's live comments over
 * /api/instagram/chat (sent to the server by Meta, lib/server/instagramHub).
 */
import type { Connector, ConnectorCallbacks } from '../types';
import { createHubFeedConnector, hubChatMessage } from './hubFeed';

export function createInstagramConnector(opts: ConnectorCallbacks & { account: string }): Connector {
  return createHubFeedConnector({
    ...opts,
    path: '/api/instagram/chat',
    query: { account: opts.account },
    toMessage: (d) => {
      const message = hubChatMessage('instagram', d);
      return message && { ...message, senderUsername: message.username };
    },
  });
}
