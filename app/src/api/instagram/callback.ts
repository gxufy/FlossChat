/* GET /api/instagram/callback: back from Instagram's sign-in (see lib/server/instagramConnect). */
import { instagramConnect } from '@/lib/server/instagramConnect';

export default instagramConnect.callback;
