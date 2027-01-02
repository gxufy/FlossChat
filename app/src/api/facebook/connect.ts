/* GET /api/facebook/connect: to Meta's sign-in, where a streamer picks the
 * Facebook Pages FlossChat may read (see lib/server/facebookConnect). */
import { facebookConnect } from '@/lib/server/facebookConnect';

export default facebookConnect.connect;
