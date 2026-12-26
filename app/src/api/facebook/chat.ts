/* GET /api/facebook/chat?page=<name>&since=<overlayStartMs> — Server-Sent Events stream.
 *
 * A connected Facebook Page's live comments (see lib/server/facebookHub).
 */
import { createHubSseRoute, HUB_PER_CLIENT } from '../../lib/server/hubSseRoute';
import { subscribeFacebook } from '../../lib/server/facebookHub';

export const config = { api: { responseLimit: false } };

const route = createHubSseRoute({
  perClient: HUB_PER_CLIENT,
  platform: 'facebook',
  parameter: 'page',
  subscribe: (name, send) => subscribeFacebook(name, send),
});

export default route.handler;

export const resetFacebookSseAdmissionForTests = route.resetAdmissionForTests;
