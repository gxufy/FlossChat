import type { TwitchSourceChannel } from './types';

const SUCCESS_TTL_MS = 60 * 60_000;
const FAILURE_TTL_MS = 30_000;

/** A channel's profile; login and chat colour are left out when unknown. */
export type TwitchProfile = TwitchSourceChannel & { login?: string; chatColor?: string };

const cache = new Map<string, { at: number; value: TwitchProfile | null }>();
const inFlight = new Map<string, Promise<TwitchProfile | null>>();

export function parseTwitchProfile(value: unknown, roomId: string): TwitchProfile | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const profile = value as Record<string, unknown>;
  if (profile.roomId !== roomId || typeof profile.displayName !== 'string' || !profile.displayName.trim()) return null;
  if (profile.profileImageUrl !== undefined) {
    if (typeof profile.profileImageUrl !== 'string') return null;
    try { if (new URL(profile.profileImageUrl).protocol !== 'https:') return null; } catch { return null; }
  }
  const login = typeof profile.login === 'string' && /^[a-z0-9_]{1,25}$/.test(profile.login) ? profile.login : undefined;
  const chatColor = typeof profile.chatColor === 'string' && /^#[0-9A-F]{6}$/i.test(profile.chatColor) ? profile.chatColor : undefined;
  return {
    roomId,
    displayName: profile.displayName,
    ...(profile.profileImageUrl ? { profileImageUrl: profile.profileImageUrl as string } : {}),
    ...(login ? { login } : {}),
    ...(chatColor ? { chatColor } : {}),
  };
}

/** The channel's whole profile, from one cached request per room. */
export function fetchTwitchChannelProfile(roomId: string): Promise<TwitchProfile | null> {
  const hit = cache.get(roomId);
  if (hit && Date.now() - hit.at < (hit.value ? SUCCESS_TTL_MS : FAILURE_TTL_MS)) return Promise.resolve(hit.value);
  const existing = inFlight.get(roomId);
  if (existing) return existing;
  const promise = fetch(`/api/twitch/profile?id=${encodeURIComponent(roomId)}`)
    .then(async response => response.ok ? parseTwitchProfile(await response.json(), roomId) : null)
    .catch(() => null)
    .then(value => { cache.set(roomId, { at: Date.now(), value }); return value; })
    .finally(() => { if (inFlight.get(roomId) === promise) inFlight.delete(roomId); });
  inFlight.set(roomId, promise);
  return promise;
}

/** The channel as a Shared Chat source: name and avatar only. */
export function fetchTwitchProfile(roomId: string): Promise<TwitchSourceChannel | null> {
  return fetchTwitchChannelProfile(roomId).then((profile) => profile && {
    roomId: profile.roomId,
    displayName: profile.displayName,
    ...(profile.profileImageUrl ? { profileImageUrl: profile.profileImageUrl } : {}),
  });
}
