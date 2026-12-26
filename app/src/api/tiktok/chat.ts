/* GET /api/tiktok/chat?user=<uniqueId>&since=<overlayStartMs> — Server-Sent Events stream.
 *
 * Thin subscriber onto the shared TikTok hub (see lib/server/hubSseRoute): one
 * upstream connection per unique channel, a 30s linger, delete-aware recovery,
 * and a serialized payload shared across every subscriber instead of
 * JSON-stringifying per overlay.
 */
import { createHubSseRoute, shouldSendSseEvent, sseSince } from '../../lib/server/hubSseRoute';
import { subscribe } from '../../lib/tiktokHub';

export const config = { api: { responseLimit: false } };

const route = createHubSseRoute({
  platform: 'tiktok',
  parameter: 'user',
  subscribe: (user, send) => subscribe(user, send),
});

export default route.handler;

export const tikTokSseSince = sseSince;
export const shouldSendTikTokSseEvent = shouldSendSseEvent;
export const resetTikTokSseAdmissionForTests = route.resetAdmissionForTests;
