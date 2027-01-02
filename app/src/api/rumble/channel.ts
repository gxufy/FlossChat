/* GET /api/rumble/channel?name=<name> -> { channel, name } of the connected
 * channel with that name; both null when its owner has to connect it (again).
 * GET /api/rumble/channel -> { ready }: whether channels can be connected at all.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { connectedRumble, rumbleConnectReady } from '@/lib/server/rumbleAccounts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  if (!name) {
    res.status(200).json({ ready: rumbleConnectReady() });
    return;
  }
  const account = await connectedRumble(name).catch(() => null);
  res.status(200).json({ channel: account?.channel ?? null, name: account?.name ?? null });
}
