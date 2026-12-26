/* GET /api/facebook/page?name=<name> -> { name } of the connected Page with that
 * username or id; null when its owner has to connect it (again).
 * GET /api/facebook/page -> { ready }: whether Pages can be connected at all
 * (not while the Meta app isn't set up, so the generator says Coming soon).
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { facebookPageTitle, facebookSetup } from '@/lib/server/facebookPages';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  const ready = facebookSetup() !== null;
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  if (!name) {
    res.status(200).json({ ready });
    return;
  }
  res.status(200).json({ name: ready ? await facebookPageTitle(name).catch(() => null) : null });
}
