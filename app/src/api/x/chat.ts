/* GET /api/x/chat?channel=<username or stream id>&since=<overlayStartMs>
 * -> Server-Sent Events stream.
 *
 * The live chat of a connected X account (lib/server/xAccountHub), or of one
 * stream (lib/server/xHub).
 */
import { createHubSseRoute, HUB_PER_CLIENT } from '../../lib/server/hubSseRoute';
import { subscribeXAccount } from '../../lib/server/xAccountHub';
import { subscribeX } from '../../lib/server/xHub';
import { xBroadcastId } from '../../lib/xBroadcast';

export const config = { api: { responseLimit: false } };

const route = createHubSseRoute({
  perClient: HUB_PER_CLIENT,
  platform: 'x',
  parameter: 'channel',
  subscribe: (target, send) => (xBroadcastId(target) ? subscribeX(target, send) : subscribeXAccount(target, send)),
});

export default route.handler;

export const resetXSseAdmissionForTests = route.resetAdmissionForTests;
