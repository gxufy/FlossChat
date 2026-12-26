import * as route from '@/api/badges/layout';
import { apiRoute } from '#lib/server/apiRoute.ts';

/* The handler in app/src/api (see apiRoute). */
export const fallback = apiRoute(route);
