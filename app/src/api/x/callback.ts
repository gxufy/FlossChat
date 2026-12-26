/* GET /api/x/callback: back from X's sign-in (see lib/server/xConnect). */
import { xConnect } from '@/lib/server/xConnect';

export default xConnect.callback;
