/*
 * Polita badges, looked up one Twitch login at a time (see chatterBadgeLookup)
 * from the answer Polita's public profile pages use. Polita states no request
 * limit, so the shared budget is small (at most 70 in any minute) and a chatter
 * without a Polita account is remembered for longer. Only the badge leaves
 * here: the rest of the answer (subscription and profile details) is dropped.
 */
import { createChatterBadgeLookup, type ChatterBadge, type ChatterBadgeAnswer } from './chatterBadgeLookup';
import { validateCommunityBadgeAssetUrl } from './communityBadgeAsset';

export const POLITA_USER_URL = 'https://polita.bot/badge-api/api/hub/user/';
export const POLITA_NO_ACCOUNT_TTL_MS = 2 * 60 * 60_000;
export const POLITA_UPSTREAM_BURST = 10;
const BADGE_ART = /^\/badge-api\/badges\/([^/]+)\.(png|jpe?g|webp|gif)$/i;
const BADGE_ID = /^[a-z0-9][a-z0-9_.-]{0,127}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTwitchLogin(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_]{1,25}$/.test(value);
}

function artUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = validateCommunityBadgeAssetUrl(new URL(value, 'https://polita.bot').toString(), 'polita');
    return url ? new URL(url) : null;
  } catch {
    return null;
  }
}

/**
 * The badge an account selected. Polita's originals run to megabytes, so still
 * art uses its 72 px copy, with the original as the fallback; an animated
 * badge keeps its GIF (the copy is a still). Badges drawn per subscriber have
 * no copy.
 */
function parseBadge(raw: Record<string, unknown>): ChatterBadge | null {
  const id = [raw.external_badge_id, raw.badge_key]
    .find((value): value is string => typeof value === 'string' && BADGE_ID.test(value));
  const title = typeof raw.badge_name === 'string' ? raw.badge_name.trim() : '';
  const original = artUrl(raw.image_url);
  const [, name = '', extension = ''] = original ? BADGE_ART.exec(original.pathname) ?? [] : [];
  if (!id || !original || !name || title.length > 160) return null;
  const badge = { id, title: title || 'Polita' };
  if (/^subscriber_/i.test(name)) return { ...badge, url: original.toString() };
  const small = `${original.origin}/badge-api/badges/_thumbs/${name}.webp`;
  return extension.toLowerCase() === 'gif'
    ? { ...badge, url: original.toString(), fallbackUrl: small }
    : { ...badge, url: small, fallbackUrl: original.toString() };
}

/**
 * Whether the account is this Twitch login's. Polita also has accounts made
 * with Kick or YouTube, whose name can be someone else's on Twitch, and
 * `twitch_login` only repeats the name asked for. An account linked to Twitch
 * has its Twitch picture; the ones from Polita's Twitch bot name no platform.
 */
function isTwitchAccount(profile: Record<string, unknown>): boolean {
  const platform = profile.login_platform;
  if (platform === null || platform === undefined || platform === 'twitch') return true;
  try {
    return new URL(String(profile.profile_image_url)).hostname === 'static-cdn.jtvnw.net';
  } catch {
    return false;
  }
}

/** One login's answer (no badge when it has none to show), or null when it is not an answer. */
export function parsePolitaUser(value: unknown): ChatterBadgeAnswer | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.profile)) return null;
  if (value.profile.player_id === null || value.profile.player_id === undefined) {
    return { badge: null, ttlMs: POLITA_NO_ACCOUNT_TTL_MS };
  }
  const selected = value.selected_badge;
  if (selected === null || selected === undefined) return { badge: null };
  if (!isRecord(selected)) return null;
  const shown = selected.badges_enabled !== false && isTwitchAccount(value.profile);
  return { badge: shown ? parseBadge(selected) : null };
}

const polita = createChatterBadgeLookup({
  key: 'polita-user',
  accepts: isTwitchLogin,
  url: (login) => `${POLITA_USER_URL}${encodeURIComponent(login)}`,
  parse: parsePolitaUser,
  cacheTtlMs: 30 * 60_000,
  burst: POLITA_UPSTREAM_BURST,
  refillMs: 1_000,
  maxInFlight: 8,
  /* The answer lists every badge the account owns. */
  maxBytes: 1024 * 1024,
});

export const lookupPolitaBadges = polita.lookup;
export const resetPolitaBadgesForTests = polita.resetForTests;
