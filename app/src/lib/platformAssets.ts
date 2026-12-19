import type { Platform } from './types';

/** Shared local brand artwork used by both chat and viewer-counter renderers. */
export const TWITCH_PLATFORM_ICON_SRC = '/platform-twitch.png';
export const TIKTOK_PLATFORM_ICON_SRC = '/platform-tiktok.png';

/** One filled path of a vector platform mark, drawn in a 24×24 box. */
export interface PlatformMarkPath {
  readonly fill: string;
  readonly d: string;
}

/** Kick's K, as the chat overlay's source tag draws it. */
export const KICK_MARK_PATHS: readonly PlatformMarkPath[] = [
  { fill: '#53FC19', d: 'M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z' },
];

/** YouTube's play button, as the chat overlay's source tag draws it. */
export const YOUTUBE_MARK_PATHS: readonly PlatformMarkPath[] = [
  { fill: '#FF0000', d: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z' },
  { fill: '#FFFFFF', d: 'M9.545 15.568V8.432L15.818 12z' },
];

/* Each mark's size inside its square box. Scales are relative to the shared
   box (1.15em in chat). YouTube's wide silhouette needs less fill than the
   denser Twitch/Kick/TikTok marks; Kick's dense K gets a small reduction. */
export const PROVIDER_ICON_OPTICS: Record<Platform, { scale: number; offsetY: number }> = {
  twitch: { scale: 0.96, offsetY: 0 },
  kick: { scale: 0.86, offsetY: 0 },
  youtube: { scale: 0.97, offsetY: 0 },
  tiktok: { scale: 0.96, offsetY: 0 },
};
