import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';

import {
  getPublicGxufyBadges,
} from '@/lib/server/gxufyBadges';

export default async function handler(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({
      error: 'Method not allowed',
    });
    return;
  }

  const badges = await getPublicGxufyBadges();

  res.setHeader(
    'Cache-Control',
    'public, s-maxage=300, stale-while-revalidate=3600',
  );

  res.status(200).json(badges);
}
