/* /api/instagram/webhook, where Meta sends connected accounts' live comments.
 *
 * GET: Meta checking the address when it is set in the app's dashboard. With
 *   our verify token, it gets its challenge back.
 * POST: comments. Each is checked against its X-Hub-Signature-256 before
 *   anything happens, then passed to the overlays (lib/server/instagramHub).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { instagramSetup } from '@/lib/server/instagramAccounts';
import { verifyInstagramSignature } from '@/lib/server/instagramApi';
import { receiveInstagramWebhook } from '@/lib/server/instagramHub';
import { readRawBody } from '@/lib/server/rawBody';

/* The signature covers the exact bytes Meta sent, so they must not be parsed first. */
export const config = { api: { bodyParser: false } };

/* Meta puts up to 1,000 updates in one. */
const MAX_BODY_BYTES = 1024 * 1024;

const hash = (value: string) => createHash('sha256').update(value).digest();

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const app = instagramSetup();
  if (!app) return res.status(404).json({ error: 'Not found.' });

  if (req.method === 'GET') {
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
    if (mode !== 'subscribe' || typeof token !== 'string' || !timingSafeEqual(hash(token), hash(app.verifyToken))
      || typeof challenge !== 'string' || !/^[\w-]{1,200}$/.test(challenge)) {
      return res.status(403).json({ error: 'Not verified.' });
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(challenge);
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const raw = await readRawBody(req, MAX_BODY_BYTES);
  if (raw === null || !verifyInstagramSignature(raw, req.headers['x-hub-signature-256'], app)) {
    return res.status(400).json({ error: 'Bad signature.' });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'Bad event.' });
  }
  receiveInstagramWebhook(body);
  return res.status(200).json({ received: true });
}
