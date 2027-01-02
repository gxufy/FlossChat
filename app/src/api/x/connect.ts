/* GET /api/x/connect: to X's sign-in, where a streamer lets FlossChat read their
 * live chat (see lib/server/xConnect). */
import { xConnect } from '@/lib/server/xConnect';

export default xConnect.connect;
