/* GET /api/overlay/live — the owner's refresh signals, pushed to open overlays.
 *
 * Server-sent events. On connect the overlay gets the current refresh state
 * (event `state`), then every change the moment it happens, plus a keep-alive
 * comment every 25 seconds. `?c=platform:channel` (repeatable) names the
 * channels the overlay shows, so it also gets the owner's commands for them.
 * `?b=1` (chat overlays) also brings live Limerino badge changes and JilTV
 * look changes, and opens the server's one stream to each if it isn't open
 * yet (JilTV's only while its cosmetics gate is on).
 * See lib/server/overlayLiveHub, lib/server/limerinoLive and lib/server/jiltvLive.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import {
  addOverlayLiveSink,
  broadcastOverlayBadgeEvent,
  overlayLiveBadgeConnectionCount,
  overlayLiveHasRoom,
  parseOverlayChannelParams,
  removeOverlayLiveSink,
} from '@/lib/server/overlayLiveHub';
import { ensureLimerinoLive } from '@/lib/server/limerinoLive';
import { ensureJilTVLive } from '@/lib/server/jiltvLive';
import { jiltvCosmeticsServerEnabled } from '@/lib/server/jiltvCosmetics';
import { forgetJilTVLooks } from '@/api/jiltv/cosmetics';
import {
  createSharedSseAdmissionLimiter,
  sharedSseClientKey,
} from '@/lib/server/sharedSseAdmission';
import { onStreamsMove } from '@/lib/server/drain';

export const config = {
  api: {
    responseLimit: false,
  },
};

const admissionLimiter = createSharedSseAdmissionLimiter();

export function __resetOverlayLiveLimitForTests(): void {
  admissionLimiter.reset();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const clientKey = sharedSseClientKey(req);
  const admission = admissionLimiter.consume(clientKey);
  if (!admission.allowed) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', String(admission.retryAfterSeconds));
    return res.status(429).json({ error: 'Too many connections. Try again shortly.' });
  }
  if (!overlayLiveHasRoom(clientKey)) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '30');
    return res.status(503).json({ error: 'Too many open connections.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  /* Reconnect quickly if the stream drops (a deploy restarts the server). */
  res.write('retry: 3000\n\n');

  const sink = res;
  /* A deploy is handing over to the other server copy: end the stream with a
     short retry, so the browser reconnects (to the new copy) in half a second.
     Works for overlays already open, since EventSource reconnects by itself. */
  const cancelMove = onStreamsMove(() => {
    try {
      res.write('retry: 500\n\n');
      res.end();
    } catch { /* already closed */ }
  });
  const close = () => {
    cancelMove();
    removeOverlayLiveSink(sink);
  };
  req.on('close', close);
  res.on('close', close);
  const badges = req.query.b === '1';
  await addOverlayLiveSink(sink, clientKey, parseOverlayChannelParams(req.query.c), badges);
  if (badges) {
    ensureLimerinoLive(() => ({
      fetch: (input, init) => fetch(input, init),
      broadcast: (update) => { broadcastOverlayBadgeEvent('limerino', update); },
      connections: overlayLiveBadgeConnectionCount,
    }));
    if (jiltvCosmeticsServerEnabled()) {
      ensureJilTVLive(() => ({
        forget: forgetJilTVLooks,
        broadcast: (update) => { broadcastOverlayBadgeEvent('jiltv', update); },
        connections: overlayLiveBadgeConnectionCount,
      }));
    }
  }
}
