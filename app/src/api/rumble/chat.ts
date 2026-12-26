/* GET /api/rumble/chat?channel=<name or stream number>&since=<overlayStartMs> — Server-Sent Events stream.
 *
 * The live chat, rants and gifted subs of a connected Rumble channel, or of one
 * stream (see lib/server/rumbleHub).
 */
import { createHubSseRoute, HUB_PER_CLIENT } from '../../lib/server/hubSseRoute';
import { subscribeRumble } from '../../lib/server/rumbleHub';

export const config = { api: { responseLimit: false } };

const route = createHubSseRoute({
  perClient: HUB_PER_CLIENT,
  platform: 'rumble',
  parameter: 'channel',
  subscribe: (target, send) => subscribeRumble(target, send),
});

export default route.handler;

export const resetRumbleSseAdmissionForTests = route.resetAdmissionForTests;
