/* GET /api/badges/newest -> { services: { [provider]: { title, url }[] } }
 *
 * Each badge service's newest badges, for the previews of "Badges you don't
 * have yet" on /badges (lib/server/newestBadges). A service not listed yet
 * keeps the page's own picks.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { newestBadges } from '@/lib/server/newestBadges';

export default function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const { services, complete } = newestBadges();
  /* Until every list has been read once, ask again sooner. */
  res.setHeader('Cache-Control', complete ? 'public, max-age=900, stale-while-revalidate=3600' : 'public, max-age=30');
  return res.status(200).json({ services });
}
