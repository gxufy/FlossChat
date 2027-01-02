import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import handler, {
  FEATURED_LIVE_REFRESH_MS,
  FEATURED_LIVE_STALE_MS,
  __resetFeaturedLiveForTests,
} from '@/api/twitch/featured-live';
import { FEATURED_STREAMERS, fetchFeaturedLive } from '@/features/usedBy';
import { __resetTwitchAppAccessTokenForTests } from '@/lib/server/twitchAppAccessToken';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});
const TWITCH = FEATURED_STREAMERS.flatMap((streamer) => (streamer.platform === 'kick' ? [] : [streamer]));
const idOf = (login: string) => TWITCH.find((streamer) => streamer.login === login)!.id;
const stream = (login: string, type = 'live') => ({ user_id: idOf(login), user_login: login, type });

let asked: URL[];
let tokens: number;
/* Kick: a channel that is offline, unless a test says otherwise. */
let kick: () => Response;
let askedKick: string[];
/* Twitch: a token whenever asked, and whatever `streams` says. */
function twitch(streams: () => Response) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname === 'id.twitch.tv') {
      tokens += 1;
      return json({ access_token: `token-${tokens}`, expires_in: 3600, token_type: 'bearer' });
    }
    if (url.hostname === 'kick.com') {
      askedKick.push(url.pathname);
      return kick();
    }
    asked.push(url);
    return streams();
  }));
}

async function ask(method = 'GET') {
  const answer = { status: 200, body: undefined as unknown, headers: new Map<string, string>() };
  const res = {
    setHeader(name: string, value: string) { answer.headers.set(name.toLowerCase(), value); return this; },
    status(code: number) { answer.status = code; return this; },
    json(body: unknown) { answer.body = body; return this; },
  } as unknown as ApiResponse;
  await handler({ method, query: {}, headers: {}, socket: {} } as unknown as ApiRequest, res);
  return answer;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('TWITCH_CLIENT_ID', 'client');
  vi.stubEnv('TWITCH_CLIENT_SECRET', 'secret');
  __resetFeaturedLiveForTests();
  __resetTwitchAppAccessTokenForTests();
  asked = [];
  askedKick = [];
  kick = () => json({ livestream: null });
  tokens = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('who of the featured streamers is live', () => {
  it('asks Twitch once for the whole row, and once a minute for everybody', async () => {
    twitch(() => json({ data: [stream('marlon'), stream('kaicenat'), stream('silky', ''), { user_id: '1', type: 'live' }, null] }));
    const answers = await Promise.all([ask(), ask(), ask()]);
    for (const answer of answers) expect(answer).toMatchObject({ status: 200, body: { live: ['kaicenat', 'marlon'] } });
    expect(answers[0]!.headers.get('cache-control')).toBe('no-store');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.origin + asked[0]!.pathname).toBe('https://api.twitch.tv/helix/streams');
    expect(asked[0]!.searchParams.getAll('user_id')).toEqual(TWITCH.map(({ id }) => id));
    expect(asked[0]!.searchParams.get('first')).toBe(String(TWITCH.length));

    vi.advanceTimersByTime(FEATURED_LIVE_REFRESH_MS - 1);
    await ask();
    expect(asked).toHaveLength(1);
    twitch(() => json({ data: [] }));
    vi.advanceTimersByTime(1);
    expect((await ask()).body).toEqual({ live: [] });
    expect(asked).toHaveLength(2);
  });

  it('keeps the last answer for a while when Twitch fails, then says it can’t tell', async () => {
    twitch(() => json({ data: [stream('lacy')] }));
    await ask();
    twitch(() => json({}, 500));
    vi.advanceTimersByTime(FEATURED_LIVE_REFRESH_MS);
    expect((await ask()).body).toEqual({ live: ['lacy'] });
    await ask();
    expect(asked).toHaveLength(2);
    vi.advanceTimersByTime(FEATURED_LIVE_STALE_MS);
    expect((await ask()).status).toBe(502);
  });

  it('asks Kick for the streamers there, and says so when Kick can’t be checked', async () => {
    twitch(() => json({ data: [stream('lacy')] }));
    kick = () => json({ livestream: { is_live: true } });
    expect((await ask()).body).toEqual({ live: ['lacy', 'sneako'] });
    await ask();
    expect(askedKick).toEqual(['/api/v2/channels/sneako']);

    /* The last answer stands in for a while, then nobody is called offline. */
    kick = () => json({}, 403);
    vi.advanceTimersByTime(FEATURED_LIVE_REFRESH_MS);
    expect((await ask()).body).toEqual({ live: ['lacy', 'sneako'] });
    vi.advanceTimersByTime(FEATURED_LIVE_STALE_MS);
    expect((await ask()).body).toEqual({ live: ['lacy'], unknown: ['sneako'] });

    kick = () => json({ livestream: null });
    vi.advanceTimersByTime(FEATURED_LIVE_REFRESH_MS);
    expect((await ask()).body).toEqual({ live: ['lacy'] });
  });

  it('gets a new token once when Twitch refuses the old one', async () => {
    let refused = 0;
    twitch(() => (refused++ ? json({ data: [stream('kelo')] }) : json({}, 401)));
    expect((await ask()).body).toEqual({ live: ['kelo'] });
    expect(tokens).toBe(2);

    __resetFeaturedLiveForTests();
    twitch(() => json({}, 401));
    expect((await ask()).status).toBe(502);
    expect(asked).toHaveLength(4);
  });

  it('answers GET only', async () => {
    twitch(() => json({ data: [] }));
    expect(await ask('POST')).toMatchObject({ status: 405 });
    expect(asked).toHaveLength(0);
  });

  it('the page reads the answer, and nothing from a failed one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ live: ['lacy'] })));
    expect(await fetchFeaturedLive()).toEqual({ live: new Set(['lacy']), unknown: new Set() });
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'no' }, 502)));
    expect(await fetchFeaturedLive()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await fetchFeaturedLive()).toBeNull();
  });
});
