/* GET /api/instagram/connect: to Instagram's sign-in, where a streamer lets
 * FlossChat read their live comments (see lib/server/instagramConnect). */
import { instagramConnect } from '@/lib/server/instagramConnect';

export default instagramConnect.connect;
