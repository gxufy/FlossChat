/*
 * TikTok's "is this creator live?" lookup, signed out: the same request
 * TikTok's own LIVE page makes. It names the creator's current room and also
 * says how many people are watching it.
 *
 * The viewer counter asks the room itself for the count first. TikTok
 * refuses room details to signed-out visitors when a creator has limited
 * their LIVE to adults (18+), and then this lookup's count is the one to use.
 */
import { randomUa } from 'piratetok-live-js';
import {
  FixedProviderUpstreamError,
  discardFixedProviderBody,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from './fixedProviderProxy';

/** A live answer is about 20 KB; an offline one under 2 KB. */
export const TIKTOK_LIVE_CHECK_MAX_BYTES = 256 * 1024;

/** TikTok's "no such user" answer. */
const USER_NOT_FOUND = 19_881_007;
/** liveRoom.status / user.status while the creator is live. */
const LIVE = 2;

export interface TikTokLiveRoom {
  roomId: string;
  /** Watching now, or null when TikTok gives no usable number. */
  viewers: number | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The live room for a TikTok username, or null when the creator isn't live
 * (or doesn't exist). Throws on a refused or unreadable answer, so a failed
 * lookup is never mistaken for "offline".
 */
export function parseTikTokLiveCheck(body: unknown): TikTokLiveRoom | null {
  if (!isObject(body) || typeof body.statusCode !== 'number') {
    throw new FixedProviderUpstreamError('malformed upstream response');
  }
  if (body.statusCode === USER_NOT_FOUND) return null;
  if (body.statusCode !== 0) throw new FixedProviderUpstreamError('upstream refused');

  const data = isObject(body.data) ? body.data : {};
  const user = isObject(data.user) ? data.user : {};
  const liveRoom = isObject(data.liveRoom) ? data.liveRoom : {};
  const roomId = typeof user.roomId === 'string' || typeof user.roomId === 'number' ? String(user.roomId) : '';
  if (!/^\d+$/.test(roomId) || /^0+$/.test(roomId)) return null;
  if (liveRoom.status !== LIVE && user.status !== LIVE) return null;

  const stats = isObject(liveRoom.liveRoomStats) ? liveRoom.liveRoomStats : {};
  const watching = stats.userCount;
  const entered = stats.enterCount;
  /* A room nobody has entered yet reads 0 / 0, and so does one whose numbers
     TikTok is keeping back; only trust a 0 once people have come through. */
  const counted =
    typeof watching === 'number' &&
    Number.isFinite(watching) &&
    watching >= 0 &&
    (watching > 0 || (typeof entered === 'number' && entered > 0));
  return { roomId, viewers: counted ? watching : null };
}

export async function tiktokLiveCheck(username: string, timeoutMs: number): Promise<TikTokLiveRoom | null> {
  const params = new URLSearchParams({
    aid: '1988',
    app_name: 'tiktok_web',
    device_platform: 'web_pc',
    app_language: 'en',
    browser_language: 'en-US',
    region: 'US',
    user_is_login: 'false',
    sourceType: '54',
    staleTime: '600000',
    uniqueId: username.trim().replace(/^@/, ''),
  });
  return withFixedProviderTimeout(timeoutMs, async (signal) => {
    const response = await fetch(`https://www.tiktok.com/api-live/user/room?${params}`, {
      headers: { 'User-Agent': randomUa() },
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new FixedProviderUpstreamError('upstream');
    }
    return parseTikTokLiveCheck(await readBoundedFixedProviderJson(response, TIKTOK_LIVE_CHECK_MAX_BYTES));
  });
}
