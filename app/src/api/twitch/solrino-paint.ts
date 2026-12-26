/* GET /api/twitch/solrino-paint?id=<paint id> -> { paint: SolrinoPaintView | null }
 *
 * One of Solrino's name paints, for an overlay that has met someone wearing it
 * (who wears what is in Solrino's badge list, which overlays read themselves).
 * Null when Solrino has no paint by that id.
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
  if (!SOLRINO_PAINT_ID_RE.test(id)) return res.status(400).json({ error: 'Pick a paint.' });
  try {
    const paint = await solrinoPaint(id, fixedProviderClientKey(req));
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
    return res.status(200).json({ paint: paint?.view ?? null });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json({ error: 'Unable to load the paint.' });
    }
    return res.status(502).json({ error: 'Unable to load the paint.' });
  }
}
