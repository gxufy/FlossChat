/* GET /api/instagram/chat?account=<username>&since=<overlayStartMs> — Server-Sent Events stream.
 *
 * A connected Instagram account's live comments (see lib/server/instagramHub).
 */
import { createHubSseRoute, HUB_PER_CLIENT } from '../../lib/server/hubSseRoute';
import { subscribeInstagram } from '../../lib/server/instagramHub';

export const config = { api: { responseLimit: false } };

const route = createHubSseRoute({
  perClient: HUB_PER_CLIENT,
  platform: 'instagram',
  parameter: 'account',
  subscribe: (name, send) => subscribeInstagram(name, send),
});

export default route.handler;

export const resetInstagramSseAdmissionForTests = route.resetAdmissionForTests;
