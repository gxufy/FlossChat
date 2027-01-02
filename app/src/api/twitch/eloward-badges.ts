import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { CHATTER_LOOKUP_MAX_IDS } from '../../lib/server/chatterBadgeLookup';
import {
  lookupElowardBadges,
  playsLeagueOfLegends,
  STREAM_CATEGORY_TTL_MS,
} from '../../lib/server/elowardBadges';
import {
  FixedProviderAdmissionError,
  fixedProviderClientKey,
} from '../../lib/server/fixedProviderProxy';

const GENERIC_ERROR = { error: 'Unable to load EloWard badges.' };
/** A Twitch login, or `<channel id>:<login>` for a chatter in that channel's chat. */
const CHATTER = /^(?:([1-9]\d{0,19}):)?([a-z0-9_]{1,25})$/;

/* The League of Legends rank of each chatter in `logins` (comma-separated):
   `badges` maps each one, as asked, to its badge, or null for none; `pending`
   lists the ones not looked up yet, to be asked again later. In a channel's
   chat ranks show only while it plays League of Legends: otherwise nothing is
   looked up, and `pauseSeconds` says when to ask again. One request asks about
   one channel's chat. */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const raw = Array.isArray(req.query.logins) ? '' : (req.query.logins ?? '').trim().toLowerCase();
  const asked = [...new Set(raw.split(','))];
  const chatters = asked.map((chatter) => CHATTER.exec(chatter));
  const channels = new Set(chatters.map((chatter) => chatter?.[1] ?? ''));
  if (asked.length > CHATTER_LOOKUP_MAX_IDS || !chatters.every(Boolean) || channels.size !== 1) {
    return res.status(400).json({ error: 'Invalid Twitch logins.' });
  }

  try {
    /* Whether a stream plays it, and pending answers, change within minutes:
       nothing here is kept by a cache. */
    res.setHeader('Cache-Control', 'no-store');
    const clientKey = fixedProviderClientKey(req);
    const [channel = ''] = channels;
    if (channel && !(await playsLeagueOfLegends(channel, clientKey))) {
      return res.status(200).json({ badges: {}, pending: asked, pauseSeconds: STREAM_CATEGORY_TTL_MS / 1_000 });
    }
    const { badges, pending } = await lookupElowardBadges(chatters.map((chatter) => chatter![2]!), clientKey);
    const prefix = channel ? `${channel}:` : '';
    return res.status(200).json({
      badges: Object.fromEntries([...badges].map(([login, badge]) => [`${prefix}${login}`, badge])),
      pending: pending.map((login) => `${prefix}${login}`),
    });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json(GENERIC_ERROR);
    }
    return res.status(502).json(GENERIC_ERROR);
  }
}
