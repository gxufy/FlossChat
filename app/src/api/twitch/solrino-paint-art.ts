/* GET /api/twitch/solrino-paint-art?id=<paint id>&v=<version> -> image/png
 *
 * A moving Solrino paint as a small looping picture, made from its colours
 * (solrinoPaintCatalog). `v` is in the address that /api/twitch/solrino-paint
 * gives out and changes with the paint, so browsers may keep the picture.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { FixedProviderAdmissionError, fixedProviderClientKey } from '@/lib/server/fixedProviderProxy';
import { solrinoPaint } from '@/lib/server/solrinoPaintCatalog';
import { SOLRINO_PAINT_ID_RE } from '@/lib/solrinoPaintsContract';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  const version = typeof req.query.v === 'string' ? req.query.v : '';
  if (!SOLRINO_PAINT_ID_RE.test(id)) return res.status(400).json({ error: 'Pick a paint.' });
  try {
    const paint = await solrinoPaint(id, fixedProviderClientKey(req));
    if (!paint?.picture) return res.status(404).json({ error: 'Not found.' });
    const picture = paint.picture();
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', paint.view.motion?.endsWith(`&v=${version}`)
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=300');
    return res.status(200).send(picture);
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json({ error: 'Unable to load the paint.' });
    }
    return res.status(502).json({ error: 'Unable to load the paint.' });
  }
}
