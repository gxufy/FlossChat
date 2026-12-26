/* GET /api/x/account?name=<username> -> { name } of the connected account; null
 * when its owner has to connect it (again).
 * GET /api/x/account -> { ready }: whether accounts can be connected at all.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { connectedXName, xSetup } from '@/lib/server/xAccounts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  const ready = xSetup() !== null;
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  if (!name) {
    res.status(200).json({ ready });
    return;
  }
  res.status(200).json({ name: ready ? await connectedXName(name).catch(() => null) : null });
}
