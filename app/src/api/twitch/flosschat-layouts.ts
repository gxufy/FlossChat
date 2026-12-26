/* GET /api/twitch/flosschat-layouts -> { users: { <twitchId>: { o, h, p? } } }
 *
 * What each chatter set for themselves on /badges, for live overlays to apply
 * to their messages: the badge order (`o`) and hidden kinds (`h`), and whose
 * paint their name shows (`p`: `s` 7tv, jiltv or none). Only chatters who
 * changed something are listed. Overlays reload it when the FlossChat badge
 * fingerprint changes (/api/twitch/gxufy-badges-version, pushed on their live
 * connection), with that fingerprint in the URL, so a shared cache never hands
 * back an old list.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { getFlossChatBadgeLayouts } from '@/lib/server/gxufyBadges';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const users = await getFlossChatBadgeLayouts();
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  res.status(200).json({ users });
}
