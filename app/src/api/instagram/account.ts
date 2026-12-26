/* GET /api/instagram/account?name=<username> -> { name, viewers }: the connected
 * account, null when its owner has to connect it (again); and whether its
 * viewers are counted, null while that can't be connected at all.
 * GET /api/instagram/account -> { ready }: whether accounts can be connected at
 * all (not while the Meta app isn't set up, so the generator says Coming soon).
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { connectedInstagramName, instagramSetup } from '@/lib/server/instagramAccounts';
import { instagramViewersConnected } from '@/lib/server/instagramViewers';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  const ready = instagramSetup() !== null;
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  if (!name) {
    res.status(200).json({ ready });
    return;
  }
  const [connected, viewers] = await Promise.all([
    ready ? connectedInstagramName(name).catch(() => null) : null,
    instagramViewersConnected(name).catch(() => null),
  ]);
  res.status(200).json({ name: connected, viewers });
}
