/* GET /api/facebook/callback: back from Meta's sign-in (see lib/server/facebookConnect). */
import { facebookConnect } from '@/lib/server/facebookConnect';

export default facebookConnect.callback;
