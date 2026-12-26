import type { Platform } from './types';

/** Shared local brand artwork used by both chat and viewer-counter renderers. */
export const TWITCH_PLATFORM_ICON_SRC = '/platform-twitch.png';
export const TIKTOK_PLATFORM_ICON_SRC = '/platform-tiktok.png';
export const INSTAGRAM_PLATFORM_ICON_SRC = '/platform-instagram.svg';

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

/** Rumble's play mark. */
export const RUMBLE_MARK_PATHS: readonly PlatformMarkPath[] = [
  { fill: '#85C742', d: 'M14.4528 13.5458c.8064-.6542.9297-1.8381.2756-2.6445a1.8802 1.8802 0 0 0-.2756-.2756 21.2127 21.2127 0 0 0-4.3121-2.776c-1.066-.51-2.256.2-2.4261 1.414a23.5226 23.5226 0 0 0-.14 5.5021c.116 1.23 1.292 1.964 2.372 1.492a19.6285 19.6285 0 0 0 4.5062-2.704v-.008zm6.9322-5.4002c2.0335 2.228 2.0396 5.637.014 7.8723A26.1487 26.1487 0 0 1 8.2946 23.846c-2.6848.6713-5.4168-.914-6.1662-3.5781-1.524-5.2002-1.3-11.0803.17-16.3045.772-2.744 3.3521-4.4661 6.0102-3.832 4.9242 1.174 9.5443 4.196 13.0764 8.0121v.002z' },
];

/** Facebook's round logo: the blue disc, and the white f over it. */
export const FACEBOOK_MARK_PATHS: readonly PlatformMarkPath[] = [
  { fill: '#0866FF', d: 'M12 0a12 12 0 1 0 0 24 12 12 0 1 0 0-24Z' },
  { fill: '#FFFFFF', d: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245Z' },
];

/** X's logo in white: its own black would not show over a dark scene. */
export const X_MARK_PATHS: readonly PlatformMarkPath[] = [
  { fill: '#FFFFFF', d: 'M1.5 2.5L8.2 2.5L22.7 21.5L16 21.5zM4.9 4.3L16.9 19.7L19.3 19.7L7.3 4.3zM18.6 2.5L21.5 2.5L14.44 10.68L13.08 8.9zM2 21.5L4.9 21.5L10.79 14.67L9.43 12.89z' },
];

/* Each mark's size inside its square box. Scales are relative to the shared
   box (1.15em in chat). YouTube's wide silhouette needs less fill than the
   denser Twitch/Kick/TikTok marks; Kick's dense K gets a small reduction. */
export const PROVIDER_ICON_OPTICS: Record<Platform, { scale: number; offsetY: number }> = {
  twitch: { scale: 0.96, offsetY: 0 },
  kick: { scale: 0.86, offsetY: 0 },
  youtube: { scale: 0.97, offsetY: 0 },
  tiktok: { scale: 0.96, offsetY: 0 },
  rumble: { scale: 0.92, offsetY: 0 },
  facebook: { scale: 0.94, offsetY: 0 },
  instagram: { scale: 0.96, offsetY: 0 },
  x: { scale: 0.88, offsetY: 0 },
};
