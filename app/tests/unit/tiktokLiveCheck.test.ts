import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TIKTOK_LIVE_CHECK_MAX_BYTES,
  parseTikTokLiveCheck,
  tiktokLiveCheck,
} from '@/lib/server/tiktokLiveCheck';

function liveBody(overrides: { status?: number; roomId?: unknown; userCount?: unknown; enterCount?: unknown } = {}) {
  return {
    statusCode: 0,
    data: {
      user: { roomId: overrides.roomId ?? '7716981521780935454', status: overrides.status ?? 2 },
      liveRoom: {
        status: overrides.status ?? 2,
        liveRoomStats: { userCount: overrides.userCount ?? 6691, enterCount: overrides.enterCount ?? 59759 },
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TikTok live check', () => {
  it('reads the live room and how many are watching', () => {
    expect(parseTikTokLiveCheck(liveBody())).toEqual({ roomId: '7716981521780935454', viewers: 6691 });
  });

  it('is offline for an ended LIVE, a missing room or an unknown user', () => {
    expect(parseTikTokLiveCheck(liveBody({ status: 4, userCount: 0, enterCount: 0 }))).toBeNull();
    expect(parseTikTokLiveCheck(liveBody({ roomId: '0' }))).toBeNull();
    expect(parseTikTokLiveCheck(liveBody({ roomId: '' }))).toBeNull();
    expect(parseTikTokLiveCheck({ statusCode: 19881007, data: {} })).toBeNull();
  });

  it('treats a refused or unreadable answer as a failure, never as offline', () => {
    expect(() => parseTikTokLiveCheck({ statusCode: 10101 })).toThrow();
    expect(() => parseTikTokLiveCheck('not json')).toThrow();
    expect(() => parseTikTokLiveCheck({ data: {} })).toThrow();
  });

  it('only trusts a zero once people have entered the room', () => {
    expect(parseTikTokLiveCheck(liveBody({ userCount: 0, enterCount: 12 }))?.viewers).toBe(0);
    expect(parseTikTokLiveCheck(liveBody({ userCount: 0, enterCount: 0 }))?.viewers).toBeNull();
    expect(parseTikTokLiveCheck(liveBody({ userCount: 'many' }))?.viewers).toBeNull();
    expect(parseTikTokLiveCheck(liveBody({ userCount: -1 }))?.viewers).toBeNull();
  });

  it('asks TikTok’s own signed-out LIVE lookup, with a size limit', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(liveBody({ userCount: 410 })), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(tiktokLiveCheck('@QueenDline2', 2_000)).resolves.toEqual({ roomId: '7716981521780935454', viewers: 410 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://www.tiktok.com/api-live/user/room');
    expect(parsed.searchParams.get('uniqueId')).toBe('QueenDline2');
    expect(parsed.searchParams.get('user_is_login')).toBe('false');
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('cookie')).toBeNull();

    fetchMock.mockImplementationOnce(async () => new Response('x'.repeat(TIKTOK_LIVE_CHECK_MAX_BYTES + 1), { status: 200 }));
    await expect(tiktokLiveCheck('big', 2_000)).rejects.toThrow();
    fetchMock.mockImplementationOnce(async () => new Response('', { status: 429 }));
    await expect(tiktokLiveCheck('busy', 2_000)).rejects.toThrow();
  });
});
